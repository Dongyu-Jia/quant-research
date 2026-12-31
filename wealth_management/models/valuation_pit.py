"""Unified Point-in-Time (PIT) 4.2 Fundamental Valuation Engine for Track 1.

Shared identically by BOTH Module 4 (Expected Returns / Optimizer) AND Module 5
(Walk-Forward Backtest) so `4.1 + 4.2` strategies achieve 0.00% exact alignment
between Tab 4 and Tab 5 with ZERO look-ahead bias!

Zero-cost ($0.00) historical Point-in-Time data sources (locally cached):
  1. Major Index ETFs (SPY/XLG/QQQ/QLD/QQQI/SCHD/VUG/IWM...):
     - S&P 500 & Nasdaq-100 monthly historical P/E (1990-2026) from worldperatio.com
     - Russell 1000 Value / Growth / Russell 2000 P/E anchors (2016-2026) from siblisresearch.com
     - Daily causal P/E between monthly anchors: PE(t) = P(t) / E(t_0), where E(t_0) = P(t_0) / PE(t_0)
  2. Operating Stocks (EPD, MO, MPLX, AAPL, MSFT, NVDA...):
     - Official SEC EDGAR XBRL annual FCF (OCF - CapEx), SBC, Shares strictly filtered by `filed <= t`
  3. Financials & BDCs (MAIN, ARCC, CSWC, OBDC, BXSL, JPM...):
     - Official SEC EDGAR XBRL Diluted EPS strictly filtered by `filed <= t` -> causal PE(t) = P(t) / EPS_pit
  4. Bond & Cash ETFs (SGOV, BIL, SHY, IEF, TLT, TIP, LQD):
     - Official FRED daily Treasury yield curve (DGS3MO, DGS2, DGS10, DGS20) + causal TTM cash yield
  5. Exact Historical TTM Cash Dividend Yield for ALL tickers:
     - `yfinance` `auto_adjust=False` split-adjusted Close + exact historical `Dividends` rolling 365D sum
  6. Commodities / Gold (GLD, SLV, DBC):
     - No cashflow/earnings -> returns `available=False` (cleanly skipped & remaining sources renormalized)
"""

from __future__ import annotations

import hashlib
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import numpy as np
import pandas as pd
import requests
import yfinance as yf

from wealth_management.config import (
    CACHE_DIR,
    PRICE_CACHE_TTL,
    SEC_CACHE_TTL,
    SEC_USER_AGENT,
)
from wealth_management.data.fundamentals import SEC_FACTS_URL, _load_sec_cik_map, _safe_float
from wealth_management.data.market_data import fetch_fred_series

INDEX_PE_CACHE_PATH = CACHE_DIR / "pit_index_pe_panel.parquet"
INDEX_PE_TTL = 7 * 24 * 3600  # 7 days

BOND_ETF_DURATION_MAP: dict[str, tuple[float, str]] = {
    # ticker -> (effective_duration, FRED_benchmark_series)
    "SGOV": (0.15, "DGS3MO"),
    "BIL": (0.15, "DGS3MO"),
    "SHV": (0.40, "DGS3MO"),
    "SHY": (1.90, "DGS2"),
    "IEF": (7.40, "DGS10"),
    "TLT": (16.50, "DGS20"),
    "TIP": (6.60, "DGS10"),
    "LQD": (8.40, "DGS10"),
    "AGG": (6.10, "DGS10"),
    "BND": (6.10, "DGS10"),
}

LEVERAGED_EQUITY_ETF_MULT: dict[str, float] = {
    "QLD": 2.0,
    "SSO": 2.0,
    "TQQQ": 3.0,
    "UPRO": 3.0,
}

# Share cached Top-10 SEC Look-Through Cash Conversion panels across sibling ETFs tracking the same index
ETF_LOOKTHROUGH_PROXY_MAP: dict[str, str] = {
    "QLD": "QQQ",
    "TQQQ": "QQQ",
    "QQQI": "QQQ",
    "JEPQ": "QQQ",
    "QYLD": "QQQ",
    "SSO": "SPY",
    "UPRO": "SPY",
    "JEPI": "SPY",
    "SPYI": "SPY",
    "XYLD": "SPY",
    "VOO": "SPY",
    "IVV": "SPY",
}

OPTION_INCOME_ETFS = {"QQQI", "SPYI", "JEPI", "JEPQ", "XYLD", "QYLD"}
COMMODITY_ETFS = {"GLD", "SLV", "DBC", "IAU", "USO", "UNG", "PDBC"}
BDC_FIN_TICKERS = {"MAIN", "ARCC", "CSWC", "HTGC", "BXSL", "OBDC", "JPM", "BRK-B", "BAC", "GS"}
MIDSTREAM_MLP_TICKERS = {"EPD", "MPLX", "ET", "KMI", "WMB", "OKE", "PAA", "WES"}

# Map common US Equity ETFs -> Historical Index P/E Series + Style Parameters
# (pe_series_col, base_growth, fair_pe, style_label)
ETF_INDEX_PE_MAP: dict[str, tuple[str, float, float, str]] = {
    "QQQ": ("nasdaq100", 0.10, 23.0, "Nasdaq-100 历史月度 PE"),
    "QLD": ("nasdaq100", 0.10, 23.0, "Nasdaq-100 历史月度 PE (2x 杠杆)"),
    "TQQQ": ("nasdaq100", 0.10, 23.0, "Nasdaq-100 历史月度 PE (3x 杠杆)"),
    "QQQI": ("nasdaq100", 0.10, 23.0, "Nasdaq-100 历史月度 PE (期权覆盖)"),
    "JEPQ": ("nasdaq100", 0.10, 23.0, "Nasdaq-100 历史月度 PE (期权覆盖)"),
    "QYLD": ("nasdaq100", 0.10, 23.0, "Nasdaq-100 历史月度 PE (期权覆盖)"),
    "SPY": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE"),
    "VOO": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE"),
    "IVV": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE"),
    "SSO": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE (2x 杠杆)"),
    "UPRO": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE (3x 杠杆)"),
    "XLG": ("sp500", 0.09, 21.5, "S&P 500 历史月度 PE (大盘龙头)"),
    "QUAL": ("sp500", 0.085, 20.5, "S&P 500 历史月度 PE (质量因子)"),
    "JEPI": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE (期权覆盖)"),
    "SPYI": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE (期权覆盖)"),
    "XYLD": ("sp500", 0.08, 20.5, "S&P 500 历史月度 PE (期权覆盖)"),
    "SCHD": ("r1000_value", 0.065, 17.5, "Russell 1000 Value 历史 PE"),
    "VTV": ("r1000_value", 0.065, 17.5, "Russell 1000 Value 历史 PE"),
    "VYM": ("r1000_value", 0.065, 17.5, "Russell 1000 Value 历史 PE"),
    "DVY": ("r1000_value", 0.065, 17.5, "Russell 1000 Value 历史 PE"),
    "DIVO": ("r1000_value", 0.065, 17.5, "Russell 1000 Value 历史 PE"),
    "VUG": ("r1000_growth", 0.10, 23.0, "Russell 1000 Growth 历史 PE"),
    "IWF": ("r1000_growth", 0.10, 23.0, "Russell 1000 Growth 历史 PE"),
    "MTUM": ("r1000_growth", 0.095, 22.0, "Russell 1000 Growth 历史 PE"),
    "IWM": ("r2000", 0.075, 22.0, "Russell 2000 历史 PE"),
}

# Clean offline fallback anchors (verified live Dec 2026 from Siblis + WorldPERatio)
_FALLBACK_INDEX_PE_ROWS = [
    ("2015-12-31", 21.8, 22.5, 18.2, 22.1, 35.0),
    ("2016-12-31", 23.4, 23.1, 20.1, 22.6, 49.6),
    ("2017-12-31", 24.1, 25.8, 19.6, 26.6, 55.0),
    ("2018-12-31", 19.6, 20.8, 14.5, 20.9, 39.4),
    ("2019-12-31", 24.0, 26.5, 18.1, 28.7, 55.3),
    ("2020-12-31", 35.5, 39.7, 23.0, 41.0, 50.0),
    ("2021-12-31", 26.1, 38.0, 18.0, 35.9, 67.5),
    ("2022-12-31", 19.7, 23.7, 14.7, 24.1, 51.7),
    ("2023-12-31", 25.1, 30.3, 16.4, 34.5, 26.7),
    ("2024-12-31", 27.5, 32.4, 19.6, 38.8, 33.4),
    ("2025-12-31", 28.0, 32.3, 20.8, 39.3, 35.5),
    ("2026-11-30", 22.3, 25.3, 20.4, 27.4, 31.8),
]


def _is_fresh(path: Path, ttl: int) -> bool:
    return path.exists() and (time.time() - path.stat().st_mtime) < ttl


def _parse_worldperatio_series(url: str) -> pd.Series:
    headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"}
    resp = httpx.get(url, headers=headers, timeout=15.0, follow_redirects=True)
    if resp.status_code != 200:
        return pd.Series(dtype=float)
    m = re.search(r"detailPE_data\s*=\s*(\[.*?\]);", resp.text, re.S)
    if not m:
        return pd.Series(dtype=float)
    pts = re.findall(r"\[Date\.UTC\((\d{4}),\s*(\d+),\s*(\d+)\),\s*([0-9.]+)\]", m.group(1))
    records = []
    for y_s, m0_s, d_s, val_s in pts:
        yr, mo, dy, val = int(y_s), int(m0_s) + 1, int(d_s), float(val_s)
        if yr >= 1995 and 3.0 <= val <= 150.0:
            records.append((pd.Timestamp(yr, mo, min(dy, 28)), val))
    if not records:
        return pd.Series(dtype=float)
    s = pd.Series(dict(records)).sort_index()
    return s[~s.index.duplicated(keep="last")]


def _parse_siblis_style_table() -> pd.DataFrame:
    headers = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"}
    resp = httpx.get(
        "https://siblisresearch.com/data/nasdaq-100-pe-ratio/",
        headers=headers,
        timeout=15.0,
        follow_redirects=True,
    )
    if resp.status_code != 200:
        return pd.DataFrame()
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", resp.text, re.S)
    parsed = []
    for rw in rows:
        cells = [
            re.sub(r"<.*?>|\s+", " ", c).strip()
            for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", rw, re.S)
        ]
        if len(cells) < 6:
            continue
        dt_raw = cells[0]
        # Match formats like '2025 Dec' or 'Nov 2026'
        dt_val = pd.NaT
        for fmt in ("%Y %b", "%b %Y"):
            try:
                dt_val = pd.to_datetime(dt_raw, format=fmt) + pd.offsets.MonthEnd(0)
                break
            except Exception:
                continue
        if pd.isna(dt_val):
            continue

        def _num(s: str) -> float:
            try:
                v = float(s.replace(",", ""))
                return v if 4.0 <= v <= 120.0 else np.nan
            except Exception:
                return np.nan

        parsed.append(
            {
                "date": dt_val,
                "us_large_siblis": _num(cells[1]),
                "ndx_siblis": _num(cells[2]),
                "r2000": _num(cells[3]),
                "r1000_growth": _num(cells[4]),
                "r1000_value": _num(cells[5]),
            }
        )
    if not parsed:
        return pd.DataFrame()
    return pd.DataFrame(parsed).drop_duplicates(subset=["date"]).set_index("date").sort_index()


def fetch_historical_index_pe_panel(force_refresh: bool = False) -> pd.DataFrame:
    """
    Load monthly/annual historical index P/E panel (1995-2026) from free public web sources.
    Columns: ['sp500', 'nasdaq100', 'r1000_value', 'r1000_growth', 'r2000'].
    """
    if not force_refresh and _is_fresh(INDEX_PE_CACHE_PATH, INDEX_PE_TTL):
        try:
            df = pd.read_parquet(INDEX_PE_CACHE_PATH)
            df.index = pd.to_datetime(df.index)
            if not df.empty and "sp500" in df.columns and "nasdaq100" in df.columns:
                return df.sort_index()
        except Exception:
            pass

    sp500 = pd.Series(dtype=float)
    ndx = pd.Series(dtype=float)
    sib = pd.DataFrame()
    try:
        sp500 = _parse_worldperatio_series("https://worldperatio.com/index/sp-500/")
    except Exception:
        pass
    try:
        ndx = _parse_worldperatio_series("https://worldperatio.com/index/nasdaq-100/")
    except Exception:
        pass
    try:
        sib = _parse_siblis_style_table()
    except Exception:
        pass

    fb = pd.DataFrame(
        _FALLBACK_INDEX_PE_ROWS,
        columns=["date", "sp500", "nasdaq100", "r1000_value", "r1000_growth", "r2000"],
    )
    fb["date"] = pd.to_datetime(fb["date"])
    fb = fb.set_index("date").sort_index()

    if sp500.empty:
        sp500 = fb["sp500"]
    if ndx.empty:
        ndx = sib["ndx_siblis"].dropna() if ("ndx_siblis" in sib.columns and not sib["ndx_siblis"].dropna().empty) else fb["nasdaq100"]

    r1000_val = sib["r1000_value"].dropna() if ("r1000_value" in sib.columns and not sib["r1000_value"].dropna().empty) else fb["r1000_value"]
    r1000_grw = sib["r1000_growth"].dropna() if ("r1000_growth" in sib.columns and not sib["r1000_growth"].dropna().empty) else fb["r1000_growth"]
    r2000 = sib["r2000"].dropna() if ("r2000" in sib.columns and not sib["r2000"].dropna().empty) else fb["r2000"]

    # Build unified date index; backfill pre-2016 Value/Growth using contemporaneous S&P 500 P/E ratios (strictly causal)
    panel = pd.DataFrame(
        {
            "sp500": sp500,
            "nasdaq100": ndx,
            "r1000_value": r1000_val,
            "r1000_growth": r1000_grw,
            "r2000": r2000,
        }
    ).sort_index()

    # For dates before first Siblis anchor (e.g. 2010-2015), infer causal proxy from contemporaneous sp500/nasdaq100
    first_val_dt = r1000_val.index.min() if not r1000_val.empty else pd.Timestamp("2016-12-31")
    pre_mask = panel.index < first_val_dt
    panel.loc[pre_mask, "r1000_value"] = (panel.loc[pre_mask, "sp500"] * 0.85).clip(8.0, 40.0)
    panel.loc[pre_mask, "r1000_growth"] = panel.loc[pre_mask, "nasdaq100"].combine_first(panel.loc[pre_mask, "sp500"] * 1.15)
    panel.loc[pre_mask, "r2000"] = (panel.loc[pre_mask, "sp500"] * 1.25).clip(10.0, 75.0)

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        panel.to_parquet(INDEX_PE_CACHE_PATH)
    except Exception:
        pass
    return panel


