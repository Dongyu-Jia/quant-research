"""Fundamental, SEC EDGAR point-in-time FCF, and Wall Street analyst target fetchers."""

from __future__ import annotations

import json
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import requests
import yfinance as yf

from wealth_management.config import (
    CACHE_DIR,
    META_CACHE_TTL,
    SEC_CACHE_TTL,
    SEC_USER_AGENT,
)

SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"
SEC_SUBMISSIONS_URL = "https://data.sec.gov/submissions/CIK{cik}.json"


def _is_fresh(path: Path, ttl: int) -> bool:
    return path.exists() and (time.time() - path.stat().st_mtime) < ttl


def _safe_float(val: Any) -> float | None:
    try:
        if val is None or (isinstance(val, float) and (np.isnan(val) or np.isinf(val))):
            return None
        f = float(val)
        return None if (np.isnan(f) or np.isinf(f)) else f
    except Exception:
        return None


def _normalize_dividend_yield(
    ticker_obj: yf.Ticker,
    raw_dy: float | None,
    info: dict[str, Any],
    price: float | None,
) -> float:
    """
    Compute accurate TTM dividend/distribution yield (decimal, e.g. 0.075 for 7.5%).
    Uses actual trailing-365d cash distributions from `t.dividends` first so high-income
    ETFs (QQQI, SCHD, TLT, SGOV), MLPs (EPD, MPLX), and BDCs (MAIN, ARCC, HTGC) are exact.
    """
    if price and price > 0:
        try:
            divs = ticker_obj.dividends
            if divs is not None and not divs.empty:
                idx = pd.to_datetime(divs.index).tz_localize(None)
                latest_dt = idx.max()
                # Only count if there was a payout within the past ~400 days
                if (pd.Timestamp.today() - latest_dt).days <= 400:
                    cutoff = latest_dt - pd.Timedelta(days=365)
                    ttm_sum = float(divs[idx > cutoff].sum())
                    ttm_yield = ttm_sum / float(price)
                    if 0.0 < ttm_yield <= 0.45:
                        return ttm_yield
        except Exception:
            pass

    info_yield = _safe_float(info.get("yield"))
    if info_yield is not None and 0.0 < info_yield <= 0.45:
        return info_yield

    trailing_dec = _safe_float(info.get("trailingAnnualDividendYield"))
    if trailing_dec is not None and 0.0 < trailing_dec <= 0.45:
        return trailing_dec

    div_rate = _safe_float(info.get("dividendRate"))
    if div_rate is not None and price and price > 0:
        calc = div_rate / price
        if 0.0 < calc <= 0.45:
            return calc

    if raw_dy is None or raw_dy <= 0:
        return 0.0
    return raw_dy / 100.0 if raw_dy > 0.45 else raw_dy / 100.0


