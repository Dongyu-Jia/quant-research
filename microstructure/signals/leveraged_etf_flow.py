"""Strategy 1: Leveraged ETF Mechanical Closing Rebalancing Flow.

Physics:
  A leveraged ETF with leverage L and assets A must buy/sell
      Delta_$ = A * L * (L - 1) * r_day
  into the 16:00 close to reset daily leverage. Both +2x (L(L-1)=+2) and
  -2x (L(L-1)=+6) ETFs trade in the SAME direction as the underlying's return!

Signals (100% Point-In-Time, Zero Look-Ahead):
  - `S1A_PreClose_Flow_Drift`: 15:30/15:45 -> 15:59 intraday momentum riding
    the mechanical closing rebalancing flow (zero overnight risk / short borrow).
  - `S1B_Overnight_Flow_Reversion`: 15:58/MOC -> next-morning 09:45/10:00 fade
    of extreme closing flow distortion, filtered by SEC EDGAR 8-K news vacuum.
  - `S1C_MarketNeutral_Flow_Reversion`: Dollar-neutral cross-sectional version
    (long biggest forced-sell underlyings, short biggest forced-buy underlyings).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from microstructure.data.universe import SINGLE_STOCK_FLOW_UNDERLYINGS


def build_preclose_flow_drift_trades(
    panel: pd.DataFrame,
    entry_col: str = "px_1530_close",
    exit_col: str = "px_1559_close",
    flow_col: str = "lev_flow_ratio_1530",
    entry_hs_col: str = "hs_1530_bps",
    exit_hs_col: str = "hs_1559_bps",
    min_abs_flow: float = 0.008,
    min_abs_intraday_ret: float = 0.025,
    max_spread_bps: float = 12.0,
    use_sec_filter: bool = False,
    market_neutral: bool = False,
) -> pd.DataFrame:
    """S1A: Ride forced leveraged-ETF rebalancing flow during final 15-30 min."""
    df = panel[panel["symbol"].isin(SINGLE_STOCK_FLOW_UNDERLYINGS)].copy()
    if use_sec_filter and "sec_blackout_1550" in df.columns:
        df = df[~df["sec_blackout_1550"]]

    ret_col = "ret_prev_to_1530" if "1530" in entry_col else "ret_prev_to_1545"
    if exit_col == "px_official_close" and "px_official_close" in df.columns:
        df["gross_ret"] = df["px_official_close"] / df[entry_col] - 1.0
    else:
        df["gross_ret"] = df[exit_col] / df[entry_col] - 1.0
    df = df.dropna(subset=[flow_col, ret_col, "gross_ret"])
    df = df[
        (df[flow_col].abs() >= min_abs_flow)
        & (df[ret_col].abs() >= min_abs_intraday_ret)
        & (df[entry_hs_col].fillna(3.0) <= max_spread_bps)
    ].copy()
    if df.empty:
        return pd.DataFrame()

    # Trade WITH forced closing flow
    df["raw_signal"] = df[flow_col]
    return _size_positions(df, entry_hs_col, exit_hs_col, market_neutral=market_neutral)


def build_overnight_flow_reversion_trades(
    panel: pd.DataFrame,
    exit_ret_col: str = "ret_1559_to_next_0945",
    flow_col: str = "lev_flow_ratio_1550",
    entry_hs_col: str = "hs_1558_bps",
    exit_hs_col: str = "next_hs_0945_bps",
    min_abs_flow: float = 0.008,
    min_abs_intraday_ret: float = 0.025,
    max_spread_bps: float = 12.0,
    use_sec_filter: bool = True,
    market_neutral: bool = True,
) -> pd.DataFrame:
    """S1B/S1C: Fade forced closing flow distortion overnight in news vacuum."""
    df = panel[panel["symbol"].isin(SINGLE_STOCK_FLOW_UNDERLYINGS)].copy()
    if use_sec_filter and "sec_blackout_1550" in df.columns:
        df = df[~df["sec_blackout_1550"]]

    df["gross_ret"] = df[exit_ret_col]
    df = df.dropna(subset=[flow_col, "ret_prev_to_1550", "gross_ret"])
    df = df[
        (df[flow_col].abs() >= min_abs_flow)
        & (df["ret_prev_to_1550"].abs() >= min_abs_intraday_ret)
        & (df[entry_hs_col].fillna(3.0) <= max_spread_bps)
    ].copy()
    if df.empty:
        return pd.DataFrame()

    # Trade OPPOSITE to forced closing flow (liquidity provision / mean reversion)
    df["raw_signal"] = -df[flow_col]
    return _size_positions(df, entry_hs_col, exit_hs_col, market_neutral=market_neutral)


def _size_positions(
    df: pd.DataFrame,
    entry_hs_col: str,
    exit_hs_col: str,
    market_neutral: bool,
    max_single_weight: float = 0.25,
) -> pd.DataFrame:
    rows: list[pd.DataFrame] = []
    for d, grp in df.groupby("trade_date"):
        g = grp.copy()
        vol = g["rv_20d_lag1"].fillna(0.03).clip(lower=0.01, upper=0.12)
        if market_neutral:
            # Need at least 1 long and 1 short candidate for strict dollar-neutrality
            longs = g[g["raw_signal"] > 0]
            shorts = g[g["raw_signal"] < 0]
            if longs.empty or shorts.empty:
                continue
            w_long = (longs["raw_signal"].abs() / vol.loc[longs.index])
            w_long = 0.5 * (w_long / w_long.sum())
            w_short = (shorts["raw_signal"].abs() / vol.loc[shorts.index])
            w_short = -0.5 * (w_short / w_short.sum())
            g["weight"] = 0.0
            g.loc[longs.index, "weight"] = w_long.clip(upper=max_single_weight)
            g.loc[shorts.index, "weight"] = w_short.clip(lower=-max_single_weight)
            # Re-balance long/short gross sums to equal dollar neutrality
            l_sum = g.loc[g["weight"] > 0, "weight"].sum()
            s_sum = -g.loc[g["weight"] < 0, "weight"].sum()
            target_side = min(l_sum, s_sum)
            if target_side <= 1e-6:
                continue
            g.loc[g["weight"] > 0, "weight"] *= target_side / l_sum
            g.loc[g["weight"] < 0, "weight"] *= target_side / s_sum
        else:
            raw_w = np.sign(g["raw_signal"]) * (1.0 / vol)
            raw_w = raw_w / raw_w.abs().sum()
            # Cap single position weight when only 1-2 names trigger so risk stays disciplined
            g["weight"] = raw_w.clip(lower=-max_single_weight, upper=max_single_weight)

        g["entry_half_spread_bps"] = g[entry_hs_col]
        g["exit_half_spread_bps"] = g[exit_hs_col]
        rows.append(
            g[
                [
                    "trade_date",
                    "symbol",
                    "weight",
                    "gross_ret",
                    "entry_half_spread_bps",
                    "exit_half_spread_bps",
                ]
            ]
        )
    return pd.concat(rows, ignore_index=True) if rows else pd.DataFrame()
