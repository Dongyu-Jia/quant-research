#!/usr/bin/env python3
"""
Stage 2 Reproducible Two-Bucket Optimizer & Dead-Cash Drag Backtester

Compares four quantitative optimization frameworks on LIVE market data:
  1. Isolated Max-Sharpe on the Income Base (subject to [min_seg, max_seg] bounds)
  2. Isolated Min-Variance on the Income Base
  3. Aligned Two-Bucket Minimum-Capital Objective:
       min Income-Base Capital = D / y(w)
       s.t. min_seg <= w_i <= max_seg,
            expected post-dividend real price growth >= min_price_growth,
            crisis dividend retention floor >= min_div_floor
  4. Dead-Cash Dry Powder (-25%/-30% crash timer) vs. Productive Ballast (BRK-B) vs. 100% Invested

Requirements: pip install yfinance pandas numpy scipy
"""

from __future__ import annotations

import argparse
import json
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd
from scipy.optimize import minimize
import yfinance as yf


def fetch_ttm_yield(ticker: str, raw_close_px: float, as_of_dt: pd.Timestamp) -> float:
    divs = yf.Ticker(ticker).dividends
    if divs.empty or raw_close_px <= 0:
        return 0.0
    if divs.index.tz is not None:
        divs.index = divs.index.tz_localize(None)
    ttm = float(divs.loc[(divs.index > as_of_dt - pd.Timedelta(days=365)) & (divs.index <= as_of_dt)].sum())
    return ttm / raw_close_px


