"""Fast DuckDB + pandas ETL building the zero-lookahead Track 2 daily panel.

Reads raw Databento + SEC EDGAR + Corporate Actions Parquet files from
`microstructure/data/raw/bundle_v1/` and materializes:
  `microstructure/data/processed/daily_panel.parquet`

Strict anti-lookahead & microstructure integrity rules enforced:
1. All timestamps converted to US/Eastern (`America/New_York`, DST-aware).
2. Half-day early closes automatically dropped (must have regular 15:59 ET bar).
3. Unadjusted prices preserved for bid-ask spreads, tick size, and dollar volume;
   exact split + cash-dividend ratios applied to all cross-day returns.
4. Trailing 20-day ADV & realized volatility strictly shifted by 1 day (`lag1`).
5. SEC EDGAR 8-K/10-Q/10-K blackout evaluated strictly <= decision timestamp.
6. Nasdaq NOII (`XNAS.ITCH` `imbalance`) snapshots strictly <= 15:50:15 / 15:55:00 / 15:58:00 ET.
"""

from __future__ import annotations

from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

from microstructure.config import PROCESSED_DIR, RAW_DIR
from microstructure.data.corporate_actions import unadjust_yahoo_dividends
from microstructure.data.sec_events import build_news_blackout_mask
from microstructure.data.universe import ALL_TRACK2_SYMBOLS, LEVERAGED_ETF_SPECS

BUNDLE_DIR = RAW_DIR / "bundle_v1"
DAILY_PANEL_PATH = PROCESSED_DIR / "daily_panel.parquet"


def _detect_ts_col(con: duckdb.DuckDBPyConnection, parquet_path: Path) -> str:
    cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{parquet_path}')").fetchall()]
    for cand in ("ts_event", "ts_recv"):
        if cand in cols:
            return cand
    raise ValueError(f"No timestamp column found in {parquet_path}: {cols}")


def _extract_ohlcv_1m_features(con: duckdb.DuckDBPyConnection, ohlcv_path: Path) -> pd.DataFrame:
    ts_col = _detect_ts_col(con, ohlcv_path)
    query = f"""
    WITH bars AS (
        SELECT
            symbol,
            timezone('America/New_York', {ts_col}) AS ts_et,
            strftime(timezone('America/New_York', {ts_col}), '%Y-%m-%d') AS trade_date,
            extract('hour' FROM timezone('America/New_York', {ts_col})) * 100
                + extract('minute' FROM timezone('America/New_York', {ts_col})) AS hhmm,
            open,
            high,
            low,
            close,
            CAST(volume AS DOUBLE) AS volume
        FROM read_parquet('{ohlcv_path}')
        WHERE close > 0 AND open > 0
    ),
    rth AS (
        SELECT * FROM bars WHERE hhmm >= 930 AND hhmm <= 1559
    ),
    full_days AS (
        -- Keep only regular full trading days (exclude 13:00 early closes)
        SELECT DISTINCT trade_date
        FROM rth
        WHERE symbol IN ('SPY', 'QQQ') AND hhmm = 1559
    ),
    rth_full AS (
        SELECT r.*
        FROM rth r
        INNER JOIN full_days f ON r.trade_date = f.trade_date
    ),
    bar_rets AS (
        SELECT
            symbol,
            trade_date,
            hhmm,
            ln(close / NULLIF(LAG(close) OVER (PARTITION BY symbol, trade_date ORDER BY hhmm), 0)) AS log_ret
        FROM rth_full
        WHERE hhmm <= 1550
    ),
    intraday_vol AS (
        SELECT
            symbol,
            trade_date,
            stddev_samp(log_ret) * sqrt(380.0) AS intraday_rv_1550
        FROM bar_rets
        GROUP BY symbol, trade_date
    ),
    piv AS (
        SELECT
            symbol,
            trade_date,
            -- Opening / morning checkpoints (first or last bar at exact minute)
            arg_min(open, hhmm) FILTER (WHERE hhmm = 930) AS px_0930_open,
            arg_max(close, hhmm) FILTER (WHERE hhmm = 930) AS px_0930_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 935) AS px_0935_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 945) AS px_0945_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1000) AS px_1000_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1030) AS px_1030_close,
            -- Afternoon / pre-close checkpoints
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1500) AS px_1500_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1530) AS px_1530_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1545) AS px_1545_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1550) AS px_1550_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1555) AS px_1555_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1558) AS px_1558_close,
            arg_max(close, hhmm) FILTER (WHERE hhmm <= 1559) AS px_1559_close,
            -- Point-in-time VWAP & dollar volume up to 15:50 (zero look-ahead)
            SUM(close * volume) FILTER (WHERE hhmm <= 1550)
                / NULLIF(SUM(volume) FILTER (WHERE hhmm <= 1550), 0) AS vwap_1550,
            SUM(close * volume) FILTER (WHERE hhmm <= 1550) AS dollar_vol_1550,
            SUM(close * volume) AS dollar_vol_full,
            SUM(volume) AS share_vol_full,
            COUNT(*) AS n_rth_bars
        FROM rth_full
        GROUP BY symbol, trade_date
    )
    SELECT p.*, v.intraday_rv_1550
    FROM piv p
    LEFT JOIN intraday_vol v
      ON p.symbol = v.symbol AND p.trade_date = v.trade_date
    WHERE p.n_rth_bars >= 60
    ORDER BY p.symbol, p.trade_date
    """
    return con.execute(query).df()