def fetch_ticker_snapshot(ticker: str, force_refresh: bool = False) -> dict[str, Any]:
    """
    Fetch comprehensive snapshot for one ticker from yfinance:
    metadata, FCF & SBC history, analyst consensus targets, and recent Wall Street upgrades/downgrades.
    """
    sym = ticker.strip().upper()
    cache_path = CACHE_DIR / f"snapshot_{sym}.json"
    if not force_refresh and _is_fresh(cache_path, META_CACHE_TTL):
        try:
            return json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    t = yf.Ticker(sym)
    try:
        info = t.info or {}
    except Exception:
        info = {}

    price = _safe_float(info.get("currentPrice")) or _safe_float(info.get("regularMarketPrice")) or _safe_float(info.get("previousClose"))
    quote_type = str(info.get("quoteType") or "EQUITY").upper()
    is_etf = quote_type in {"ETF", "MUTUALFUND", "INDEX"}

    # Dividend yield normalized to decimal (actual TTM cash distributions preferred)
    div_yield = _normalize_dividend_yield(t, _safe_float(info.get("dividendYield")), info, price)

    # Cash flow extraction (stocks only)
    fcf_history: list[dict[str, Any]] = []
    latest_fcf = _safe_float(info.get("freeCashflow"))
    latest_sbc: float | None = None
    latest_buyback: float | None = None
    revenue_growth = _safe_float(info.get("revenueGrowth"))
    earnings_growth = _safe_float(info.get("earningsGrowth"))

    if not is_etf:
        try:
            cf = t.cashflow
            if cf is not None and not cf.empty:
                def _row_vals(candidates: list[str]) -> pd.Series | None:
                    for name in candidates:
                        if name in cf.index:
                            return cf.loc[name]
                    return None

                fcf_row = _row_vals(["Free Cash Flow"])
                ocf_row = _row_vals(["Operating Cash Flow", "Cash Flow From Continuing Operating Activities"])
                capex_row = _row_vals(["Capital Expenditure", "Purchase Of PPE"])
                sbc_row = _row_vals(["Stock Based Compensation"])
                bb_row = _row_vals(["Repurchase Of Capital Stock", "Common Stock Payments"])

                cols = sorted(cf.columns, reverse=True)
                for col in cols[:5]:
                    yr = str(col)[:10]
                    f_val = _safe_float(fcf_row[col]) if fcf_row is not None else None
                    if f_val is None and ocf_row is not None and capex_row is not None:
                        ocf_v = _safe_float(ocf_row[col])
                        cap_v = _safe_float(capex_row[col])
                        if ocf_v is not None and cap_v is not None:
                            f_val = ocf_v - abs(cap_v)
                    sbc_v = _safe_float(sbc_row[col]) if sbc_row is not None else None
                    bb_v = _safe_float(bb_row[col]) if bb_row is not None else None
                    if f_val is not None:
                        fcf_history.append(
                            {
                                "period_end": yr,
                                "fcf": f_val,
                                "sbc": abs(sbc_v) if sbc_v is not None else 0.0,
                                "true_fcf": f_val - (abs(sbc_v) if sbc_v is not None else 0.0),
                                "buyback": abs(bb_v) if bb_v is not None else 0.0,
                            }
                        )
                if fcf_history:
                    # Prefer official annual Cash Flow statement FCF over yfinance info['freeCashflow'],
                    # which can occasionally misreport single-quarter/TTM outliers (e.g., MSFT).
                    latest_fcf = fcf_history[0]["fcf"]
                    latest_sbc = fcf_history[0]["sbc"]
                    latest_buyback = fcf_history[0]["buyback"]
        except Exception:
            pass

    # Wall Street analyst target prices & institutional actions
    analyst_actions: list[dict[str, Any]] = []
    if not is_etf:
        try:
            ud = t.upgrades_downgrades
            if ud is not None and not ud.empty:
                ud_sorted = ud.sort_index(ascending=False).head(12)
                for dt_idx, row in ud_sorted.iterrows():
                    cur_pt = _safe_float(row.get("currentPriceTarget"))
                    pri_pt = _safe_float(row.get("priorPriceTarget"))
                    analyst_actions.append(
                        {
                            "date": str(dt_idx)[:10],
                            "firm": str(row.get("Firm", "")),
                            "to_grade": str(row.get("ToGrade", "")),
                            "from_grade": str(row.get("FromGrade", "")),
                            "action": str(row.get("Action", "")),
                            "price_target_action": str(row.get("priceTargetAction", "")),
                            "current_target": cur_pt if (cur_pt and cur_pt > 0) else None,
                            "prior_target": pri_pt if (pri_pt and pri_pt > 0) else None,
                        }
                    )
        except Exception:
            pass

    snapshot = {
        "ticker": sym,
        "name": str(info.get("shortName") or info.get("longName") or sym),
        "quote_type": quote_type,
        "is_etf": is_etf,
        "sector": str(info.get("sector") or info.get("category") or ("ETF" if is_etf else "Equity")),
        "industry": str(info.get("industry") or info.get("fundFamily") or ""),
        "currency": str(info.get("currency") or "USD"),
        "price": price,
        "market_cap": _safe_float(info.get("marketCap")),
        "total_assets": _safe_float(info.get("totalAssets")),
        "enterprise_value": _safe_float(info.get("enterpriseValue")),
        "shares_outstanding": _safe_float(info.get("sharesOutstanding")),
        "avg_volume": _safe_float(info.get("averageVolume")),
        "avg_dollar_volume": (
            (_safe_float(info.get("averageVolume")) or 0.0) * (price or 0.0)
            if price
            else None
        ),
        "beta": _safe_float(info.get("beta")),
        "dividend_yield": div_yield,
        "trailing_pe": _safe_float(info.get("trailingPE")),
        "forward_pe": _safe_float(info.get("forwardPE")),
        "price_to_book": _safe_float(info.get("priceToBook")),
        "trailing_eps": _safe_float(info.get("trailingEps")),
        "etf_yield": _safe_float(info.get("yield")),
        "expense_ratio": _safe_float(info.get("netExpenseRatio")),
        # FCF fields
        "free_cashflow": latest_fcf,
        "stock_based_comp": latest_sbc,
        "buyback_amount": latest_buyback,
        "revenue_growth": revenue_growth,
        "earnings_growth": earnings_growth,
        "fcf_history": fcf_history,
        # Wall Street Consensus (4.3)
        "analyst_target_mean": _safe_float(info.get("targetMeanPrice")),
        "analyst_target_median": _safe_float(info.get("targetMedianPrice")),
        "analyst_target_high": _safe_float(info.get("targetHighPrice")),
        "analyst_target_low": _safe_float(info.get("targetLowPrice")),
        "analyst_count": int(info["numberOfAnalystOpinions"])
        if info.get("numberOfAnalystOpinions")
        else 0,
        "recommendation_key": str(info.get("recommendationKey") or ""),
        "analyst_actions": analyst_actions,
        "fetched_at": time.strftime("%Y-%m-%d %H:%M:%S"),
    }

    try:
        cache_path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    return snapshot


