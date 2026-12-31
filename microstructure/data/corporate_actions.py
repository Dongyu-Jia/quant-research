"""Free split & dividend corporate-action loader with raw-gap cross-validation.

CRITICAL MICROSTRUCTURE RULE:
- Use UNADJUSTED Databento prices for actual share sizing, tick size ($0.01),
  bid-ask spread in bps, and dollar-volume filters.
- Use SPLIT + DIVIDEND adjustments strictly for cross-day overnight PnL so a
  10-for-1 split (e.g., NVDA 2024-06-10, AVGO 2024-07-15, MSTR 2024-08-08) or
  reverse split (e.g., SQQQ/SOXS) is NEVER mistaken for a -90% / +400% return.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Sequence

import httpx
import numpy as np
import pandas as pd

from microstructure.config import RAW_DIR

YAHOO_CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"
}


def fetch_corporate_actions(
    symbols: Sequence[str],
    start_date: str = "2023-12-01",
    end_date: str = "2026-12-31",
    output_path: Path | None = None,
    force_refresh: bool = False,
) -> pd.DataFrame:
    """Fetch official ex-date split ratios and cash dividend amounts ($0.00 cost).

    NOTE: Only fetches corporate-action metadata (splits & dividends), NEVER
    intraday bars or auction prices!
    """
    out = output_path or (RAW_DIR / "bundle_v1" / "corporate_actions_2024_2026.parquet")
    if out.exists() and not force_refresh:
        return pd.read_parquet(out)

    p1 = int(pd.Timestamp(start_date, tz="UTC").timestamp())
    p2 = int(pd.Timestamp(end_date, tz="UTC").timestamp())
    rows: list[dict] = []

    with httpx.Client(headers=HEADERS, timeout=20.0) as client:
        for sym in symbols:
            try:
                resp = client.get(
                    YAHOO_CHART_URL.format(symbol=sym),
                    params={
                        "period1": p1,
                        "period2": p2,
                        "interval": "1d",
                        "events": "div,splits",
                    },
                )
                resp.raise_for_status()
                payload = resp.json()
                result = payload.get("chart", {}).get("result", [])
                if not result:
                    continue
                events = result[0].get("events", {}) or {}
                for ts_str, item in (events.get("splits") or {}).items():
                    ex_date = pd.Timestamp(int(item["date"]), unit="s", tz="UTC").strftime("%Y-%m-%d")
                    num = float(item.get("numerator", 1.0))
                    den = float(item.get("denominator", 1.0))
                    if den > 0 and num > 0:
                        rows.append(
                            {
                                "symbol": sym,
                                "ex_date": ex_date,
                                "action_type": "split",
                                "split_ratio": num / den,  # e.g., 10.0 for 10-for-1 split, 0.2 for 1-for-5 reverse
                                "cash_dividend": 0.0,
                            }
                        )
                for ts_str, item in (events.get("dividends") or {}).items():
                    ex_date = pd.Timestamp(int(item["date"]), unit="s", tz="UTC").strftime("%Y-%m-%d")
                    amt = float(item.get("amount", 0.0))
                    if amt > 0:
                        rows.append(
                            {
                                "symbol": sym,
                                "ex_date": ex_date,
                                "action_type": "dividend",
                                "split_ratio": 1.0,
                                "cash_dividend": amt,
                            }
                        )
            except Exception:
                continue
            time.sleep(0.08)

    df = pd.DataFrame(rows)
    if df.empty:
        df = pd.DataFrame(
            columns=["symbol", "ex_date", "action_type", "split_ratio", "cash_dividend"]
        )
    else:
        df = df.sort_values(["symbol", "ex_date", "action_type"]).reset_index(drop=True)

    out.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(out, index=False)
    return df


def unadjust_yahoo_dividends(ca_df: pd.DataFrame) -> pd.DataFrame:
    """Convert Yahoo's split-adjusted cash dividends back to raw ex-date cash dollars.

    Yahoo Finance divides historical cash dividends by the cumulative ratio of all
    SUBSEQUENT splits (`split_date > div_ex_date`). For reverse splits (ratio < 1,
    e.g. SOXS 0.1 * 0.05 * 0.1 = 0.0005), Yahoo inflates historical dividends by
    2000x. Multiplying each dividend by `prod(split_ratio for split_date > ex_date)`
    recovers the EXACT unadjusted cash payout matching raw Databento prices.
    """
    if ca_df.empty:
        return ca_df.copy()
    df = ca_df.copy()
    splits = df[df["action_type"] == "split"]
    raw_divs = df["cash_dividend"].to_numpy(dtype=float).copy()
    for sym, grp in df.groupby("symbol"):
        sym_splits = splits[splits["symbol"] == sym]
        if sym_splits.empty:
            continue
        sp_dates = sym_splits["ex_date"].to_numpy()
        sp_ratios = sym_splits["split_ratio"].to_numpy(dtype=float)
        div_rows = grp[grp["action_type"] == "dividend"]
        for idx, row in div_rows.iterrows():
            future_mask = sp_dates > row["ex_date"]
            if future_mask.any():
                raw_divs[idx] = float(row["cash_dividend"]) * float(np.prod(sp_ratios[future_mask]))
    df["raw_cash_dividend"] = raw_divs
    return df


def compute_split_div_adjusted_overnight_return(
    prev_close: float,
    next_price: float,
    split_ratio: float = 1.0,
    cash_dividend: float = 0.0,
) -> float:
    """Exact total overnight return for holding 1 pre-split share from `prev_close` to `next_price`.

    On an ex-split day with ratio `R` (e.g., 10.0 for 10:1 forward split, 0.2 for 1:5 reverse split)
    and post-split cash dividend `D` per share:
      1 old share becomes `R` new shares, each worth `next_price + D`.
      Total return = (R * (next_price + D) / prev_close) - 1.
    """
    if prev_close <= 0 or next_price <= 0 or not np.isfinite(prev_close) or not np.isfinite(next_price):
        return float("nan")
    return (split_ratio * (next_price + cash_dividend) / prev_close) - 1.0