def _extract_bbo_1m_spreads(con: duckdb.DuckDBPyConnection, bbo_path: Path) -> pd.DataFrame:
    # CRITICAL: For Databento `bbo-1m`, use `ts_recv` (the exact 1-minute snapshot timestamp)
    # strictly <= 15:59:00 ET. The 16:00:00 snapshot occurs AFTER the closing bell when market
    # makers cancel continuous-book quotes for the closing auction (inflating spreads 30x!).
    cols = [r[0] for r in con.execute(f"DESCRIBE SELECT * FROM read_parquet('{bbo_path}')").fetchall()]
    ts_col = "ts_recv" if "ts_recv" in cols else "ts_event"
    query = f"""
    WITH quotes AS (
        SELECT
            symbol,
            strftime(timezone('America/New_York', {ts_col}), '%Y-%m-%d') AS trade_date,
            extract('hour' FROM timezone('America/New_York', {ts_col})) * 100
                + extract('minute' FROM timezone('America/New_York', {ts_col})) AS hhmm,
            CASE
                WHEN bid_px_00 > 0 AND ask_px_00 > bid_px_00
                THEN 10000.0 * (ask_px_00 - bid_px_00) / (ask_px_00 + bid_px_00)
                ELSE NULL
            END AS half_spread_bps
        FROM read_parquet('{bbo_path}')
        WHERE bid_px_00 > 0 AND ask_px_00 > bid_px_00
          AND (ask_px_00 - bid_px_00) / (0.5 * (ask_px_00 + bid_px_00)) < 0.05
    )
    SELECT
        symbol,
        trade_date,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 934 AND 937) AS hs_0935_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 944 AND 947) AS hs_0945_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 959 AND 1002) AS hs_1000_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 1529 AND 1532) AS hs_1530_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 1544 AND 1547) AS hs_1545_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 1549 AND 1551) AS hs_1550_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 1554 AND 1556) AS hs_1555_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 1557 AND 1558) AS hs_1558_bps,
        median(half_spread_bps) FILTER (WHERE hhmm = 1559) AS hs_1559_bps,
        median(half_spread_bps) FILTER (WHERE hhmm BETWEEN 1000 AND 1550) AS hs_midday_med_bps
    FROM quotes
    WHERE hhmm >= 930 AND hhmm <= 1559
    GROUP BY symbol, trade_date
    """
    return con.execute(query).df()


