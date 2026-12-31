"""Strategy 2: Official Nasdaq NOII Closing Auction Imbalance (`XNAS.ITCH` `imbalance`).

Uses point-in-time Nasdaq Net Order Imbalance Indicator snapshots at 15:50:15 ET
and 15:55:00 ET (strictly zero look-ahead) paired with SEC EDGAR 8-K filtering:
  - `S2A_Imbalance_PreClose_Momentum`: 15:50/15:55 -> 15:59/Close riding huge
    unabsorbed closing auction imbalances (intraday, zero overnight gap risk).
  - `S2B_Imbalance_Overnight_Fade`: 15:59/MOC -> next morning 09:45/10:00 fading
    non-news closing auction shocks (liquidity provision), dollar-neutralized.
"""

from __future__ import annotations

import numpy as np
import pandas as pd


def build_moc_preclose_momentum_trades(
    panel: pd.DataFrame,
    snap_time: str = "1550",  # "1550" or "1555"
    exit_target: str = "official_close",  # "official_close", "1559", or "1558"
    min_abs_imb_pct_adv: float = 0.015,
    min_abs_imb_skew: float = 0.25,
    max_spread_bps: float = 12.0,
    use_sec_filter: bool = False,
    market_neutral: bool = False,
) -> pd.DataFrame:
    """S2A: Ride extreme official Nasdaq MOC imbalance into 16:00 close."""
    imb_col = f"imb_pct_adv_{snap_time}"
    skew_col = f"imb_skew_{snap_time}"
    entry_hs_col = f"hs_{snap_time}_bps"
    if exit_target == "official_close":
        ret_col = f"ret_{snap_time}_to_official_close"
        exit_hs_col = "hs_1558_bps"  # unused when CostModel.mode == 'auction_entry_taker_exit' or similar
    elif exit_target == "1558":
        ret_col = f"ret_{snap_time}_to_1558"
        exit_hs_col = "hs_1558_bps"
    else:
        ret_col = f"ret_{snap_time}_to_1559"
        exit_hs_col = "hs_1559_bps"

    df = panel.copy()
    if use_sec_filter and "sec_blackout_1550" in df.columns:
        df = df[~df["sec_blackout_1550"]]

    df["gross_ret"] = df[ret_col]
    df = df.dropna(subset=[imb_col, skew_col, "gross_ret"])
    df = df[
        (df[imb_col].abs() >= min_abs_imb_pct_adv)
        & (df[skew_col].abs() >= min_abs_imb_skew)
        & (df[entry_hs_col].fillna(3.0) <= max_spread_bps)
    ].copy()
    if df.empty:
        return pd.DataFrame()

    # Trade WITH unabsorbed auction imbalance into the close
    df["raw_signal"] = df[imb_col]
    return _size_imbalance_trades(df, entry_hs_col, exit_hs_col, market_neutral=market_neutral)


def build_moc_overnight_fade_trades(
    panel: pd.DataFrame,
    snap_time: str = "1555",
    exit_ret_col: str = "ret_1559_to_next_0945",
    entry_hs_col: str = "hs_1559_bps",
    exit_hs_col: str = "next_hs_0945_bps",
    min_abs_imb_pct_adv: float = 0.015,
    min_abs_imb_skew: float = 0.25,
    max_spread_bps: float = 12.0,
    use_sec_filter: bool = True,
    market_neutral: bool = True,
) -> pd.DataFrame:
    """S2B: Provide liquidity opposite extreme non-news MOC imbalances overnight."""
    imb_col = f"imb_pct_adv_{snap_time}"
    skew_col = f"imb_skew_{snap_time}"

    df = panel.copy()
    if use_sec_filter and "sec_blackout_1550" in df.columns:
        df = df[~df["sec_blackout_1550"]]

    df["gross_ret"] = df[exit_ret_col]
    df = df.dropna(subset=[imb_col, skew_col, "gross_ret"])
    df = df[
        (df[imb_col].abs() >= min_abs_imb_pct_adv)
        & (df[skew_col].abs() >= min_abs_imb_skew)
        & (df[entry_hs_col].fillna(3.0) <= max_spread_bps)
    ].copy()
    if df.empty:
        return pd.DataFrame()

    # Fade extreme auction imbalance (buy heavy sell-imbalance discount, short heavy buy-imbalance premium)
    df["raw_signal"] = -df[imb_col]
    return _size_imbalance_trades(df, entry_hs_col, exit_hs_col, market_neutral=market_neutral)


def _size_imbalance_trades(
    df: pd.DataFrame,
    entry_hs_col: str,
    exit_hs_col: str,
    market_neutral: bool,
    max_single_weight: float = 0.20,
) -> pd.DataFrame:
    rows: list[pd.DataFrame] = []
    for _, grp in df.groupby("trade_date"):
        g = grp.copy()
        vol = g["rv_20d_lag1"].fillna(0.03).clip(lower=0.01, upper=0.12)
        if market_neutral:
            longs = g[g["raw_signal"] > 0]
            shorts = g[g["raw_signal"] < 0]
            if longs.empty or shorts.empty:
                continue
            wl = (longs["raw_signal"].abs() / vol.loc[longs.index])
            wl = 0.5 * (wl / wl.sum())
            ws = (shorts["raw_signal"].abs() / vol.loc[shorts.index])
            ws = -0.5 * (ws / ws.sum())
            g["weight"] = 0.0
            g.loc[longs.index, "weight"] = wl.clip(upper=max_single_weight)
            g.loc[shorts.index, "weight"] = ws.clip(lower=-max_single_weight)
            ls = g.loc[g["weight"] > 0, "weight"].sum()
            ss = -g.loc[g["weight"] < 0, "weight"].sum()
            side = min(ls, ss)
            if side <= 1e-6:
                continue
            g.loc[g["weight"] > 0, "weight"] *= side / ls
            g.loc[g["weight"] < 0, "weight"] *= side / ss
        else:
            w = np.sign(g["raw_signal"]) * (1.0 / vol)
            w = w / w.abs().sum()
            g["weight"] = w.clip(lower=-max_single_weight, upper=max_single_weight)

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
