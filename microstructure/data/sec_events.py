"""Free official SEC EDGAR 8-K / 10-Q / 10-K filing-timestamp loader.

Provides the mandatory adverse-selection filter for Track 2 microstructure strategies:
never fade a closing-auction spike or intraday extreme caused by a fresh corporate
material event (earnings release Item 2.02, M&A, offering, guidance, etc.).

Uses exact `acceptanceDateTime` (UTC -> US/Eastern) from SEC EDGAR submissions JSON
so backtests have ZERO look-ahead bias.
"""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Sequence

import httpx
import pandas as pd

from microstructure.config import RAW_DIR, load_config

SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik:010d}.json"
MATERIAL_FORMS = frozenset({"8-K", "8-K/A", "6-K", "10-Q", "10-K", "S-3", "424B5"})


def _sec_headers() -> dict[str, str]:
    cfg = load_config()
    return {
        "User-Agent": cfg.sec_user_agent,
        "Accept-Encoding": "gzip, deflate",
    }


def fetch_ticker_cik_map(cache_path: Path | None = None) -> dict[str, int]:
    """Fetch official SEC ticker -> integer CIK map (cached locally)."""
    target = cache_path or (RAW_DIR / "sec_company_tickers.json")
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists():
        data = json.loads(target.read_text(encoding="utf-8"))
    else:
        with httpx.Client(headers=_sec_headers(), timeout=20.0) as client:
            resp = client.get(SEC_TICKERS_URL)
            resp.raise_for_status()
            data = resp.json()
        target.write_text(json.dumps(data), encoding="utf-8")

    mapping: dict[str, int] = {}
    for entry in data.values():
        tkr = str(entry.get("ticker", "")).upper().strip()
        cik = entry.get("cik_str")
        if tkr and cik is not None:
            mapping[tkr] = int(cik)
    return mapping


def _extract_filings_from_block(symbol: str, block: dict) -> list[dict]:
    forms = block.get("form", [])
    acc_dts = block.get("acceptanceDateTime", [])
    filing_dates = block.get("filingDate", [])
    items = block.get("items", [])
    acc_nums = block.get("accessionNumber", [])
    primary_docs = block.get("primaryDocDescription", [])
    rows: list[dict] = []
    n = min(len(forms), len(acc_dts), len(filing_dates))
    for i in range(n):
        form = str(forms[i]).strip()
        if form not in MATERIAL_FORMS:
            continue
        acc_ts = str(acc_dts[i]).strip()
        if not acc_ts:
            continue
        raw_items = items[i] if i < len(items) else []
        if isinstance(raw_items, list):
            items_str = ",".join(str(x) for x in raw_items)
        else:
            items_str = str(raw_items)
        rows.append(
            {
                "symbol": symbol,
                "form": form,
                "filing_date": str(filing_dates[i]),
                "acceptance_ts_utc": acc_ts,
                "items": items_str,
                "is_earnings_item": "2.02" in items_str or form in {"10-Q", "10-K"},
                "accession_number": str(acc_nums[i]) if i < len(acc_nums) else "",
                "description": str(primary_docs[i]) if i < len(primary_docs) else "",
            }
        )
    return rows