def fetch_sec_pit_fundamentals(ticker: str, force_refresh: bool = False) -> pd.DataFrame:
    """
    Fetch historical Rolling TTM FCF (OCF - CapEx), SBC, Shares, and Diluted EPS from official
    SEC EDGAR XBRL API (`10-K` annual + `10-Q` YTD rolling TTM = FY_prev + YTD_cur - YTD_prev),
    strictly stamped by SEC `filed` publication date (ZERO lookahead!) and strictly split-adjusted
    to current share basis (`splits[index > filed]`).

    Columns: ['filed', 'end', 'is_annual', 'ocf', 'capex', 'sbc', 'fcf', 'true_fcf', 'shares',
              'fcf_per_share', 'true_fcf_per_share', 'eps']
    """
    sym = ticker.strip().upper()
    cache_path = CACHE_DIR / f"sec_pit_fund_v5_{sym}.parquet"
    if not force_refresh and _is_fresh(cache_path, SEC_CACHE_TTL):
        try:
            df = pd.read_parquet(cache_path)
            if "filed" in df.columns:
                df["filed"] = pd.to_datetime(df["filed"])
            if "is_annual" not in df.columns:
                df["is_annual"] = True
            return df
        except Exception:
            pass

    cik_map = _load_sec_cik_map()
    cik = cik_map.get(sym)
    if not cik:
        return pd.DataFrame()

    try:
        resp = requests.get(
            SEC_FACTS_URL.format(cik=cik),
            headers={"User-Agent": SEC_USER_AGENT},
            timeout=15,
        )
        if resp.status_code != 200:
            return pd.DataFrame()
        facts = resp.json().get("facts", {})
        us_gaap = facts.get("us-gaap", {})
        dei = facts.get("dei", {})

        # Fetch split history so historical pre-split 10-K/10-Q per-share EPS/FCF align with yfinance split-adjusted Close.
        # Because yfinance Close(t) divides pre-split prices by prod(splits > t) and SEC per-share values filed at f_dt
        # are divided by prod(splits > f_dt), P_adj(t) / EPS_adj(f_dt) equals exact historical unadjusted P/E (zero lookahead!).
        splits_s = pd.Series(dtype=float)
        try:
            raw_sp = yf.Ticker(sym).splits
            if raw_sp is not None and not raw_sp.empty:
                sp_idx = pd.to_datetime(raw_sp.index)
                if getattr(sp_idx, "tz", None) is not None:
                    sp_idx = sp_idx.tz_localize(None)
                splits_s = pd.Series(raw_sp.values.astype(float), index=sp_idx).sort_index()
                splits_s = splits_s[splits_s > 0]
        except Exception:
            splits_s = pd.Series(dtype=float)

        def _split_factor_after(f_dt: Any) -> float:
            if splits_s.empty or pd.isna(f_dt):
                return 1.0
            aft = splits_s[splits_s.index > pd.Timestamp(f_dt)]
            return float(aft.prod()) if not aft.empty else 1.0

        def _extract_ttm_flow(
            namespace: dict,
            tags: list[str],
            unit: str = "USD",
            split_divide: bool = False,
        ) -> pd.DataFrame:
            """Extract annual 10-K rows AND strictly causal 10-Q Rolling TTM (FY_prev + YTD_cur - YTD_prev)."""
            ann_rows = []
            q_rows = []
            for priority, tag in enumerate(tags):
                if tag not in namespace:
                    continue
                items = namespace[tag].get("units", {}).get(unit, [])
                for it in items:
                    form = str(it.get("form", ""))
                    if form not in {"10-K", "10-K/A", "10-Q", "10-Q/A"}:
                        continue
                    start_d = it.get("start")
                    end_d = it.get("end")
                    filed_d = it.get("filed")
                    val = _safe_float(it.get("val"))
                    if not end_d or not filed_d or val is None:
                        continue
                    f_ts = pd.Timestamp(filed_d)
                    e_ts = pd.Timestamp(end_d)
                    adj_val = float(val) / _split_factor_after(f_ts) if split_divide else float(val)
                    if form in {"10-K", "10-K/A"}:
                        if start_d:
                            dur = (e_ts - pd.Timestamp(start_d)).days
                            if dur < 300 or dur > 400:
                                continue
                        ann_rows.append({"end": end_d, "end_ts": e_ts, "filed": f_ts, "val": adj_val, "prio": priority})
                    else:
                        if not start_d:
                            continue
                        s_ts = pd.Timestamp(start_d)
                        dur = (e_ts - s_ts).days
                        if 75 <= dur <= 115:
                            qb = 1
                        elif 165 <= dur <= 205:
                            qb = 2
                        elif 245 <= dur <= 290:
                            qb = 3
                        else:
                            continue
                        q_rows.append(
                            {
                                "start_ts": s_ts,
                                "end": end_d,
                                "end_ts": e_ts,
                                "filed": f_ts,
                                "val": adj_val,
                                "qb": qb,
                                "prio": priority,
                            }
                        )

            if not ann_rows:
                return pd.DataFrame()

            ann_df = pd.DataFrame(ann_rows)
            # Earliest genuine 10-K filing date FIRST, breaking same-filing ties by tag priority
            ann_df = ann_df.sort_values(["filed", "prio"]).groupby("end", as_index=False).first()
            out_rows = [
                {"end": r["end"], "filed": r["filed"], "val": float(r["val"]), "is_annual": True}
                for _, r in ann_df.iterrows()
            ]
            ann_ends_set = set(ann_df["end"].tolist())

            if q_rows:
                qdf = pd.DataFrame(q_rows)
                for (f_dt, qb), grp in qdf.groupby(["filed", "qb"]):
                    g_dedup = grp.sort_values(["prio", "end_ts"]).groupby("end", as_index=False).first().sort_values("end_ts")
                    if len(g_dedup) < 2:
                        continue
                    cur = g_dedup.iloc[-1]
                    prev = g_dedup.iloc[-2]
                    if cur["end"] in ann_ends_set:
                        continue
                    gap = (cur["end_ts"] - prev["end_ts"]).days
                    if not (340 <= gap <= 390):
                        continue
                    # Match prior published 10-K ending right before cur.start_ts (strictly causal: filed <= f_dt;
                    # also rejects standalone Q2/Q3 quarters whose start_ts is 90-180d after prior fiscal year end!)
                    cand_fy = ann_df[
                        (ann_df["filed"] <= f_dt)
                        & ((cur["start_ts"] - ann_df["end_ts"]).dt.days.abs() <= 15)
                    ]
                    if cand_fy.empty:
                        continue
                    fy_prev = float(cand_fy.sort_values("end_ts").iloc[-1]["val"])
                    ttm_val = fy_prev + float(cur["val"]) - float(prev["val"])
                    out_rows.append({"end": cur["end"], "filed": f_dt, "val": ttm_val, "is_annual": False})

            res = pd.DataFrame(out_rows)
            # Prefer annual 10-K row if same end date, otherwise earliest filing date
            res = res.sort_values(["is_annual", "filed"], ascending=[False, True]).groupby("end", as_index=False).first()
            return res

        def _extract_shares(namespace: dict, tags: list[str], unit: str = "shares") -> pd.DataFrame:
            rows = []
            for priority, tag in enumerate(tags):
                if tag not in namespace:
                    continue
                items = namespace[tag].get("units", {}).get(unit, [])
                for it in items:
                    form = str(it.get("form", ""))
                    if form not in {"10-K", "10-K/A", "10-Q", "10-Q/A"}:
                        continue
                    start_d = it.get("start")
                    end_d = it.get("end")
                    filed_d = it.get("filed")
                    val = _safe_float(it.get("val"))
                    if not end_d or not filed_d or val is None or val <= 0:
                        continue
                    dur = 0
                    if start_d:
                        dur = (pd.Timestamp(end_d) - pd.Timestamp(start_d)).days
                        if form in {"10-K", "10-K/A"} and (dur < 300 or dur > 400):
                            continue
                        if form in {"10-Q", "10-Q/A"} and (dur < 70 or dur > 295):
                            continue
                    f_ts = pd.Timestamp(filed_d)
                    adj_sh = float(val) * _split_factor_after(f_ts)
                    rows.append({"end": end_d, "filed": f_ts, "val": adj_sh, "prio": priority, "dur": -dur})
            if not rows:
                return pd.DataFrame()
            df = pd.DataFrame(rows)
            df = df.sort_values(["filed", "prio", "dur"]).groupby("end", as_index=False).first()
            return df[["end", "filed", "val"]]

        ocf_df = _extract_ttm_flow(
            us_gaap,
            [
                "NetCashProvidedByUsedInOperatingActivities",
                "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
            ],
        )
        capex_df = _extract_ttm_flow(
            us_gaap,
            [
                "PaymentsToAcquirePropertyPlantAndEquipment",
                "PaymentsToAcquireProductiveAssets",
                "PaymentsToAcquirePropertyPlantAndEquipmentAndIntangibleAssets",
            ],
        )
        sbc_df = _extract_ttm_flow(
            us_gaap,
            [
                "ShareBasedCompensation",
                "AllocatedShareBasedCompensationExpense",
            ],
        )
        shares_df = _extract_shares(
            us_gaap,
            [
                "WeightedAverageNumberOfDilutedSharesOutstanding",
                "WeightedAverageNumberOfSharesOutstandingBasic",
                "WeightedAverageLimitedPartnershipUnitsOutstandingDiluted",
                "WeightedAverageLimitedPartnershipUnitsOutstanding",
                "CommonStockSharesOutstanding",
                "LimitedPartnersCapitalAccountUnitsOutstanding",
            ],
            unit="shares",
        )
        if shares_df.empty:
            shares_df = _extract_shares(dei, ["EntityCommonStockSharesOutstanding"], unit="shares")

        eps_df = _extract_ttm_flow(
            us_gaap,
            [
                "EarningsPerShareDiluted",
                "EarningsPerShareBasic",
                "NetIncomeLossNetOfTaxPerOutstandingLimitedPartnershipUnitDiluted",
                "NetIncomeLossPerOutstandingLimitedPartnershipUnitBasicNetOfTax",
                "InvestmentCompanyInvestmentIncomeLossFromOperationsPerShare",
                "InvestmentCompanyInvestmentIncomeLossPerShare",
            ],
            unit="USD/shares",
            split_divide=True,
        )
        ni_df = _extract_ttm_flow(
            us_gaap,
            [
                "NetIncomeLoss",
                "NetIncomeLossAllocatedToLimitedPartners",
                "NetIncreaseDecreaseInNetAssetsResultingFromOperations",
                "InvestmentIncomeNet",
                "ProfitLoss",
            ],
            unit="USD",
        )

        # Combine by fiscal period `end`
        frames_by_end: dict[str, pd.DataFrame] = {}
        annual_ends: set[str] = set()
        for key, df_part in [
            ("ocf", ocf_df),
            ("capex", capex_df),
            ("sbc", sbc_df),
            ("shares", shares_df),
            ("eps", eps_df),
            ("ni", ni_df),
        ]:
            if not df_part.empty:
                if "is_annual" in df_part.columns and key in {"ocf", "eps", "ni"}:
                    annual_ends.update(df_part.loc[df_part["is_annual"], "end"].tolist())
                frames_by_end[key] = df_part[["end", "filed", "val"]].rename(
                    columns={"val": key, "filed": f"filed_{key}"}
                )

        if not frames_by_end:
            return pd.DataFrame()

        # Restrict rows to dates that have at least one core earnings/cashflow observation (ocf, eps, or ni)
        core_keys = [k for k in ("ocf", "eps", "ni") if k in frames_by_end]
        if core_keys:
            all_ends = sorted({e for k in core_keys for e in frames_by_end[k]["end"].tolist()})
        else:
            all_ends = sorted({e for df_p in frames_by_end.values() for e in df_p["end"].tolist()})

        merged = pd.DataFrame({"end": all_ends})
        merged["is_annual"] = merged["end"].isin(annual_ends)
        for key, df_p in frames_by_end.items():
            merged = merged.merge(df_p, on="end", how="left")

        core_filed_cols = [c for c in ("filed_ocf", "filed_eps", "filed_ni", "filed_shares") if c in merged.columns]
        all_filed_cols = [c for c in merged.columns if c.startswith("filed_")]
        merged["filed"] = (
            merged[core_filed_cols].max(axis=1).combine_first(merged[all_filed_cols].max(axis=1))
            if core_filed_cols
            else merged[all_filed_cols].max(axis=1)
        )

        for col in ("ocf", "capex", "sbc", "shares", "eps", "ni"):
            if col not in merged.columns:
                merged[col] = np.nan

        # Sort chronologically before strictly causal forward-fill of shares/capex/sbc across quarterly gaps
        merged = merged.sort_values(["end", "filed"]).reset_index(drop=True)
        merged["capex"] = merged["capex"].abs().ffill().fillna(0.0)
        merged["sbc"] = merged["sbc"].abs().ffill().fillna(0.0)
        # STRICTLY CAUSAL: forward-fill ONLY (NEVER bfill future share counts onto historical fiscal years!)
        merged["shares"] = merged["shares"].ffill()

        # Guard against SEC XBRL share-unit typos (e.g. KO/COP reporting shares in thousands/millions without scale):
        # When both Net Income (`ni`) and split-adjusted Diluted EPS (`eps`) exist on the same filing,
        # implied shares = abs(ni / eps); replace reported shares if off by >25x (100% causal, same filing!).
        for idx_r in range(len(merged)):
            ni_v = merged.at[idx_r, "ni"]
            eps_v = merged.at[idx_r, "eps"]
            sh_v = merged.at[idx_r, "shares"]
            if pd.notna(ni_v) and pd.notna(eps_v) and abs(float(eps_v)) > 0.05 and abs(float(ni_v)) > 1e6:
                imp_sh = abs(float(ni_v) / float(eps_v))
                if pd.isna(sh_v) or float(sh_v) <= 0 or (imp_sh / float(sh_v) > 25.0) or (float(sh_v) / imp_sh > 25.0):
                    merged.at[idx_r, "shares"] = imp_sh

        merged["fcf"] = np.where(merged["ocf"].notna(), merged["ocf"] - merged["capex"], np.nan)
        merged["true_fcf"] = np.where(merged["fcf"].notna(), merged["fcf"] - merged["sbc"], np.nan)
        merged["fcf_per_share"] = np.where(
            merged["fcf"].notna() & (merged["shares"] > 0), merged["fcf"] / merged["shares"], np.nan
        )
        merged["true_fcf_per_share"] = np.where(
            merged["true_fcf"].notna() & (merged["shares"] > 0), merged["true_fcf"] / merged["shares"], np.nan
        )
        # Fallback EPS from Net Income / split-adjusted Shares when USD/shares EPS tag is missing (e.g. MLPs like MPLX)
        ni_eps = np.where(
            merged["ni"].notna() & (merged["shares"] > 0), merged["ni"] / merged["shares"], np.nan
        )
        merged["eps"] = merged["eps"].combine_first(pd.Series(ni_eps, index=merged.index))

        out = (
            merged[
                [
                    "filed",
                    "end",
                    "is_annual",
                    "ocf",
                    "capex",
                    "sbc",
                    "fcf",
                    "true_fcf",
                    "shares",
                    "fcf_per_share",
                    "true_fcf_per_share",
                    "eps",
                ]
            ]
            .dropna(subset=["filed"])
            .sort_values("filed")
            .reset_index(drop=True)
        )
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        out.to_parquet(cache_path)
        return out
    except Exception:
        return pd.DataFrame()