def _extract_nasdaq_official_crosses(con: duckdb.DuckDBPyConnection, stats_path: Path) -> pd.DataFrame:
    """Extract official Nasdaq Opening Cross (stat_type=1) and Closing Cross (stat_type=11)."""
    if not stats_path.exists():
        return pd.DataFrame()
    ts_col = _detect_ts_col(con, stats_path)
    query = f"""
    SELECT
        symbol,
        strftime(timezone('America/New_York', {ts_col}), '%Y-%m-%d') AS trade_date,
        arg_max(price, {ts_col}) FILTER (WHERE stat_type = 1 AND price > 0) AS px_official_open,
        arg_max(quantity, {ts_col}) FILTER (WHERE stat_type = 1 AND price > 0) AS qty_official_open,
        arg_max(price, {ts_col}) FILTER (WHERE stat_type = 11 AND price > 0) AS px_official_close,
        arg_max(quantity, {ts_col}) FILTER (WHERE stat_type = 11 AND price > 0) AS qty_official_close
    FROM read_parquet('{stats_path}')
    WHERE stat_type IN (1, 11)
    GROUP BY symbol, trade_date
    """
    return con.execute(query).df()


def _extract_nasdaq_imbalance(con: duckdb.DuckDBPyConnection, imb_path: Path) -> pd.DataFrame:
    if not imb_path.exists():
        return pd.DataFrame()
    ts_col = _detect_ts_col(con, imb_path)
    # Inspect column types to safely handle side ('B'/'A') and auction_type ('C')
    query = f"""
    WITH raw_imb AS (
        SELECT
            symbol,
            timezone('America/New_York', {ts_col}) AS ts_et,
            strftime(timezone('America/New_York', {ts_col}), '%Y-%m-%d') AS trade_date,
            extract('hour' FROM timezone('America/New_York', {ts_col})) * 10000
                + extract('minute' FROM timezone('America/New_York', {ts_col})) * 100
                + CAST(floor(extract('second' FROM timezone('America/New_York', {ts_col}))) AS INT) AS hhmmss,
            CAST(auction_type AS VARCHAR) AS auction_type,
            CAST(side AS VARCHAR) AS side,
            CAST(paired_qty AS DOUBLE) AS paired_qty,
            CAST(total_imbalance_qty AS DOUBLE) AS total_imbalance_qty,
            CAST(ref_price AS DOUBLE) AS ref_price,
            CAST(cont_book_clr_price AS DOUBLE) AS near_price,
            CAST(auct_interest_clr_price AS DOUBLE) AS far_price
        FROM read_parquet('{imb_path}')
        WHERE ref_price > 0
          AND CAST(auction_type AS VARCHAR) = 'C'
    ),
    signed AS (
        SELECT
            *,
            CASE
                WHEN side = 'B' THEN total_imbalance_qty
                WHEN side = 'A' THEN -total_imbalance_qty
                ELSE 0.0
            END AS signed_imb_qty
        FROM raw_imb
        WHERE hhmmss >= 155000 AND hhmmss <= 155959
    ),
    -- Strictly point-in-time snapshots: last NOII message <= 15:50:15, <= 15:55:00, <= 15:58:00
    s1550 AS (
        SELECT
            symbol,
            trade_date,
            arg_max(signed_imb_qty * ref_price, hhmmss) AS imb_usd_1550,
            arg_max(paired_qty * ref_price, hhmmss) AS paired_usd_1550,
            arg_max(signed_imb_qty / NULLIF(paired_qty + abs(signed_imb_qty), 0), hhmmss) AS imb_skew_1550,
            arg_max(
                CASE WHEN far_price > 0 AND far_price < 1e9 THEN 10000.0 * (far_price / ref_price - 1.0) ELSE NULL END,
                hhmmss
            ) AS far_disp_bps_1550
        FROM signed
        WHERE hhmmss <= 155015
        GROUP BY symbol, trade_date
    ),
    s1555 AS (
        SELECT
            symbol,
            trade_date,
            arg_max(signed_imb_qty * ref_price, hhmmss) AS imb_usd_1555,
            arg_max(paired_qty * ref_price, hhmmss) AS paired_usd_1555,
            arg_max(signed_imb_qty / NULLIF(paired_qty + abs(signed_imb_qty), 0), hhmmss) AS imb_skew_1555,
            arg_max(
                CASE WHEN far_price > 0 AND far_price < 1e9 THEN 10000.0 * (far_price / ref_price - 1.0) ELSE NULL END,
                hhmmss
            ) AS far_disp_bps_1555
        FROM signed
        WHERE hhmmss <= 155500
        GROUP BY symbol, trade_date
    ),
    s1558 AS (
        SELECT
            symbol,
            trade_date,
            arg_max(signed_imb_qty * ref_price, hhmmss) AS imb_usd_1558,
            arg_max(signed_imb_qty / NULLIF(paired_qty + abs(signed_imb_qty), 0), hhmmss) AS imb_skew_1558
        FROM signed
        WHERE hhmmss <= 155800
        GROUP BY symbol, trade_date
    )
    SELECT
        COALESCE(a.symbol, b.symbol, c.symbol) AS symbol,
        COALESCE(a.trade_date, b.trade_date, c.trade_date) AS trade_date,
        a.imb_usd_1550, a.paired_usd_1550, a.imb_skew_1550, a.far_disp_bps_1550,
        b.imb_usd_1555, b.paired_usd_1555, b.imb_skew_1555, b.far_disp_bps_1555,
        c.imb_usd_1558, c.imb_skew_1558
    FROM s1550 a
    FULL OUTER JOIN s1555 b ON a.symbol = b.symbol AND a.trade_date = b.trade_date
    FULL OUTER JOIN s1558 c ON COALESCE(a.symbol, b.symbol) = c.symbol
                           AND COALESCE(a.trade_date, b.trade_date) = c.trade_date
    """
    return con.execute(query).df()


