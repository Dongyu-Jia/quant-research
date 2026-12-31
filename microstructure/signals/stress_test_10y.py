"""$0.00 10-Year (2016-2026) Bear-Market Stress Test for Multi-Horizon Maker Vol-Band.

Strictly isolated in `microstructure/` (zero imports from `wealth_management/`).
Tests our locked multi-horizon Maker Volatility-Band parameters (NO parameter
re-optimization!) across 11 full years (2016-2026) including:
  - 2018 Q4 Fed tightening selloff (-20%)
  - 2020 Q1 COVID crash (-30%)
  - 2022 full-year rate-hike bear market (QQQ -33%, protracted 9-month downtrend!)
  - 2025 April tariff crash (-22.7%)
  - 2026 Out-of-Sample

Eliminates three classic backtest traps:
1. Hindsight / Selection Bias: Tests BOTH `QQQ/SPY` (zero stock-selection bias) AND
   `JAN2016_GIANTS_16` (16 biggest US FCF blue chips ALREADY known in Jan 2016,
   including real 10Y laggards INTC, DIS, JNJ, PG, PEP — NO NVDA cherry-picking!),
   alongside our Databento `QUALITY_FCF_10` pool for apples-to-apples comparison.
2. Fake Constant T-Bill Rate: Uses REAL daily historical 3-month US Treasury yields
   from FRED (`DGS3MO`, ~0.1% in 2020-21, ~5.3% in 2023-24, ~4.3% in 2025-26).
3. Same-Day OHLC Ordering Bias: On daily bars, NEVER allows same-day limit-sell
   take-profit on entry day (strictly starts sell checks at `t + 1` -> conservative).
"""

from __future__ import annotations

import io
import time
from dataclasses import dataclass
from pathlib import Path

import httpx
import numpy as np
import pandas as pd

from microstructure.config import RAW_DIR

STRESS_DIR = RAW_DIR / "stress_10y"

# Pool 1: Zero stock-selection bias (pure broad US equity indices)
INDEX_POOL: tuple[str, ...] = ("QQQ", "SPY")

# Pool 2: 16 largest cash-flow US blue chips ALREADY known in Jan 2016 (includes laggards INTC, DIS, PEP, JNJ!)
JAN2016_GIANTS_16: tuple[str, ...] = (
    "AAPL", "MSFT", "GOOGL", "AMZN", "META", "JNJ", "PG", "JPM",
    "V", "WMT", "HD", "UNH", "DIS", "INTC", "CSCO", "COST",
)

# Pool 3: Same 10 FCF tech/blue chips from 3Y 1-min Databento study (for 2024-2026 overlap audit)
DATABENTO_FCF_10: tuple[str, ...] = (
    "MSFT", "AAPL", "GOOGL", "AMZN", "META", "COST", "AVGO", "ADBE", "QCOM", "NVDA"
)

# Pool 4: Diversified US Sector + Index ETFs (zero single-stock risk, zero selection bias)
SECTOR_ETF_POOL: tuple[str, ...] = ("QQQ", "SPY", "XLK", "XLF", "XLV", "XLI", "XLP", "SMH")

YAHOO_CHART_URL = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
FRED_DGS3MO_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS3MO"
HEADERS = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"}


