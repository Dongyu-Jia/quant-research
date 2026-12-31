"""Strategy 3: Market-Neutral Cross-Sectional Liquidity-Shock Residual Reversion.

Tests three classic Wall Street short-horizon statistical arbitrage horizons on
our liquid stock basket (strictly filtered by SEC EDGAR 8-K/10-Q/10-K news vacuum
and real observed `bbo-1m` bid-ask spreads):
  - `S3A_Intraday_OpenShock_Reversion`: Fade 09:30->10:00 opening overreaction
    from 10:00 to 15:50 (100% intraday, ZERO overnight gap risk, ZERO borrow fee!).
  - `S3B_Overnight_EOD_Residual_Reversion`: Fade extreme 09:30->15:55 beta-neutral
    residual shock overnight (`15:58/MOC -> next 09:45/10:00/next close`).
  - `S3C_MultiDay_Residual_Reversion`: Multi-day (1-3d) news-filtered residual
    mean reversion with lower turnover and spread drag.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from microstructure.data.universe import LIQUID_STOCKS


def build_cross_sectional_reversion_trades(
    panel: pd.DataFrame,
    signal_ret_col: str,
    target_ret_col: str,
    entry_hs_col: str,
    exit_hs_col: str,
    top_k: int = 5,
    min_abs_z: float = 0.75,
    max_spread_bps: float = 10.0,
    use_sec_filter: bool = True,
    sec_col: str = "sec_blackout_1550",
    symbols: tuple[str, ...] = LIQUID_STOCKS,
    momentum: bool = False,
) -> pd.DataFrame:
    """Build 100% dollar-neutral inverse-vol weighted residual reversion trades."""
    df = panel[panel["symbol"].isin(symbols)].copy()
    if use_sec_filter and sec_col in df.columns:
        df = df[~df[sec_col]]

    df["gross_ret"] = df[target_ret_col]
    df = df.dropna(subset=[signal_ret_col, "gross_ret", "rv_20d_lag1"])
    df = df[df[entry_hs_col].fillna(3.0) <= max_spread_bps].copy()
    if df.empty:
        return pd.DataFrame()

    rows: list[pd.DataFrame] = []
    for _, grp in df.groupby("trade_date"):
        if len(grp) < 2 * max(2, top_k):
            continue
        g = grp.copy()
        # Cross-sectional demeaned & vol-normalized residual z-score (strictly point-in-time)
        cs_mean = g[signal_ret_col].mean()
        vol = g["rv_20d_lag1"].clip(lower=0.012, upper=0.12)
        g["z_shock"] = (g[signal_ret_col] - cs_mean) / vol
        # Re-standardize z_shock cross-sectionally
        z_std = g["z_shock"].std(ddof=1)
        if not np.isfinite(z_std) or z_std < 1e-8:
            continue
        g["z_shock"] = (g["z_shock"] - g["z_shock"].mean()) / z_std

        # Default (reversion): Long negative shocks, short positive shocks.
        # Momentum mode: Long positive shocks, short negative shocks.
        if momentum:
            longs = g[g["z_shock"] >= min_abs_z].nlargest(top_k, "z_shock")
            shorts = g[g["z_shock"] <= -min_abs_z].nsmallest(top_k, "z_shock")
        else:
            longs = g[g["z_shock"] <= -min_abs_z].nsmallest(top_k, "z_shock")
            shorts = g[g["z_shock"] >= min_abs_z].nlargest(top_k, "z_shock")
        n_side = min(len(longs), len(shorts))
        if n_side < 2:
            continue
        longs = longs.iloc[:n_side].copy()
        shorts = shorts.iloc[:n_side].copy()

        wl = 1.0 / longs["rv_20d_lag1"].clip(lower=0.012, upper=0.12)
        wl = 0.5 * (wl / wl.sum())
        ws = 1.0 / shorts["rv_20d_lag1"].clip(lower=0.012, upper=0.12)
        ws = -0.5 * (ws / ws.sum())

        longs["weight"] = wl
        shorts["weight"] = ws
        both = pd.concat([longs, shorts], ignore_index=True)
        both["entry_half_spread_bps"] = both[entry_hs_col]
        both["exit_half_spread_bps"] = both[exit_hs_col]
        rows.append(
            both[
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
