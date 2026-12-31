"""One-shot cost-audited Track 2 historical bundle downloader.

Saves clean, human-readable Parquet files under `microstructure/data/raw/bundle_v1/`
ready for both local DuckDB/pandas research AND Google Drive archival backup.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

from microstructure.config import RAW_DIR
from microstructure.data.corporate_actions import fetch_corporate_actions
from microstructure.data.databento_client import GuardedDatabentoClient
from microstructure.data.sec_events import fetch_sec_material_events
from microstructure.data.universe import (
    ALL_TRACK2_SYMBOLS,
    LIQUID_STOCKS,
    NASDAQ_IMBALANCE_SYMBOLS,
)

BUNDLE_DIR = RAW_DIR / "bundle_v1"

# Exact verified download manifest (~$29.99 total from $125 free credit)
DATABENTO_MANIFEST = [
    {
        "filename": "equs_mini_ohlcv_1d_2024_2026.parquet",
        "dataset": "EQUS.MINI",
        "schema": "ohlcv-1d",
        "symbols": list(ALL_TRACK2_SYMBOLS),
        "start": "2024-01-01",
        "end": "2026-12-29",
        "description": "55 core leveraged ETFs + underlyings + liquid stocks, 3Y consolidated daily OHLCV",
    },
    {
        "filename": "equs_mini_ohlcv_1m_2024_2026.parquet",
        "dataset": "EQUS.MINI",
        "schema": "ohlcv-1m",
        "symbols": list(ALL_TRACK2_SYMBOLS),
        "start": "2024-01-01",
        "end": "2026-12-29",
        "description": "55 core tickers, 3Y consolidated SIP 1-minute OHLCV",
    },
    {
        "filename": "equs_mini_bbo_1m_2024_2026.parquet",
        "dataset": "EQUS.MINI",
        "schema": "bbo-1m",
        "symbols": list(ALL_TRACK2_SYMBOLS),
        "start": "2024-01-01",
        "end": "2026-12-29",
        "description": "55 core tickers, 3Y consolidated 1-minute top-of-book bid/ask quotes for exact spread slippage",
    },
    {
        "filename": "xnas_itch_statistics_2024_2026.parquet",
        "dataset": "XNAS.ITCH",
        "schema": "statistics",
        "symbols": list(NASDAQ_IMBALANCE_SYMBOLS),
        "start": "2024-01-01",
        "end": "2026-12-29",
        "description": "30 Nasdaq liquid symbols, 3Y official Nasdaq auction cross statistics",
    },
    {
        "filename": "xnas_itch_imbalance_2025_2026.parquet",
        "dataset": "XNAS.ITCH",
        "schema": "imbalance",
        "symbols": list(NASDAQ_IMBALANCE_SYMBOLS),
        "start": "2025-01-01",
        "end": "2026-12-29",
        "description": "30 Nasdaq liquid symbols, 2Y official NOII MOC/MOO auction imbalance stream",
    },
]


def _ensure_clean_parquet(df: pd.DataFrame, out_path: Path) -> int:
    """Save DataFrame cleanly with reset index so DuckDB & Google Drive reuse is seamless."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    clean = df.reset_index() if df.index.name else df
    clean.to_parquet(out_path, index=False)
    return len(clean)