def _prepare_corporate_actions_lookup(ca_path: Path) -> dict[tuple[str, str], tuple[float, float]]:
    """Map (symbol, ex_date) -> (split_ratio, raw_unadjusted_cash_dividend)."""
    if not ca_path.exists():
        return {}
    ca = pd.read_parquet(ca_path)
    if ca.empty:
        return {}
    ca = unadjust_yahoo_dividends(ca)
    lookup: dict[tuple[str, str], tuple[float, float]] = {}
    for (sym, ex_d), grp in ca.groupby(["symbol", "ex_date"]):
        split_prod = float(grp["split_ratio"].prod())
        div_sum = float(grp["raw_cash_dividend"].sum())
        lookup[(str(sym), str(ex_d))] = (split_prod, div_sum)
    return lookup


def build_daily_panel(force_rebuild: bool = True) -> pd.DataFrame:
    if DAILY_PANEL_PATH.exists() and not force_rebuild:
        return pd.read_parquet(DAILY_PANEL_PATH)

    ohlcv_path = BUNDLE_DIR / "equs_mini_ohlcv_1m_2024_2026.parquet"
    bbo_path = BUNDLE_DIR / "equs_mini_bbo_1m_2024_2026.parquet"
    stats_path = BUNDLE_DIR / "xnas_itch_statistics_2024_2026.parquet"
    imb_path = BUNDLE_DIR / "xnas_itch_imbalance_2025_2026.parquet"
    sec_path = BUNDLE_DIR / "sec_edgar_events_2024_2026.parquet"
    ca_path = BUNDLE_DIR / "corporate_actions_2024_2026.parquet"

    con = duckdb.connect()
    print("[ETL] Aggregating 1-min SIP OHLCV checkpoints via DuckDB...")
    df = _extract_ohlcv_1m_features(con, ohlcv_path)
    print(f"      -> {len(df):,} stock-days across {df['symbol'].nunique()} symbols ({df['trade_date'].min()} .. {df['trade_date'].max()})")

    if bbo_path.exists():
        print("[ETL] Aggregating 1-min BBO bid-ask half-spreads via DuckDB (strict RTH <=15:59:00)...")
        bbo = _extract_bbo_1m_spreads(con, bbo_path)
        df = df.merge(bbo, on=["symbol", "trade_date"], how="left")

    if stats_path.exists():
        print("[ETL] Merging official Nasdaq Opening/Closing Cross prices via DuckDB...")
        st_df = _extract_nasdaq_official_crosses(con, stats_path)
        df = df.merge(st_df, on=["symbol", "trade_date"], how="left")
        print(f"      -> merged {len(st_df):,} official Nasdaq auction cross records")

    if imb_path.exists():
        print("[ETL] Extracting official Nasdaq NOII MOC imbalances via DuckDB...")
        imb = _extract_nasdaq_imbalance(con, imb_path)
        df = df.merge(imb, on=["symbol", "trade_date"], how="left")
        print(f"      -> merged {len(imb):,} official Nasdaq closing auction records")

    con.close()

    # Sort strictly by (symbol, trade_date) before computing leads/lags
    df = df.sort_values(["symbol", "trade_date"]).reset_index(drop=True)
    ca_lookup = _prepare_corporate_actions_lookup(ca_path)

    # Compute split- & dividend-adjusted cross-day returns + strictly lagged trailing stats
    out_groups: list[pd.DataFrame] = []
    suspicious_jumps: list[dict] = []

    for sym, grp in df.groupby("symbol", sort=False):
        g = grp.sort_values("trade_date").copy()
        dates = g["trade_date"].to_numpy()
        c1559 = g["px_1559_close"].to_numpy(dtype=float)

        # Split & dividend vectors aligned to each day `t` (ex_date == dates[t])
        split_t = np.array([ca_lookup.get((sym, d), (1.0, 0.0))[0] for d in dates], dtype=float)
        div_t = np.array([ca_lookup.get((sym, d), (1.0, 0.0))[1] for d in dates], dtype=float)

        # Previous close -> today's checkpoints (adjusted for today's ex-split/ex-div)
        prev_c1559 = np.concatenate([[np.nan], c1559[:-1]])
        for col, name in [
            ("px_0930_open", "ret_prev_to_0930"),
            ("px_0945_close", "ret_prev_to_0945"),
            ("px_1000_close", "ret_prev_to_1000"),
            ("px_1530_close", "ret_prev_to_1530"),
            ("px_1545_close", "ret_prev_to_1545"),
            ("px_1550_close", "ret_prev_to_1550"),
            ("px_1555_close", "ret_prev_to_1555"),
            ("px_1559_close", "ret_cc"),
        ]:
            px = g[col].to_numpy(dtype=float)
            g[name] = (split_t * (px + div_t) / prev_c1559) - 1.0

        # Same-day intraday returns (no overnight corporate action crosses intraday)
        g["ret_0930_to_1000"] = g["px_1000_close"] / g["px_0930_open"] - 1.0
        g["ret_1000_to_1550"] = g["px_1550_close"] / g["px_1000_close"] - 1.0
        g["ret_0930_to_1550"] = g["px_1550_close"] / g["px_0930_open"] - 1.0
        g["ret_0930_to_1555"] = g["px_1555_close"] / g["px_0930_open"] - 1.0
        g["ret_1530_to_1558"] = g["px_1558_close"] / g["px_1530_close"] - 1.0
        g["ret_1530_to_1559"] = g["px_1559_close"] / g["px_1530_close"] - 1.0
        g["ret_1545_to_1559"] = g["px_1559_close"] / g["px_1545_close"] - 1.0
        g["ret_1550_to_1558"] = g["px_1558_close"] / g["px_1550_close"] - 1.0
        g["ret_1550_to_1559"] = g["px_1559_close"] / g["px_1550_close"] - 1.0
        g["ret_1555_to_1558"] = g["px_1558_close"] / g["px_1555_close"] - 1.0
        g["ret_1555_to_1559"] = g["px_1559_close"] / g["px_1555_close"] - 1.0
        g["ret_vwap_to_1550"] = g["px_1550_close"] / g["vwap_1550"] - 1.0

        # Official Nasdaq Closing Cross returns (for MOC/IO execution!)
        if "px_official_close" in g.columns:
            oc = g["px_official_close"].to_numpy(dtype=float)
            oo = g["px_official_open"].to_numpy(dtype=float)
            g["ret_1530_to_official_close"] = oc / g["px_1530_close"].to_numpy(dtype=float) - 1.0
            g["ret_1545_to_official_close"] = oc / g["px_1545_close"].to_numpy(dtype=float) - 1.0
            g["ret_1550_to_official_close"] = oc / g["px_1550_close"].to_numpy(dtype=float) - 1.0
            g["ret_1555_to_official_close"] = oc / g["px_1555_close"].to_numpy(dtype=float) - 1.0
            g["ret_1558_to_official_close"] = oc / g["px_1558_close"].to_numpy(dtype=float) - 1.0
            next_oo = np.concatenate([oo[1:], [np.nan]])
            next_oc = np.concatenate([oc[1:], [np.nan]])
            next_0945 = np.concatenate([g["px_0945_close"].to_numpy(dtype=float)[1:], [np.nan]])
            next_1000 = np.concatenate([g["px_1000_close"].to_numpy(dtype=float)[1:], [np.nan]])
            split_next_o = np.concatenate([split_t[1:], [1.0]])
            div_next_o = np.concatenate([div_t[1:], [0.0]])
            g["ret_official_close_to_next_official_open"] = (split_next_o * (next_oo + div_next_o) / oc) - 1.0
            g["ret_official_close_to_next_0945"] = (split_next_o * (next_0945 + div_next_o) / oc) - 1.0
            g["ret_official_close_to_next_1000"] = (split_next_o * (next_1000 + div_next_o) / oc) - 1.0
            g["ret_official_close_to_next_official_close"] = (split_next_o * (next_oc + div_next_o) / oc) - 1.0

        # Forward overnight returns: today's 15:59 -> NEXT trading day's checkpoints
        # (adjusted for NEXT trading day's ex-split & ex-dividend!)
        split_next = np.concatenate([split_t[1:], [1.0]])
        div_next = np.concatenate([div_t[1:], [0.0]])
        for col, name in [
            ("px_0930_open", "ret_1559_to_next_0930"),
            ("px_0935_close", "ret_1559_to_next_0935"),
            ("px_0945_close", "ret_1559_to_next_0945"),
            ("px_1000_close", "ret_1559_to_next_1000"),
            ("px_1559_close", "ret_1559_to_next_1559"),
        ]:
            next_px = np.concatenate([g[col].to_numpy(dtype=float)[1:], [np.nan]])
            g[name] = (split_next * (next_px + div_next) / c1559) - 1.0

        # Forward 2-day & 3-day close-to-close cumulative return (compounded split-adjusted ret_cc)
        rcc = g["ret_cc"].to_numpy(dtype=float)
        r_f1 = np.concatenate([rcc[1:], [np.nan]])
        r_f2 = np.concatenate([rcc[2:], [np.nan, np.nan]])
        r_f3 = np.concatenate([rcc[3:], [np.nan, np.nan, np.nan]])
        g["ret_fwd_2d_cc"] = (1.0 + r_f1) * (1.0 + r_f2) - 1.0
        g["ret_fwd_3d_cc"] = (1.0 + r_f1) * (1.0 + r_f2) * (1.0 + r_f3) - 1.0

        # Forward next-day spreads aligned to exit minute
        for hs_col in ("hs_0935_bps", "hs_0945_bps", "hs_1000_bps", "hs_1559_bps"):
            if hs_col in g.columns:
                g[f"next_{hs_col}"] = g[hs_col].shift(-1)

        # Strictly lagged trailing 20d ADV and realized volatility (ZERO look-ahead!)
        g["adv_20d_lag1"] = g["dollar_vol_full"].rolling(20, min_periods=5).median().shift(1)
        g["rv_20d_lag1"] = g["ret_cc"].rolling(20, min_periods=10).std(ddof=1).shift(1)

        # Trailing 2-day & 3-day cumulative returns up to 15:50 (for multi-day residual reversion)
        prev_r1 = g["ret_cc"].shift(1)
        prev_r2 = g["ret_cc"].shift(2)
        g["ret_2d_to_1550"] = (1.0 + prev_r1) * (1.0 + g["ret_prev_to_1550"]) - 1.0
        g["ret_3d_to_1550"] = (1.0 + prev_r2) * (1.0 + prev_r1) * (1.0 + g["ret_prev_to_1550"]) - 1.0

        # Audit any remaining huge overnight gaps (> 45%) to detect potential missing splits
        ov = g["ret_1559_to_next_0930"]
        bad = g[ov.abs() > 0.45]
        for _, row in bad.iterrows():
            suspicious_jumps.append(
                {
                    "symbol": sym,
                    "trade_date": row["trade_date"],
                    "ret_1559_to_next_0930": round(float(row["ret_1559_to_next_0930"]), 4),
                    "px_1559": round(float(row["px_1559_close"]), 4),
                }
            )
        out_groups.append(g)

    panel = pd.concat(out_groups, ignore_index=True)

    # Normalize Nasdaq official MOC imbalance by strictly lagged 20-day ADV
    for snap in ("1550", "1555", "1558"):
        col = f"imb_usd_{snap}"
        if col in panel.columns:
            panel[f"imb_pct_adv_{snap}"] = panel[col] / panel["adv_20d_lag1"].replace(0, np.nan)

    # Compute Point-In-Time Leveraged ETF Mechanical Rebalancing Flow Ratio on Underlyings
    #   FlowRatio_i(T) = (sum_e L_e*(L_e - 1)*ADV_{e,t-1} / ADV_{i,t-1}) * ret_{i, prev->T}
    etf_adv_pivot = panel.pivot(index="trade_date", columns="symbol", values="adv_20d_lag1").fillna(0.0)
    und_flow_mult = pd.DataFrame(0.0, index=etf_adv_pivot.index, columns=list(ALL_TRACK2_SYMBOLS))
    for spec in LEVERAGED_ETF_SPECS:
        if spec.etf in etf_adv_pivot.columns and spec.underlying in etf_adv_pivot.columns:
            und_flow_mult[spec.underlying] += spec.rebal_multiplier * etf_adv_pivot[spec.etf]

    flow_long = (
        und_flow_mult.stack()
        .rename("lev_etf_weighted_adv_lag1")
        .reset_index()
        .rename(columns={"level_1": "symbol"})
    )
    panel = panel.merge(flow_long, on=["trade_date", "symbol"], how="left")
    panel["lev_adv_ratio_lag1"] = (
        panel["lev_etf_weighted_adv_lag1"].fillna(0.0) / panel["adv_20d_lag1"].replace(0, np.nan)
    )
    for t_suffix in ("1530", "1545", "1550", "1555"):
        panel[f"lev_flow_ratio_{t_suffix}"] = (
            panel["lev_adv_ratio_lag1"] * panel[f"ret_prev_to_{t_suffix}"]
        )

    # Merge Zero-Lookahead SEC EDGAR 8-K/10-Q/10-K Blackout Flags
    all_dates = sorted(panel["trade_date"].unique())
    all_syms = sorted(panel["symbol"].unique())
    if sec_path.exists():
        print("[ETL] Building strict zero-lookahead SEC EDGAR 8-K/10-Q/10-K blackout masks...")
        sec_df = pd.read_parquet(sec_path)
        mask_1550 = build_news_blackout_mask(
            sec_df, all_syms, all_dates, decision_time_et="15:50:00", lookback_hours=24.0
        )
        mask_0930 = build_news_blackout_mask(
            sec_df, all_syms, all_dates, decision_time_et="09:30:00", lookback_hours=24.0
        )
        m1550_long = mask_1550.stack().rename("sec_blackout_1550").reset_index()
        m1550_long.columns = ["trade_date", "symbol", "sec_blackout_1550"]
        m0930_long = mask_0930.stack().rename("sec_blackout_0930").reset_index()
        m0930_long.columns = ["trade_date", "symbol", "sec_blackout_0930"]
        panel = panel.merge(m1550_long, on=["trade_date", "symbol"], how="left")
        panel = panel.merge(m0930_long, on=["trade_date", "symbol"], how="left")
        panel["sec_blackout_1550"] = panel["sec_blackout_1550"].fillna(False)
        panel["sec_blackout_0930"] = panel["sec_blackout_0930"].fillna(False)
    else:
        panel["sec_blackout_1550"] = False
        panel["sec_blackout_0930"] = False

    if suspicious_jumps:
        print(f"[AUDIT] {len(suspicious_jumps)} stock-days with |overnight gap| > 45% (check if earnings or missing split):")
        for item in suspicious_jumps[:15]:
            print("   ", item)
    else:
        print("[AUDIT] ZERO unadjusted >45% overnight split artifacts detected!")

    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    panel.to_parquet(DAILY_PANEL_PATH, index=False)
    print(f"[ETL] Saved processed panel -> {DAILY_PANEL_PATH} ({len(panel):,} rows, {panel.shape[1]} cols)")
    return panel


if __name__ == "__main__":
    build_daily_panel(force_rebuild=True)