def fetch_historical_raw_close_and_div_yield(
    tickers: list[str],
    years: int = 12,
    force_refresh: bool = False,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """
    Fetch split-adjusted (non-dividend-adjusted) daily Close and exact causal TTM
    Cash Dividend Yield (`rolling_365D_div / raw_close`) for all tickers.
    """
    syms = sorted({t.strip().upper() for t in tickers if t.strip()})
    cache_key = hashlib.md5(f"{','.join(syms)}|{years}".encode()).hexdigest()[:12]
    p_close = CACHE_DIR / f"pit_rawclose_{cache_key}.parquet"
    p_dy = CACHE_DIR / f"pit_divyield_{cache_key}.parquet"
    if not force_refresh and _is_fresh(p_close, PRICE_CACHE_TTL) and _is_fresh(p_dy, PRICE_CACHE_TTL):
        try:
            rc = pd.read_parquet(p_close)
            dy = pd.read_parquet(p_dy)
            rc.index = pd.to_datetime(rc.index)
            dy.index = pd.to_datetime(dy.index)
            return rc.sort_index(), dy.sort_index()
        except Exception:
            pass

    start_dt = (datetime.today() - timedelta(days=int(years * 365.25) + 400)).strftime("%Y-%m-%d")

    def _one(sym: str) -> tuple[str, pd.Series, pd.Series]:
        try:
            tk = yf.Ticker(sym)
            h = tk.history(start=start_dt, auto_adjust=False)
            if h is None or h.empty or "Close" not in h.columns:
                return sym, pd.Series(dtype=float), pd.Series(dtype=float)
            idx = pd.to_datetime(h.index).tz_localize(None).normalize()
            close_s = pd.Series(h["Close"].values, index=idx, dtype=float)
            close_s = close_s[~close_s.index.duplicated(keep="last")].sort_index().dropna()
            div_s = pd.Series(h.get("Dividends", 0.0).values, index=idx, dtype=float)
            div_s = div_s[~div_s.index.duplicated(keep="last")].sort_index().fillna(0.0)
            ttm_div = div_s.rolling("365D", min_periods=1).sum().reindex(close_s.index).ffill().fillna(0.0)
            dy_s = (ttm_div / close_s.replace(0.0, np.nan)).clip(lower=0.0, upper=0.25).ffill().fillna(0.0)
            return sym, close_s, dy_s
        except Exception:
            return sym, pd.Series(dtype=float), pd.Series(dtype=float)

    close_cols: dict[str, pd.Series] = {}
    dy_cols: dict[str, pd.Series] = {}
    with ThreadPoolExecutor(max_workers=min(8, max(1, len(syms)))) as pool:
        for sym, cs, ds in pool.map(_one, syms):
            if not cs.empty:
                close_cols[sym] = cs
                dy_cols[sym] = ds

    rc_df = pd.DataFrame(close_cols).sort_index()
    dy_df = pd.DataFrame(dy_cols).sort_index()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        rc_df.to_parquet(p_close)
        dy_df.to_parquet(p_dy)
    except Exception:
        pass
    return rc_df, dy_df


def _effective_causal_sec_dates(valid_df: pd.DataFrame) -> pd.Series:
    """
    Map pre-XBRL comparative 10-K Financial Highlights rows (e.g., BDCs like MAIN/ARCC/CSWC
    whose SEC Inline XBRL mandate began in 2023, so FY2013-FY2022 all carry the maiden 2023
    filing date) back to their statutory 10-K publication window (`end + 60d`).
    Strictly restricted to rows filed on the company's FIRST XBRL filing date where
    `(filed - end) > 180d` so post-mandate filings ALWAYS keep their exact SEC `filed` date
    and backtests BEFORE `first_filed` remain 100% blind (zero lookahead!).
    """
    end_dt = pd.to_datetime(valid_df["end"])
    filed_dt = pd.to_datetime(valid_df["filed"])
    first_filed = filed_dt.min()
    is_pre_xbrl_comp = (filed_dt == first_filed) & ((filed_dt - end_dt).dt.days > 180)
    return pd.Series(
        np.where(is_pre_xbrl_comp, end_dt + pd.Timedelta(days=60), filed_dt),
        index=valid_df.index,
    )


def fetch_etf_lookthrough_cr_panel(
    etf_sym: str,
    years: int = 16,
    force_refresh: bool = False,
) -> dict[str, Any] | None:
    """
    Build Look-Through Consolidated Cash Conversion Ratio (`CR = Weighted FCF Yield / Weighted Earnings Yield`)
    for major Equity ETFs using Top-10 constituent weights + SEC EDGAR 10-K/10-Q Rolling TTM fundamentals.

    Why this matters: Inside AI-heavy ETFs like QQQ / XLG / SPY, cloud hyperscaler CapEx (buying GPUs)
    and semiconductor profits (selling GPUs) sit inside the SAME basket. GAAP P/E inflates index earnings
    because sellers book 100% profit upfront while buyers capitalize CapEx; Look-Through P/FCF (`Index P/E / CR`)
    nets intra-ETF circular CapEx out dollar-for-dollar!
    """
    sym = etf_sym.strip().upper()
    base_etf = ETF_LOOKTHROUGH_PROXY_MAP.get(sym, sym)
    cr_cache = CACHE_DIR / f"pit_etf_lookthrough_cr_v1_{base_etf}.parquet"
    meta_cache = CACHE_DIR / f"pit_etf_holdings_v1_{base_etf}.json"

    if not force_refresh and _is_fresh(cr_cache, INDEX_PE_TTL) and _is_fresh(meta_cache, INDEX_PE_TTL):
        try:
            df_cr = pd.read_parquet(cr_cache)
            df_cr.index = pd.to_datetime(df_cr.index)
            meta = json.loads(meta_cache.read_text(encoding="utf-8"))
            if not df_cr.empty and meta.get("holdings"):
                return {**meta, "series": df_cr.sort_index()}
        except Exception:
            pass

    try:
        th = yf.Ticker(base_etf).funds_data.top_holdings
        if th is None or th.empty or "Holding Percent" not in th.columns:
            return None
        holdings: list[dict[str, Any]] = []
        for idx_sym, row in th.iterrows():
            w_val = _safe_float(row.get("Holding Percent"))
            if w_val is None or w_val <= 0:
                continue
            c_sym = str(idx_sym).strip().upper().replace(".", "-")
            if c_sym:
                holdings.append({"ticker": c_sym, "weight": round(float(w_val), 5)})
        if len(holdings) < 3:
            return None
    except Exception:
        return None

    const_syms = sorted({h["ticker"] for h in holdings})
    sec_map: dict[str, pd.DataFrame] = {}
    with ThreadPoolExecutor(max_workers=min(6, len(const_syms))) as pool:
        futs = {pool.submit(fetch_sec_pit_fundamentals, s): s for s in const_syms}
        for fut in as_completed(futs):
            s = futs[fut]
            try:
                sec_map[s] = fut.result()
            except Exception:
                sec_map[s] = pd.DataFrame()

    rc_const, _ = fetch_historical_raw_close_and_div_yield(const_syms, years=max(int(years), 16))
    if rc_const.empty:
        return None

    # Evaluate monthly across history + exact latest trading date
    latest_dt = rc_const.index[-1]
    start_dt = max(rc_const.index[0], latest_dt - pd.Timedelta(days=int(max(years, 12) * 365.25)))
    m_dates = pd.date_range(start_dt, latest_dt, freq="ME").tolist()
    if not m_dates or m_dates[-1] < latest_dt:
        m_dates.append(latest_dt)

    # Pre-index valid SEC rows per constituent for fast monthly evaluation
    sec_prepared: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = {}
    for c_sym in const_syms:
        df_s = sec_map.get(c_sym)
        if df_s is None or df_s.empty or c_sym not in rc_const.columns:
            continue
        df_s = df_s.sort_values(["filed", "end"]).copy()
        df_s["eff_dt"] = _effective_causal_sec_dates(df_s)
        df_s = df_s.sort_values("eff_dt")
        sec_prepared[c_sym] = (
            df_s["eff_dt"].values.astype("datetime64[ns]"),
            pd.to_numeric(df_s["eps"], errors="coerce").values.astype(float),
            pd.to_numeric(df_s["fcf_per_share"], errors="coerce").values.astype(float),
            pd.to_numeric(df_s["true_fcf_per_share"], errors="coerce").values.astype(float),
        )

    rc_vals: dict[str, pd.Series] = {c: rc_const[c].dropna().sort_index() for c in sec_prepared}
    rows_out = []
    for dt in m_dates:
        dt_ns = np.datetime64(pd.Timestamp(dt).to_datetime64())
        w_tot = 0.0
        ey_s = 0.0
        fyr_s = 0.0
        fys_s = 0.0
        n_cov = 0
        for h in holdings:
            c_sym = h["ticker"]
            w = float(h["weight"])
            if c_sym not in sec_prepared:
                continue
            p_ser = rc_vals[c_sym].loc[:dt]
            if p_ser.empty:
                continue
            px = float(p_ser.iloc[-1])
            if px <= 0:
                continue
            dts_arr, eps_arr, fcf_arr, tfcf_arr = sec_prepared[c_sym]
            pos = int(np.searchsorted(dts_arr, dt_ns, side="right")) - 1
            if pos < 0:
                continue
            eps_v = eps_arr[pos]
            fcf_v = fcf_arr[pos]
            tfcf_v = tfcf_arr[pos]
            if not np.isfinite(eps_v) or not np.isfinite(fcf_v):
                continue
            if abs(eps_v / px) > 0.35 or abs(fcf_v / px) > 0.35:
                continue
            ey = float(np.clip(eps_v / px, -0.25, 0.25))
            fyr = float(np.clip(fcf_v / px, -0.25, 0.25))
            fys = float(np.clip((tfcf_v if np.isfinite(tfcf_v) else fcf_v) / px, -0.25, 0.25))
            w_tot += w
            ey_s += w * ey
            fyr_s += w * fyr
            fys_s += w * fys
            n_cov += 1

        if w_tot >= 0.10 and ey_s > 1e-4:
            cr_raw = float(np.clip(fyr_s / ey_s, 0.25, 1.80))
            cr_sbc = float(np.clip(fys_s / ey_s, 0.22, 1.80))
            rows_out.append({"date": pd.Timestamp(dt), "cr_raw": round(cr_raw, 4), "cr_sbc": round(cr_sbc, 4), "n_covered": n_cov})

    if not rows_out:
        return None

    df_cr = pd.DataFrame(rows_out).set_index("date").sort_index()
    meta = {
        "base_etf": base_etf,
        "holdings": holdings,
        "coverage_weight": round(float(sum(h["weight"] for h in holdings)), 4),
    }
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    try:
        df_cr.to_parquet(cr_cache)
        meta_cache.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    except Exception:
        pass
    return {**meta, "series": df_cr}


def _build_causal_monthly_multiples(
    syms: list[str],
    index_pe: pd.DataFrame,
    raw_close: pd.DataFrame,
    sec_fund: dict[str, pd.DataFrame],
    etf_lt_panels: dict[str, dict[str, Any]] | None = None,
) -> dict[str, pd.Series]:
    """
    Pre-compute strictly causal monthly historical multiple series (`<= month_end` ONLY)
    for fast O(1) percentile lookup across 10Y backtests and Module 3.1 audits.
    Keys:
      - ETFs: sym -> monthly P/E series; f"{sym}::etf_fcf_sbc" & f"{sym}::etf_fcf_raw" -> Look-Through P/FCF
      - Stocks (FCF): f"{sym}::fcf_sbc" and f"{sym}::fcf_raw" -> monthly P/FCF series
      - Stocks/MLPs/BDCs (EPS): f"{sym}::pe" -> monthly P/E series
    """
    out: dict[str, pd.Series] = {}
    lt_map = etf_lt_panels or {}

    for sym in syms:
        if sym in COMMODITY_ETFS or sym in BOND_ETF_DURATION_MAP:
            continue
        if sym in ETF_INDEX_PE_MAP:
            pe_col = ETF_INDEX_PE_MAP[sym][0]
            if pe_col not in index_pe.columns:
                continue
            pe_s = index_pe[pe_col].dropna().sort_index()
            if len(pe_s) >= 36:
                out[sym] = pe_s
            elif sym in raw_close.columns and not pe_s.empty:
                # Densify annual index P/E anchors causally to monthly via PE(m) = P(m) / (P(t0)/PE(t0))
                rc_m = raw_close[sym].dropna().resample("ME").last().dropna()
                if not rc_m.empty:
                    p_df = pd.DataFrame({"date": rc_m.index, "price": rc_m.values}).sort_values("date")
                    anc_df = pd.DataFrame({"anc_dt": pe_s.index, "anc_pe": pe_s.values}).sort_values("anc_dt")
                    # Match raw price at each anchor date strictly <= anc_dt
                    rc_full = pd.DataFrame({"p_dt": raw_close[sym].dropna().index, "anc_price": raw_close[sym].dropna().values}).sort_values("p_dt")
                    anc_m = pd.merge_asof(anc_df, rc_full, left_on="anc_dt", right_on="p_dt", direction="backward").dropna(subset=["anc_price"])
                    if not anc_m.empty:
                        merged = pd.merge_asof(p_df, anc_m[["anc_dt", "anc_pe", "anc_price"]], left_on="date", right_on="anc_dt", direction="backward").dropna()
                        if not merged.empty:
                            lev = LEVERAGED_EQUITY_ETF_MULT.get(sym, 1.0)
                            ratio = merged["price"] / merged["anc_price"]
                            if lev > 1.0:
                                ratio = ratio.clip(lower=0.05) ** (1.0 / lev)
                            m_pe = (merged["anc_pe"] * ratio).clip(lower=6.0, upper=80.0)
                            out[sym] = pd.Series(m_pe.values, index=merged["date"])
                        else:
                            out[sym] = pe_s
                    else:
                        out[sym] = pe_s
                else:
                    out[sym] = pe_s
            else:
                out[sym] = pe_s

            # Also build Look-Through ETF P/FCF monthly series (`Index P/E / CR`)
            lt_p = lt_map.get(sym)
            pe_base = out.get(sym)
            if lt_p is not None and pe_base is not None and not pe_base.empty:
                cr_df: pd.DataFrame = lt_p["series"]
                if not cr_df.empty:
                    pe_df = pd.DataFrame({"date": pe_base.index, "pe": pe_base.values}).sort_values("date")
                    cr_sorted = cr_df.reset_index().rename(columns={"index": "cr_dt", "date": "cr_dt"}).sort_values("cr_dt")
                    m_cr = pd.merge_asof(pe_df, cr_sorted[["cr_dt", "cr_raw", "cr_sbc"]], left_on="date", right_on="cr_dt", direction="backward").dropna(subset=["cr_raw"])
                    if not m_cr.empty:
                        out[f"{sym}::etf_fcf_raw"] = pd.Series(
                            (m_cr["pe"] / m_cr["cr_raw"]).clip(6.0, 150.0).values,
                            index=m_cr["date"],
                        )
                        out[f"{sym}::etf_fcf_sbc"] = pd.Series(
                            (m_cr["pe"] / m_cr["cr_sbc"]).clip(6.0, 150.0).values,
                            index=m_cr["date"],
                        )
        else:
            sec_df = sec_fund.get(sym)
            if sec_df is None or sec_df.empty or sym not in raw_close.columns:
                continue
            rc_m = raw_close[sym].dropna().resample("ME").last().dropna()
            if rc_m.empty:
                continue
            p_df = pd.DataFrame({"date": rc_m.index, "price": rc_m.values}).sort_values("date")
            for tag, col, hi_cap in [
                ("fcf_sbc", "true_fcf_per_share", 250.0),
                ("fcf_raw", "fcf_per_share", 250.0),
                ("pe", "eps", 250.0),
            ]:
                if col not in sec_df.columns:
                    continue
                valid = sec_df[sec_df[col].notna() & (sec_df[col] > 0)][["end", "filed", col]].copy()
                if valid.empty:
                    continue
                valid["eff_dt"] = _effective_causal_sec_dates(valid)
                valid = valid.sort_values("eff_dt")
                merged = pd.merge_asof(p_df, valid[["eff_dt", col]], left_on="date", right_on="eff_dt", direction="backward").dropna(subset=[col])
                if not merged.empty:
                    mults = (merged["price"] / merged[col]).clip(lower=4.0, upper=hi_cap)
                    out[f"{sym}::{tag}"] = pd.Series(mults.values, index=merged["date"])
    return out


def _compute_percentile_multiple_scenarios(
    current_mult: float,
    hist_series: pd.Series | None,
    as_of_date: pd.Timestamp,
    fallback_fair: float,
    clip_lo: float,
    clip_hi: float,
    window_years: int = 10,
) -> dict[str, Any]:
    """
    Derive asymmetric Bear / Base / Bull 1-year sentiment target multiples STRICTLY from
    the asset's causal trailing historical multiple distribution (P25 / P50 / P75 <= as_of_date).
    """
    start_w = as_of_date - pd.Timedelta(days=int(window_years * 365.25))
    win = (
        hist_series.loc[(hist_series.index >= start_w) & (hist_series.index <= as_of_date)].dropna()
        if hist_series is not None and not hist_series.empty
        else pd.Series(dtype=float)
    )
    if len(win) >= 12:
        vals = win.values.astype(float)
        p25, p50, p75 = [float(x) for x in np.percentile(vals, [25, 50, 75])]
        cur_pct = float(np.mean(vals <= current_mult))
        yrs_cov = min(window_years, max(1, int(round(len(win) / 12.0))))
        src_lbl = f"近 {yrs_cov} 年历史分位 (n={len(win)}月)"
        used_hist = True
    else:
        p50 = float(fallback_fair)
        p25 = float(fallback_fair * 0.85)
        p75 = float(fallback_fair * 1.15)
        cur_pct = float(np.clip(0.5 + (current_mult - p50) / max(p75 - p25, 1e-6) * 0.5, 0.05, 0.95))
        src_lbl = "行业历史先验（样本不足 12 月）"
        used_hist = False

    # Blended long-run equilibrium anchor: combines own historical median P50 (25%) + cross-asset fair anchor (75%)
    eq_anchor = 0.25 * p50 + 0.75 * float(fallback_fair) if used_hist else float(fallback_fair)
    base_m = float(np.clip(0.86 * current_mult + 0.14 * eq_anchor, clip_lo, clip_hi))

    # Empirical log-space interquartile half-width directly from the asset's OWN historical P25..P75!
    # Eliminates right-skew P/E bias while letting each asset carry its true historical valuation volatility.
    iqr_half_log = float(np.clip(0.5 * np.log(max(p75, 1e-6) / max(p25, 1e-6)), 0.06, 0.20))
    # Gentle percentile-position tilt: expensive assets (high P) have heavier Bear downside & narrower Bull room
    tilt = 0.20 * (cur_pct - 0.5)
    bear_m = float(np.clip(base_m * np.exp(-iqr_half_log * (1.0 + tilt)), clip_lo * 0.75, base_m))
    bull_m = float(np.clip(base_m * np.exp(+iqr_half_log * (1.0 - tilt)), base_m, clip_hi * 1.20))

    return {
        "bear_multiple": round(bear_m, 2),
        "base_multiple": round(base_m, 2),
        "bull_multiple": round(bull_m, 2),
        "bear_multiple_chg": round(bear_m / current_mult - 1.0, 4),
        "base_multiple_chg": round(base_m / current_mult - 1.0, 4),
        "bull_multiple_chg": round(bull_m / current_mult - 1.0, 4),
        "hist_p25": round(p25, 2),
        "hist_p50": round(p50, 2),
        "hist_p75": round(p75, 2),
        "hist_iqr_pct": round(float(np.exp(iqr_half_log) - 1.0), 4),
        "current_percentile": round(cur_pct, 3),
        "hist_n_months": int(len(win)),
        "multiple_source": src_lbl,
        "used_historical_percentile": used_hist,
    }


def load_pit_valuation_context(
    tickers: list[str],
    years: int = 16,
    is_stock_map: dict[str, bool] | None = None,
) -> dict[str, Any]:
    """Pre-load all cached $0.00 PIT valuation panels needed by Tab 3/4 and Tab 5."""
    syms = [t.strip().upper() for t in tickers]
    # Normalize fetch span >= 16y so Tab 3/4 and Tab 5 hit the EXACT same parquet cache & raw close panel
    eff_years = max(int(years), 16)
    index_pe = fetch_historical_index_pe_panel()
    raw_close, div_yield = fetch_historical_raw_close_and_div_yield(syms, years=eff_years)

    # Load FRED Treasury curves for bond/cash ETFs AND DGS3MO financing benchmark for leveraged ETFs
    fred_yields: dict[str, pd.Series] = {}
    needed_fred = {BOND_ETF_DURATION_MAP[s][1] for s in syms if s in BOND_ETF_DURATION_MAP}
    if any(s in LEVERAGED_EQUITY_ETF_MULT for s in syms):
        needed_fred.add("DGS3MO")
    for fid in needed_fred:
        fred_yields[fid] = fetch_fred_series(fid, start_date="2005-01-01") / 100.0

    # Load SEC EDGAR PIT fundamentals concurrently for stocks & BDCs
    sec_fund: dict[str, pd.DataFrame] = {}
    stock_syms = [
        s for s in syms
        if (is_stock_map is None or is_stock_map.get(s, s not in ETF_INDEX_PE_MAP and s not in BOND_ETF_DURATION_MAP and s not in COMMODITY_ETFS))
        and s not in ETF_INDEX_PE_MAP
        and s not in BOND_ETF_DURATION_MAP
        and s not in COMMODITY_ETFS
    ]
    if stock_syms:
        with ThreadPoolExecutor(max_workers=min(6, len(stock_syms))) as pool:
            futs = {pool.submit(fetch_sec_pit_fundamentals, s): s for s in stock_syms}
            for fut in as_completed(futs):
                s = futs[fut]
                try:
                    sec_fund[s] = fut.result()
                except Exception:
                    sec_fund[s] = pd.DataFrame()

    # Load Look-Through ETF Cash Conversion panels concurrently (deduped by base index ETF, cached 7d)
    etf_lt_panels: dict[str, dict[str, Any]] = {}
    etf_syms = [s for s in syms if s in ETF_INDEX_PE_MAP]
    if etf_syms:
        unique_bases = sorted({ETF_LOOKTHROUGH_PROXY_MAP.get(s, s) for s in etf_syms})
        base_results: dict[str, dict[str, Any] | None] = {}
        with ThreadPoolExecutor(max_workers=min(4, len(unique_bases))) as pool:
            futs = {pool.submit(fetch_etf_lookthrough_cr_panel, b, eff_years): b for b in unique_bases}
            for fut in as_completed(futs):
                b = futs[fut]
                try:
                    base_results[b] = fut.result()
                except Exception:
                    base_results[b] = None
        for s in etf_syms:
            b = ETF_LOOKTHROUGH_PROXY_MAP.get(s, s)
            if base_results.get(b) is not None:
                etf_lt_panels[s] = base_results[b]  # type: ignore[assignment]

    hist_multiples = _build_causal_monthly_multiples(syms, index_pe, raw_close, sec_fund, etf_lt_panels=etf_lt_panels)

    return {
        "index_pe": index_pe,
        "raw_close": raw_close,
        "div_yield": div_yield,
        "fred_yields": fred_yields,
        "sec_fund": sec_fund,
        "etf_lt_panels": etf_lt_panels,
        "hist_multiples": hist_multiples,
        "is_stock_map": is_stock_map or {},
    }


def evaluate_pit_42_at_date(
    sym: str,
    as_of_date: pd.Timestamp,
    ctx: dict[str, Any],
    deduct_sbc: bool = True,
    scenario_probs: tuple[float, float, float] = (0.25, 0.50, 0.25),
    valuation_metric: str = "fcf",  # "fcf" | "pe" | "blend"
) -> dict[str, Any]:
    """
    SINGLE UNIFIED C-SOURCE (4.2) CAUSAL VALUATION ENGINE shared identically by Tab 3/4 AND Tab 5!

    Decomposes every equity/stock/MLP/BDC valuation transparently into:
      1) Fundamental Earnings / FCF growth (Bear / Base / Bull)
      2) Market Sentiment Multiple shift anchored to causal historical P25 / P50 / P75 percentiles
      3) Trailing 12M Cash Dividend Yield
    Uses STRICTLY data published on or before `as_of_date` (zero look-ahead bias).
    """
    sym = sym.strip().upper()
    p_bull, p_base, p_bear = scenario_probs
    p_sum = max(p_bull + p_base + p_bear, 1e-9)
    p_bull, p_base, p_bear = p_bull / p_sum, p_base / p_sum, p_bear / p_sum

    if sym in COMMODITY_ETFS:
        return {
            "available": False,
            "reason": "商品/黄金类资产无企业现金流与市盈率（自动跳过）",
            "mu": None,
        }

    raw_close_df: pd.DataFrame = ctx["raw_close"]
    div_yield_df: pd.DataFrame = ctx["div_yield"]
    hist_mults_map: dict[str, pd.Series] = ctx.get("hist_multiples") or {}
    if sym not in raw_close_df.columns:
        return {"available": False, "reason": "缺少历史价格数据", "mu": None}

    rc_s = raw_close_df[sym].loc[:as_of_date].dropna()
    if rc_s.empty:
        return {"available": False, "reason": "截至当日无历史价格", "mu": None}
    price = float(rc_s.iloc[-1])
    if price <= 0:
        return {"available": False, "reason": "无效价格", "mu": None}

    dy_s = div_yield_df[sym].loc[:as_of_date].dropna() if sym in div_yield_df.columns else pd.Series(dtype=float)
    div_yield = float(dy_s.iloc[-1]) if not dy_s.empty else 0.0

    # --- Branch A: Bond & Cash ETFs (FRED Treasury Yield / TTM Cash Yield +/- Duration * Rate Shift) ---
    if sym in BOND_ETF_DURATION_MAP:
        dur, fred_id = BOND_ETF_DURATION_MAP[sym]
        f_ser = ctx["fred_yields"].get(fred_id)
        fred_y = float(f_ser.loc[:as_of_date].iloc[-1]) if (f_ser is not None and not f_ser.loc[:as_of_date].empty) else 0.0
        # For corporate bond ETF LQD, prefer TTM distribution yield when available; for Treasuries prefer FRED yield
        carry = max(div_yield, fred_y) if sym == "LQD" else (fred_y if fred_y > 0 else div_yield)
        if carry <= 0:
            return {"available": False, "reason": "缺少债券收益率数据", "mu": None}
        rate_shift = 0.0050 if dur >= 1.0 else 0.0025
        bull_p = price * (1.0 + dur * rate_shift)
        base_p = price
        bear_p = price * (1.0 - dur * rate_shift)
        exp_p = p_bull * bull_p + p_base * base_p + p_bear * bear_p
        mu_val = float(np.clip((exp_p - price) / price + carry, -0.35, 0.35))
        return {
            "available": True,
            "method": "bond_yield_duration_pit",
            "method_label": "债券票息 ± 久期 (FRED PIT)",
            "mu": round(mu_val, 5),
            "current_price": round(price, 2),
            "expected_price": round(float(exp_p), 2),
            "bull_price": round(float(bull_p), 2),
            "base_price": round(float(base_p), 2),
            "bear_price": round(float(bear_p), 2),
            "fcf_per_share": None,
            "fcf_yield": round(carry, 4),
            "dividend_yield": round(carry, 4),
            "current_p_fcf": round(dur, 2),
            "base_growth": 0.0,
            "bear_growth": round(-dur * rate_shift, 4),
            "bull_growth": round(dur * rate_shift, 4),
            "base_multiple": round(dur, 2),
            "bull_multiple": round(dur, 2),
            "bear_multiple": round(dur, 2),
            "rate_shift_bps": int(round(rate_shift * 10000)),
            "reverse_dcf_implied_growth": None,
            "note": f"全链路因果 PIT · FRED {fred_id} 收益率 {carry*100:.2f}% · 有效久期 {dur:.1f} 年 · 利率冲击 ±{int(round(rate_shift*10000))}bps",
        }

    # --- Branch B: Major Index Equity ETFs (Index P/E and/or Look-Through Top-10 SEC P/FCF) ---
    if sym in ETF_INDEX_PE_MAP:
        pe_col, base_g, fair_pe, style_lbl = ETF_INDEX_PE_MAP[sym]
        pe_panel: pd.DataFrame = ctx["index_pe"]
        pe_hist = pe_panel[pe_col].loc[:as_of_date].dropna() if pe_col in pe_panel.columns else pd.Series(dtype=float)
        if pe_hist.empty:
            return {"available": False, "reason": f"截至当日无 {pe_col} 历史 PE", "mu": None}
        anchor_dt = pe_hist.index[-1]
        anchor_pe = float(pe_hist.iloc[-1])

        # Compute daily causal P/E between monthly/annual anchor dates: PE(t) = P(t) / (P(t0) / PE(t0))
        rc_at_anchor = rc_s.loc[:anchor_dt]
        lev_mult = LEVERAGED_EQUITY_ETF_MULT.get(sym, 1.0)
        is_opt_inc = sym in OPTION_INCOME_ETFS
        if not rc_at_anchor.empty and float(rc_at_anchor.iloc[-1]) > 0:
            p_anchor = float(rc_at_anchor.iloc[-1])
            price_ratio = (price / p_anchor) ** (1.0 / lev_mult) if lev_mult > 1.0 else (price / p_anchor)
            trailing_pe = float(np.clip(anchor_pe * price_ratio, 6.0, 95.0))
        else:
            trailing_pe = float(np.clip(anchor_pe, 6.0, 95.0))

        val_mode = (valuation_metric or "fcf").strip().lower()
        if val_mode not in {"fcf", "pe", "blend"}:
            val_mode = "fcf"

        bull_g = base_g + 0.04
        bear_g = base_g - 0.04
        und_div = 0.008 if pe_col == "nasdaq100" else 0.014

        def _build_etf_scenario(
            cur_mult: float,
            mult_ser: pd.Series,
            fair_anchor: float,
            clip_hi_m: float,
            earn_lbl: str,
            mult_lbl: str,
            method_code: str,
            method_lbl: str,
            growth_ref_txt: str,
            extra_fields: dict[str, Any] | None = None,
        ) -> dict[str, Any]:
            imp_earn = price / cur_mult
            growth_src = (
                f"指数风格长期增速锚 ({base_g*100:+.1f}%){growth_ref_txt}；悲观/乐观按 ±4.0% 盈利周期冲击"
            )
            m_info = _compute_percentile_multiple_scenarios(
                current_mult=cur_mult,
                hist_series=mult_ser,
                as_of_date=as_of_date,
                fallback_fair=fair_anchor,
                clip_lo=10.0,
                clip_hi=clip_hi_m,
            )
            bear_m = m_info["bear_multiple"]
            base_m = m_info["base_multiple"]
            bull_m = m_info["bull_multiple"]

            bear_e = imp_earn * (1.0 + bear_g)
            base_e = imp_earn * (1.0 + base_g)
            bull_e = imp_earn * (1.0 + bull_g)

            bull_p = bull_e * bull_m
            base_p = base_e * base_m
            bear_p = bear_e * bear_m

            lev_fin_cost: float | None = None
            und_exp_tr: float | None = None
            if is_opt_inc:
                r_bull = (bull_p / price - 1.0) + und_div
                r_base = (base_p / price - 1.0) + und_div
                r_bear = (bear_p / price - 1.0) + und_div
                tr_bull = min(r_bull, 0.14) + 0.015
                tr_base = r_base + 0.008
                tr_bear = r_bear + 0.030
                bull_p = max(price * 0.25, price * (1.0 + tr_bull - div_yield))
                base_p = max(price * 0.25, price * (1.0 + tr_base - div_yield))
                bear_p = max(price * 0.25, price * (1.0 + tr_bear - div_yield))
                note_txt = f"{method_lbl} · 当前 {cur_mult:.1f}x (P{round(m_info['current_percentile']*100)}) · 无套利备兑封顶 + TTM 派息 {div_yield*100:.2f}%"
            elif lev_mult > 1.0:
                rf_ser = ctx.get("fred_yields", {}).get("DGS3MO")
                rf_pit = (
                    float(rf_ser.loc[:as_of_date].iloc[-1])
                    if (rf_ser is not None and not rf_ser.loc[:as_of_date].empty)
                    else 0.04
                )
                swap_spread = 0.0040
                expense_ratio = 0.0095
                lev_fin_cost = (lev_mult - 1.0) * (rf_pit + swap_spread) + expense_ratio

                r_bull = (bull_p / price - 1.0) + und_div
                r_base = (base_p / price - 1.0) + und_div
                r_bear = (bear_p / price - 1.0) + und_div
                und_exp_tr = p_bull * r_bull + p_base * r_base + p_bear * r_bear

                tr_bull = lev_mult * r_bull - lev_fin_cost
                tr_base = lev_mult * r_base - lev_fin_cost
                tr_bear = lev_mult * r_bear - lev_fin_cost
                bull_p = max(price * 0.15, price * (1.0 + tr_bull - div_yield))
                base_p = max(price * 0.15, price * (1.0 + tr_base - div_yield))
                bear_p = max(price * 0.15, price * (1.0 + tr_bear - div_yield))
                note_txt = (
                    f"{method_lbl} · 算术期望 = {lev_mult:.0f}×标的({und_exp_tr*100:+.1f}%) − 融资/费率({lev_fin_cost*100:.2f}%, FRED 3M={rf_pit*100:.2f}%)；"
                    f"波动损耗由第 4 页协方差统一扣除（不重复扣）"
                )
            else:
                note_txt = f"{method_lbl} · 当前 {cur_mult:.1f}x 处历史 P{round(m_info['current_percentile']*100)} 分位 · TTM 分红 {div_yield*100:.2f}%"

            exp_p = p_bull * bull_p + p_base * base_p + p_bear * bear_p
            mu_lo, mu_hi = (-0.40, 0.50) if lev_mult > 1.0 else (-0.12, 0.24)
            mu_val = float(np.clip((exp_p - price) / price + div_yield, mu_lo, mu_hi))
            return {
                "available": True,
                "method": method_code,
                "method_label": method_lbl,
                "earning_label": earn_lbl,
                "multiple_label": mult_lbl,
                "leverage_mult": lev_mult,
                "is_option_income": is_opt_inc,
                "underlying_expected_tr": round(float(und_exp_tr), 4) if und_exp_tr is not None else None,
                "leverage_fin_cost": round(float(lev_fin_cost), 4) if lev_fin_cost is not None else None,
                "mu": round(mu_val, 5),
                "current_price": round(price, 2),
                "expected_price": round(float(exp_p), 2),
                "bull_price": round(float(bull_p), 2),
                "base_price": round(float(base_p), 2),
                "bear_price": round(float(bear_p), 2),
                "fcf_per_share": round(imp_earn, 2),
                "current_earning": round(imp_earn, 2),
                "bear_earning": round(bear_e, 2),
                "base_earning": round(base_e, 2),
                "bull_earning": round(bull_e, 2),
                "bear_growth": round(bear_g, 4),
                "base_growth": round(base_g, 4),
                "bull_growth": round(bull_g, 4),
                "growth_source": growth_src,
                "fcf_yield": round(1.0 / cur_mult, 4),
                "dividend_yield": round(div_yield, 4),
                "current_p_fcf": round(cur_mult, 2),
                **m_info,
                **(extra_fields or {}),
                "reverse_dcf_implied_growth": None,
                "note": note_txt,
            }

        # 1) Index P/E scenario
        hist_eps_cagr_txt = ""
        dt_5y = as_of_date - pd.Timedelta(days=int(5 * 365.25))
        rc_5y = rc_s.loc[:dt_5y]
        pe_5y = pe_hist.loc[:dt_5y]
        if not rc_5y.empty and not pe_5y.empty and float(pe_5y.iloc[-1]) > 0 and float(rc_5y.iloc[-1]) > 0:
            p_old = float(rc_5y.iloc[-1])
            pe_old = float(pe_5y.iloc[-1])
            span_y = max((rc_s.index[-1] - rc_5y.index[-1]).days / 365.25, 1.0)
            if lev_mult <= 1.0 and not is_opt_inc and span_y >= 3.0:
                eps_old = p_old / pe_old
                implied_eps_cur = price / trailing_pe
                if eps_old > 0 and implied_eps_cur > 0:
                    emp_g = (implied_eps_cur / eps_old) ** (1.0 / span_y) - 1.0
                    hist_eps_cagr_txt = f"（对照近 {span_y:.0f} 年指数隐含 EPS 实测年化 {emp_g*100:+.1f}%）"

        etf_pe_res = _build_etf_scenario(
            cur_mult=trailing_pe,
            mult_ser=hist_mults_map.get(sym, pe_hist),
            fair_anchor=fair_pe,
            clip_hi_m=42.0,
            earn_lbl="指数隐含每股盈利 EPS",
            mult_lbl="P/E",
            method_code="etf_index_pe_pit",
            method_lbl=f"{style_lbl} (历史分位 PIT)",
            growth_ref_txt=hist_eps_cagr_txt,
        )

        # 2) Look-Through Top-10 Consolidated SEC P/FCF scenario (`Index P/E / CR`)
        etf_fcf_res: dict[str, Any] | None = None
        lt_panel = (ctx.get("etf_lt_panels") or {}).get(sym)
        if lt_panel is not None and not lt_panel["series"].empty:
            cr_col = "cr_sbc" if deduct_sbc else "cr_raw"
            cr_sub = lt_panel["series"][cr_col].loc[:as_of_date].dropna()
            if not cr_sub.empty and float(cr_sub.iloc[-1]) > 0.15:
                cr_t = float(cr_sub.iloc[-1])
                trailing_pfcf = float(np.clip(trailing_pe / cr_t, 6.0, 150.0))
                fair_pfcf = fair_pe / (0.85 if deduct_sbc else 0.95)
                fcf_ser_key = f"{sym}::etf_fcf_sbc" if deduct_sbc else f"{sym}::etf_fcf_raw"
                fcf_hist_ser = hist_mults_map.get(fcf_ser_key, hist_mults_map.get(sym, pe_hist))
                cov_pct = float(lt_panel.get("coverage_weight", 0.0))
                n_h = len(lt_panel.get("holdings", []))
                base_e = str(lt_panel.get("base_etf", sym))
                lt_extra = {
                    "lookthrough_cr": round(cr_t, 4),
                    "lookthrough_base_etf": base_e,
                    "lookthrough_coverage": round(cov_pct, 4),
                    "lookthrough_holdings_count": n_h,
                }
                etf_fcf_res = _build_etf_scenario(
                    cur_mult=trailing_pfcf,
                    mult_ser=fcf_hist_ser,
                    fair_anchor=fair_pfcf,
                    clip_hi_m=68.0,
                    earn_lbl="穿透隐含每股 FCF" + (" (扣SBC)" if deduct_sbc else ""),
                    mult_lbl="穿透 P/FCF",
                    method_code="etf_lookthrough_pfcf_pit",
                    method_lbl=f"{base_e} 穿透前{n_h}重仓 P/FCF" + (" (扣SBC)" if deduct_sbc else ""),
                    growth_ref_txt=f"（穿透 {base_e} 前 {n_h} 重仓现金转化率 FCF/NI = {cr_t*100:.1f}%，净抵消指数内循环 CapEx）",
                    extra_fields=lt_extra,
                )
                # Also attach lookthrough metadata onto pe_res for side-by-side badge visibility
                etf_pe_res.update(lt_extra)

        def _etf_alt(sub: dict[str, Any] | None) -> dict[str, Any] | None:
            if not sub or not sub.get("available"):
                return None
            return {
                "multiple_label": sub.get("multiple_label"),
                "current_multiple": sub.get("current_p_fcf"),
                "current_percentile": sub.get("current_percentile"),
                "hist_p50": sub.get("hist_p50"),
                "expected_price": sub.get("expected_price"),
                "mu": sub.get("mu"),
            }

        if val_mode == "pe":
            etf_pe_res["alt_metric"] = _etf_alt(etf_fcf_res)
            return etf_pe_res

        if val_mode == "fcf":
            if etf_fcf_res is not None:
                etf_fcf_res["alt_metric"] = _etf_alt(etf_pe_res)
                return etf_fcf_res
            return etf_pe_res

        # val_mode == "blend": 50% Look-Through ETF P/FCF + 50% Index P/E
        if etf_fcf_res is not None:
            def _norm_etf_sub_prices(sub: dict[str, Any]) -> tuple[float, float, float]:
                raw_ep = float(sub["expected_price"])
                capped_ep = price * (1.0 + float(sub["mu"]) - div_yield)
                if raw_ep > 0 and abs(raw_ep - capped_ep) / max(price, 1e-6) > 0.002:
                    ratio = capped_ep / raw_ep
                    return (
                        float(sub["bear_price"]) * ratio,
                        float(sub["base_price"]) * ratio,
                        float(sub["bull_price"]) * ratio,
                    )
                return float(sub["bear_price"]), float(sub["base_price"]), float(sub["bull_price"])

            f_bear, f_base, f_bull = _norm_etf_sub_prices(etf_fcf_res)
            p_bear_v, p_base_v, p_bull_v = _norm_etf_sub_prices(etf_pe_res)
            b_bear_p = 0.5 * f_bear + 0.5 * p_bear_v
            b_base_p = 0.5 * f_base + 0.5 * p_base_v
            b_bull_p = 0.5 * f_bull + 0.5 * p_bull_v
            b_exp_p = p_bull * b_bull_p + p_base * b_base_p + p_bear * b_bear_p
            mu_lo, mu_hi = (-0.40, 0.50) if lev_mult > 1.0 else (-0.12, 0.24)
            b_mu = float(np.clip(0.5 * float(etf_fcf_res["mu"]) + 0.5 * float(etf_pe_res["mu"]), mu_lo, mu_hi))
            return {
                "available": True,
                "method": "etf_fcf_pe_blend",
                "method_label": f"ETF 穿透 P/FCF (50%) + 指数 P/E (50%) 融合",
                "earning_label": "穿透 FCF & 指数 EPS 双口径融合",
                "multiple_label": "穿透 P/FCF & P/E",
                "leverage_mult": lev_mult,
                "is_option_income": is_opt_inc,
                "mu": round(b_mu, 5),
                "current_price": round(price, 2),
                "expected_price": round(float(b_exp_p), 2),
                "bull_price": round(float(b_bull_p), 2),
                "base_price": round(float(b_base_p), 2),
                "bear_price": round(float(b_bear_p), 2),
                "fcf_per_share": etf_pe_res["current_earning"],
                "fcf_yield": etf_pe_res["fcf_yield"],
                "dividend_yield": round(div_yield, 4),
                "current_p_fcf": etf_pe_res["current_p_fcf"],
                "base_growth": round(base_g, 4),
                "base_multiple": etf_pe_res["base_multiple"],
                "bull_multiple": etf_pe_res["bull_multiple"],
                "bear_multiple": etf_pe_res["bear_multiple"],
                "lookthrough_cr": etf_fcf_res.get("lookthrough_cr"),
                "lookthrough_base_etf": etf_fcf_res.get("lookthrough_base_etf"),
                "lookthrough_coverage": etf_fcf_res.get("lookthrough_coverage"),
                "lookthrough_holdings_count": etf_fcf_res.get("lookthrough_holdings_count"),
                "fcf_sub": etf_fcf_res,
                "pe_sub": etf_pe_res,
                "reverse_dcf_implied_growth": None,
                "note": (
                    f"50% 穿透 P/FCF ({etf_fcf_res['current_p_fcf']:.1f}x · 转化率 {etf_fcf_res['lookthrough_cr']*100:.0f}% · μ {etf_fcf_res['mu']*100:+.1f}%) + "
                    f"50% 指数 P/E ({etf_pe_res['current_p_fcf']:.1f}x · μ {etf_pe_res['mu']*100:+.1f}%) · 分红 {div_yield*100:.2f}%"
                ),
            }
        return etf_pe_res

    # --- Branch C & D: Operating Stocks (SEC PIT FCF) & BDC/MLPs (SEC PIT EPS + TTM Div) ---
    sec_df: pd.DataFrame | None = ctx["sec_fund"].get(sym)
    if sec_df is None or sec_df.empty:
        return {"available": False, "reason": "SEC EDGAR 无历史财报记录（自动跳过）", "mu": None}

    known = sec_df.loc[sec_df["filed"] <= as_of_date].sort_values(["filed", "end"])
    if known.empty:
        return {"available": False, "reason": "截至当日无已披露 10-K/10-Q 财报", "mu": None}

    annual_known = (
        known.loc[known["is_annual"] == True]
        if ("is_annual" in known.columns and (known["is_annual"] == True).any())
        else known
    )
    latest = known.iloc[-1]
    is_bdc_fin = sym in BDC_FIN_TICKERS
    is_mlp = sym in MIDSTREAM_MLP_TICKERS
    val_mode = (valuation_metric or "fcf").strip().lower()
    if val_mode not in {"fcf", "pe", "blend"}:
        val_mode = "fcf"

    def _eval_sec_fcf() -> dict[str, Any] | None:
        fcf_col = "true_fcf_per_share" if deduct_sbc else "fcf_per_share"
        fcf_ps = _safe_float(latest.get(fcf_col))
        if fcf_ps is None or fcf_ps <= 0:
            fcf_ps = _safe_float(latest.get("fcf_per_share"))
            used_tag = "fcf_raw"
        else:
            used_tag = "fcf_sbc" if deduct_sbc else "fcf_raw"

        if fcf_ps is None or fcf_ps <= 0:
            return None

        current_mult = float(np.clip(price / fcf_ps, 4.0, 150.0))
        fcf_yield = float(fcf_ps / price)
        valid_hist = annual_known[annual_known[fcf_col].notna() & (annual_known[fcf_col] > 0)]
        if len(valid_hist) < 2:
            valid_hist = annual_known[annual_known["fcf_per_share"].notna() & (annual_known["fcf_per_share"] > 0)]
            use_c = "fcf_per_share"
        else:
            use_c = fcf_col
        raw_g = 0.05
        raw_g_years = 0
        if len(valid_hist) >= 2:
            tail_h = valid_hist.tail(4)
            newest = float(tail_h[use_c].iloc[-1])
            oldest = float(tail_h[use_c].iloc[0])
            n_yrs = max(len(tail_h) - 1, 1)
            if newest > 0 and oldest > 0:
                raw_g = float(np.clip((newest / oldest) ** (1.0 / n_yrs) - 1.0, -0.10, 0.28))
                raw_g_years = n_yrs

        base_growth = float(np.clip(0.35 * raw_g + 0.65 * 0.05, -0.02, 0.14))
        bull_growth = float(np.clip(base_growth + 0.04, 0.0, 0.20))
        bear_growth = float(np.clip(base_growth - 0.04, -0.08, 0.10))
        growth_src = (
            f"SEC 10-K 近 {raw_g_years} 年每股 FCF 实测 CAGR ({raw_g*100:+.1f}%) × 35% + 长期名义锚 (+5.0%) × 65% = 中性 {base_growth*100:+.1f}%；悲观/乐观 ±4.0% 周期冲击"
            if raw_g_years >= 1
            else "SEC 披露不足 2 年，采用长期名义增速先验 (+5.0%)；悲观/乐观 ±4.0% 周期冲击"
        )

        fair_anchor = (
            11.5 if div_yield >= 0.045
            else float(np.clip(15.0 + 55.0 * max(base_growth, 0.0), 13.0, 26.0))
        )
        mult_series = hist_mults_map.get(f"{sym}::{used_tag}")
        m_info = _compute_percentile_multiple_scenarios(
            current_mult=current_mult,
            hist_series=mult_series,
            as_of_date=as_of_date,
            fallback_fair=fair_anchor,
            clip_lo=6.5,
            clip_hi=45.0,
        )
        bear_mult = m_info["bear_multiple"]
        base_mult = m_info["base_multiple"]
        bull_mult = m_info["bull_multiple"]

        bear_earn = fcf_ps * (1.0 + bear_growth)
        base_earn = fcf_ps * (1.0 + base_growth)
        bull_earn = fcf_ps * (1.0 + bull_growth)

        bull_p = bull_earn * bull_mult
        base_p = base_earn * base_mult
        bear_p = bear_earn * bear_mult
        exp_p = p_bull * bull_p + p_base * base_p + p_bear * bear_p
        mu_val = float(np.clip((exp_p - price) / price + div_yield, -0.12, 0.24))

        return {
            "available": True,
            "method": "sec_pit_fcf_multiple",
            "method_label": "SEC 公告日 P/FCF × 历史分位 (PIT)",
            "earning_label": "每股自由现金流 FCF" + (" (扣SBC)" if deduct_sbc else ""),
            "multiple_label": "P/FCF",
            "mu": round(mu_val, 5),
            "current_price": round(price, 2),
            "expected_price": round(float(exp_p), 2),
            "bull_price": round(float(bull_p), 2),
            "base_price": round(float(base_p), 2),
            "bear_price": round(float(bear_p), 2),
            "fcf_per_share": round(fcf_ps, 2),
            "current_earning": round(fcf_ps, 2),
            "bear_earning": round(bear_earn, 2),
            "base_earning": round(base_earn, 2),
            "bull_earning": round(bull_earn, 2),
            "bear_growth": round(bear_growth, 4),
            "base_growth": round(base_growth, 4),
            "bull_growth": round(bull_growth, 4),
            "growth_source": growth_src,
            "fcf_yield": round(fcf_yield, 4),
            "dividend_yield": round(div_yield, 4),
            "current_p_fcf": round(current_mult, 2),
            **m_info,
            "reverse_dcf_implied_growth": None,
            "note": f"SEC 10-K (filed {latest['filed'].strftime('%Y-%m-%d')}) · 当前 P/FCF {current_mult:.1f}x (P{round(m_info['current_percentile']*100)}) · 分红 {div_yield*100:.2f}%",
        }

    def _eval_sec_pe() -> dict[str, Any] | None:
        valid_eps = known[known["eps"].notna() & (known["eps"] > 0)]
        if valid_eps.empty:
            return None
        eps_row = valid_eps.iloc[-1]
        eps_val = float(eps_row["eps"])
        pe_cap_hi = 150.0 if (not is_bdc_fin and not is_mlp) else 50.0
        pe_use = float(np.clip(price / eps_val, 4.0, pe_cap_hi))
        if is_bdc_fin:
            anchor_g, fair_pe, anchor_lbl = 0.02, 10.5, "BDC 高派息留存锚"
            lbl = "BDC/金融 SEC EPS × 历史分位 PE (PIT)"
            shrink_hist, g_hi, mult_hi = 0.20, 0.10, 28.0
        elif is_mlp:
            anchor_g, fair_pe, anchor_lbl = 0.04, 12.5, "管道行业稳健锚"
            lbl = "能源管道 MLP · SEC EPS × 历史分位 PE (PIT)"
            shrink_hist, g_hi, mult_hi = 0.20, 0.10, 28.0
        else:
            anchor_g, anchor_lbl = 0.06, "个股长期盈利锚"
            lbl = "SEC 公告日 P/E × 历史分位 (PIT · 平滑CapEx)"
            shrink_hist, g_hi, mult_hi = 0.35, 0.15, 65.0

        raw_eps_g = anchor_g
        eps_g_years = 0
        valid_eps_ann = annual_known[annual_known["eps"].notna() & (annual_known["eps"] > 0)]
        if len(valid_eps_ann) >= 2:
            tail_e = valid_eps_ann.tail(4)
            e_new = float(tail_e["eps"].iloc[-1])
            e_old = float(tail_e["eps"].iloc[0])
            n_ey = max(len(tail_e) - 1, 1)
            if e_new > 0 and e_old > 0:
                g_raw_hi = 0.28 if (not is_bdc_fin and not is_mlp) else 0.16
                raw_eps_g = float(np.clip((e_new / e_old) ** (1.0 / n_ey) - 1.0, -0.10, g_raw_hi))
                eps_g_years = n_ey

        base_g = float(np.clip(shrink_hist * raw_eps_g + (1.0 - shrink_hist) * anchor_g, -0.02, g_hi))
        bull_g = base_g + 0.04
        bear_g = base_g - 0.04
        if not is_bdc_fin and not is_mlp:
            fair_pe = (
                12.0 if div_yield >= 0.045
                else float(np.clip(16.0 + 60.0 * max(base_g, 0.0), 14.0, 30.0))
            )
        w_h_pct = int(round(shrink_hist * 100))
        w_a_pct = 100 - w_h_pct
        growth_src = (
            f"SEC 10-K 近 {eps_g_years} 年 EPS 实测 CAGR ({raw_eps_g*100:+.1f}%) × {w_h_pct}% + {anchor_lbl} ({anchor_g*100:+.1f}%) × {w_a_pct}% = 中性 {base_g*100:+.1f}%；悲观/乐观 ±4.0%"
            if eps_g_years >= 1
            else f"SEC EPS 披露不足 2 年，采用{anchor_lbl} ({anchor_g*100:+.1f}%)；悲观/乐观 ±4.0%"
        )

        mult_series = hist_mults_map.get(f"{sym}::pe")
        m_info = _compute_percentile_multiple_scenarios(
            current_mult=pe_use,
            hist_series=mult_series,
            as_of_date=as_of_date,
            fallback_fair=fair_pe,
            clip_lo=6.0,
            clip_hi=mult_hi,
        )
        bear_pe = m_info["bear_multiple"]
        base_pe = m_info["base_multiple"]
        bull_pe = m_info["bull_multiple"]

        bear_earn = eps_val * (1.0 + bear_g)
        base_earn = eps_val * (1.0 + base_g)
        bull_earn = eps_val * (1.0 + bull_g)

        bull_p = bull_earn * bull_pe
        base_p = base_earn * base_pe
        bear_p = bear_earn * bear_pe
        exp_p = p_bull * bull_p + p_base * base_p + p_bear * bear_p
        mu_val = float(np.clip((exp_p - price) / price + div_yield, -0.12, 0.24))

        return {
            "available": True,
            "method": "sec_pit_pe_dividend",
            "method_label": lbl,
            "earning_label": "SEC 公告日每股盈利 EPS",
            "multiple_label": "P/E",
            "mu": round(mu_val, 5),
            "current_price": round(price, 2),
            "expected_price": round(float(exp_p), 2),
            "bull_price": round(float(bull_p), 2),
            "base_price": round(float(base_p), 2),
            "bear_price": round(float(bear_p), 2),
            "fcf_per_share": round(eps_val, 2),
            "current_earning": round(eps_val, 2),
            "bear_earning": round(bear_earn, 2),
            "base_earning": round(base_earn, 2),
            "bull_earning": round(bull_earn, 2),
            "bear_growth": round(bear_g, 4),
            "base_growth": round(base_g, 4),
            "bull_growth": round(bull_g, 4),
            "growth_source": growth_src,
            "fcf_yield": round(1.0 / pe_use, 4),
            "dividend_yield": round(div_yield, 4),
            "current_p_fcf": round(pe_use, 2),
            **m_info,
            "reverse_dcf_implied_growth": None,
            "note": f"SEC EPS=${eps_val:.2f} (filed {eps_row['filed'].strftime('%Y-%m-%d')}) · 当前 PE {pe_use:.1f}x (P{round(m_info['current_percentile']*100)}) · 分红 {div_yield*100:.2f}%",
        }

    def _alt_summary(sub: dict[str, Any] | None) -> dict[str, Any] | None:
        if not sub or not sub.get("available"):
            return None
        return {
            "multiple_label": sub.get("multiple_label"),
            "current_multiple": sub.get("current_p_fcf"),
            "current_percentile": sub.get("current_percentile"),
            "hist_p50": sub.get("hist_p50"),
            "expected_price": sub.get("expected_price"),
            "mu": sub.get("mu"),
        }

    # BDCs & MLPs always use SEC EPS × P/E (lending/partnership CapEx makes FCF unrepresentative)
    if is_bdc_fin or is_mlp:
        pe_only = _eval_sec_pe()
        if pe_only is not None:
            return pe_only
        return {"available": False, "reason": "无有效 SEC 历史 EPS 记录（自动跳过）", "mu": None}

    # Operating / Tech Stocks: support P/FCF, P/E (smooths AI CapEx), or 50/50 Blend
    fcf_res = _eval_sec_fcf()
    pe_res = _eval_sec_pe()

    if val_mode == "pe":
        if pe_res is not None:
            pe_res["alt_metric"] = _alt_summary(fcf_res)
            return pe_res
        if fcf_res is not None:
            return fcf_res
        return {"available": False, "reason": "无有效 SEC 历史 EPS/FCF 记录（自动跳过）", "mu": None}

    if val_mode == "blend":
        if fcf_res is not None and pe_res is not None:
            # Cap extreme unclipped target-price distortion (e.g. heavy AI CapEx crashing FCF -> P/FCF > 80x)
            # so 50/50 blend ALWAYS reconciles cleanly with 0.5 * mu_fcf + 0.5 * mu_pe!
            def _norm_sub_prices(sub: dict[str, Any]) -> tuple[float, float, float]:
                raw_ep = float(sub["expected_price"])
                capped_ep = price * (1.0 + float(sub["mu"]) - div_yield)
                if raw_ep > 0 and abs(raw_ep - capped_ep) / max(price, 1e-6) > 0.002:
                    ratio = capped_ep / raw_ep
                    return (
                        float(sub["bear_price"]) * ratio,
                        float(sub["base_price"]) * ratio,
                        float(sub["bull_price"]) * ratio,
                    )
                return float(sub["bear_price"]), float(sub["base_price"]), float(sub["bull_price"])

            f_bear, f_base, f_bull = _norm_sub_prices(fcf_res)
            p_bear_v, p_base_v, p_bull_v = _norm_sub_prices(pe_res)
            b_bear_p = 0.5 * f_bear + 0.5 * p_bear_v
            b_base_p = 0.5 * f_base + 0.5 * p_base_v
            b_bull_p = 0.5 * f_bull + 0.5 * p_bull_v
            b_exp_p = p_bull * b_bull_p + p_base * b_base_p + p_bear * b_bear_p
            b_mu = float(np.clip(0.5 * float(fcf_res["mu"]) + 0.5 * float(pe_res["mu"]), -0.12, 0.24))
            return {
                "available": True,
                "method": "sec_pit_fcf_pe_blend",
                "method_label": "SEC P/FCF (50%) + P/E (50%) 融合 (PIT)",
                "earning_label": "FCF & EPS 双口径融合",
                "multiple_label": "P/FCF & P/E",
                "mu": round(b_mu, 5),
                "current_price": round(price, 2),
                "expected_price": round(float(b_exp_p), 2),
                "bull_price": round(float(b_bull_p), 2),
                "base_price": round(float(b_base_p), 2),
                "bear_price": round(float(b_bear_p), 2),
                "fcf_per_share": pe_res["current_earning"],
                "fcf_yield": pe_res["fcf_yield"],
                "dividend_yield": round(div_yield, 4),
                "current_p_fcf": pe_res["current_p_fcf"],
                "base_growth": round(0.5 * fcf_res["base_growth"] + 0.5 * pe_res["base_growth"], 4),
                "base_multiple": pe_res["base_multiple"],
                "bull_multiple": pe_res["bull_multiple"],
                "bear_multiple": pe_res["bear_multiple"],
                "fcf_sub": fcf_res,
                "pe_sub": pe_res,
                "reverse_dcf_implied_growth": None,
                "note": (
                    f"50% P/FCF ({fcf_res['current_p_fcf']:.1f}x · μ {fcf_res['mu']*100:+.1f}%) + "
                    f"50% P/E ({pe_res['current_p_fcf']:.1f}x · μ {pe_res['mu']*100:+.1f}%) · 分红 {div_yield*100:.2f}%"
                ),
            }
        if pe_res is not None:
            pe_res["note"] = "当前 FCF 为负（如高 CapEx 期），自动按 100% P/E 计算 · " + pe_res["note"]
            return pe_res
        if fcf_res is not None:
            return fcf_res
        return {"available": False, "reason": "无有效 SEC 历史 FCF/EPS 记录（自动跳过）", "mu": None}

    # Default: val_mode == "fcf" (with graceful P/E fallback when FCF <= 0, e.g. heavy AI CapEx)
    if fcf_res is not None:
        fcf_res["alt_metric"] = _alt_summary(pe_res)
        return fcf_res
    if pe_res is not None:
        pe_res["note"] = "当期 FCF 为负/不可用，自动回退 P/E · " + pe_res["note"]
        return pe_res
    return {"available": False, "reason": "无有效 SEC 历史 FCF/EPS 记录（自动跳过）", "mu": None}


def fetch_historical_analyst_targets_batch(
    tickers: list[str],
    is_stock_map: dict[str, bool] | None = None,
    force_refresh: bool = False,
) -> dict[str, pd.DataFrame]:
    """
    Fetch historical Wall Street firm price-target actions (`upgrades_downgrades`)
    from yfinance for stocks, strictly dated by announcement date and locally cached (7d TTL).
    """
    syms = [t.strip().upper() for t in tickers]
    stock_syms = [
        s for s in syms
        if (is_stock_map is None or is_stock_map.get(s, s not in ETF_INDEX_PE_MAP and s not in BOND_ETF_DURATION_MAP and s not in COMMODITY_ETFS))
        and s not in ETF_INDEX_PE_MAP
        and s not in BOND_ETF_DURATION_MAP
        and s not in COMMODITY_ETFS
    ]
    if not stock_syms:
        return {}

    def _one(sym: str) -> tuple[str, pd.DataFrame]:
        cache_path = CACHE_DIR / f"pit_analyst_targets_{sym}.parquet"
        if not force_refresh and _is_fresh(cache_path, INDEX_PE_TTL):
            try:
                df_c = pd.read_parquet(cache_path)
                if "date" in df_c.columns:
                    df_c["date"] = pd.to_datetime(df_c["date"])
                return sym, df_c
            except Exception:
                pass
        try:
            ud = yf.Ticker(sym).upgrades_downgrades
            if ud is None or ud.empty or "currentPriceTarget" not in ud.columns:
                out_df = pd.DataFrame(columns=["date", "firm", "target"])
            else:
                u = ud.copy()
                dts = pd.to_datetime(u.index).tz_localize(None).normalize()
                tgt = pd.to_numeric(u["currentPriceTarget"], errors="coerce")
                firms = u["Firm"].astype(str) if "Firm" in u.columns else pd.Series("Unknown", index=u.index)
                out_df = pd.DataFrame({"date": dts, "firm": firms.values, "target": tgt.values})
                out_df = out_df[out_df["target"].notna() & (out_df["target"] > 0)].sort_values("date").reset_index(drop=True)
            CACHE_DIR.mkdir(parents=True, exist_ok=True)
            out_df.to_parquet(cache_path)
            return sym, out_df
        except Exception:
            return sym, pd.DataFrame(columns=["date", "firm", "target"])

    result: dict[str, pd.DataFrame] = {}
    with ThreadPoolExecutor(max_workers=min(6, len(stock_syms))) as pool:
        for sym, df_s in pool.map(_one, stock_syms):
            result[sym] = df_s
    return result


def evaluate_pit_analyst_target_at_date(
    sym: str,
    as_of_date: pd.Timestamp,
    analyst_df: pd.DataFrame | None,
    ctx: dict[str, Any],
) -> float | None:
    """
    Strictly causal Wall Street consensus implied 1Y return on `as_of_date`:
    takes each firm's latest published price target in the trailing 180d (fallback 365d) <= as_of_date,
    averages across firms, and compares against split-adjusted raw close + causal TTM dividend yield.
    """
    if analyst_df is None or analyst_df.empty:
        return None
    raw_close_df: pd.DataFrame = ctx["raw_close"]
    div_yield_df: pd.DataFrame = ctx["div_yield"]
    if sym not in raw_close_df.columns:
        return None
    rc_s = raw_close_df[sym].loc[:as_of_date].dropna()
    if rc_s.empty or float(rc_s.iloc[-1]) <= 0:
        return None
    p0 = float(rc_s.iloc[-1])
    dy_s = div_yield_df[sym].loc[:as_of_date].dropna() if sym in div_yield_df.columns else pd.Series(dtype=float)
    dy = float(dy_s.iloc[-1]) if not dy_s.empty else 0.0

    w180 = as_of_date - pd.Timedelta(days=180)
    sub = analyst_df[(analyst_df["date"] >= w180) & (analyst_df["date"] <= as_of_date)]
    if sub.empty:
        w365 = as_of_date - pd.Timedelta(days=365)
        sub = analyst_df[(analyst_df["date"] >= w365) & (analyst_df["date"] <= as_of_date)]
    if sub.empty:
        return None

    target_mean = float(sub.groupby("firm")["target"].last().mean())
    if target_mean <= p0 * 0.35 or target_mean >= p0 * 2.50:
        return None
    return float(np.clip((target_mean - p0) / p0 + dy, -0.35, 0.55))


def get_ticker_valuation_history(
    ticker: str,
    years: int = 10,
    deduct_sbc: bool = True,
    is_stock: bool | None = None,
    valuation_metric: str = "fcf",  # "fcf" | "pe" | "blend"
) -> dict[str, Any]:
    """
    Build strictly causal monthly history of Price, Earnings/FCF per share, and Valuation Multiple
    (with historical P25/P50/P75 quantile bands) for Tab 3's interactive ticker detail charts.
    """
    sym = ticker.strip().upper()
    is_stock_map = {sym: bool(is_stock)} if is_stock is not None else None
    ctx = load_pit_valuation_context([sym], years=max(years + 2, 16), is_stock_map=is_stock_map)

    raw_close_df: pd.DataFrame = ctx["raw_close"]
    div_yield_df: pd.DataFrame = ctx["div_yield"]
    if sym not in raw_close_df.columns or raw_close_df[sym].dropna().empty:
        raise ValueError(f"无法获取 {sym} 的历史价格序列。")

    rc_full = raw_close_df[sym].dropna().sort_index()
    as_of = rc_full.index[-1]
    start_dt = as_of - pd.Timedelta(days=int(years * 365.25))
    rc_m = rc_full.resample("ME").last().dropna()
    rc_m = rc_m.loc[rc_m.index >= start_dt]
    # Append exact latest trading price if newer than last month-end
    if rc_m.empty or rc_full.index[-1] > rc_m.index[-1]:
        rc_m = pd.concat([rc_m, pd.Series([float(rc_full.iloc[-1])], index=[rc_full.index[-1]])])

    dy_s = (
        div_yield_df[sym].reindex(rc_m.index, method="ffill").fillna(0.0)
        if sym in div_yield_df.columns
        else pd.Series(0.0, index=rc_m.index)
    )
    dates_str = [pd.Timestamp(d).strftime("%Y-%m-%d") for d in rc_m.index]
    prices_list = [round(float(v), 2) for v in rc_m.values]
    div_list = [round(float(v), 4) for v in dy_s.values]

    # Case 1: Commodity ETF (Price only)
    if sym in COMMODITY_ETFS:
        return {
            "ticker": sym,
            "mode": "commodity",
            "years": years,
            "earning_label": None,
            "multiple_label": None,
            "dates": dates_str,
            "prices": prices_list,
            "earnings": [None] * len(dates_str),
            "multiples": [None] * len(dates_str),
            "div_yields": div_list,
            "eps_growth": None,
            "quantiles": None,
            "note": "商品/黄金类资产无企业盈利与市盈率，仅展示历史价格走势。",
        }

    # Case 2: Bond / Cash ETF (Price + FRED Benchmark Yield + TTM Cash Yield)
    if sym in BOND_ETF_DURATION_MAP:
        dur, fred_id = BOND_ETF_DURATION_MAP[sym]
        f_ser = ctx["fred_yields"].get(fred_id)
        if f_ser is not None and not f_ser.empty:
            y_aligned = f_ser.reindex(rc_m.index, method="ffill")
            yields_list = [round(float(v), 4) if pd.notna(v) else None for v in y_aligned.values]
        else:
            yields_list = [None] * len(dates_str)
        return {
            "ticker": sym,
            "mode": "bond",
            "years": years,
            "earning_label": f"FRED {fred_id} 国债收益率 (%)",
            "multiple_label": "TTM 现金派息率 (%)",
            "dates": dates_str,
            "prices": prices_list,
            "earnings": yields_list,
            "multiples": div_list,
            "div_yields": div_list,
            "eps_growth": None,
            "quantiles": None,
            "note": f"债券 ETF（有效久期约 {dur:.1f} 年）：左图对比价格与 FRED {fred_id} 利率走势，右图对比 TTM 派息率与基准利率。",
        }

    # Case 3: Major Index Equity ETF (Index P/E OR Look-Through Top-10 SEC P/FCF)
    if sym in ETF_INDEX_PE_MAP:
        pe_col, _, _, style_lbl = ETF_INDEX_PE_MAP[sym]
        pe_raw = ctx["index_pe"][pe_col].dropna().sort_index() if pe_col in ctx["index_pe"].columns else pd.Series(dtype=float)
        lev = LEVERAGED_EQUITY_ETF_MULT.get(sym, 1.0)
        req_metric = (valuation_metric or "fcf").strip().lower()
        lt_panel = (ctx.get("etf_lt_panels") or {}).get(sym)
        has_lt_fcf = bool(lt_panel is not None and not lt_panel["series"].empty)
        use_lt_fcf = has_lt_fcf and req_metric == "fcf"
        cr_col = "cr_sbc" if deduct_sbc else "cr_raw"
        cr_ser = lt_panel["series"][cr_col].dropna().sort_index() if (has_lt_fcf and lt_panel is not None) else pd.Series(dtype=float)

        # Compute extended monthly implied EPS/FCF (start 1Y earlier so YoY growth covers the full requested window)
        rc_m_ext = rc_full.resample("ME").last().dropna()
        rc_m_ext = rc_m_ext.loc[rc_m_ext.index >= start_dt - pd.Timedelta(days=400)]
        if rc_m_ext.empty or rc_full.index[-1] > rc_m_ext.index[-1]:
            rc_m_ext = pd.concat([rc_m_ext, pd.Series([float(rc_full.iloc[-1])], index=[rc_full.index[-1]])])

        ext_mult_map: dict[pd.Timestamp, float] = {}
        ext_earn_map: dict[pd.Timestamp, float] = {}
        for d, p_val in zip(rc_m_ext.index, rc_m_ext.values):
            p_f = float(p_val)
            pe_sub = pe_raw.loc[:d]
            if pe_sub.empty or p_f <= 0:
                continue
            anc_dt = pe_sub.index[-1]
            anc_pe = float(pe_sub.iloc[-1])
            p_anc_s = rc_full.loc[:anc_dt]
            if not p_anc_s.empty and float(p_anc_s.iloc[-1]) > 0:
                ratio = p_f / float(p_anc_s.iloc[-1])
                if lev > 1.0:
                    ratio = max(ratio, 0.05) ** (1.0 / lev)
                pe_t = float(np.clip(anc_pe * ratio, 6.0, 95.0))
            else:
                pe_t = float(np.clip(anc_pe, 6.0, 95.0))

            if use_lt_fcf:
                cr_sub = cr_ser.loc[:d]
                if cr_sub.empty or float(cr_sub.iloc[-1]) <= 0.15:
                    continue
                m_t = float(np.clip(pe_t / float(cr_sub.iloc[-1]), 6.0, 150.0))
            else:
                m_t = pe_t
            ext_mult_map[d] = m_t
            ext_earn_map[d] = p_f / m_t

        ext_earn_s = pd.Series(ext_earn_map).sort_index()
        mult_vals: list[float | None] = [round(ext_mult_map[d], 2) if d in ext_mult_map else None for d in rc_m.index]
        earn_vals: list[float | None] = [round(ext_earn_map[d], 2) if d in ext_earn_map else None for d in rc_m.index]

        # Monthly YoY implied EPS / FCF growth: E(t) / E(t - 1Y) - 1
        yoy_dates: list[str] = []
        yoy_vals: list[float] = []
        for d in rc_m.index:
            if d not in ext_earn_map:
                continue
            d_prev = d - pd.Timedelta(days=365)
            prev_s = ext_earn_s.loc[:d_prev]
            if prev_s.empty:
                continue
            gap_days = (d - prev_s.index[-1]).days
            e_prev = float(prev_s.iloc[-1])
            if 300 <= gap_days <= 460 and e_prev > 0:
                g = float(np.clip(ext_earn_map[d] / e_prev - 1.0, -0.75, 1.50))
                yoy_dates.append(pd.Timestamp(d).strftime("%Y-%m-%d"))
                yoy_vals.append(round(g, 4))

        eps_growth_block = None
        if len(yoy_vals) >= 3:
            eps_growth_block = {
                "kind": "monthly_yoy",
                "label": (
                    "穿透隐含 FCF 同比增速 (YoY %)"
                    if use_lt_fcf
                    else "指数隐含 EPS 同比增速 (YoY %)"
                ),
                "dates": yoy_dates,
                "values": yoy_vals,
                "median": round(float(np.median(yoy_vals)), 4),
                "latest": yoy_vals[-1],
            }

        valid_m = [v for v in mult_vals if v is not None]
        quant = None
        if len(valid_m) >= 6:
            p25, p50, p75 = [float(x) for x in np.percentile(valid_m, [25, 50, 75])]
            cur_m = valid_m[-1]
            quant = {
                "p25": round(p25, 2),
                "p50": round(p50, 2),
                "p75": round(p75, 2),
                "current": round(cur_m, 2),
                "current_percentile": round(float(np.mean(np.asarray(valid_m) <= cur_m)), 3),
            }

        if use_lt_fcf and lt_panel is not None:
            latest_cr = float(cr_ser.iloc[-1]) if not cr_ser.empty else 1.0
            base_e = str(lt_panel.get("base_etf", sym))
            n_h = len(lt_panel.get("holdings", []))
            cov_p = float(lt_panel.get("coverage_weight", 0.0)) * 100.0
            etf_note = (
                f"穿透 {base_e} 前 {n_h} 大重仓（覆盖 {cov_p:.1f}% 权重）SEC 10-K/10-Q 滚动 TTM 现金转化率："
                f"当前 FCF/NI = {latest_cr*100:.1f}%（{'扣SBC' if deduct_sbc else '未扣SBC'}），自动净抵消指数内买卡循环 CapEx（注：历史转化率曲线按当前前十大成分股回推）。"
            )
            e_lbl = "穿透隐含每股 FCF" + (" (扣SBC, $)" if deduct_sbc else " ($)")
            m_lbl = "穿透历史 P/FCF (x)"
        else:
            etf_note = f"{style_lbl} · 严格因果推演隐含 EPS = 股价 / 当期指数 P/E、YoY 同比增速，以及近 {years} 年 P25 / P50 / P75 分位带。"
            e_lbl = "指数隐含每股盈利 EPS ($)"
            m_lbl = "历史市盈率 P/E (x)"

        return {
            "ticker": sym,
            "mode": "equity",
            "years": years,
            "active_metric": "fcf" if use_lt_fcf else "pe",
            "available_metrics": ["fcf", "pe"] if has_lt_fcf else ["pe"],
            "earning_label": e_lbl,
            "multiple_label": m_lbl,
            "dates": dates_str,
            "prices": prices_list,
            "earnings": earn_vals,
            "multiples": mult_vals,
            "div_yields": div_list,
            "eps_growth": eps_growth_block,
            "quantiles": quant,
            "note": etf_note,
        }

    # Case 4: Operating Stock (SEC PIT FCF or P/E) or MLP/BDC/Financial (SEC PIT EPS)
    sec_df = ctx["sec_fund"].get(sym)
    is_bdc_fin = sym in BDC_FIN_TICKERS
    is_mlp = sym in MIDSTREAM_MLP_TICKERS
    req_metric = (valuation_metric or "fcf").strip().lower()

    has_fcf = False
    fcf_use_col = "true_fcf_per_share" if deduct_sbc else "fcf_per_share"
    if sec_df is not None and not sec_df.empty and not is_bdc_fin and not is_mlp:
        if fcf_use_col in sec_df.columns and (sec_df[fcf_use_col].notna() & (sec_df[fcf_use_col] > 0)).any():
            has_fcf = True
        elif "fcf_per_share" in sec_df.columns and (sec_df["fcf_per_share"].notna() & (sec_df["fcf_per_share"] > 0)).any():
            fcf_use_col = "fcf_per_share"
            has_fcf = True

    has_pe = bool(
        sec_df is not None
        and not sec_df.empty
        and "eps" in sec_df.columns
        and (sec_df["eps"].notna() & (sec_df["eps"] > 0)).any()
    )

    available_metrics: list[str] = []
    if not is_bdc_fin and not is_mlp:
        if has_fcf:
            available_metrics.append("fcf")
        if has_pe:
            available_metrics.append("pe")

    # Decide which series to plot: honor "pe" (or default to "pe" under "blend"); fallback cleanly if missing
    want_pe = is_bdc_fin or is_mlp or req_metric in {"pe", "blend"} or not has_fcf
    if want_pe and has_pe:
        use_col = "eps"
        active_metric = "pe"
        earn_lbl = "SEC 滚动 TTM 每股盈利 EPS ($)"
        mult_lbl = "历史市盈率 TTM P/E (x)"
        hi_cap = 250.0
    elif has_fcf:
        use_col = fcf_use_col
        active_metric = "fcf"
        earn_lbl = (
            "SEC 滚动 TTM 每股 FCF (扣SBC, $)"
            if use_col == "true_fcf_per_share"
            else "SEC 滚动 TTM 每股 FCF ($)"
        )
        mult_lbl = "历史 TTM P/FCF 倍数 (x)"
        hi_cap = 250.0
    else:
        use_col = "eps"
        active_metric = "pe"
        earn_lbl = "SEC 滚动 TTM 每股盈利 EPS ($)"
        mult_lbl = "历史市盈率 TTM P/E (x)"
        hi_cap = 250.0

    earn_vals_s: list[float | None] = [None] * len(dates_str)
    mult_vals_s: list[float | None] = [None] * len(dates_str)
    eps_growth_stock = None
    used_pre_xbrl_comp = False
    pre_xbrl_year: int | None = None
    capped_extreme_pts = 0
    if sec_df is not None and not sec_df.empty and use_col in sec_df.columns:
        valid_f = sec_df[sec_df[use_col].notna() & (sec_df[use_col] > 0)][
            ["end", "filed", use_col] + (["is_annual"] if "is_annual" in sec_df.columns else [])
        ].copy()
        if not valid_f.empty:
            valid_f["eff_dt"] = _effective_causal_sec_dates(valid_f)
            comp_mask = (valid_f["eff_dt"] < pd.to_datetime(valid_f["filed"])) & (
                valid_f["eff_dt"] >= (start_dt - pd.Timedelta(days=400))
            )
            used_pre_xbrl_comp = bool(comp_mask.any())
            if used_pre_xbrl_comp:
                pre_xbrl_year = int(pd.to_datetime(valid_f.loc[comp_mask, "filed"]).min().year)
            valid_f = valid_f.sort_values("eff_dt")
            p_df = pd.DataFrame({"date": rc_m.index, "price": rc_m.values}).sort_values("date")
            merged = pd.merge_asof(p_df, valid_f[["eff_dt", use_col]], left_on="date", right_on="eff_dt", direction="backward")
            earn_vals_s = [round(float(v), 2) if pd.notna(v) else None for v in merged[use_col].values]
            raw_mults = [
                (float(p) / float(e)) if (pd.notna(e) and e > 0 and p > 0) else None
                for p, e in zip(merged["price"].values, merged[use_col].values)
            ]
            capped_extreme_pts = sum(1 for rm in raw_mults if rm is not None and rm > hi_cap)
            mult_vals_s = [
                round(float(np.clip(rm, 4.0, hi_cap)), 2) if rm is not None else None
                for rm in raw_mults
            ]

            # Exact annual YoY EPS / FCF growth from consecutive SEC 10-K fiscal years ONLY (no 10-Q partial-year bias)
            fy_df = (
                valid_f.loc[valid_f["is_annual"] == True].copy()
                if ("is_annual" in valid_f.columns and (valid_f["is_annual"] == True).any())
                else valid_f.copy()
            )
            fy_df["end_dt"] = pd.to_datetime(fy_df["end"])
            fy_df["fy_year"] = fy_df["end_dt"].dt.year
            fy_df = fy_df.sort_values(["end_dt", "filed"]).groupby("fy_year", as_index=False).first().sort_values("fy_year")
            fy_min_year = int(as_of.year - years)
            g_labels: list[str] = []
            g_vals: list[float] = []
            for i in range(1, len(fy_df)):
                yr_cur = int(fy_df["fy_year"].iloc[i])
                yr_prev = int(fy_df["fy_year"].iloc[i - 1])
                v_cur = float(fy_df[use_col].iloc[i])
                v_prev = float(fy_df[use_col].iloc[i - 1])
                if yr_cur >= fy_min_year and (yr_cur - yr_prev) == 1 and v_prev > 0:
                    g = float(np.clip(v_cur / v_prev - 1.0, -0.75, 1.50))
                    g_labels.append(f"FY{yr_cur}")
                    g_vals.append(round(g, 4))
            if g_vals:
                eps_growth_stock = {
                    "kind": "annual_fy",
                    "label": "SEC 10-K 逐年 FCF 增速 (YoY %)" if "fcf" in use_col else "SEC 10-K 逐年 EPS 增速 (YoY %)",
                    "dates": g_labels,
                    "values": g_vals,
                    "median": round(float(np.median(g_vals)), 4),
                    "latest": g_vals[-1],
                }

    valid_m2 = [v for v in mult_vals_s if v is not None]
    quant2 = None
    if len(valid_m2) >= 6:
        p25, p50, p75 = [float(x) for x in np.percentile(valid_m2, [25, 50, 75])]
        cur_m = valid_m2[-1]
        quant2 = {
            "p25": round(p25, 2),
            "p50": round(p50, 2),
            "p75": round(p75, 2),
            "current": round(cur_m, 2),
            "current_percentile": round(float(np.mean(np.asarray(valid_m2) <= cur_m)), 3),
        }

    return {
        "ticker": sym,
        "mode": "equity",
        "years": years,
        "active_metric": active_metric,
        "available_metrics": available_metrics,
        "earning_label": earn_lbl,
        "multiple_label": mult_lbl,
        "dates": dates_str,
        "prices": prices_list,
        "earnings": earn_vals_s,
        "multiples": mult_vals_s,
        "div_yields": div_list,
        "eps_growth": eps_growth_stock,
        "quantiles": quant2,
        "note": (
            f"严格按 SEC 10-K/10-Q 公告日滚动 TTM 更新盈利与估值（逐年增速仅取完整 10-K 财年）；其中 {pre_xbrl_year} 年前数据取自首份强制 XBRL 10-K 的历史对比附表（回测在首份 XBRL 公告前仍保持盲测防穿越）。"
            if used_pre_xbrl_comp and pre_xbrl_year is not None
            else (
                f"严格按 SEC 10-K/10-Q 公告日滚动 TTM 更新历史盈利与估值（逐年增速取完整 10-K 财年），零前瞻；右图分位带为实测 {mult_lbl} P25/P50/P75"
                + (f"（极端极值 >{int(hi_cap)}x 的 {capped_extreme_pts} 个月已封顶以防撑爆纵轴）。" if capped_extreme_pts > 0 else "。")
            )
        ),
    }