def fetch_snapshots_batch(
    tickers: list[str],
    force_refresh: bool = False,
    max_workers: int = 8,
) -> dict[str, dict[str, Any]]:
    """Fetch ticker snapshots concurrently."""
    results: dict[str, dict[str, Any]] = {}
    with ThreadPoolExecutor(max_workers=min(max_workers, max(1, len(tickers)))) as pool:
        futs = {pool.submit(fetch_ticker_snapshot, sym, force_refresh): sym for sym in tickers}
        for fut in as_completed(futs):
            sym = futs[fut]
            try:
                results[sym] = fut.result()
            except Exception as exc:
                results[sym] = {
                    "ticker": sym,
                    "name": sym,
                    "quote_type": "UNKNOWN",
                    "is_etf": False,
                    "error": str(exc),
                }
    return results


# ---------------------------------------------------------------------------
# SEC EDGAR Point-in-Time Historical FCF (strictly timestamped by `filed` date)
# ---------------------------------------------------------------------------

def _load_sec_cik_map() -> dict[str, str]:
    cache_path = CACHE_DIR / "sec_cik_map.json"
    if _is_fresh(cache_path, SEC_CACHE_TTL):
        try:
            return json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            pass
    try:
        resp = requests.get(SEC_TICKERS_URL, headers={"User-Agent": SEC_USER_AGENT}, timeout=15)
        resp.raise_for_status()
        raw = resp.json()
        mapping = {
            str(item["ticker"]).upper(): str(item["cik_str"]).zfill(10)
            for item in raw.values()
        }
        cache_path.write_text(json.dumps(mapping), encoding="utf-8")
        return mapping
    except Exception:
        if cache_path.exists():
            return json.loads(cache_path.read_text(encoding="utf-8"))
        return {}