def run_optimization_suite(
    start_post_reform: str,
    min_seg: float,
    max_seg: float,
    total_wealth: float,
    annual_spend: float,
    min_price_growth: float,
    min_div_floor: float,
    as_json: bool = False,
) -> Dict:
    tickers = ["ARCC", "OBDC", "EPD", "MPLX", "SCHD", "XLU", "QQQI", "QQQ", "SPY", "BRK-B", "SHY"]
    px_adj = yf.download(tickers, start="2003-01-01", auto_adjust=True, progress=False)["Close"]
    px_raw = yf.download(tickers, start="2025-01-01", auto_adjust=False, progress=False)["Close"]

    # Measure live TTM yields directly from cash dividend history anchored to latest market close date
    as_of_dt = px_raw.dropna(how="all").index[-1]
    y = {t: fetch_ttm_yield(t, float(px_raw[t].dropna().iloc[-1]), as_of_dt) for t in ["ARCC", "OBDC", "EPD", "MPLX", "SCHD", "XLU", "QQQI"]}

    # Calibrate QQQI asymmetric QQQ beta on live overlap for multi-year stress testing
    ov = px_adj[["QQQI", "QQQ"]].dropna().pct_change().dropna()
    X = np.column_stack([np.ones(len(ov)), ov["QQQ"].values, np.maximum(ov["QQQ"].values, 0.0)])
    beta_cc, *_ = np.linalg.lstsq(X, ov["QQQI"].values, rcond=None)

    # Build post-reform window (default 2019-08-01 when OBDC & modern self-funded MLPs are live)
    df7 = px_adj.loc[start_post_reform:, ["ARCC", "OBDC", "EPD", "MPLX", "SCHD", "XLU", "QQQ", "BRK-B", "SHY"]].dropna()
    r7 = df7.pct_change().dropna()
    rf7 = float(r7["SHY"].mean() * 252)

    qqqi_7 = beta_cc[0] + beta_cc[1] * r7["QQQ"] + beta_cc[2] * np.maximum(r7["QQQ"], 0.0)
    live_idx = ov.index.intersection(r7.index)
    qqqi_7.loc[live_idx] = ov.loc[live_idx, "QQQI"]

    seg_names = ["BDC(65ARCC+35OBDC)", "OilGas(65EPD+35MPLX)", "Def(50SCHD+50XLU)", "QQQI"]
    seg_df = pd.DataFrame({
        seg_names[0]: 0.65 * r7["ARCC"] + 0.35 * r7["OBDC"],
        seg_names[1]: 0.65 * r7["EPD"] + 0.35 * r7["MPLX"],
        seg_names[2]: 0.50 * r7["SCHD"] + 0.50 * r7["XLU"],
        seg_names[3]: qqqi_7,
    })
    seg_yields = np.array([
        0.65 * y["ARCC"] + 0.35 * y["OBDC"],
        0.65 * y["EPD"] + 0.35 * y["MPLX"],
        0.50 * y["SCHD"] + 0.50 * y["XLU"],
        y["QQQI"],
    ])
    # Conservative structural forward assumptions (post-dividend price growth & simultaneous crisis dividend retention)
    fwd_price_g = np.array([-0.01, 0.04, 0.065, -0.01])
    div_stress = np.array([0.80, 1.00, 1.00, 0.75])

    mu = seg_df.mean().values * 252
    cov = seg_df.cov().values * 252
    bounds = [(min_seg, max_seg)] * 4
    eq_con = [{"type": "eq", "fun": lambda w: np.sum(w) - 1.0}]

    # 1) Isolated Max Sharpe
    res_sh = minimize(
        lambda w: -(np.dot(w, mu) - rf7) / np.sqrt(np.dot(w, np.dot(cov, w))),
        [0.25] * 4, method="SLSQP", bounds=bounds, constraints=eq_con,
    )
    # 2) Min Variance
    res_mv = minimize(
        lambda w: np.sqrt(np.dot(w, np.dot(cov, w))),
        [0.25] * 4, method="SLSQP", bounds=bounds, constraints=eq_con,
    )
    # 3) Two-Bucket Min-Capital Objective (max yield s.t. price growth >= min_price_growth & div floor >= min_div_floor)
    res_tb = minimize(
        lambda w: -np.dot(w, seg_yields),
        [0.25] * 4, method="SLSQP", bounds=bounds,
        constraints=eq_con + [
            {"type": "ineq", "fun": lambda w: np.dot(w, fwd_price_g) - min_price_growth},
            {"type": "ineq", "fun": lambda w: (np.dot(w, seg_yields * div_stress) / np.dot(w, seg_yields)) - min_div_floor},
        ],
    )

    # Evaluate combined Two-Bucket terminal wealth over the exact window
    atk_r = 0.5 * r7["QQQ"] + 0.5 * r7["BRK-B"]
    atk_mult = float((1.0 + atk_r).prod())
    yrs = (seg_df.index[-1] - seg_df.index[0]).days / 365.25

    def eval_portfolio(w: np.ndarray) -> Dict:
        pr = (seg_df.values @ w)
        cum = np.cumprod(1.0 + pr)
        cagr = float(cum[-1] ** (1.0 / yrs) - 1.0)
        vol = float(np.std(pr, ddof=1) * np.sqrt(252))
        sharpe = float((np.mean(pr) * 252 - rf7) / vol)
        mdd = float(np.min(cum / np.maximum.accumulate(cum) - 1.0))
        py = float(np.dot(w, seg_yields))
        need_inc = annual_spend / max(py, 1e-6)
        free_atk = max(0.0, total_wealth - need_inc)
        div_floor_pct = float(np.dot(w, seg_yields * div_stress) / max(py, 1e-6))
        px_g = float(np.dot(w, fwd_price_g))
        # Income bucket price value after spending dividend continuously + untouched attack bucket
        inc_price_mult = float(np.prod(1.0 + pr - py / 252.0))
        end_total = need_inc * inc_price_mult + free_atk * atk_mult
        return {
            "weights_pct": {k: round(float(v) * 100, 1) for k, v in zip(seg_names, w)},
            "yield_pct": round(py * 100, 2),
            "required_income_base_usd": round(need_inc),
            "freed_attack_capital_usd": round(free_atk),
            "crisis_div_floor_pct": round(div_floor_pct * 100, 1),
            "fwd_post_div_price_growth_pct": round(px_g * 100, 2),
            "income_bucket_cagr_pct": round(cagr * 100, 2),
            "income_bucket_vol_pct": round(vol * 100, 2),
            "income_bucket_sharpe": round(sharpe, 2),
            "income_bucket_mdd_pct": round(mdd * 100, 1),
            "combined_two_bucket_end_usd": round(end_total),
        }

    portfolios = {
        "Equal_25x4": eval_portfolio(np.array([0.25, 0.25, 0.25, 0.25])),
        "Isolated_Max_Sharpe": eval_portfolio(res_sh.x),
        "Isolated_Min_Vol": eval_portfolio(res_mv.x),
        "TwoBucket_Min_Capital_Opt": eval_portfolio(res_tb.x) if res_tb.success else {"error": res_tb.message},
    }

    # 4) 2003-present Dead-Cash Drag vs Productive Ballast (BRK-B) Backtest
    df_dc = px_adj.loc["2003-01-02":, ["SPY", "SHY", "BRK-B"]].dropna()
    spy_r = df_dc["SPY"].pct_change().fillna(0).values
    shy_r = df_dc["SHY"].pct_change().fillna(0).values
    brk_r = df_dc["BRK-B"].pct_change().fillna(0).values
    spy_dd = (df_dc["SPY"] / df_dc["SPY"].cummax() - 1.0).values
    dc_yrs = (df_dc.index[-1] - df_dc.index[0]).days / 365.25

    def sim_ballast(bal_r: np.ndarray, bal_w: float, buy_dd: float) -> Dict:
        eq, bl = 1.0 - bal_w, bal_w
        curve = np.empty(len(spy_r))
        for i in range(len(spy_r)):
            eq *= 1.0 + spy_r[i]
            bl *= 1.0 + bal_r[i]
            tot = eq + bl
            if spy_dd[i] <= buy_dd and bl > 0:
                eq += bl
                bl = 0.0
            elif spy_dd[i] == 0.0 and bl < tot * bal_w:
                move = tot * bal_w - bl
                eq -= move
                bl += move
            curve[i] = eq + bl
        mdd = float(np.min(curve / np.maximum.accumulate(curve) - 1.0))
        return {
            "ending_mult": round(float(curve[-1]), 2),
            "cagr_pct": round(float((curve[-1] ** (1.0 / dc_yrs) - 1.0) * 100), 2),
            "max_dd_pct": round(mdd * 100, 1),
        }

    spy_curve = np.cumprod(1.0 + spy_r)
    cash_drag_test = {
        "window": f"{df_dc.index[0].date()} -> {df_dc.index[-1].date()} ({dc_yrs:.1f}y)",
        "100pct_SPY": {
            "ending_mult": round(float(spy_curve[-1]), 2),
            "cagr_pct": round(float((spy_curve[-1] ** (1.0 / dc_yrs) - 1.0) * 100), 2),
            "max_dd_pct": round(float(np.min(spy_curve / np.maximum.accumulate(spy_curve) - 1.0) * 100), 1),
        },
        "75SPY_25DeadCash_BuyAtMinus25": sim_ballast(shy_r, 0.25, -0.25),
        "75SPY_25BRK_SwapAtMinus25": sim_ballast(brk_r, 0.25, -0.25),
    }

    out = {
        "window": f"{seg_df.index[0].date()} -> {seg_df.index[-1].date()} ({yrs:.2f}y)",
        "live_ttm_yields_pct": {k: round(v * 100, 2) for k, v in y.items()},
        "constraints": {
            "segment_bounds": [min_seg, max_seg],
            "total_wealth_usd": total_wealth,
            "annual_spend_usd": annual_spend,
            "min_post_div_price_growth": min_price_growth,
            "min_crisis_div_floor": min_div_floor,
        },
        "attack_bucket_50QQQ_50BRK_mult": round(atk_mult, 2),
        "portfolios": portfolios,
        "dead_cash_drag_backtest": cash_drag_test,
    }

    if as_json:
        print(json.dumps(out, indent=2))
    else:
        print(f"=== TWO-BUCKET OBJECTIVE COMPARISON ({out['window']}) ===")
        print(f"Total Wealth: ${total_wealth:,.0f} | Annual Spend: ${annual_spend:,.0f} | Attack 50QQQ/50BRK Mult: {atk_mult:.2f}x\n")
        for name, p in portfolios.items():
            if "error" in p:
                print(f"  {name}: infeasible ({p['error']})")
                continue
            w_s = " / ".join(f"{v:.0f}%" for v in p["weights_pct"].values())
            print(
                f"  {name:<26} [{w_s:<20}] | Yield={p['yield_pct']:5.2f}% | NeedInc=${p['required_income_base_usd']:>9,} | "
                f"FreeAtk=${p['freed_attack_capital_usd']:>9,} | DivFloor={p['crisis_div_floor_pct']:4.1f}% | "
                f"Sharpe={p['income_bucket_sharpe']:.2f} | 2BucketEnd=${p['combined_two_bucket_end_usd']:>10,}"
            )
        print(f"\n=== DEAD-CASH DRAG VS PRODUCTIVE BALLAST ({cash_drag_test['window']}) ===")
        for k, v in cash_drag_test.items():
            if k == "window":
                continue
            print(f"  {k:<32}: {v['ending_mult']:.2f}x | CAGR={v['cagr_pct']:.2f}% | MaxDD={v['max_dd_pct']:.1f}%")
    return out


def main() -> None:
    p = argparse.ArgumentParser(description="Two-Bucket Optimization & Dead-Cash Drag Research Suite")
    p.add_argument("--start", default="2019-08-01", help="Post-reform comparison start date")
    p.add_argument("--min-seg", type=float, default=0.05)
    p.add_argument("--max-seg", type=float, default=0.35)
    p.add_argument("--total-wealth", type=float, default=2_500_000.0)
    p.add_argument("--annual-spend", type=float, default=100_000.0)
    p.add_argument("--min-price-growth", type=float, default=0.015)
    p.add_argument("--min-div-floor", type=float, default=0.84)
    p.add_argument("--json", action="store_true")
    args = p.parse_args()

    run_optimization_suite(
        start_post_reform=args.start,
        min_seg=args.min_seg,
        max_seg=args.max_seg,
        total_wealth=args.total_wealth,
        annual_spend=args.annual_spend,
        min_price_growth=args.min_price_growth,
        min_div_floor=args.min_div_floor,
        as_json=args.json,
    )


if __name__ == "__main__":
    main()