def fetch_10y_daily_ohlcv(
    symbols: tuple[str, ...],
    start: str = "2015-09-01",
    end: str = "2026-12-30",
) -> pd.DataFrame:
    """Download split+dividend adjusted 10Y daily OHLCV ($0.00 cost, cached locally)."""
    STRESS_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = STRESS_DIR / "ohlcv_1d_2015_2026.parquet"
    existing = pd.read_parquet(cache_path) if cache_path.exists() else pd.DataFrame()
    have_syms = set(existing["symbol"].unique()) if not existing.empty else set()
    missing = [s for s in symbols if s not in have_syms]

    if missing:
        p1 = int(pd.Timestamp(start, tz="UTC").timestamp())
        p2 = int(pd.Timestamp(end, tz="UTC").timestamp())
        frames = [existing] if not existing.empty else []
        with httpx.Client(headers=HEADERS, timeout=20.0) as client:
            for sym in missing:
                resp = client.get(
                    YAHOO_CHART_URL.format(symbol=sym),
                    params={"period1": p1, "period2": p2, "interval": "1d"},
                )
                resp.raise_for_status()
                res = resp.json()["chart"]["result"][0]
                ts = res["timestamp"]
                q = res["indicators"]["quote"][0]
                adj = res["indicators"]["adjclose"][0]["adjclose"]
                df = pd.DataFrame(
                    {
                        "trade_date": [pd.Timestamp(t, unit="s", tz="UTC").strftime("%Y-%m-%d") for t in ts],
                        "symbol": sym,
                        "open": q["open"],
                        "high": q["high"],
                        "low": q["low"],
                        "close": q["close"],
                        "adj_close": adj,
                        "volume": q["volume"],
                    }
                ).dropna(subset=["open", "high", "low", "close", "adj_close"])
                # Apply exact total-return adjustment ratio across O/H/L/C so splits & divs never distort anchors
                ratio = df["adj_close"] / df["close"].replace(0, np.nan)
                for col in ("open", "high", "low", "close"):
                    df[col] = df[col] * ratio
                df = df.drop_duplicates(subset=["trade_date"]).sort_values("trade_date")
                frames.append(df[["trade_date", "symbol", "open", "high", "low", "close", "volume"]])
                time.sleep(0.08)
        existing = pd.concat(frames, ignore_index=True).sort_values(["symbol", "trade_date"]).reset_index(drop=True)
        existing.to_parquet(cache_path, index=False)

    return existing[existing["symbol"].isin(symbols)].copy()


def fetch_fred_tbill_daily() -> pd.Series:
    """Fetch official historical daily 3-month US Treasury yield (`DGS3MO`, $0.00)."""
    STRESS_DIR.mkdir(parents=True, exist_ok=True)
    cache_path = STRESS_DIR / "fred_dgs3mo.parquet"
    if cache_path.exists():
        df = pd.read_parquet(cache_path)
    else:
        with httpx.Client(headers=HEADERS, timeout=20.0) as client:
            resp = client.get(FRED_DGS3MO_URL)
            resp.raise_for_status()
        df = pd.read_csv(io.StringIO(resp.text))
        df.columns = ["trade_date", "rate_pct"]
        df["rate_pct"] = pd.to_numeric(df["rate_pct"], errors="coerce").ffill().fillna(0.0)
        df.to_parquet(cache_path, index=False)
    s = df.set_index("trade_date")["rate_pct"] / 100.0
    return s


@dataclass(frozen=True)
class StressConfig:
    name: str
    symbols: tuple[str, ...]
    horizon_days: int
    anchor_window: int
    k_buy: float
    k_sell: float
    max_pos_weight: float = 0.20
    # Optional panic/crash regime filter: e.g., require 20d realized vol below extreme spike or scale size by target vol
    vol_target_sizing: bool = False


