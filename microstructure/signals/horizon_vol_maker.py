"""Multi-horizon (3d / 5d / 10d / 15d / 30d) Long-Only Passive Maker Vol-Envelope Study.

Tests how horizon scaling changes:
- Multi-step volatility forecast (mean-reverting HAR-RV scaled by sqrt(H))
- Multi-day fair-value equilibrium anchor (lagged W-day VWAP/EMA)
- Exact 1-minute passive Maker trade-through execution (`low < BuyLimit`, `high > SellLimit`)
- Pure trading Sharpe, Total CAGR (+4.3% idle T-bill), Excess Sharpe, QQQ Beta,
  annualized Alpha vs QQQ (and t-stat), plus Crisis Drawdown (Apr 2025 crash).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd

from microstructure.signals.vol_band_maker import (
    QUALITY_FCF_STOCKS,
    QUALITY_INDEX_ETFS,
    _load_minute_bars_and_panel,
)


@dataclass(frozen=True)
class MultiHorizonConfig:
    name: str
    symbols: tuple[str, ...]
    horizon_days: int          # H: 3, 5, 10, 15, 30 trading days
    anchor_window: int         # W: rolling lagged EMA/mean anchor window in trading days
    k_buy: float               # Buy limit at Anchor * (1 - k_buy * sigma_H)
    k_sell: float              # Sell limit at Anchor * (1 + k_sell * sigma_H)
    use_sec_filter: bool = True
    trend_filter_ma: int | None = None  # optional regime guard: only buy if close > MA(N)
    max_pos_weight: float = 0.20


def prepare_multi_horizon_panel(panel: pd.DataFrame, ca_lookup: dict) -> pd.DataFrame:
    """Compute strictly t-1 lagged multi-horizon volatility forecasts & split-adjusted anchors."""
    out = []
    for sym, grp in panel.groupby("symbol", sort=False):
        g = grp.sort_values("trade_date").copy().reset_index(drop=True)
        # Build backward-consistent total-return index so multi-day EMA/VWAP anchors NEVER break on splits!
        # Then map lagged anchor back into TODAY's unadjusted Databento price scale!
        r_cc = g["ret_cc"].fillna(0.0).to_numpy(dtype=float)
        tr_idx = np.cumprod(1.0 + r_cc)
        g["tr_idx"] = tr_idx

        # Daily realized volatility components (strictly lagged by 1 day!)
        day_rv = g["intraday_rv_1550"].fillna(g["ret_cc"].abs()).clip(lower=0.004, upper=0.15)
        rv5 = day_rv.rolling(5, min_periods=3).mean().shift(1)
        rv20 = day_rv.rolling(20, min_periods=10).mean().shift(1)
        cc20 = g["ret_cc"].rolling(20, min_periods=10).std(ddof=1).shift(1)
        cc60 = g["ret_cc"].rolling(60, min_periods=20).std(ddof=1).shift(1)

        # Short-term daily vol (for 3-5d) & long-run mean-reverting daily vol (for 15-30d)
        g["sigma_short_1d"] = (0.45 * rv5 + 0.35 * rv20 + 0.20 * cc20).clip(0.005, 0.08)
        g["sigma_long_1d"] = (0.25 * rv20 + 0.35 * cc20 + 0.40 * cc60.fillna(cc20)).clip(0.006, 0.08)

        # Map split-adjusted lagged W-day EMA back to today's raw unadjusted price scale:
        #   anchor_today_raw = prev_close_today_scale * (EMA_W(tr_idx)_{t-1} / tr_idx_{t-1})
        tr_s = pd.Series(tr_idx)
        tr_prev = tr_s.shift(1)
        for w in (3, 5, 10, 15, 20, 30, 50, 100):
            ema_prev = tr_s.ewm(span=w, adjust=False, min_periods=max(2, w // 2)).mean().shift(1)
            ratio = ema_prev / tr_prev.replace(0, np.nan)
            g[f"anchor_ema_{w}"] = g["prev_close_today_scale"] * ratio.to_numpy()
            if w in (50, 100):
                g[f"above_ema_{w}"] = (tr_prev > ema_prev).to_numpy()

        out.append(g)
    return pd.concat(out, ignore_index=True)


def run_multi_horizon_backtest(
    cfg: MultiHorizonConfig,
    bars: pd.DataFrame,
    panel: pd.DataFrame,
    ca_lookup: dict,
    all_dates: pd.Index,
    qqq_daily: pd.Series,
) -> dict:
    p_sub = panel[panel["symbol"].isin(cfg.symbols)].copy()
    date_list = sorted(all_dates)
    date_to_idx = {d: i for i, d in enumerate(date_list)}

    bar_dict: dict[tuple[str, str], tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = {}
    for (sym, d), g in bars[bars["symbol"].isin(cfg.symbols)].groupby(["symbol", "trade_date"], sort=False):
        bar_dict[(str(sym), str(d))] = (
            g["hhmm"].to_numpy(dtype=np.int32),
            g["open"].to_numpy(dtype=np.float64),
            g["high"].to_numpy(dtype=np.float64),
            g["low"].to_numpy(dtype=np.float64),
            g["close"].to_numpy(dtype=np.float64),
        )

    slot_w = min(1.0 / max(len(cfg.symbols), 1), cfg.max_pos_weight)
    daily_gross = np.zeros(len(date_list), dtype=np.float64)
    daily_cost = np.zeros(len(date_list), dtype=np.float64)
    daily_invested = np.zeros(len(date_list), dtype=np.float64)
    trade_log: list[dict] = []

    anchor_col = f"anchor_ema_{cfg.anchor_window}"
    # Mean-reverting multi-horizon volatility blend:
    # Longer H puts more weight on long-run 60d vol (GARCH term-structure mean reversion!)
    long_w = min(0.85, cfg.horizon_days / 30.0)
    sqrt_h = np.sqrt(float(cfg.horizon_days))

    for sym, sym_p in p_sub.groupby("symbol", sort=False):
        sym_p = sym_p.sort_values("trade_date").reset_index(drop=True)
        in_pos = False
        entry_px = 0.0
        entry_date = ""
        sell_limit_px = 0.0
        hold_days = 0
        prev_mtm_px = 0.0

        for _, row in sym_p.iterrows():
            d = str(row["trade_date"])
            if d not in date_to_idx:
                continue
            di = date_to_idx[d]
            key = (str(sym), d)
            if key not in bar_dict:
                continue
            hhmm, op, hi, lo, cl = bar_dict[key]
            if len(hhmm) < 60 or hhmm[-1] < 1555:
                continue

            s_short = float(row["sigma_short_1d"]) if pd.notna(row["sigma_short_1d"]) else np.nan
            s_long = float(row["sigma_long_1d"]) if pd.notna(row["sigma_long_1d"]) else np.nan
            anchor_px = float(row[anchor_col]) if pd.notna(row[anchor_col]) else np.nan
            if not (np.isfinite(s_short) and np.isfinite(s_long) and np.isfinite(anchor_px) and anchor_px > 0):
                continue

            # Multi-horizon forecasted volatility sigma_H = sigma_eff_1d * sqrt(H)
            sigma_1d_eff = (1.0 - long_w) * s_short + long_w * s_long
            sigma_h = sigma_1d_eff * sqrt_h
            hs_eod = float(row["hs_1558_bps"]) if pd.notna(row.get("hs_1558_bps")) else 2.0
            hs_eod = min(max(hs_eod, 0.5), 25.0)
            sec_blackout = bool(row.get("sec_blackout_0930", False)) or bool(row.get("sec_blackout_1550", False))

            if in_pos:
                sp, dv = ca_lookup.get((str(sym), d), (1.0, 0.0))
                if sp != 1.0 or dv != 0.0:
                    daily_gross[di] += slot_w * ((sp * dv) / prev_mtm_px)
                    entry_px /= sp
                    prev_mtm_px /= sp
                    sell_limit_px /= sp

                hold_days += 1
                daily_invested[di] += slot_w

                # Check passive Maker Limit Sell fill (strict trade-through: high > sell_limit_px)
                exited = False
                exit_px = 0.0
                exit_type = ""
                for j in range(len(hhmm)):
                    if hhmm[j] > 1558:
                        break
                    if hi[j] > sell_limit_px:
                        exit_px = max(op[j], sell_limit_px) if j == 0 else sell_limit_px
                        exit_type = "limit_maker"
                        exited = True
                        break

                if not exited and hold_days >= cfg.horizon_days:
                    idx_1558 = max(0, min(int(np.searchsorted(hhmm, 1558, side="right")) - 1, len(hhmm) - 1))
                    exit_px = cl[idx_1558]
                    exit_type = "timeout_eod"
                    exited = True

                if exited:
                    day_ret = (exit_px / prev_mtm_px) - 1.0
                    exit_cost_bps = 0.5 if exit_type == "limit_maker" else (hs_eod + 0.8)
                    daily_gross[di] += slot_w * day_ret
                    daily_cost[di] += slot_w * (exit_cost_bps / 10_000.0)
                    tot_ret = (exit_px / entry_px) - 1.0
                    tot_cost_bps = 0.5 + exit_cost_bps
                    trade_log.append(
                        {
                            "symbol": sym,
                            "entry_date": entry_date,
                            "exit_date": d,
                            "hold_days": hold_days,
                            "exit_type": exit_type,
                            "net_bps": tot_ret * 10_000.0 - tot_cost_bps,
                        }
                    )
                    in_pos = False
                else:
                    idx_1558 = max(0, min(int(np.searchsorted(hhmm, 1558, side="right")) - 1, len(hhmm) - 1))
                    c_end = cl[idx_1558]
                    daily_gross[di] += slot_w * ((c_end / prev_mtm_px) - 1.0)
                    prev_mtm_px = c_end
                continue

            # Not in position: evaluate passive Maker Limit Buy
            if cfg.use_sec_filter and sec_blackout:
                continue
            if cfg.trend_filter_ma is not None and not bool(row.get(f"above_ema_{cfg.trend_filter_ma}", True)):
                continue

            buy_limit_px = anchor_px * (1.0 - cfg.k_buy * sigma_h)
            fill_idx = -1
            for j in range(len(hhmm)):
                if hhmm[j] < 935:
                    continue
                if hhmm[j] > 1530:
                    break
                if lo[j] < buy_limit_px:
                    entry_px = min(op[j], buy_limit_px)
                    fill_idx = j
                    break

            if fill_idx < 0:
                continue

            daily_invested[di] += slot_w
            daily_cost[di] += slot_w * (0.5 / 10_000.0)  # passive Maker comm only
            entry_date = d
            hold_days = 0
            sell_limit_px = anchor_px * (1.0 + cfg.k_sell * sigma_h)

            # Check strictly later bars on entry day for immediate Maker exit
            exited = False
            exit_px = 0.0
            for j in range(fill_idx + 1, len(hhmm)):
                if hhmm[j] > 1558:
                    break
                if hi[j] > sell_limit_px:
                    exit_px = sell_limit_px
                    exited = True
                    break

            if exited:
                ret = (exit_px / entry_px) - 1.0
                daily_gross[di] += slot_w * ret
                daily_cost[di] += slot_w * (0.5 / 10_000.0)
                trade_log.append(
                    {
                        "symbol": sym,
                        "entry_date": d,
                        "exit_date": d,
                        "hold_days": 0,
                        "exit_type": "limit_maker",
                        "net_bps": ret * 10_000.0 - 1.0,
                    }
                )
                in_pos = False
            else:
                idx_1558 = max(fill_idx + 1, min(int(np.searchsorted(hhmm, 1558, side="right")) - 1, len(hhmm) - 1))
                c_end = cl[idx_1558]
                daily_gross[di] += slot_w * ((c_end / entry_px) - 1.0)
                prev_mtm_px = c_end
                in_pos = True

    idx = pd.Index(date_list)
    daily_net = pd.Series(daily_gross - daily_cost, index=idx)
    daily_inv = pd.Series(daily_invested, index=idx)
    tbill_d = 0.043 / 252.0
    tot_tbill = daily_net + (1.0 - daily_inv).clip(lower=0.0) * tbill_d
    # True excess return over T-bill (so idle cash contributes 0 excess return, invested cash pays T-bill opportunity cost!)
    excess_over_tbill = tot_tbill - tbill_d
    tdf = pd.DataFrame(trade_log)

    return {
        "name": cfg.name,
        "all": _metrics(daily_net, excess_over_tbill, tot_tbill, daily_inv, qqq_daily, tdf),
        "is": _metrics(
            daily_net[idx < "2026-01-01"],
            excess_over_tbill[idx < "2026-01-01"],
            tot_tbill[idx < "2026-01-01"],
            daily_inv[idx < "2026-01-01"],
            qqq_daily[idx < "2026-01-01"],
            tdf[tdf["exit_date"] < "2026-01-01"] if not tdf.empty else tdf,
        ),
        "oos": _metrics(
            daily_net[idx >= "2026-01-01"],
            excess_over_tbill[idx >= "2026-01-01"],
            tot_tbill[idx >= "2026-01-01"],
            daily_inv[idx >= "2026-01-01"],
            qqq_daily[idx >= "2026-01-01"],
            tdf[tdf["exit_date"] >= "2026-01-01"] if not tdf.empty else tdf,
        ),
    }


def _metrics(net_r, ex_r, tot_r, inv, qqq, tdf) -> dict:
    yrs = max(len(net_r) / 252.0, 1e-6)
    eq_tot = (1.0 + tot_r).cumprod()
    tot_cagr = (eq_tot.iloc[-1] ** (1.0 / yrs) - 1.0) * 100.0
    mdd = ((eq_tot / eq_tot.cummax()) - 1.0).min() * 100.0
    # True Excess Sharpe over 4.3% T-bill (fair apples-to-apples comparison with QQQ!)
    ex_sh = (ex_r.mean() / ex_r.std(ddof=1)) * np.sqrt(252.0) if ex_r.std(ddof=1) > 1e-12 else 0.0
    # OLS Alpha vs QQQ excess return
    qqq_ex = qqq - (0.043 / 252.0)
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
        "ex_sharpe": round(ex_sh, 2),
        "tot_cagr": round(tot_cagr, 2),
        "max_dd": round(mdd, 1),
        "inv_pct": round(float(inv.mean()) * 100.0, 1),
        "beta_q": round(beta, 2),
        "alpha_ann": round(alpha_d * 252.0 * 100.0, 2),
        "alpha_t": round(t_alpha, 2),
        "win_pct": round(float((tdf["net_bps"] > 0).mean()) * 100.0, 1) if len(tdf) else 0.0,
        "mk_exit": round(float((tdf["exit_type"] == "limit_maker").mean()) * 100.0, 1) if len(tdf) else 0.0,
        "avg_hold": round(float(tdf["hold_days"].mean()), 1) if len(tdf) else 0.0,
        "net_bp": round(float(tdf["net_bps"].mean()), 1) if len(tdf) else 0.0,
        "trades": len(tdf),
    }


def main() -> None:
    all_syms = tuple(sorted(set(QUALITY_FCF_STOCKS) | set(QUALITY_INDEX_ETFS)))
    bars, panel, ca_lookup = _load_minute_bars_and_panel(all_syms)
    panel = prepare_multi_horizon_panel(panel, ca_lookup)
    # Trim first 60 trading days warm-up so 50d/60d vol & EMA are cleanly initialized for ALL horizons
    all_dates = pd.Index(sorted(panel["trade_date"].unique()))[60:]
    qqq_daily = panel[panel["symbol"] == "QQQ"].set_index("trade_date")["ret_cc"].reindex(all_dates).fillna(0.0)

    configs = [
        # --- Horizon Sweep on 10 Quality FCF Stocks (all scaled by sqrt(H) multi-step vol!) ---
        MultiHorizonConfig("H03d | EMA5  | -0.8sH / +0.5sH (10 FCF)", QUALITY_FCF_STOCKS, 3, 5, 0.80, 0.50),
        MultiHorizonConfig("H05d | EMA10 | -0.8sH / +0.6sH (10 FCF)", QUALITY_FCF_STOCKS, 5, 10, 0.80, 0.60),
        MultiHorizonConfig("H10d | EMA15 | -0.8sH / +0.7sH (10 FCF)", QUALITY_FCF_STOCKS, 10, 15, 0.80, 0.70),
        MultiHorizonConfig("H15d | EMA20 | -0.8sH / +0.8sH (10 FCF)", QUALITY_FCF_STOCKS, 15, 20, 0.80, 0.80),
        MultiHorizonConfig("H30d | EMA30 | -0.8sH / +0.8sH (10 FCF)", QUALITY_FCF_STOCKS, 30, 30, 0.80, 0.80),
        MultiHorizonConfig("H30d | EMA30 | -0.6sH / +1.0sH (10 FCF)", QUALITY_FCF_STOCKS, 30, 30, 0.60, 1.00),
        # --- Same Horizon Sweep WITH 100d Trend Guard (avoid catching bear-market falling knives) ---
        MultiHorizonConfig("H05d | EMA10 | -0.8sH / +0.6sH + >EMA100", QUALITY_FCF_STOCKS, 5, 10, 0.80, 0.60, trend_filter_ma=100),
        MultiHorizonConfig("H15d | EMA20 | -0.8sH / +0.8sH + >EMA100", QUALITY_FCF_STOCKS, 15, 20, 0.80, 0.80, trend_filter_ma=100),
        MultiHorizonConfig("H30d | EMA30 | -0.6sH / +1.0sH + >EMA100", QUALITY_FCF_STOCKS, 30, 30, 0.60, 1.00, trend_filter_ma=100),
        # --- Horizon Sweep on QQQ + SPY Index ETFs ---
        MultiHorizonConfig("H05d | EMA10 | -0.8sH / +0.5sH (QQQ/SPY)", QUALITY_INDEX_ETFS, 5, 10, 0.80, 0.50, max_pos_weight=0.50),
        MultiHorizonConfig("H15d | EMA20 | -0.8sH / +0.7sH (QQQ/SPY)", QUALITY_INDEX_ETFS, 15, 20, 0.80, 0.70, max_pos_weight=0.50),
        MultiHorizonConfig("H30d | EMA30 | -0.6sH / +0.9sH (QQQ/SPY)", QUALITY_INDEX_ETFS, 30, 30, 0.60, 0.90, max_pos_weight=0.50),
    ]

    header = (
        f"{'Strategy (sqrt(H) Vol Forecast)':44s} | {'ExSh':>5s} | {'IS_S':>5s} | {'OOS_S':>5s} | "
        f"{'TotCAGR':>7s} | {'MaxDD':>6s} | {'Inv%':>4s} | {'BetaQ':>5s} | {'Alpha%':>6s} | {'t(a)':>5s} | "
        f"{'Win%':>4s} | {'MkEx%':>5s} | {'Hold':>4s} | {'NetBp':>6s} | {'N':>4s}"
    )
    print(header)
    print("-" * len(header))
    for cfg in configs:
        res = run_multi_horizon_backtest(cfg, bars, panel, ca_lookup, all_dates, qqq_daily)
        a, i, o = res["all"], res["is"], res["oos"]
        print(
            f"{cfg.name[:44]:44s} | {a['ex_sharpe']:5.2f} | {i['ex_sharpe']:5.2f} | {o['ex_sharpe']:5.2f} | "
            f"{a['tot_cagr']:6.2f}% | {a['max_dd']:5.1f}% | {a['inv_pct']:4.1f} | {a['beta_q']:5.2f} | "
            f"{a['alpha_ann']:+5.2f}% | {a['alpha_t']:+5.2f} | {a['win_pct']:4.1f} | {a['mk_exit']:5.1f} | "
            f"{a['avg_hold']:4.1f} | {a['net_bp']:6.1f} | {a['trades']:4d}"
        )

    # Apples-to-apples QQQ benchmark over exact same post-warmup window
    eq_q = (1.0 + qqq_daily).cumprod()
    yrs = len(qqq_daily) / 252.0
    q_cagr = (eq_q.iloc[-1] ** (1.0 / yrs) - 1.0) * 100.0
    q_ex = qqq_daily - 0.043 / 252.0
    q_ex_sh = (q_ex.mean() / q_ex.std(ddof=1)) * np.sqrt(252.0)
    q_mdd = (eq_q / eq_q.cummax() - 1.0).min() * 100.0
    print("-" * len(header))
    print(f"Benchmark QQQ Buy&Hold (post-warmup {all_dates[0]}..{all_dates[-1]}): TotCAGR={q_cagr:.2f}% | ExcessSharpe={q_ex_sh:.2f} | MaxDD={q_mdd:.1f}%")


if __name__ == "__main__":
    main()
