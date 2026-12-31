"""Strategy 4: Leveraged ETF vs. Underlying Intraday NAV Tracking-Basis Arbitrage.

Mechanics:
  A leveraged ETF `e` with leverage factor `L` (+2, -2, +3, -3) tracks
  `r_e ≈ L * r_u - financing_drift` intraday from prior close.
  When retail flows push `e` rich/cheap relative to its theoretical intraday NAV
  (`basis = r_e - L * r_u - rolling_20d_mean_basis`), Authorized Participants (APs)
  arbitrage the spread back toward zero.

  Exact underlying-neutral pair weights (gross exposure = 1.0 per pair):
    If basis > +thresh (ETF rich):
      w_etf = -1 / (1 + |L|)
      w_u   = +L / (1 + |L|)
    Check: w_etf * r_e + w_u * r_u = -(r_e - L * r_u) / (1 + |L|) -> zero delta!
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from microstructure.data.universe import LEVERAGED_ETF_SPECS


def build_etf_basis_trades(
    panel: pd.DataFrame,
    signal_window: str = "prev_to_1000",   # "prev_to_1000" or "prev_to_1550"
    holding_window: str = "1000_to_1550",  # "1000_to_1550" or "1559_to_next_0945"
    min_abs_basis_bps: float = 25.0,
    max_etf_spread_bps: float = 15.0,
    min_etf_adv_usd: float = 20_000_000.0,
    use_sec_filter: bool = True,
) -> pd.DataFrame:
    """Build exact delta-neutral ETF-vs-underlying basis convergence pair trades."""
    sig_col = f"ret_{signal_window}"
    if holding_window == "1000_to_1550":
        etf_entry_hs, etf_exit_hs = "hs_1000_bps", "hs_1550_bps"
        target_col = "ret_1000_to_1550"
        sec_col = "sec_blackout_0930"
    elif holding_window == "1559_to_next_0945":
        etf_entry_hs, etf_exit_hs = "hs_1559_bps", "next_hs_0945_bps"
        target_col = "ret_1559_to_next_0945"
        sec_col = "sec_blackout_1550"
    elif holding_window == "1530_to_1559":
        etf_entry_hs, etf_exit_hs = "hs_1530_bps", "hs_1559_bps"
        target_col = "ret_1530_to_1559"
        sec_col = "sec_blackout_1550"
    elif holding_window == "1530_to_1558":
        etf_entry_hs, etf_exit_hs = "hs_1530_bps", "hs_1558_bps"
        target_col = "ret_1530_to_1558"
        sec_col = "sec_blackout_1550"
    else:
        raise ValueError(f"Unsupported holding_window: {holding_window}")

    pair_records: list[pd.DataFrame] = []
    by_sym = {s: g.set_index("trade_date") for s, g in panel.groupby("symbol")}

    for spec in LEVERAGED_ETF_SPECS:
        if spec.etf not in by_sym or spec.underlying not in by_sym:
            continue
        fe = by_sym[spec.etf]
        fu = by_sym[spec.underlying]
        common = fe.index.intersection(fu.index).sort_values()
        if len(common) < 30:
            continue

        e_sig = fe.loc[common, sig_col]
        u_sig = fu.loc[common, sig_col]
        raw_basis = (e_sig - spec.leverage * u_sig) * 10_000.0  # bps

        # Point-in-time trailing 20d financing drift (strictly shifted by 1 day!)
        drift_20d = raw_basis.rolling(20, min_periods=10).median().shift(1).fillna(0.0)
        adj_basis = raw_basis - drift_20d

        e_adv = fe.loc[common, "adv_20d_lag1"].fillna(0.0)
        e_hs_in = fe.loc[common, etf_entry_hs].fillna(20.0)
        u_hs_in = fu.loc[common, etf_entry_hs].fillna(5.0)
        e_hs_out = fe.loc[common, etf_exit_hs].fillna(20.0)
        u_hs_out = fu.loc[common, etf_exit_hs].fillna(5.0)

        e_tgt = fe.loc[common, target_col]
        u_tgt = fu.loc[common, target_col]

        if use_sec_filter and sec_col in fu.columns:
            blackout = fu.loc[common, sec_col].fillna(False)
        else:
            blackout = pd.Series(False, index=common)

        # Require round-trip expected edge > threshold AND liquid ETF AND no underlying 8-K
        valid = (
            adj_basis.notna()
            & e_tgt.notna()
            & u_tgt.notna()
            & (~blackout)
            & (e_adv >= min_etf_adv_usd)
            & (e_hs_in <= max_etf_spread_bps)
            & (adj_basis.abs() >= min_abs_basis_bps)
        )
        active_dates = common[valid]
        if len(active_dates) == 0:
            continue

        denom = 1.0 + abs(spec.leverage)
        sgn = np.sign(adj_basis.loc[active_dates])  # +1 => ETF rich (short ETF, long L*underlying)

        etf_leg = pd.DataFrame(
            {
                "trade_date": active_dates,
                "symbol": spec.etf,
                "pair_id": f"{spec.etf}_{spec.underlying}",
                "raw_weight": -sgn * (1.0 / denom),
                "gross_ret": e_tgt.loc[active_dates].to_numpy(),
                "entry_half_spread_bps": e_hs_in.loc[active_dates].to_numpy(),
                "exit_half_spread_bps": e_hs_out.loc[active_dates].to_numpy(),
                "basis_bps": adj_basis.loc[active_dates].to_numpy(),
            }
        )
        und_leg = pd.DataFrame(
            {
                "trade_date": active_dates,
                "symbol": spec.underlying,
                "pair_id": f"{spec.etf}_{spec.underlying}",
                "raw_weight": sgn * (spec.leverage / denom),
                "gross_ret": u_tgt.loc[active_dates].to_numpy(),
                "entry_half_spread_bps": u_hs_in.loc[active_dates].to_numpy(),
                "exit_half_spread_bps": u_hs_out.loc[active_dates].to_numpy(),
                "basis_bps": adj_basis.loc[active_dates].to_numpy(),
            }
        )
        pair_records.append(etf_leg)
        pair_records.append(und_leg)

    if not pair_records:
        return pd.DataFrame()

    all_legs = pd.concat(pair_records, ignore_index=True)
    # Normalize per day across active pairs (cap single pair at 25% gross weight)
    n_pairs_day = all_legs.groupby("trade_date")["pair_id"].transform("nunique")
    pair_scale = np.minimum(1.0 / n_pairs_day, 0.25)
    all_legs["weight"] = all_legs["raw_weight"] * pair_scale

    # Aggregate duplicate symbols on the same day (e.g. two ETFs sharing NVDA hedge)
    agg = (
        all_legs.groupby(["trade_date", "symbol"], as_index=False)
        .agg(
            weight=("weight", "sum"),
            gross_ret=("gross_ret", "first"),
            entry_half_spread_bps=("entry_half_spread_bps", "first"),
            exit_half_spread_bps=("exit_half_spread_bps", "first"),
        )
    )
    return agg