def run_10y_maker_backtest(
    cfg: StressConfig,
    ohlcv: pd.DataFrame,
    tbill_annual: pd.Series,
    all_dates: pd.Index,
    qqq_ret: pd.Series,
) -> dict:
    date_list = sorted(all_dates)
    d_to_i = {d: i for i, d in enumerate(date_list)}
    n_days = len(date_list)

    slot_w = min(1.0 / max(len(cfg.symbols), 1), cfg.max_pos_weight)
    daily_gross = np.zeros(n_days, dtype=np.float64)
    daily_cost = np.zeros(n_days, dtype=np.float64)
    daily_inv = np.zeros(n_days, dtype=np.float64)
    trade_log: list[dict] = []

    long_w = min(0.85, cfg.horizon_days / 30.0)
    sqrt_h = np.sqrt(float(cfg.horizon_days))

    for sym, grp in ohlcv[ohlcv["symbol"].isin(cfg.symbols)].groupby("symbol", sort=False):
        g = grp.sort_values("trade_date").reset_index(drop=True)
        op = g["open"].to_numpy(dtype=float)
        hi = g["high"].to_numpy(dtype=float)
        lo = g["low"].to_numpy(dtype=float)
        cl = g["close"].to_numpy(dtype=float)
        dates = g["trade_date"].to_numpy()

        # Strictly t-1 lagged Yang-Zhang / Parkinson + Close-to-Close volatility forecast
        cc = pd.Series(cl).pct_change()
        # Parkinson intraday range estimator (strictly lagged!)
        pk_1d = np.sqrt((np.log(hi / np.maximum(lo, 1e-9)) ** 2) / (4.0 * np.log(2.0)))
        pk_s = pd.Series(pk_1d).clip(lower=0.004, upper=0.15)
        rv5 = pk_s.rolling(5, min_periods=3).mean().shift(1)
        rv20 = pk_s.rolling(20, min_periods=10).mean().shift(1)
        cc20 = cc.rolling(20, min_periods=10).std(ddof=1).shift(1)
        cc60 = cc.rolling(60, min_periods=20).std(ddof=1).shift(1)
        s_short = (0.45 * rv5 + 0.35 * rv20 + 0.20 * cc20).clip(0.005, 0.08).to_numpy()
        s_long = (0.25 * rv20 + 0.35 * cc20 + 0.40 * cc60.fillna(cc20)).clip(0.006, 0.08).to_numpy()
        sigma_h = ((1.0 - long_w) * s_short + long_w * s_long) * sqrt_h

        # Strictly t-1 lagged EMA anchor
        anchor = pd.Series(cl).ewm(span=cfg.anchor_window, adjust=False, min_periods=max(2, cfg.anchor_window // 2)).mean().shift(1).to_numpy()

        in_pos = False
        entry_px = 0.0
        entry_date = ""
        sell_limit_px = 0.0
        hold_days = 0
        pos_w = slot_w

        for k in range(len(dates)):
            d = str(dates[k])
            if d not in d_to_i:
                continue
            di = d_to_i[d]
            if not (np.isfinite(sigma_h[k]) and np.isfinite(anchor[k]) and anchor[k] > 0):
                continue

            if in_pos:
                hold_days += 1
                daily_inv[di] += pos_w
                prev_c = cl[k - 1]
                # Strict trade-through: high > sell_limit_px
                if hi[k] > sell_limit_px:
                    exit_px = max(op[k], sell_limit_px)
                    exit_type = "limit_maker"
                    exit_cost_bps = 0.5  # passive Maker IBKR fee
                    exited = True
                elif hold_days >= cfg.horizon_days:
                    exit_px = cl[k]
                    exit_type = "timeout_eod"
                    exit_cost_bps = 2.5  # conservative EOD exit half-spread + fee
                    exited = True
                else:
                    exited = False
                    daily_gross[di] += pos_w * (cl[k] / prev_c - 1.0)

                if exited:
                    daily_gross[di] += pos_w * (exit_px / prev_c - 1.0)
                    daily_cost[di] += pos_w * (exit_cost_bps / 10_000.0)
                    tot_ret = (exit_px / entry_px) - 1.0
                    trade_log.append(
                        {
                            "symbol": sym,
                            "entry_date": entry_date,
                            "exit_date": d,
                            "hold_days": hold_days,
                            "exit_type": exit_type,
                            "net_bps": tot_ret * 10_000.0 - (0.5 + exit_cost_bps),
                        }
                    )
                    in_pos = False
                continue

            # Not in position: check strict passive Maker Buy Limit (`lo[k] < buy_limit_px`)
            buy_limit = anchor[k] * (1.0 - cfg.k_buy * sigma_h[k])
            if lo[k] < buy_limit:
                # If gapped below limit at open, fill at open (strictly realistic!); else fill at limit
                entry_px = min(op[k], buy_limit)
                # Optional inverse-vol sizing so 2020/2022 vol spikes automatically trim position size
                if cfg.vol_target_sizing:
                    ann_v = ((1.0 - long_w) * s_short[k] + long_w * s_long[k]) * np.sqrt(252.0)
                    pos_w = slot_w * min(1.25, 0.25 / max(ann_v, 0.12))
                else:
                    pos_w = slot_w
                daily_inv[di] += pos_w
                daily_cost[di] += pos_w * (0.5 / 10_000.0)
                # CONSERVATIVE: never assume same-day high hit after entry on daily OHLC!
                # Mark-to-market to close of entry day and start limit-sell checks at t+1.
                daily_gross[di] += pos_w * (cl[k] / entry_px - 1.0)
                entry_date = d
                hold_days = 0
                sell_limit_px = anchor[k] * (1.0 + cfg.k_sell * sigma_h[k])
                in_pos = True

    idx = pd.Index(date_list)
    rf_daily = tbill_annual.reindex(idx).ffill().fillna(0.02) / 252.0
    net_r = pd.Series(daily_gross - daily_cost, index=idx)
    inv_s = pd.Series(daily_inv, index=idx)
    tot_r = net_r + (1.0 - inv_s).clip(lower=0.0) * rf_daily
    ex_r = tot_r - rf_daily
    tdf = pd.DataFrame(trade_log)

    return {
        "name": cfg.name,
        "full_10y": _stats(ex_r, tot_r, inv_s, qqq_ret, rf_daily, tdf),
        "bear_2022": _slice_stats(ex_r, tot_r, inv_s, qqq_ret, rf_daily, tdf, "2022-01-01", "2022-12-31"),
        "covid_2020": _slice_stats(ex_r, tot_r, inv_s, qqq_ret, rf_daily, tdf, "2020-02-15", "2020-06-30"),
        "pre_2024": _slice_stats(ex_r, tot_r, inv_s, qqq_ret, rf_daily, tdf, "2016-01-01", "2023-12-31"),
        "overlap_24_26": _slice_stats(ex_r, tot_r, inv_s, qqq_ret, rf_daily, tdf, "2024-03-28", "2026-12-28"),
    }


def _slice_stats(ex_r, tot_r, inv_s, qqq, rf, tdf, s, e) -> dict:
    m = (ex_r.index >= s) & (ex_r.index <= e)
    t_sub = tdf[(tdf["exit_date"] >= s) & (tdf["exit_date"] <= e)] if not tdf.empty else tdf
    return _stats(ex_r[m], tot_r[m], inv_s[m], qqq[m], rf[m], t_sub)


def _stats(ex_r, tot_r, inv_s, qqq, rf, tdf) -> dict:
    n = len(tot_r)
    if n < 15:
        return {}
    yrs = n / 252.0
    eq = (1.0 + tot_r).cumprod()
    tot_cagr = (eq.iloc[-1] ** (1.0 / yrs) - 1.0) * 100.0
    cum_ret = (eq.iloc[-1] - 1.0) * 100.0
    mdd = ((eq / eq.cummax()) - 1.0).min() * 100.0
    ex_sh = (ex_r.mean() / ex_r.std(ddof=1)) * np.sqrt(252.0) if ex_r.std(ddof=1) > 1e-12 else 0.0

    qqq_ex = qqq - rf
    al = pd.concat([ex_r.rename("y"), qqq_ex.rename("x")], axis=1).dropna()
    y, x = al["y"].to_numpy(), al["x"].to_numpy()
    beta = float(np.cov(y, x, ddof=1)[0, 1] / np.var(x, ddof=1)) if np.var(x, ddof=1) > 1e-14 else 0.0
    alpha_d = float(np.mean(y) - beta * np.mean(x))
    resid = y - (alpha_d + beta * x)
    s2 = float(np.sum(resid ** 2) / max(len(y) - 2, 1))
    xm = float(np.mean(x))
    se_a = np.sqrt(s2 * (1.0 / len(y) + xm ** 2 / max(np.sum((x - xm) ** 2), 1e-14)))
    t_alpha = alpha_d / se_a if se_a > 1e-12 else 0.0
    return {
        "ex_sh": round(ex_sh, 2),
        "cagr": round(tot_cagr, 2),
        "cum_ret": round(cum_ret, 1),
        "max_dd": round(mdd, 1),
        "inv": round(float(inv_s.mean()) * 100.0, 1),
        "beta": round(beta, 2),
        "alpha": round(alpha_d * 252.0 * 100.0, 2),
        "t_alpha": round(t_alpha, 2),
        "win": round(float((tdf["net_bps"] > 0).mean()) * 100.0, 1) if len(tdf) else 0.0,
        "trades": len(tdf),
    }


def main() -> None:
    all_syms = tuple(sorted(set(INDEX_POOL) | set(JAN2016_GIANTS_16) | set(DATABENTO_FCF_10) | set(SECTOR_ETF_POOL)))
    print(f"Fetching/loading $0.00 10-year daily OHLCV ({len(all_syms)} symbols) + FRED DGS3MO...")
    ohlcv = fetch_10y_daily_ohlcv(all_syms)
    tbill = fetch_fred_tbill_daily()

    # Exact 11-year evaluation window: 2016-01-04 .. 2026-12-28 (post 2015 warm-up)
    q_df = ohlcv[ohlcv["symbol"] == "QQQ"].sort_values("trade_date")
    all_dates = pd.Index(q_df[q_df["trade_date"] >= "2016-01-04"]["trade_date"])
    qqq_ret = q_df.set_index("trade_date")["close"].pct_change().reindex(all_dates).fillna(0.0)
    spy_df = ohlcv[ohlcv["symbol"] == "SPY"].sort_values("trade_date")
    spy_ret = spy_df.set_index("trade_date")["close"].pct_change().reindex(all_dates).fillna(0.0)

    configs = [
        # Zero selection bias: Broad Indices & Sector ETFs
        StressConfig("QQQ/SPY | H05d | EMA10 -0.8sH/+0.5sH", INDEX_POOL, 5, 10, 0.80, 0.50, max_pos_weight=0.50),
        StressConfig("QQQ/SPY | H10d | EMA15 -0.8sH/+0.7sH", INDEX_POOL, 10, 15, 0.80, 0.70, max_pos_weight=0.50),
        StressConfig("8 Sector ETFs | H05d | EMA10 -0.8sH/+0.5sH", SECTOR_ETF_POOL, 5, 10, 0.80, 0.50, max_pos_weight=0.20),
        StressConfig("8 Sector ETFs | H10d | EMA15 -0.8sH/+0.7sH", SECTOR_ETF_POOL, 10, 15, 0.80, 0.70, max_pos_weight=0.20),
        # Zero hindsight bias: 16 Largest US FCF Giants ALREADY Known in Jan 2016 (includes INTC, DIS, JNJ!)
        StressConfig("Jan2016 Giants(16) | H05d | -0.8sH/+0.6sH", JAN2016_GIANTS_16, 5, 10, 0.80, 0.60, max_pos_weight=0.125),
        StressConfig("Jan2016 Giants(16) | H10d | -0.8sH/+0.7sH", JAN2016_GIANTS_16, 10, 15, 0.80, 0.70, max_pos_weight=0.125),
        StressConfig("Jan2016 Giants(16) | H15d | -0.8sH/+0.8sH", JAN2016_GIANTS_16, 15, 20, 0.80, 0.80, max_pos_weight=0.125),
        StressConfig("Jan2016 Giants(16) | H10d + VolTargetSize", JAN2016_GIANTS_16, 10, 15, 0.80, 0.70, max_pos_weight=0.125, vol_target_sizing=True),
        # Apples-to-apples check with our 3Y Databento 10 FCF tech pool
        StressConfig("Databento FCF(10) | H10d | -0.8sH/+0.7sH", DATABENTO_FCF_10, 10, 15, 0.80, 0.70, max_pos_weight=0.20),
        StressConfig("Databento FCF(10) | H15d | -0.8sH/+0.8sH", DATABENTO_FCF_10, 15, 20, 0.80, 0.80, max_pos_weight=0.20),
    ]

    print(f"\n=== 11-YEAR STRESS TEST ({all_dates[0]} .. {all_dates[-1]}, REAL FRED DGS3MO T-BILL, $0.00 API COST) ===")
    hdr = (
        f"{'Strategy (Zero Shorting, Maker Bands)':42s} | {'10Y_Sh':>6s} | {'16-23':>5s} | {'24-26':>5s} | "
        f"{'CAGR':>6s} | {'MaxDD':>6s} | {'2022%':>6s} | {'22DD':>6s} | {'Inv%':>4s} | {'BetaQ':>5s} | {'Alpha':>6s} | {'t(a)':>5s} | {'Win%':>4s}"
    )
    print(hdr)
    print("-" * len(hdr))
    for cfg in configs:
        r = run_10y_maker_backtest(cfg, ohlcv, tbill, all_dates, qqq_ret)
        f, b22, p16, o24 = r["full_10y"], r["bear_2022"], r["pre_2024"], r["overlap_24_26"]
        print(
            f"{cfg.name[:42]:42s} | {f['ex_sh']:6.2f} | {p16['ex_sh']:5.2f} | {o24['ex_sh']:5.2f} | "
            f"{f['cagr']:5.2f}% | {f['max_dd']:5.1f}% | {b22['cum_ret']:+5.1f}% | {b22['max_dd']:5.1f}% | "
            f"{f['inv']:4.1f} | {f['beta']:5.2f} | {f['alpha']:+5.2f}% | {f['t_alpha']:+5.2f} | {f['win']:4.1f}"
        )

    # Print exact benchmarks (QQQ & SPY Buy&Hold) over identical dates & 2022 bear market
    rf_d = tbill.reindex(all_dates).ffill().fillna(0.02) / 252.0
    print("-" * len(hdr))
    for bname, bret in [("Benchmark: 100% QQQ Buy & Hold", qqq_ret), ("Benchmark: 100% SPY Buy & Hold", spy_ret)]:
        ex = bret - rf_d
        f = _stats(ex, bret, pd.Series(1.0, index=all_dates), qqq_ret, rf_d, pd.DataFrame())
        p16 = _slice_stats(ex, bret, pd.Series(1.0, index=all_dates), qqq_ret, rf_d, pd.DataFrame(), "2016-01-01", "2023-12-31")
        o24 = _slice_stats(ex, bret, pd.Series(1.0, index=all_dates), qqq_ret, rf_d, pd.DataFrame(), "2024-03-28", "2026-12-28")
        b22 = _slice_stats(ex, bret, pd.Series(1.0, index=all_dates), qqq_ret, rf_d, pd.DataFrame(), "2022-01-01", "2022-12-31")
        print(
            f"{bname[:42]:42s} | {f['ex_sh']:6.2f} | {p16['ex_sh']:5.2f} | {o24['ex_sh']:5.2f} | "
            f"{f['cagr']:5.2f}% | {f['max_dd']:5.1f}% | {b22['cum_ret']:+5.1f}% | {b22['max_dd']:5.1f}% | "
            f"100.0 | {f['beta']:5.2f} | {f['alpha']:+5.2f}% | {f['t_alpha']:+5.2f} |   --"
        )


if __name__ == "__main__":
    main()