def download_all(dry_run: bool = False) -> dict:
    BUNDLE_DIR.mkdir(parents=True, exist_ok=True)
    cli = GuardedDatabentoClient()
    summary: dict = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "dry_run": dry_run,
        "databento_items": [],
        "free_items": [],
        "total_quoted_usd": 0.0,
        "total_spent_this_run_usd": 0.0,
    }

    # 1. Pre-flight free quote check across all items
    print("=== Track 2 Bundle Pre-Flight Cost Audit ===")
    for item in DATABENTO_MANIFEST:
        out_path = BUNDLE_DIR / item["filename"]
        if out_path.exists():
            mb = out_path.stat().st_size / (1024 * 1024)
            print(f"[CACHED] {item['filename']:42s} ({mb:6.2f} MB) -> $0.0000")
            summary["databento_items"].append(
                {**item, "symbols": len(item["symbols"]), "status": "cached", "cost_usd": 0.0, "disk_mb": round(mb, 2)}
            )
            continue

        q = cli.quote_cost(
            dataset=item["dataset"],
            schema=item["schema"],
            symbols=item["symbols"],
            start=item["start"],
            end=item["end"],
        )
        summary["total_quoted_usd"] += q.cost_usd
        print(f"[QUOTE ] {item['filename']:42s} -> ${q.cost_usd:7.4f} ({q.billable_mb:7.2f} MB)")

        if dry_run:
            summary["databento_items"].append(
                {**item, "symbols": len(item["symbols"]), "status": "quoted_only", "cost_usd": round(q.cost_usd, 4)}
            )
            continue

        # Download directly to bundle_v1 path via cost-guarded client (single copy on disk)
        print(f"   Downloading {item['filename']}...")
        df, used_quote, cache_hit = cli.fetch_dataframe(
            dataset=item["dataset"],
            schema=item["schema"],
            symbols=item["symbols"],
            start=item["start"],
            end=item["end"],
            cache_path=out_path,
        )
        nrows = len(df)
        disk_mb = out_path.stat().st_size / (1024 * 1024)
        spent = 0.0 if (cache_hit or used_quote is None) else used_quote.cost_usd
        summary["total_spent_this_run_usd"] += spent
        print(f"   Saved {out_path.name}: {nrows:,} rows, {disk_mb:.2f} MB (charged ${spent:.4f})")
        summary["databento_items"].append(
            {
                "filename": item["filename"],
                "dataset": item["dataset"],
                "schema": item["schema"],
                "symbols": len(item["symbols"]),
                "start": item["start"],
                "end": item["end"],
                "status": "downloaded",
                "rows": nrows,
                "disk_mb": round(disk_mb, 2),
                "cost_usd": round(spent, 4),
            }
        )

    if not dry_run:
        # 2. Free SEC EDGAR 8-K/10-Q/10-K exact-timestamp filings
        print("\n=== Fetching Free SEC EDGAR Material Filings (8-K/10-Q/10-K) ===")
        sec_path = BUNDLE_DIR / "sec_edgar_events_2024_2026.parquet"
        sec_df = fetch_sec_material_events(LIQUID_STOCKS, output_path=sec_path)
        sec_mb = sec_path.stat().st_size / (1024 * 1024) if sec_path.exists() else 0.0
        print(f"   Saved {sec_path.name}: {len(sec_df):,} events ({sec_mb:.2f} MB, $0.00)")
        summary["free_items"].append(
            {"filename": sec_path.name, "rows": len(sec_df), "disk_mb": round(sec_mb, 2), "cost_usd": 0.0}
        )

        # 3. Free corporate actions (splits & cash dividends)
        print("\n=== Fetching Free Corporate Actions (Splits & Dividends) ===")
        ca_path = BUNDLE_DIR / "corporate_actions_2024_2026.parquet"
        ca_df = fetch_corporate_actions(ALL_TRACK2_SYMBOLS, output_path=ca_path)
        ca_mb = ca_path.stat().st_size / (1024 * 1024) if ca_path.exists() else 0.0
        print(f"   Saved {ca_path.name}: {len(ca_df):,} actions ({ca_mb:.2f} MB, $0.00)")
        summary["free_items"].append(
            {"filename": ca_path.name, "rows": len(ca_df), "disk_mb": round(ca_mb, 2), "cost_usd": 0.0}
        )

    summary["cumulative_ledger_usd"] = cli.spent_usd()
    manifest_out = BUNDLE_DIR / "MANIFEST.json"
    manifest_out.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(
        f"\nDone! Spent this run: ${summary['total_spent_this_run_usd']:.4f} | "
        f"Cumulative Track 2 ledger: ${summary['cumulative_ledger_usd']:.4f}"
    )
    return summary


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Download Track 2 historical dataset bundle.")
    parser.add_argument("--dry-run", action="store_true", help="Quote costs only without downloading.")
    args = parser.parse_args()
    download_all(dry_run=args.dry_run)
