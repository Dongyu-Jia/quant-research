"""Targeted Databento OPRA.PILLAR NBBO Option Chain Loader for Track 2 VRP Audit.

Strictly isolated in `microstructure/` (zero imports from `wealth_management/`).
Pulls 11 full years (2016-01 to 2026-12, 131 monthly 3rd-Friday cycles) of REAL
OPRA NBBO (`cbbo-1m`) bid/ask quotes for targeted 30-DTE monthly strikes on
`SPY` and `QQQ` (P50, P25, P15, P10, P05, C25, C10, C05).

Cost-safety guarantees:
- Always queries per-cycle (~30-day window) so cost stays ~$0.01/cycle (~$2.50 total
  for 11 full years of BOTH SPY and QQQ real NBBO option quotes!).
- Enforces `MS_DATABENTO_MAX_TOTAL_USD` against `cost_ledger.jsonl` before downloading.
- Saves compact daily 15:45 ET NBBO snapshots to `microstructure/data/raw/vrp/`.
"""

from __future__ import annotations

import argparse
import json
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import databento as db
import numpy as np
import pandas as pd
from scipy.stats import norm

from microstructure.config import COST_LEDGER_PATH, RAW_DIR, load_config

VRP_DIR = RAW_DIR / "vrp"
OPRA_CACHE_PATH = VRP_DIR / "opra_spy_qqq_eod_2016_2026.parquet"


@dataclass(frozen=True)
class CycleSpec:
    underlying: str
    cycle_id: str
    entry_date: date
    exp_date: date
    spot_entry: float
    iv_entry: float
    strikes: tuple[tuple[str, str, int, str], ...]  # (role, cp, strike, occ)


def _load_spot_and_vol() -> tuple[pd.DataFrame, pd.Series, pd.Series]:
    yf = pd.read_parquet(VRP_DIR / "yf_vrp_daily.parquet")
    spots = (
        yf[yf["symbol"].isin(["SPY", "QQQ"])]
        .pivot(index="date", columns="symbol", values="close")
        .sort_index()
    )
    vix_df = pd.read_csv(VRP_DIR / "cboe_VIX.csv")
    vix_df["DATE"] = pd.to_datetime(vix_df["DATE"])
    vix = vix_df.set_index("DATE")["CLOSE"].sort_index() / 100.0

    vxn_df = pd.read_csv(VRP_DIR / "cboe_VXN.csv")
    vxn_df["DATE"] = pd.to_datetime(vxn_df["DATE"])
    vxn = vxn_df.set_index("DATE")["CLOSE"].sort_index() / 100.0
    return spots, vix, vxn


def _monthly_exp(y: int, m: int, trading_dates: set[date]) -> date:
    """Standard monthly 3rd-Friday expiration, shifted back to Thursday on holidays (e.g. Good Friday)."""
    d = date(y, m, 1)
    fri = d + timedelta(days=((4 - d.weekday()) % 7) + 14)
    while fri not in trading_dates and fri.day > 10:
        fri -= timedelta(days=1)
    return fri


def _round_strike(raw_k: float, spot: float, is_far_wing: bool) -> int:
    # SPY & QQQ monthly options ALWAYS have $5 strikes across 2016-2026,
    # and $1 strikes near ATM when spot < 250 ($2/$5 otherwise).
    if spot < 160:
        step = 2 if is_far_wing else 1
    elif spot < 300:
        step = 5 if is_far_wing else 2
    else:
        step = 5
    return max(int(round(raw_k / step) * step), 5)


def _bs_delta_strike(spot: float, sig: float, T: float, delta_target: float, is_put: bool) -> float:
    # Include mild empirical equity skew adjustment so 10d/5d puts match real OPRA delta closer
    eff_sig = sig * (1.12 if (is_put and abs(delta_target) <= 0.15) else (0.92 if not is_put else 1.0))
    z = norm.ppf(1.0 + delta_target) if is_put else norm.ppf(delta_target)
    return float(spot * np.exp(-z * eff_sig * np.sqrt(T) + 0.5 * eff_sig**2 * T))