def fetch_sec_material_events(
    symbols: Sequence[str],
    start_date: str = "2023-12-01",
    end_date: str = "2026-12-31",
    output_path: Path | None = None,
    force_refresh: bool = False,
) -> pd.DataFrame:
    """Download exact-timestamp SEC 8-K/10-Q/10-K/6-K events for corporate stocks."""
    out = output_path or (RAW_DIR / "bundle_v1" / "sec_edgar_events_2024_2026.parquet")
    if out.exists() and not force_refresh:
        return pd.read_parquet(out)

    cik_map = fetch_ticker_cik_map()
    all_rows: list[dict] = []

    with httpx.Client(headers=_sec_headers(), timeout=25.0) as client:
        for sym in symbols:
            cik = cik_map.get(sym.upper())
            if cik is None:
                continue  # ETFs or foreign tickers without standard US CIK mapping
            url = SEC_SUBMISSIONS_URL.format(cik=cik)
            try:
                resp = client.get(url)
                resp.raise_for_status()
                payload = resp.json()
            except Exception:
                continue

            recent = payload.get("filings", {}).get("recent", {})
            all_rows.extend(_extract_filings_from_block(sym.upper(), recent))

            # Check older archived filing JSON files if recent doesn't cover start_date
            older_files = payload.get("filings", {}).get("files", [])
            for fmeta in older_files:
                f_to = str(fmeta.get("filingTo", ""))
                f_from = str(fmeta.get("filingFrom", ""))
                fname = fmeta.get("name")
                if not fname or (f_to and f_to < start_date) or (f_from and f_from > end_date):
                    continue
                time.sleep(0.14)  # Respect SEC EDGAR 10 req/sec fair-access limit
                try:
                    r2 = client.get(f"https://data.sec.gov/submissions/{fname}")
                    r2.raise_for_status()
                    all_rows.extend(_extract_filings_from_block(sym.upper(), r2.json()))
                except Exception:
                    continue

            time.sleep(0.14)  # Respect SEC fair-access rate limit

    df = pd.DataFrame(all_rows)
    if df.empty:
        return df

    df["acceptance_ts_utc"] = pd.to_datetime(df["acceptance_ts_utc"], utc=True, errors="coerce")
    df = df.dropna(subset=["acceptance_ts_utc"]).copy()
    df["acceptance_ts_et"] = df["acceptance_ts_utc"].dt.tz_convert("America/New_York")
    df["event_date_et"] = df["acceptance_ts_et"].dt.strftime("%Y-%m-%d")
    df = df[(df["event_date_et"] >= start_date) & (df["event_date_et"] <= end_date)]
    df = df.drop_duplicates(subset=["symbol", "accession_number"]).sort_values(
        ["symbol", "acceptance_ts_utc"]
    ).reset_index(drop=True)

    out.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(out, index=False)
    return df


def build_news_blackout_mask(
    events_df: pd.DataFrame,
    symbols: Sequence[str],
    trading_dates: Sequence[str],
    decision_time_et: str = "15:50:00",
    lookback_hours: float = 24.0,
) -> pd.DataFrame:
    """Return boolean DataFrame (index=trading_dates, columns=symbols).

    True means a material SEC filing (8-K/10-Q/10-K/S-3/424B5) was published
    STRICTLY BEFORE `(date, decision_time_et)` within `lookback_hours`.
    Zero look-ahead: filings published AFTER `decision_time_et` (e.g., 16:05
    after-hours earnings) are NOT known at 15:50 and will flag the NEXT day's
    session, never the current close!
    """
    mask = pd.DataFrame(False, index=list(trading_dates), columns=list(symbols))
    if events_df.empty:
        return mask

    ev = events_df.copy()
    ev["acceptance_ts_et"] = pd.to_datetime(ev["acceptance_ts_utc"], utc=True).dt.tz_convert(
        "America/New_York"
    )
    decision_ts = pd.DatetimeIndex(
        [pd.Timestamp(f"{d} {decision_time_et}", tz="America/New_York") for d in trading_dates]
    )
    lookback_td = pd.Timedelta(hours=lookback_hours)

    for sym, grp in ev.groupby("symbol"):
        if sym not in mask.columns:
            continue
        ts_arr = grp["acceptance_ts_et"].sort_values()
        for d_str, dec_t in zip(trading_dates, decision_ts):
            win_start = dec_t - lookback_td
            # Strictly <= dec_t (known at decision time) and >= dec_t - lookback_hours
            if ((ts_arr >= win_start) & (ts_arr <= dec_t)).any():
                mask.at[d_str, sym] = True
    return mask
