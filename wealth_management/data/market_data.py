"""Market price (yfinance) and macro/risk-free rate (FRED) data loaders with local caching."""

from __future__ import annotations

import hashlib
import io
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Iterable

import numpy as np
import pandas as pd
import requests
import yfinance as yf

from wealth_management.config import (
    CACHE_DIR,
    FRED_CACHE_TTL,
    PRICE_CACHE_TTL,
    TRADING_DAYS_PER_YEAR,
)

FRED_CSV_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}"


def _is_fresh(path: Path, ttl_seconds: int) -> bool:
    return path.exists() and (time.time() - path.stat().st_mtime) < ttl_seconds


def _normalize_tickers(tickers: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for raw in tickers:
        sym = str(raw).strip().upper()
        if sym and sym not in seen:
            seen.add(sym)
            out.append(sym)
    return out


def fetch_fred_series(
    series_id: str = "DGS3MO",
    start_date: str = "2005-01-01",
    force_refresh: bool = False,
) -> pd.Series:
    """Fetch an official FRED series via direct CSV endpoint (no API key required)."""
    cache_path = CACHE_DIR / f"fred_{series_id}.parquet"
    if not force_refresh and _is_fresh(cache_path, FRED_CACHE_TTL):
        df = pd.read_parquet(cache_path)
        s = df[series_id]
        s.index = pd.to_datetime(s.index)
        return s.loc[start_date:]

    url = FRED_CSV_URL.format(series_id=series_id)
    try:
        resp = requests.get(url, timeout=15)
        resp.raise_for_status()
        df = pd.read_csv(io.StringIO(resp.text))
        date_col = df.columns[0]
        val_col = df.columns[1]
        df[date_col] = pd.to_datetime(df[date_col])
        df[val_col] = pd.to_numeric(df[val_col], errors="coerce")
        s = df.set_index(date_col)[val_col].rename(series_id).sort_index().ffill().dropna()
        s.to_frame().to_parquet(cache_path)
        return s.loc[start_date:]
    except Exception:
        if cache_path.exists():
            df = pd.read_parquet(cache_path)
            s = df[series_id]
            s.index = pd.to_datetime(s.index)
            return s.loc[start_date:]
        # Conservative fallback if completely offline: constant 4.25%
        idx = pd.bdate_range(start=start_date, end=datetime.today())
        return pd.Series(4.25, index=idx, name=series_id)


def get_current_risk_free_rate() -> float:
    """Return latest annualized 3-month Treasury yield (decimal, e.g., 0.043)."""
    s = fetch_fred_series("DGS3MO", start_date="2023-01-01")
    if s.empty:
        return 0.0425
    return float(s.iloc[-1]) / 100.0


def get_daily_risk_free_returns(dates: pd.DatetimeIndex) -> pd.Series:
    """Align historical FRED DGS3MO (annualized %) to daily compounded risk-free return."""
    start = (dates.min() - timedelta(days=30)).strftime("%Y-%m-%d")
    rf_pct = fetch_fred_series("DGS3MO", start_date=start)
    aligned = rf_pct.reindex(dates, method="ffill").bfill()
    return (aligned / 100.0) / TRADING_DAYS_PER_YEAR


def fetch_ohlcv_bundle(
    tickers: Iterable[str],
    years: int = 10,
    force_refresh: bool = False,
) -> dict[str, pd.DataFrame]:
    """
    Fetch dividend/split-adjusted daily OHLCV panels from yfinance with local Parquet cache.

    Returns dict with keys: 'close', 'open', 'high', 'low', 'volume' (DataFrames indexed by Date).
    """
    symbols = _normalize_tickers(tickers)
    if not symbols:
        raise ValueError("Ticker list cannot be empty.")

    end_dt = datetime.today() + timedelta(days=1)
    start_dt = end_dt - timedelta(days=int(years * 365.25) + 45)
    start_str = start_dt.strftime("%Y-%m-%d")

    cache_key = hashlib.md5(f"{','.join(sorted(symbols))}|{years}".encode()).hexdigest()[:12]
    cache_path = CACHE_DIR / f"ohlcv_{cache_key}.parquet"

    raw_df: pd.DataFrame | None = None
    if not force_refresh and _is_fresh(cache_path, PRICE_CACHE_TTL):
        try:
            raw_df = pd.read_parquet(cache_path)
        except Exception:
            raw_df = None

    if raw_df is None:
        raw_df = yf.download(
            tickers=symbols,
            start=start_str,
            auto_adjust=True,
            progress=False,
            threads=True,
            group_by="column",
        )
        if raw_df is None or raw_df.empty:
            raise RuntimeError(f"Failed to download price data for {symbols}")
        # Ensure MultiIndex columns (Field, Ticker) even for single symbol
        if not isinstance(raw_df.columns, pd.MultiIndex):
            sym = symbols[0]
            raw_df.columns = pd.MultiIndex.from_product([raw_df.columns, [sym]])
        raw_df.index = pd.to_datetime(raw_df.index).tz_localize(None)
        raw_df.sort_index(inplace=True)
        try:
            raw_df.to_parquet(cache_path)
        except Exception:
            pass

    def _extract(field: str) -> pd.DataFrame:
        if field in raw_df.columns.get_level_values(0):
            sub = raw_df[field].copy()
        else:
            sub = pd.DataFrame(index=raw_df.index)
        # Keep only requested symbols in requested order
        present = [s for s in symbols if s in sub.columns]
        sub = sub[present].apply(pd.to_numeric, errors="coerce")
        sub.index = pd.to_datetime(sub.index).tz_localize(None)
        return sub.sort_index()

    close = _extract("Close")
    # Drop symbols that are entirely NaN
    valid_cols = [c for c in close.columns if close[c].dropna().shape[0] >= 30]
    if not valid_cols:
        raise RuntimeError(f"No valid historical price series found for {symbols}")

    return {
        "close": close[valid_cols],
        "open": _extract("Open")[valid_cols],
        "high": _extract("High")[valid_cols],
        "low": _extract("Low")[valid_cols],
        "volume": _extract("Volume")[valid_cols],
    }


def fetch_price_matrix(
    tickers: Iterable[str],
    years: int = 10,
    force_refresh: bool = False,
) -> pd.DataFrame:
    """Convenience helper returning adjusted Close price matrix."""
    return fetch_ohlcv_bundle(tickers, years=years, force_refresh=force_refresh)["close"]


def compute_returns(prices: pd.DataFrame, log_returns: bool = False) -> pd.DataFrame:
    """Compute aligned daily simple or log returns without look-ahead fill."""
    clean = prices.sort_index().ffill(limit=3)
    if log_returns:
        rets = np.log(clean / clean.shift(1))
    else:
        rets = clean.pct_change()
    return rets.dropna(how="all")