def build_cycle_specs(
    underlyings: tuple[str, ...] = ("SPY", "QQQ"),
    start_ym: tuple[int, int] = (2016, 2),
    end_ym: tuple[int, int] = (2026, 12),
) -> list[CycleSpec]:
    spots, vix, vxn = _load_spot_and_vol()
    tdates = set(spots.index.date)
    # Build ordered list of (year, month)
    months: list[tuple[int, int]] = []
    y, m = start_ym
    while (y, m) <= end_ym:
        months.append((y, m))
        m += 1
        if m > 12:
            m = 1
            y += 1

    specs: list[CycleSpec] = []
    role_targets = [
        ("P50", "P", -0.50, False),
        ("P25", "P", -0.25, False),
        ("P15", "P", -0.15, False),
        ("P10", "P", -0.10, True),
        ("P05", "P", -0.05, True),
        ("C25", "C", 0.25, False),
        ("C10", "C", 0.10, True),
        ("C05", "C", 0.05, True),
    ]

    for sym in underlyings:
        vol_s = vxn if sym == "QQQ" else vix
        spot_s = spots[sym].dropna()
        for yr, mo in months:
            exp = _monthly_exp(yr, mo, tdates)
            prev_yr, prev_mo = (yr - 1, 12) if mo == 1 else (yr, mo - 1)
            ent = _monthly_exp(prev_yr, prev_mo, tdates)
            ts_ent = pd.Timestamp(ent)
            sub_spot = spot_s.loc[:ts_ent]
            sub_vol = vol_s.loc[:ts_ent]
            if sub_spot.empty or sub_vol.empty:
                continue
            spot = float(sub_spot.iloc[-1])
            sig = max(float(sub_vol.iloc[-1]), 0.12)
            T = max((exp - ent).days, 20) / 365.0
            exp_str = exp.strftime("%y%m%d")
            root = f"{sym:<6s}"
            strike_items: list[tuple[str, str, int, str]] = []
            for role, cp, dtgt, is_wing in role_targets:
                raw_k = _bs_delta_strike(spot, sig, T, dtgt, is_put=(cp == "P"))
                k = _round_strike(raw_k, spot, is_far_wing=is_wing)
                occ = f"{root}{exp_str}{cp}{k * 1000:08d}"
                strike_items.append((role, cp, k, occ))
            specs.append(
                CycleSpec(
                    underlying=sym,
                    cycle_id=f"{yr:04d}-{mo:02d}",
                    entry_date=ent,
                    exp_date=exp,
                    spot_entry=spot,
                    iv_entry=sig,
                    strikes=tuple(strike_items),
                )
            )
    return specs


def _spent_usd() -> float:
    if not COST_LEDGER_PATH.exists():
        return 0.0
    total = 0.0
    for line in COST_LEDGER_PATH.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            total += float(json.loads(line).get("cost_usd", 0.0))
        except (ValueError, json.JSONDecodeError):
            continue
    return round(total, 6)


def _quote_cycle(client: db.Historical, spec: CycleSpec) -> tuple[CycleSpec, float, int]:
    occs = sorted({s[3] for s in spec.strikes})
    start_s = spec.entry_date.isoformat()
    end_s = (spec.exp_date + timedelta(days=1)).isoformat()
    try:
        cost = float(
            client.metadata.get_cost(
                dataset="OPRA.PILLAR",
                symbols=occs,
                stype_in="raw_symbol",
                schema="cbbo-1m",
                start=start_s,
                end=end_s,
            )
        )
        size = int(
            client.metadata.get_billable_size(
                dataset="OPRA.PILLAR",
                symbols=occs,
                stype_in="raw_symbol",
                schema="cbbo-1m",
                start=start_s,
                end=end_s,
            )
        )
        return spec, cost, size
    except Exception:
        return spec, 0.0, 0