def fetch_sec_pit_fcf_series(ticker: str) -> pd.DataFrame:
    """
    Fetch historical annual Free Cash Flow (OCF - CapEx) from official SEC EDGAR XBRL API,
    indexed strictly by SEC `filed` publication date (ZERO look-ahead bias!).

    Returns DataFrame with columns: ['filed', 'end', 'ocf', 'capex', 'fcf', 'shares', 'fcf_per_share'].
    """
    sym = ticker.strip().upper()
    cache_path = CACHE_DIR / f"sec_pit_fcf_{sym}.parquet"
    if _is_fresh(cache_path, SEC_CACHE_TTL):
        try:
            df = pd.read_parquet(cache_path)
            df["filed"] = pd.to_datetime(df["filed"])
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

        def _extract_annual(namespace: dict, tags: list[str], unit: str = "USD") -> pd.DataFrame:
            rows = []
            for tag in tags:
                if tag not in namespace:
                    continue
                items = namespace[tag].get("units", {}).get(unit, [])
                for it in items:
                    form = str(it.get("form", ""))
                    if form not in {"10-K", "10-K/A"}:
                        continue
                    start_d = it.get("start")
                    end_d = it.get("end")
                    filed_d = it.get("filed")
                    val = _safe_float(it.get("val"))
                    if not end_d or not filed_d or val is None:
                        continue
                    # Keep ~full-year durations (~330-385 days) when start is present
                    if start_d:
                        dur = (pd.Timestamp(end_d) - pd.Timestamp(start_d)).days
                        if dur < 300 or dur > 400:
                            continue
                    rows.append({"end": end_d, "filed": filed_d, "val": val})
                if rows:
                    break
            if not rows:
                return pd.DataFrame()
            df = pd.DataFrame(rows)
            df["filed"] = pd.to_datetime(df["filed"])
            # For each fiscal end, keep the earliest 10-K filing date to reflect real-time publication
            df = df.sort_values("filed").groupby("end", as_index=False).first()
            return df

        ocf_df = _extract_annual(
            us_gaap,
            [
                "NetCashProvidedByUsedInOperatingActivities",
                "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
            ],
        )
        capex_df = _extract_annual(
            us_gaap,
            [
                "PaymentsToAcquirePropertyPlantAndEquipment",
                "PaymentsToAcquireProductiveAssets",
            ],
        )
        shares_df = _extract_annual(
            us_gaap,
            [
                "WeightedAverageNumberOfDilutedSharesOutstanding",
                "CommonStockSharesOutstanding",
            ],
            unit="shares",
        )
        if shares_df.empty:
            shares_df = _extract_annual(dei, ["EntityCommonStockSharesOutstanding"], unit="shares")

        if ocf_df.empty:
            return pd.DataFrame()

        merged = ocf_df.rename(columns={"val": "ocf", "filed": "filed_ocf"})
        if not capex_df.empty:
            merged = merged.merge(
                capex_df.rename(columns={"val": "capex", "filed": "filed_capex"}),
                on="end",
                how="left",
            )
            merged["capex"] = merged["capex"].fillna(0.0).abs()
            merged["filed"] = merged[["filed_ocf", "filed_capex"]].max(axis=1)
        else:
            merged["capex"] = 0.0
            merged["filed"] = merged["filed_ocf"]

        merged["fcf"] = merged["ocf"] - merged["capex"]

        if not shares_df.empty:
            merged = merged.merge(
                shares_df[["end", "val"]].rename(columns={"val": "shares"}),
                on="end",
                how="left",
            )
            merged["shares"] = merged["shares"].ffill().bfill()
            merged["fcf_per_share"] = np.where(
                merged["shares"] > 0, merged["fcf"] / merged["shares"], np.nan
            )
        else:
            merged["shares"] = np.nan
            merged["fcf_per_share"] = np.nan

        out = (
            merged[["filed", "end", "ocf", "capex", "fcf", "shares", "fcf_per_share"]]
            .dropna(subset=["filed", "fcf"])
            .sort_values("filed")
            .reset_index(drop=True)
        )
        out.to_parquet(cache_path)
        return out
    except Exception:
        return pd.DataFrame()


def fetch_recent_sec_filings(ticker: str, limit: int = 5) -> list[dict[str, str]]:
    """Fetch latest 8-K / 10-Q / 10-K filing headlines from SEC EDGAR submissions API."""
    sym = ticker.strip().upper()
    cik_map = _load_sec_cik_map()
    cik = cik_map.get(sym)
    if not cik:
        return []
    try:
        resp = requests.get(
            SEC_SUBMISSIONS_URL.format(cik=cik),
            headers={"User-Agent": SEC_USER_AGENT},
            timeout=10,
        )
        if resp.status_code != 200:
            return []
        recent = resp.json().get("filings", {}).get("recent", {})
        forms = recent.get("form", [])
        dates = recent.get("filingDate", [])
        descs = recent.get("primaryDocDescription", [])
        items = []
        for form, dt, desc in zip(forms, dates, descs):
            if form in {"8-K", "10-Q", "10-K"}:
                items.append(
                    {
                        "source": f"SEC EDGAR ({form})",
                        "published": str(dt),
                        "title": f"{sym} filed Form {form}" + (f": {desc}" if desc else ""),
                    }
                )
                if len(items) >= limit:
                    break
        return items
    except Exception:
        return []
