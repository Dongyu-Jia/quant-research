#!/usr/bin/env python3
"""
Stage 1 Live Asset & Dividend Integrity Audit Script (Reproducible Research)

Pulls fresh market data via yfinance for ANY candidate tickers & benchmarks, and computes:
  1. Actual trailing 12-month cash dividends & verified cash yield (never trusts metadata yield)
  2. Multi-year annual cash dividends per share & worst YoY dividend cut
  3. Manual DRIP vs. Simple Total Return vs. Raw Price Change (exposes yield-trap price decay)
  4. Valuation anchors (P/B, Trailing PE, Forward PE, EV/EBITDA)
  5. Peak-to-trough bear-market stress table (2008, 2018, 2020, 2022, 2025)
  6. Monthly return correlation matrix across candidates & benchmarks

Requirements: pip install yfinance pandas numpy
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta
from typing import Dict, List

import numpy as np
import pandas as pd
import yfinance as yf

BEAR_EPISODES = [
    ("2008_GFC", "2007-10-10", "2009-03-09"),
    ("2018_Q4", "2018-09-21", "2018-12-24"),
    ("2020_Covid", "2020-02-20", "2020-03-23"),
    ("2022_RateHike", "2022-01-04", "2022-10-12"),
    ("2025_Tariff", "2025-02-20", "2025-04-08"),
]


def audit_tickers(tickers: List[str], benchmarks: List[str], start: str, drip_window_years: float = 3.0) -> Dict:
    all_tks = list(dict.fromkeys(tickers + benchmarks))
    adj = yf.download(all_tks, start=start, auto_adjust=True, progress=False)["Close"]
    if isinstance(adj, pd.Series):
        adj = adj.to_frame(name=all_tks[0])

    # Determine latest date across downloaded series
    last_dt = adj.dropna(how="all").index[-1]
    ttm_start = last_dt - pd.Timedelta(days=365)
    drip_start = last_dt - pd.Timedelta(days=int(round(drip_window_years * 365.25)))

    assets_report: Dict[str, Dict] = {}
    for t in tickers:
        tk = yf.Ticker(t)
        h_raw = tk.history(start=start, auto_adjust=False)
        if h_raw.empty:
            continue
        # Normalize timezone to tz-naive for clean slicing
        if h_raw.index.tz is not None:
            h_raw.index = h_raw.index.tz_localize(None)

        px_now = float(h_raw["Close"].iloc[-1])
        divs = h_raw["Dividends"]
        ttm_div = float(divs.loc[divs.index > ttm_start].sum())
        ttm_yield = (ttm_div / px_now * 100.0) if px_now > 0 else 0.0

        # Annual cash dividends over last 7 complete calendar years
        end_yr = int(h_raw.index[-1].year)
        annual_divs = {}
        for yr in range(max(int(h_raw.index[0].year), end_yr - 6), end_yr + 1):
            sub_d = divs[divs.index.year == yr]
            if len(h_raw[h_raw.index.year == yr]) >= 200:
                annual_divs[str(yr)] = round(float(sub_d.sum()), 3)

        div_vals = list(annual_divs.values())
        yoy_changes = [
            (div_vals[i] / div_vals[i - 1] - 1.0) * 100.0
            for i in range(1, len(div_vals))
            if div_vals[i - 1] > 0
        ]
        min_yoy_div = round(min(yoy_changes), 1) if yoy_changes else None
        cum_div_growth = (
            round((div_vals[-1] / div_vals[0] - 1.0) * 100.0, 1)
            if len(div_vals) >= 2 and div_vals[0] > 0
            else None
        )

        # Manual DRIP vs Simple TR over recent window (default ~3 years)
        sub_drip = h_raw.loc[h_raw.index >= drip_start]
        p0 = float(sub_drip["Close"].iloc[0])
        p1 = float(sub_drip["Close"].iloc[-1])
        win_divs = float(sub_drip["Dividends"].sum())
        shares = 1.0
        for _, row in sub_drip.iterrows():
            if row["Dividends"] > 0 and row["Close"] > 0:
                shares += (shares * float(row["Dividends"])) / float(row["Close"])
        yrs_actual = max((sub_drip.index[-1] - sub_drip.index[0]).days / 365.25, 0.1)
        drip_mult = (shares * p1) / p0 if p0 > 0 else 1.0
        simple_mult = (p1 + win_divs) / p0 if p0 > 0 else 1.0

        # Full history CAGR & MaxDD from adjusted series
        s_adj = adj[t].dropna()
        full_yrs = max((s_adj.index[-1] - s_adj.index[0]).days / 365.25, 0.1)
        full_mult = float(s_adj.iloc[-1] / s_adj.iloc[0])
        full_cagr = (full_mult ** (1.0 / full_yrs) - 1.0) * 100.0
        full_mdd = float((s_adj / s_adj.cummax() - 1.0).min() * 100.0)
        full_vol = float(s_adj.pct_change().dropna().std() * np.sqrt(252) * 100.0)

        # Bear episode drawdowns
        bears = {}
        for name, d0, d1 in BEAR_EPISODES:
            ep = s_adj.loc[d0:d1]
            if len(ep) > 5 and ep.index[0] <= pd.Timestamp(d0) + pd.Timedelta(days=14):
                bears[name] = round(float((ep.iloc[-1] / ep.iloc[0] - 1.0) * 100.0), 1)

        info = tk.info or {}
        assets_report[t] = {
            "start_date": str(s_adj.index[0].date()),
            "end_date": str(s_adj.index[-1].date()),
            "price_usd": round(px_now, 2),
            "ttm_cash_div_usd": round(ttm_div, 2),
            "ttm_yield_pct": round(ttm_yield, 2),
            "trailing_pe": round(float(info["trailingPE"]), 2) if info.get("trailingPE") else None,
            "forward_pe": round(float(info["forwardPE"]), 2) if info.get("forwardPE") else None,
            "price_to_book": round(float(info["priceToBook"]), 2) if info.get("priceToBook") else None,
            "ev_to_ebitda": round(float(info["enterpriseToEbitda"]), 2) if info.get("enterpriseToEbitda") else None,
            "full_period_mult": round(full_mult, 2),
            "full_period_cagr_pct": round(full_cagr, 2),
            "full_period_vol_pct": round(full_vol, 2),
            "full_period_mdd_pct": round(full_mdd, 1),
            "recent_window_yrs": round(yrs_actual, 2),
            "recent_raw_price_chg_pct": round((p1 / p0 - 1.0) * 100.0, 1),
            "recent_simple_tr_pct": round((simple_mult - 1.0) * 100.0, 1),
            "recent_drip_cagr_pct": round((drip_mult ** (1.0 / yrs_actual) - 1.0) * 100.0, 2),
            "annual_divs": annual_divs,
            "min_yoy_div_pct": min_yoy_div,
            "cum_div_growth_pct": cum_div_growth,
            "bear_episodes_pct": bears,
        }

    # Monthly correlation matrix (using pairwise complete observations so new ETFs don't drop older history)
    mret = adj.resample("ME").last().pct_change()
    corr_df = mret[all_tks].corr().round(2)

    return {
        "as_of": str(last_dt.date()),
        "start_requested": start,
        "assets": assets_report,
        "monthly_correlations": {
            row: {col: (None if pd.isna(val) else float(val)) for col, val in corr_df.loc[row].items()}
            for row in tickers
            if row in corr_df.index
        },
    }


def main() -> None:
    p = argparse.ArgumentParser(description="Live Asset, Dividend Stability & Valuation Audit Tool")
    p.add_argument("--tickers", nargs="+", default=["EPD", "MPLX", "ARCC", "OBDC", "MAIN", "QQQI", "SCHD", "XLU"])
    p.add_argument("--benchmarks", nargs="+", default=["SPY", "QQQ", "BRK-B", "GLD"])
    p.add_argument("--start", default="2012-01-01", help="Start date YYYY-MM-DD")
    p.add_argument("--drip-years", type=float, default=3.0, help="Recent manual DRIP vs raw price audit window")
    p.add_argument("--json", action="store_true", help="Emit JSON output")
    args = p.parse_args()

    report = audit_tickers(args.tickers, args.benchmarks, args.start, args.drip_years)
    if args.json:
        print(json.dumps(report, indent=2))
        return

    print(f"=== LIVE ASSET AUDIT (as of {report['as_of']} | requested start {report['start_requested']}) ===\n")
    hdr = f"{'Tk':<6} {'Price':>7} {'TTMDiv':>7} {'Yield':>6} {'P/B':>5} {'FwdPE':>6} {'FullCAGR':>8} {'Vol':>6} {'MaxDD':>7} {'3Y_Px%':>7} {'3Y_DRIP':>8} {'MinDivYoY':>9}"
    print(hdr)
    print("-" * len(hdr))
    for t, d in report["assets"].items():
        pb = f"{d['price_to_book']:.2f}" if d["price_to_book"] is not None else "  -  "
        fpe = f"{d['forward_pe']:.1f}" if d["forward_pe"] is not None else "   -  "
        mdy = f"{d['min_yoy_div_pct']:+.1f}%" if d["min_yoy_div_pct"] is not None else "    -    "
        print(
            f"{t:<6} {d['price_usd']:>7.2f} {d['ttm_cash_div_usd']:>7.2f} {d['ttm_yield_pct']:>5.2f}% "
            f"{pb:>5} {fpe:>6} {d['full_period_cagr_pct']:>7.2f}% {d['full_period_vol_pct']:>5.1f}% "
            f"{d['full_period_mdd_pct']:>6.1f}% {d['recent_raw_price_chg_pct']:>+6.1f}% "
            f"{d['recent_drip_cagr_pct']:>+7.2f}% {mdy:>9}"
        )

    print("\n=== BEAR-MARKET PEAK-TO-TROUGH RETURNS (%) ===")
    for t, d in report["assets"].items():
        print(f"  {t:<6}: {d['bear_episodes_pct']}")

    print("\n=== MONTHLY RETURN CORRELATIONS (Pairwise Complete) ===")
    cols = list(dict.fromkeys(args.tickers + args.benchmarks))
    print("        " + " ".join(f"{c:>6}" for c in cols))
    for t in args.tickers:
        row = report["monthly_correlations"].get(t, {})
        vals = " ".join(f"{row.get(c):>6.2f}" if row.get(c) is not None else "     -" for c in cols)
        print(f"  {t:<6}{vals}")


if __name__ == "__main__":
    main()