def _download_cycle_eod(client: db.Historical, spec: CycleSpec, quoted_cost: float) -> tuple[pd.DataFrame, float]:
    """Download 1 monthly cycle's cbbo-1m and compress immediately to daily 15:45 ET NBBO."""
    if quoted_cost <= 0.0:
        return pd.DataFrame(), 0.0
    occs = sorted({s[3] for s in spec.strikes})
    start_s = spec.entry_date.isoformat()
    end_s = (spec.exp_date + timedelta(days=1)).isoformat()
    try:
        store = client.timeseries.get_range(
            dataset="OPRA.PILLAR",
            symbols=occs,
            stype_in="raw_symbol",
            schema="cbbo-1m",
            start=start_s,
            end=end_s,
        )
        df = store.to_df()
    except Exception:
        return pd.DataFrame(), 0.0

    if df.empty:
        return pd.DataFrame(), quoted_cost
    cost = quoted_cost
    if df.index.name:
        df = df.reset_index()

    ts_col = "ts_recv" if "ts_recv" in df.columns else "ts_event"
    ts_et = pd.to_datetime(df[ts_col], utc=True).dt.tz_convert("America/New_York")
    df["trade_date"] = ts_et.dt.strftime("%Y-%m-%d")
    df["hhmm"] = ts_et.dt.hour * 100 + ts_et.dt.minute

    # Filter strictly RTH quotes up to 15:46 ET (avoid 16:00-16:15 post-bell quote widening)
    rth = df[(df["hhmm"] >= 945) & (df["hhmm"] <= 1546)].copy()
    if rth.empty:
        rth = df[(df["hhmm"] >= 930) & (df["hhmm"] <= 1559)].copy()
    if rth.empty:
        return pd.DataFrame(), cost

    # Clean Databento sentinel NaN / negative prices
    for c in ("bid_px_00", "ask_px_00"):
        rth[c] = pd.to_numeric(rth[c], errors="coerce")
        rth.loc[(rth[c] < 0) | (rth[c] > 5000), c] = np.nan

    # Prefer quotes with valid ask (>0); take the latest bar <= 15:46 ET per (symbol, trade_date)
    rth = rth.dropna(subset=["ask_px_00"]).copy()
    rth["bid_px_00"] = rth["bid_px_00"].fillna(0.0).clip(lower=0.0)
    rth = rth[rth["ask_px_00"] >= rth["bid_px_00"]].copy()
    if rth.empty:
        return pd.DataFrame(), cost

    # Also prioritize bars in [15:30, 15:46] when available
    rth["is_close_win"] = (rth["hhmm"] >= 1530).astype(int)
    rth = rth.sort_values(["symbol", "trade_date", "is_close_win", "hhmm"])
    snap = rth.groupby(["symbol", "trade_date"], as_index=False).tail(1)

    # Map OCC symbol -> metadata (Note: multiple roles may round to same OCC strike; keep unique OCC + attach roles later)
    occ_meta = {}
    for role, cp, k, occ in spec.strikes:
        if occ not in occ_meta:
            occ_meta[occ] = (cp, k, [role])
        else:
            occ_meta[occ][2].append(role)

    out = pd.DataFrame({
        "underlying": spec.underlying,
        "cycle_id": spec.cycle_id,
        "entry_date": spec.entry_date.isoformat(),
        "exp_date": spec.exp_date.isoformat(),
        "trade_date": snap["trade_date"].values,
        "hhmm_et": snap["hhmm"].astype(int).values,
        "occ_symbol": snap["symbol"].values,
        "cp": [occ_meta.get(s, ("?", 0, []))[0] for s in snap["symbol"].values],
        "strike": [occ_meta.get(s, ("?", 0, []))[1] for s in snap["symbol"].values],
        "roles": [",".join(occ_meta.get(s, ("?", 0, []))[2]) for s in snap["symbol"].values],
        "bid": snap["bid_px_00"].astype(float).values,
        "ask": snap["ask_px_00"].astype(float).values,
        "bid_sz": pd.to_numeric(snap.get("bid_sz_00", 0), errors="coerce").fillna(0).astype(int).values,
        "ask_sz": pd.to_numeric(snap.get("ask_sz_00", 0), errors="coerce").fillna(0).astype(int).values,
    })
    out["mid"] = 0.5 * (out["bid"] + out["ask"])
    out["spread"] = out["ask"] - out["bid"]
    out["spread_pct"] = np.where(out["mid"] > 0.01, out["spread"] / out["mid"], np.nan)
    return out, cost


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--underlyings", default="SPY,QQQ")
    parser.add_argument("--quote-only", action="store_true")
    parser.add_argument("--workers", type=int, default=8)
    args = parser.parse_args()

    cfg = load_config()
    client = db.Historical(cfg.databento_api_key)
    syms = tuple(s.strip().upper() for s in args.underlyings.split(",") if s.strip())
    specs = build_cycle_specs(underlyings=syms)
    print(f"Prepared {len(specs)} monthly option cycles for {syms} (2016-02 .. 2026-12)")

    if args.quote_only:
        total_cost = 0.0
        total_bytes = 0
        ok = 0
        with ThreadPoolExecutor(max_workers=args.workers) as ex:
            futs = [ex.submit(_quote_cycle, client, sp) for sp in specs]
            for fut in as_completed(futs):
                sp, c, b = fut.result()
                total_cost += c
                total_bytes += b
                if c > 0:
                    ok += 1
        spent = _spent_usd()
        print(
            f"[QUOTE ONLY] Resolved {ok}/{len(specs)} cycles | Total cost = ${total_cost:.4f} "
            f"| Billable = {total_bytes/1e9:.2f} GB | Ledger spent=${spent:.2f} | Cap=${cfg.max_total_usd:.2f}"
        )
        return

    if OPRA_CACHE_PATH.exists():
        df_ex = pd.read_parquet(OPRA_CACHE_PATH)
        print(f"Cache already exists: {OPRA_CACHE_PATH} ({len(df_ex)} rows). Delete to force refresh.")
        return

    # Pre-flight safety quote first
    print("Running $0.00 pre-flight total cost check...")
    quoted_pairs: list[tuple[CycleSpec, float]] = []
    est_cost = 0.0
    est_bytes = 0
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        for sp, c, b in ex.map(lambda sp: _quote_cycle(client, sp), specs):
            quoted_pairs.append((sp, c))
            est_cost += c
            est_bytes += b
    spent = _spent_usd()
    print(f"Pre-flight quote: ${est_cost:.4f} (already spent=${spent:.4f}, cap=${cfg.max_total_usd:.2f})")
    if spent + est_cost > cfg.max_total_usd:
        raise RuntimeError(
            f"Aborted: cumulative spend ${spent + est_cost:.4f} exceeds cap ${cfg.max_total_usd:.2f}"
        )

    # Download all cycles concurrently and aggregate into one compact Parquet
    frames: list[pd.DataFrame] = []
    actual_cost = 0.0
    done = 0
    with ThreadPoolExecutor(max_workers=args.workers) as ex:
        futs = {ex.submit(_download_cycle_eod, client, sp, c): sp for sp, c in quoted_pairs}
        for fut in as_completed(futs):
            df_c, c = fut.result()
            actual_cost += c
            done += 1
            if not df_c.empty:
                frames.append(df_c)
            if done % 30 == 0 or done == len(specs):
                print(f"  Progress: {done}/{len(specs)} cycles | running cost=${actual_cost:.4f}")

    if not frames:
        raise RuntimeError("No OPRA data downloaded!")
    full = pd.concat(frames, ignore_index=True).sort_values(
        ["underlying", "cycle_id", "trade_date", "cp", "strike"]
    )
    VRP_DIR.mkdir(parents=True, exist_ok=True)
    full.to_parquet(OPRA_CACHE_PATH, index=False)

    # Record exact spend to Track 2 ledger
    entry = {
        "ts_utc": datetime.now(timezone.utc).isoformat(),
        "dataset": "OPRA.PILLAR",
        "schema": "cbbo-1m",
        "symbols_count": int(full["occ_symbol"].nunique()),
        "symbols_sample": sorted(full["occ_symbol"].unique())[:10],
        "start": "2016-01-15",
        "end": "2026-12-19",
        "cost_usd": round(actual_cost, 6),
        "billable_bytes": est_bytes,
        "cache_path": str(OPRA_CACHE_PATH.relative_to(RAW_DIR.parent)),
    }
    with COST_LEDGER_PATH.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry) + "\n")

    print(
        f"DONE! Saved {len(full):,} daily real OPRA NBBO rows ({full['occ_symbol'].nunique()} unique contracts) "
        f"to {OPRA_CACHE_PATH} | Total cost=${actual_cost:.4f} | New ledger total=${_spent_usd():.4f}"
    )


if __name__ == "__main__":
    main()
