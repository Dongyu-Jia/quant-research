"""Module 4: Five-Source Expected Return (mu) Engine with missing-source-aware weighted blending."""

from __future__ import annotations

import json
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from pypfopt import BlackLittermanModel, black_litterman
from scipy.optimize import brentq

from wealth_management.config import (
    CACHE_DIR,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_RISK_AVERSION,
    FALLBACK_GEMINI_MODELS,
    GCP_LOCATION,
    GCP_PROJECT,
    GEMINI_API_KEY,
    LLM_CACHE_TTL,
    OPENAI_API_KEY,
)
from wealth_management.data.news import fetch_ticker_news
from wealth_management.models.valuation_pit import (
    evaluate_pit_42_at_date,
    load_pit_valuation_context,
)

LLM_CACHE_PATH = CACHE_DIR / "llm_news_predictions.json"


# ---------------------------------------------------------------------------
# 4.0 5-Year Price OLS Trend Extrapolation (Strictly Causal, Zero Look-Ahead)
# ---------------------------------------------------------------------------

def compute_causal_ols_trend_mu(
    prices_df: pd.DataFrame | None,
    tickers: list[str],
    as_of_date: pd.Timestamp | None = None,
    window_years: int = 5,
    snapshots: dict[str, dict[str, Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    """
    4.0 Direct 5-Year Ordinary Least Squares (OLS) price-trend extrapolation:
        ln P(t) = a + b * t,   t in [0, T] (years, strictly <= as_of_date)
    Extrapolates the fitted 5Y log-price OLS curve 1 year forward (t_now + 1.0):
        P_pred_1y = exp(a + b * (t_now + 1.0))
        mu_40     = P_pred_1y / P_now - 1.0

    Shared identically by Tab 3/4, Tab 5 Backtest, and Module 3.1 Accuracy Audit.
    Uses adjusted total-return close so dividends & splits are reflected accurately.
    """
    out: dict[str, dict[str, Any]] = {}
    if prices_df is None or prices_df.empty:
        for sym in tickers:
            out[sym] = {"available": False, "reason": "缺少 5 年历史价格数据", "mu": None}
        return out

    idx = pd.to_datetime(prices_df.index)
    df = prices_df.copy()
    df.index = idx
    eval_dt = pd.Timestamp(as_of_date) if as_of_date is not None else df.index[-1]
    start_dt = eval_dt - pd.Timedelta(days=int(window_years * 365.25))
    win_df = df.loc[(df.index >= start_dt) & (df.index <= eval_dt)]

    for sym in tickers:
        if sym not in win_df.columns:
            out[sym] = {"available": False, "reason": "缺少历史价格序列", "mu": None}
            continue
        s = win_df[sym].dropna()
        s = s[s > 0]
        if len(s) < 126:
            out[sym] = {"available": False, "reason": f"有效价格不足 126 交易日（仅 {len(s)} 日）", "mu": None}
            continue

        t = (s.index - s.index[0]).days.values.astype(float) / 365.25
        y = np.log(s.values.astype(float))
        t_mean = float(np.mean(t))
        y_mean = float(np.mean(y))
        dt_arr = t - t_mean
        denom = float(np.dot(dt_arr, dt_arr))
        if denom <= 1e-12:
            out[sym] = {"available": False, "reason": "时间跨度不足", "mu": None}
            continue

        dy_arr = y - y_mean
        slope = float(np.dot(dt_arr, dy_arr) / denom)
        intercept = float(y_mean - slope * t_mean)
        y_hat = intercept + slope * t
        ss_res = float(np.sum((y - y_hat) ** 2))
        ss_tot = float(np.sum(dy_arr ** 2))
        fit_r2 = float(max(0.0, 1.0 - ss_res / ss_tot)) if ss_tot > 1e-12 else 0.0

        t_now = float(t[-1])
        p_now = float(s.iloc[-1])
        p_fit_now = float(np.exp(intercept + slope * t_now))
        p_pred_1y = float(np.exp(intercept + slope * (t_now + 1.0)))

        raw_mu = p_pred_1y / p_now - 1.0
        mu_val = float(np.clip(raw_mu, -0.35, 0.65))
        slope_ann = float(np.exp(slope) - 1.0)
        dev_from_trend = float(p_now / p_fit_now - 1.0)

        live_price = (snapshots or {}).get(sym, {}).get("price") or p_now
        target_p = float(live_price * (1.0 + mu_val))
        fit_today_display = float(live_price / (1.0 + dev_from_trend)) if (1.0 + dev_from_trend) > 1e-6 else float(live_price)

        out[sym] = {
            "available": True,
            "method": "ols_5y_log_price",
            "method_label": f"{window_years}年对数股价 OLS 外推 1Y",
            "mu": round(mu_val, 5),
            "raw_mu": round(float(raw_mu), 5),
            "trend_slope_ann": round(slope_ann, 5),
            "fit_r2": round(fit_r2, 4),
            "deviation_from_trend": round(dev_from_trend, 4),
            "fit_today_price": round(fit_today_display, 2),
            "target_price": round(target_p, 2),
            "n_days": int(len(s)),
            "span_years": round(t_now, 2),
            "note": f"过去 {t_now:.1f} 年 ({len(s)} 交易日) ln(P)=a+b·t 最小二乘外推 1 年 · 年化斜率 {slope_ann*100:+.1f}% · 拟合 R²={fit_r2:.2f} · 现价偏离趋势线 {dev_from_trend*100:+.1f}%",
        }
    return out


# ---------------------------------------------------------------------------
# 4.1 Formula-Implied Expected Return (Reverse Optimization / BL Equilibrium Prior)
# ---------------------------------------------------------------------------

def compute_causal_reverse_implied_pi(
    cov_df: pd.DataFrame,
    risk_free_rate: float,
    risk_aversion: float = DEFAULT_RISK_AVERSION,
    prior_mode: str = "risk_parity",  # 'risk_parity' | 'market_cap'
    market_cap_map: dict[str, float] | None = None,
    max_prior_erp: float = 0.12,
) -> tuple[pd.Series, pd.Series, float]:
    """
    Single unified 4.1 Reverse Optimization formula shared identically by Tab 3/4,
    Tab 5 Backtest, and Module 3.1 Accuracy Audit:
        Pi = r_f + gamma_eff * Sigma @ w_prior
    where `gamma_eff = min(risk_aversion, max_prior_erp / port_var)` caps extreme
    panic-regime variance spikes (e.g., March 2020) without altering normal markets
    (where port_vol <= 21.9% at gamma=2.5 keeps gamma_eff == risk_aversion).
    """
    tickers = list(cov_df.columns)
    cov = cov_df.values.astype(float)
    if prior_mode == "market_cap" and market_cap_map:
        valid_caps = [
            float(market_cap_map[s])
            for s in tickers
            if market_cap_map.get(s) and float(market_cap_map[s]) > 0
        ]
        med_cap = float(np.median(valid_caps)) if valid_caps else 50e9
        caps = np.array([float(market_cap_map.get(s) or med_cap) for s in tickers], dtype=float)
        w_prior = caps / np.sum(caps)
    else:
        vols = np.sqrt(np.maximum(np.diag(cov), 1e-10))
        risky_mask = vols >= 0.03
        inv_vol = np.where(risky_mask, 1.0 / vols, 0.0) if np.any(risky_mask) else (1.0 / vols)
        w_prior = inv_vol / np.sum(inv_vol)

    port_var = float(w_prior @ cov @ w_prior)
    gamma_eff = min(float(risk_aversion), max_prior_erp / max(port_var, 1e-6))
    raw_excess = gamma_eff * (cov @ w_prior)
    clipped_excess = np.clip(raw_excess, -0.15, 0.45)
    pi_vals = float(risk_free_rate) + clipped_excess
    return (
        pd.Series(pi_vals, index=tickers),
        pd.Series(w_prior, index=tickers),
        float(gamma_eff),
    )


def compute_reverse_implied_mu(
    cov_df: pd.DataFrame,
    snapshots: dict[str, dict[str, Any]],
    risk_free_rate: float,
    risk_aversion: float = DEFAULT_RISK_AVERSION,
    prior_mode: str = "risk_parity",  # 'risk_parity' | 'market_cap'
) -> dict[str, dict[str, Any]]:
    """
    4.1 Reverse Optimization: Pi = r_f + gamma_eff * Sigma @ w_prior
    Uses the single unified causal formula shared with Backtest & Module 3.1 Audit.
    """
    tickers = list(cov_df.columns)
    market_cap_map: dict[str, float] | None = None
    if prior_mode == "market_cap":
        market_cap_map = {
            sym: float(snapshots.get(sym, {}).get("market_cap") or snapshots.get(sym, {}).get("total_assets") or 0.0)
            for sym in tickers
        }
    pi, prior_weights, gamma_eff = compute_causal_reverse_implied_pi(
        cov_df=cov_df,
        risk_free_rate=risk_free_rate,
        risk_aversion=risk_aversion,
        prior_mode=prior_mode,
        market_cap_map=market_cap_map,
    )

    out: dict[str, dict[str, Any]] = {}
    for sym in tickers:
        mu_val = float(pi.loc[sym])
        price = snapshots.get(sym, {}).get("price")
        target_p = float(price * (1.0 + mu_val)) if price else None
        out[sym] = {
            "mu": round(mu_val, 5),
            "target_price": round(target_p, 2) if target_p else None,
            "prior_weight": round(float(prior_weights.loc[sym]), 4),
            "prior_mode": prior_mode,
            "risk_aversion": round(gamma_eff, 3),
            "available": True,
        }
    return out


# ---------------------------------------------------------------------------
# 4.2 FCF x Multiple Three-Scenario Valuation (Bull / Base / Bear + Reverse DCF)
# ---------------------------------------------------------------------------

def _solve_reverse_dcf_growth(
    market_cap: float,
    fcf0: float,
    discount_rate: float = 0.095,
    terminal_growth: float = 0.03,
    years: int = 5,
) -> float | None:
    """Solve implied 5-year FCF CAGR embedded in today's market cap (Reverse DCF)."""
    if market_cap <= 0 or fcf0 <= 0 or discount_rate <= terminal_growth:
        return None

    def pv_minus_mc(g: float) -> float:
        pv = 0.0
        fcf = fcf0
        for t in range(1, years + 1):
            fcf *= (1.0 + g)
            pv += fcf / ((1.0 + discount_rate) ** t)
        term_val = fcf * (1.0 + terminal_growth) / (discount_rate - terminal_growth)
        pv += term_val / ((1.0 + discount_rate) ** years)
        return pv - market_cap

    try:
        if pv_minus_mc(-0.40) * pv_minus_mc(0.80) > 0:
            return None
        return float(brentq(pv_minus_mc, -0.40, 0.80, maxiter=100))
    except Exception:
        return None


BOND_ETF_DURATION_MAP: dict[str, float] = {
    "SGOV": 0.15,
    "BIL": 0.15,
    "SHV": 0.40,
    "SHY": 1.9,
    "IEF": 7.4,
    "TLT": 16.5,
    "TIP": 6.6,
    "LQD": 8.4,
    "AGG": 6.1,
    "BND": 6.1,
}

LEVERAGED_EQUITY_ETF_MULT: dict[str, float] = {
    "QLD": 2.0,
    "SSO": 2.0,
    "TQQQ": 3.0,
    "UPRO": 3.0,
}

OPTION_INCOME_ETFS = {"QQQI", "SPYI", "JEPI", "JEPQ", "XYLD", "QYLD"}


def compute_fcf_scenario_mu(
    tickers: list[str],
    snapshots: dict[str, dict[str, Any]],
    deduct_sbc: bool = True,
    scenario_probs: tuple[float, float, float] = (0.25, 0.50, 0.25),  # (bull, base, bear)
    valuation_metric: str = "fcf",  # "fcf" | "pe" | "blend"
) -> dict[str, dict[str, Any]]:
    """
    4.2 Multi-Asset Fundamental 3-Scenario Valuation (Bull / Base / Bear):
      1. Operating Stocks with positive FCF -> True FCF (ex-SBC) x Multiple + Reverse DCF
      2. Equity ETFs (QQQ, XLG, SCHD, SPY, QLD, QQQI...) -> Look-through P/E x Earnings Growth + Dividend
      3. Financials / BDCs (MAIN, ARCC, HTGC...) where FCF is distorted by lending -> P/E + Dividend Yield
      4. Bond & Cash ETFs (TLT, IEF, SGOV...) -> Carry Yield +/- Duration x Rate-Shift Scenarios
      5. Commodities / Gold (GLD, SLV, DBC) -> N/A (excluded from weighted average cleanly)
    """
    p_bull, p_base, p_bear = scenario_probs
    p_sum = max(p_bull + p_base + p_bear, 1e-9)
    p_bull, p_base, p_bear = p_bull / p_sum, p_base / p_sum, p_bear / p_sum

    out: dict[str, dict[str, Any]] = {}
    for sym in tickers:
        snap = snapshots.get(sym, {})
        price = snap.get("price")
        is_etf = bool(snap.get("is_etf", False))
        shares = snap.get("shares_outstanding")
        raw_fcf = snap.get("free_cashflow")
        sbc = snap.get("stock_based_comp") or 0.0
        div_yield = float(snap.get("dividend_yield") or 0.0)
        mcap = snap.get("market_cap")
        sector = str(snap.get("sector") or "")
        trailing_pe = snap.get("trailing_pe")
        forward_pe = snap.get("forward_pe")
        pb = snap.get("price_to_book")

        if not price or price <= 0:
            out[sym] = {"available": False, "reason": "缺少现价数据", "mu": None}
            continue

        # --- Branch A: Bond & T-Bill Cash ETFs (Yield +/- Duration * Rate Shift) ---
        is_bond_etf = is_etf and (
            sym in BOND_ETF_DURATION_MAP
            or any(k in sector.lower() for k in ("bond", "treasury", "government", "fixed income", "ultrashort"))
        )
        if is_bond_etf:
            dur = BOND_ETF_DURATION_MAP.get(sym, 6.0)
            carry = max(div_yield, float(snap.get("etf_yield") or 0.0))
            if carry <= 0:
                out[sym] = {"available": False, "reason": "缺少债券收益率数据", "mu": None}
                continue
            # Rate shift scenarios: Bull = yields fall -50bps, Base = flat, Bear = yields rise +50bps
            rate_shift = 0.0050 if dur >= 1.0 else 0.0025
            # Convexity-adjusted price return ~= -dur * dy + 0.5 * convexity * dy^2
            bull_price_ret = dur * rate_shift
            bear_price_ret = -dur * rate_shift
            base_price_ret = 0.0

            bull_price = price * (1.0 + bull_price_ret)
            base_price = price * (1.0 + base_price_ret)
            bear_price = price * (1.0 + bear_price_ret)
            expected_price = p_bull * bull_price + p_base * base_price + p_bear * bear_price
            mu_val = float(np.clip((expected_price - price) / price + carry, -0.35, 0.35))

            out[sym] = {
                "available": True,
                "method": "bond_yield_duration",
                "method_label": "债券票息 ± 久期利率情景",
                "mu": round(mu_val, 5),
                "current_price": round(float(price), 2),
                "expected_price": round(float(expected_price), 2),
                "bull_price": round(float(bull_price), 2),
                "base_price": round(float(base_price), 2),
                "bear_price": round(float(bear_price), 2),
                "fcf_per_share": None,
                "fcf_yield": round(carry, 4),
                "dividend_yield": round(carry, 4),
                "current_p_fcf": round(dur, 2),
                "base_growth": 0.0,
                "base_multiple": round(dur, 2),
                "bull_multiple": round(dur, 2),
                "bear_multiple": round(dur, 2),
                "reverse_dcf_implied_growth": None,
                "note": f"有效久期 ≈ {dur:.1f} 年 · TTM 票息 {carry*100:.2f}% · 利率 ±{int(rate_shift*10000)}bps 情景",
            }
            continue

        # --- Branch B: Equity ETFs using Look-through P/E x Earnings Multiple ---
        if is_etf:
            if trailing_pe is None or trailing_pe <= 3.0 or trailing_pe > 100.0:
                out[sym] = {
                    "available": False,
                    "reason": "商品/黄金类 ETF 无企业盈利与现金流（自动跳过）",
                    "mu": None,
                }
                continue

            implied_eps = float(price / trailing_pe)
            lev_mult = LEVERAGED_EQUITY_ETF_MULT.get(sym, 1.0)
            is_opt_inc = sym in OPTION_INCOME_ETFS or "derivative income" in sector.lower()
            is_growth = any(k in sector.lower() for k in ("growth", "leveraged", "tech"))

            # Anchor reasonable index earnings growth & fair P/E by style
            if is_growth:
                base_g, fair_pe = 0.10, 23.0
            elif "value" in sector.lower() or "dividend" in sector.lower() or sym == "SCHD":
                base_g, fair_pe = 0.065, 17.5
            else:
                base_g, fair_pe = 0.08, 20.5

            bull_g = base_g + 0.04
            bear_g = base_g - 0.06
            # Gentle 30% mean-reversion of P/E toward fair index anchor
            base_pe = float(np.clip(0.70 * trailing_pe + 0.30 * fair_pe, 12.0, 35.0))
            bull_pe = float(np.clip(max(base_pe * 1.10, trailing_pe * 1.05), 14.0, 42.0))
            bear_pe = float(np.clip(min(base_pe * 0.82, fair_pe * 0.85), 10.0, 26.0))

            bull_p = implied_eps * (1.0 + bull_g) * bull_pe
            base_p = implied_eps * (1.0 + base_g) * base_pe
            bear_p = implied_eps * (1.0 + bear_g) * bear_pe

            und_div = 0.008 if is_growth else 0.014
            if is_opt_inc:
                # No-arbitrage covered-call payoff: high distribution comes from call premium / ROC
                r_bull = (bull_p / price - 1.0) + und_div
                r_base = (base_p / price - 1.0) + und_div
                r_bear = (bear_p / price - 1.0) + und_div
                tr_bull = min(r_bull, 0.14) + 0.015
                tr_base = r_base + 0.008
                tr_bear = r_bear + 0.030
                bull_p = max(price * 0.25, price * (1.0 + tr_bull - div_yield))
                base_p = max(price * 0.25, price * (1.0 + tr_base - div_yield))
                bear_p = max(price * 0.25, price * (1.0 + tr_bear - div_yield))
                note_txt = f"ETF 穿透 PE ({trailing_pe:.1f}x) · 无套利备兑封顶 + TTM 派息 {div_yield*100:.2f}%"
            elif lev_mult > 1.0:
                # Arithmetic expected return: L * E[R_und_total] - (L-1)*(r_f + 40bps) - 95bps fee
                # (Volatility drag 0.5*L^2*sigma^2 is deducted by Module 4 solver, NOT double-counted here!)
                lev_fin_cost = (lev_mult - 1.0) * 0.049 + 0.0095
                r_bull = (bull_p / price - 1.0) + und_div
                r_base = (base_p / price - 1.0) + und_div
                r_bear = (bear_p / price - 1.0) + und_div
                bull_p = max(price * 0.15, price * (1.0 + lev_mult * r_bull - lev_fin_cost - div_yield))
                base_p = max(price * 0.15, price * (1.0 + lev_mult * r_base - lev_fin_cost - div_yield))
                bear_p = max(price * 0.15, price * (1.0 + lev_mult * r_bear - lev_fin_cost - div_yield))
                note_txt = f"{lev_mult:.0f}x 杠杆 ETF · 底层穿透 PE ({trailing_pe:.1f}x) 放大并扣融资与费率（波动损耗由求解器统一扣除）"
            else:
                note_txt = f"ETF 穿透市盈率 PE ({trailing_pe:.1f}x → 中枢 {base_pe:.1f}x) + 派息 {div_yield*100:.2f}%"

            expected_p = p_bull * bull_p + p_base * base_p + p_bear * bear_p
            mu_val = float(np.clip((expected_p - price) / price + div_yield, -0.45, 0.55))

            out[sym] = {
                "available": True,
                "method": "etf_pe",
                "method_label": "ETF 穿透 PE × 倍数",
                "mu": round(mu_val, 5),
                "current_price": round(float(price), 2),
                "expected_price": round(float(expected_p), 2),
                "bull_price": round(float(bull_p), 2),
                "base_price": round(float(base_p), 2),
                "bear_price": round(float(bear_p), 2),
                "fcf_per_share": round(implied_eps, 2),
                "fcf_yield": round(1.0 / trailing_pe, 4),
                "dividend_yield": round(div_yield, 4),
                "current_p_fcf": round(float(trailing_pe), 2),
                "base_growth": round(base_g, 4),
                "base_multiple": round(base_pe, 2),
                "bull_multiple": round(bull_pe, 2),
                "bear_multiple": round(bear_pe, 2),
                "reverse_dcf_implied_growth": None,
                "note": note_txt,
            }
            continue

        # --- Branch C & D: Operating Stocks (FCF and/or P/E) & Financials/BDCs (P/E) ---
        val_mode = (valuation_metric or "fcf").strip().lower()
        has_valid_fcf = bool(shares and shares > 0 and raw_fcf is not None and raw_fcf > 0)
        fcf_live_res: dict[str, Any] | None = None
        if has_valid_fcf:
            effective_fcf = float(raw_fcf - sbc) if deduct_sbc else float(raw_fcf)
            if effective_fcf <= 0:
                effective_fcf = float(raw_fcf)
                sbc_note = "扣SBC后为负，改用原始FCF"
            else:
                sbc_note = "已扣除股权激励 (SBC)" if deduct_sbc and sbc > 0 else "使用报告 FCF"

            fcf_per_share = effective_fcf / float(shares)
            current_multiple = float(price / fcf_per_share)
            fcf_yield = float(fcf_per_share / price)

            hist_growths: list[float] = []
            fcf_hist = snap.get("fcf_history") or []
            if len(fcf_hist) >= 2:
                newest = fcf_hist[0]["true_fcf"] if (deduct_sbc and fcf_hist[0]["true_fcf"] > 0) else fcf_hist[0]["fcf"]
                oldest = fcf_hist[-1]["true_fcf"] if (deduct_sbc and fcf_hist[-1]["true_fcf"] > 0) else fcf_hist[-1]["fcf"]
                n_yrs = max(len(fcf_hist) - 1, 1)
                if newest > 0 and oldest > 0:
                    cagr_fcf = (newest / oldest) ** (1.0 / n_yrs) - 1.0
                    hist_growths.append(float(np.clip(cagr_fcf, -0.10, 0.35)))
            if snap.get("revenue_growth") is not None:
                hist_growths.append(float(np.clip(snap["revenue_growth"], -0.10, 0.35)))
            if snap.get("earnings_growth") is not None:
                hist_growths.append(float(np.clip(snap["earnings_growth"], -0.10, 0.35)))

            raw_g = float(np.mean(hist_growths)) if hist_growths else 0.08
            base_growth = float(np.clip(0.65 * raw_g + 0.35 * 0.08, -0.05, 0.28))
            bull_growth = float(np.clip(base_growth + 0.06, 0.0, 0.36))
            bear_growth = float(np.clip(base_growth - 0.07, -0.15, 0.18))

            fair_anchor = float(np.clip(16.0 + 70.0 * max(base_growth, 0.0), 14.0, 32.0))
            base_mult = float(np.clip(0.65 * current_multiple + 0.35 * fair_anchor, 10.0, 48.0))
            bull_mult = float(np.clip(max(base_mult * 1.15, current_multiple * 1.06), 12.0, 55.0))
            bear_mult = float(np.clip(min(base_mult * 0.78, fair_anchor * 0.85), 8.0, 35.0))

            buyback_yield = 0.0
            if snap.get("buyback_amount") and mcap and mcap > 0:
                buyback_yield = float(np.clip(snap["buyback_amount"] / mcap, 0.0, 0.04))

            bull_price = fcf_per_share * (1.0 + bull_growth + buyback_yield) * bull_mult
            base_price = fcf_per_share * (1.0 + base_growth + buyback_yield) * base_mult
            bear_price = fcf_per_share * (1.0 + bear_growth) * bear_mult

            expected_price = p_bull * bull_price + p_base * base_price + p_bear * bear_price
            mu_val = float(np.clip((expected_price - price) / price + div_yield, -0.45, 0.65))

            rev_dcf_g = _solve_reverse_dcf_growth(
                market_cap=float(mcap or (price * shares)),
                fcf0=effective_fcf,
            )

            fcf_live_res = {
                "available": True,
                "method": "fcf_multiple",
                "method_label": "真实 FCF × 倍数 (今日快照)",
                "multiple_label": "P/FCF",
                "mu": round(mu_val, 5),
                "current_price": round(float(price), 2),
                "expected_price": round(float(expected_price), 2),
                "bull_price": round(float(bull_price), 2),
                "base_price": round(float(base_price), 2),
                "bear_price": round(float(bear_price), 2),
                "fcf_per_share": round(float(fcf_per_share), 2),
                "fcf_yield": round(fcf_yield, 4),
                "dividend_yield": round(div_yield, 4),
                "current_p_fcf": round(current_multiple, 2),
                "base_growth": round(base_growth, 4),
                "base_multiple": round(base_mult, 2),
                "bull_multiple": round(bull_mult, 2),
                "bear_multiple": round(bear_mult, 2),
                "reverse_dcf_implied_growth": round(rev_dcf_g, 4) if rev_dcf_g is not None else None,
                "note": sbc_note,
            }

        pe_live_res: dict[str, Any] | None = None
        pe_use = forward_pe if (forward_pe and 3.0 <= forward_pe <= 65.0) else (
            trailing_pe if (trailing_pe and 3.0 <= trailing_pe <= 65.0) else None
        )
        if pe_use is not None:
            eps_est = float(price / pe_use)
            is_fin = "financial" in sector.lower() or sym in {"MAIN", "ARCC", "HTGC", "BXSL", "OBDC", "CSWC"}
            eg_snap = snap.get("earnings_growth") or snap.get("revenue_growth")
            raw_eg = float(np.clip(eg_snap, -0.10, 0.30)) if (eg_snap is not None and not is_fin) else (0.02 if is_fin else 0.08)
            base_g = 0.02 if is_fin else float(np.clip(0.55 * raw_eg + 0.45 * 0.08, -0.02, 0.22))
            bull_g = base_g + 0.04
            bear_g = base_g - 0.06
            fair_pe = 10.5 if is_fin else float(np.clip(16.0 + 60.0 * max(base_g, 0.0), 14.0, 32.0))
            base_pe = float(np.clip(0.70 * pe_use + 0.30 * fair_pe, 7.0, 48.0 if not is_fin else 24.0))
            bull_pe = float(np.clip(base_pe * 1.12, 8.0, 55.0 if not is_fin else 28.0))
            bear_pe = float(np.clip(base_pe * 0.80, 6.0, 36.0 if not is_fin else 18.0))

            bull_p = eps_est * (1.0 + bull_g) * bull_pe
            base_p = eps_est * (1.0 + base_g) * base_pe
            bear_p = eps_est * (1.0 + bear_g) * bear_pe
            expected_p = p_bull * bull_p + p_base * base_p + p_bear * bear_p
            mu_val = float(np.clip((expected_p - price) / price + div_yield, -0.45, 0.55))

            pb_txt = f" · P/B {pb:.2f}x" if pb else ""
            pe_live_res = {
                "available": True,
                "method": "pe_dividend",
                "method_label": "金融/BDC PE + 高分红" if is_fin else "个股 P/E × 倍数 (今日快照)",
                "multiple_label": "P/E",
                "mu": round(mu_val, 5),
                "current_price": round(float(price), 2),
                "expected_price": round(float(expected_p), 2),
                "bull_price": round(float(bull_p), 2),
                "base_price": round(float(base_p), 2),
                "bear_price": round(float(bear_p), 2),
                "fcf_per_share": round(eps_est, 2),
                "fcf_yield": round(1.0 / pe_use, 4),
                "dividend_yield": round(div_yield, 4),
                "current_p_fcf": round(float(pe_use), 2),
                "base_growth": round(base_g, 4),
                "base_multiple": round(base_pe, 2),
                "bull_multiple": round(bull_pe, 2),
                "bear_multiple": round(bear_pe, 2),
                "reverse_dcf_implied_growth": None,
                "note": f"今日快照 PE ({pe_use:.1f}x{pb_txt}) + TTM 派息 {div_yield*100:.2f}%",
            }

        if val_mode == "pe":
            if pe_live_res is not None:
                out[sym] = pe_live_res
                continue
            if fcf_live_res is not None:
                out[sym] = fcf_live_res
                continue
        elif val_mode == "blend" and fcf_live_res is not None and pe_live_res is not None:
            b_bull = 0.5 * fcf_live_res["bull_price"] + 0.5 * pe_live_res["bull_price"]
            b_base = 0.5 * fcf_live_res["base_price"] + 0.5 * pe_live_res["base_price"]
            b_bear = 0.5 * fcf_live_res["bear_price"] + 0.5 * pe_live_res["bear_price"]
            b_exp = p_bull * b_bull + p_base * b_base + p_bear * b_bear
            b_mu = float(np.clip((b_exp - price) / price + div_yield, -0.45, 0.55))
            out[sym] = {
                **pe_live_res,
                "method": "fcf_pe_blend",
                "method_label": "P/FCF (50%) + P/E (50%) 融合 (今日快照)",
                "mu": round(b_mu, 5),
                "expected_price": round(float(b_exp), 2),
                "bull_price": round(float(b_bull), 2),
                "base_price": round(float(b_base), 2),
                "bear_price": round(float(b_bear), 2),
                "fcf_sub": fcf_live_res,
                "pe_sub": pe_live_res,
                "note": f"50% P/FCF ({fcf_live_res['current_p_fcf']:.1f}x) + 50% P/E ({pe_live_res['current_p_fcf']:.1f}x) · 分红 {div_yield*100:.2f}%",
            }
            continue
        else:
            if fcf_live_res is not None:
                out[sym] = fcf_live_res
                continue
            if pe_live_res is not None:
                out[sym] = pe_live_res
                continue

        out[sym] = {
            "available": False,
            "reason": "无正 FCF 或有效 PE 数据（自动跳过）",
            "mu": None,
        }
    return out


# ---------------------------------------------------------------------------
# 4.3 Institutional / Wall Street Consensus Target Prices
# ---------------------------------------------------------------------------

def compute_analyst_consensus_mu(
    tickers: list[str],
    snapshots: dict[str, dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """
    4.3 Wall Street Institutional Analyst Target Prices (yfinance consensus + firm upgrades/downgrades).
    Returns available=False (mu=None) when an asset has no institutional target coverage.
    """
    out: dict[str, dict[str, Any]] = {}
    for sym in tickers:
        snap = snapshots.get(sym, {})
        price = snap.get("price")
        target_mean = snap.get("analyst_target_mean")
        div_yield = float(snap.get("dividend_yield") or 0.0)
        count = int(snap.get("analyst_count") or 0)

        if not price or not target_mean or target_mean <= 0:
            out[sym] = {
                "available": False,
                "reason": "无华尔街机构目标价覆盖",
                "mu": None,
                "actions": [],
            }
            continue

        mu_val = float((target_mean - price) / price + div_yield)
        out[sym] = {
            "available": True,
            "mu": round(mu_val, 5),
            "current_price": round(float(price), 2),
            "target_mean": round(float(target_mean), 2),
            "target_median": round(float(snap["analyst_target_median"]), 2)
            if snap.get("analyst_target_median")
            else None,
            "target_high": round(float(snap["analyst_target_high"]), 2)
            if snap.get("analyst_target_high")
            else None,
            "target_low": round(float(snap["analyst_target_low"]), 2)
            if snap.get("analyst_target_low")
            else None,
            "analyst_count": count,
            "recommendation": snap.get("recommendation_key") or "",
            "actions": (snap.get("analyst_actions") or [])[:8],
        }
    return out


# ---------------------------------------------------------------------------
# 4.4 LLM News-Based Target Price Valuation (Gemini / Vertex ADC / OpenAI)
# ---------------------------------------------------------------------------

def _load_llm_cache() -> dict[str, Any]:
    if LLM_CACHE_PATH.exists():
        try:
            return json.loads(LLM_CACHE_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _save_llm_cache(cache: dict[str, Any]) -> None:
    try:
        LLM_CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def detect_llm_provider(
    gemini_api_key: str | None = None,
    openai_api_key: str | None = None,
) -> dict[str, Any]:
    """Detect available LLM provider (Gemini API key -> GCP ADC Vertex AI -> OpenAI API key)."""
    g_key = (gemini_api_key or os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY).strip()
    if g_key:
        return {"available": True, "provider": "gemini_api_key", "model": DEFAULT_GEMINI_MODEL}

    o_key = (openai_api_key or os.getenv("OPENAI_API_KEY") or OPENAI_API_KEY).strip()
    if o_key:
        return {"available": True, "provider": "openai", "model": "gpt-4o-mini"}

    adc_path = Path.home() / ".config" / "gcloud" / "application_default_credentials.json"
    if adc_path.exists() and GCP_PROJECT:
        return {
            "available": True,
            "provider": "gemini_vertex_adc",
            "model": DEFAULT_GEMINI_MODEL,
            "project": GCP_PROJECT,
            "location": GCP_LOCATION,
        }

    return {"available": False, "provider": "none", "model": None}


def _call_llm_for_ticker(
    sym: str,
    snap: dict[str, Any],
    headlines: list[dict[str, Any]],
    provider_info: dict[str, Any],
    gemini_api_key: str | None = None,
    openai_api_key: str | None = None,
) -> dict[str, Any]:
    price = snap.get("price")
    if not price or price <= 0:
        return {"available": False, "reason": "缺少现价", "mu": None}

    news_text = "\n".join(
        f"- [{h.get('published', '')}] ({h.get('source', '')}) {h.get('title', '')}"
        for h in headlines[:10]
    )
    if not news_text:
        news_text = "- 近期无重大公开头条新闻，请基于资产类别宏观环境与当前估值水平给出中性审慎区间。"

    prompt = f"""你是华尔街机构买方基本面量化研究员。请基于以下真实资产快照与最新新闻/SEC公告，给出未来 12 个月的理性估值预期。
严禁过度乐观或拍脑袋翻倍，单年目标价偏差需符合大类资产/蓝筹股现实波动边界。

标的: {sym} ({snap.get('name', sym)})
类型: {'ETF' if snap.get('is_etf') else '股票'} | 板块: {snap.get('sector', '')}
当前价格: ${price:.2f} | 股息率: {(snap.get('dividend_yield') or 0)*100:.2f}%
市盈率 Trailing PE: {snap.get('trailing_pe')} | Forward PE: {snap.get('forward_pe')}
华尔街一致目标价参考: {snap.get('analyst_target_mean')}

近期新闻与公告:
{news_text}

请严格仅输出一个合法 JSON 对象（不要包含 markdown 代码块），字段如下：
{{
  "bear_price": <float, 12个月悲观目标价>,
  "base_price": <float, 12个月中性目标价>,
  "bull_price": <float, 12个月乐观目标价>,
  "sentiment_score": <int, -100到100，负为利空、正为利好>,
  "confidence": <float, 0.1到0.9>,
  "summary_zh": "<2-3句简明中文判断：当前新闻核心预期差与主要风险>"
}}"""

    raw_text = ""
    provider = provider_info["provider"]
    model = provider_info["model"]

    if provider in {"gemini_api_key", "gemini_vertex_adc"}:
        from google import genai
        from google.genai import types

        if provider == "gemini_api_key":
            g_key = (gemini_api_key or os.getenv("GEMINI_API_KEY") or GEMINI_API_KEY).strip()
            client = genai.Client(api_key=g_key)
        else:
            client = genai.Client(vertexai=True, project=GCP_PROJECT, location=GCP_LOCATION)

        candidate_models = [model] + [m for m in FALLBACK_GEMINI_MODELS if m != model]
        last_err: Exception | None = None
        for m_name in candidate_models:
            try:
                resp = client.models.generate_content(
                    model=m_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        temperature=0.2,
                        response_mime_type="application/json",
                    ),
                )
                raw_text = resp.text or ""
                model = m_name
                last_err = None
                break
            except Exception as exc:
                last_err = exc
        if last_err is not None and not raw_text:
            raise last_err
    elif provider == "openai":
        from openai import OpenAI

        o_key = (openai_api_key or os.getenv("OPENAI_API_KEY") or OPENAI_API_KEY).strip()
        client = OpenAI(api_key=o_key)
        resp = client.chat.completions.create(
            model=model,
            temperature=0.2,
            response_format={"type": "json_object"},
            messages=[{"role": "user", "content": prompt}],
        )
        raw_text = resp.choices[0].message.content or ""
    else:
        return {"available": False, "reason": "未配置 LLM API Key 或 Google ADC", "mu": None}

    cleaned = raw_text.strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").replace("json\n", "", 1).strip()
    parsed = json.loads(cleaned)

    base_p = float(parsed["base_price"])
    bear_p = float(parsed.get("bear_price", base_p * 0.85))
    bull_p = float(parsed.get("bull_price", base_p * 1.15))
    # Sanity clip to prevent hallucinated magnitudes
    base_p = float(np.clip(base_p, price * 0.50, price * 1.75))
    bear_p = float(np.clip(bear_p, price * 0.35, base_p))
    bull_p = float(np.clip(bull_p, base_p, price * 2.20))

    div_yield = float(snap.get("dividend_yield") or 0.0)
    expected_p = 0.25 * bull_p + 0.50 * base_p + 0.25 * bear_p
    mu_val = float(np.clip((expected_p - price) / price + div_yield, -0.45, 0.65))

    return {
        "available": True,
        "mu": round(mu_val, 5),
        "current_price": round(float(price), 2),
        "expected_price": round(float(expected_p), 2),
        "bear_price": round(bear_p, 2),
        "base_price": round(base_p, 2),
        "bull_price": round(bull_p, 2),
        "sentiment_score": int(np.clip(parsed.get("sentiment_score", 0), -100, 100)),
        "confidence": round(float(np.clip(parsed.get("confidence", 0.5), 0.05, 0.95)), 2),
        "summary_zh": str(parsed.get("summary_zh", "")),
        "headlines": [{"title": h.get("title", ""), "source": h.get("source", ""), "published": h.get("published", "")} for h in headlines[:5]],
        "provider": provider,
        "model": model,
        "updated_at": time.strftime("%Y-%m-%d %H:%M:%S"),
        "timestamp": time.time(),
    }


def compute_llm_news_mu(
    tickers: list[str],
    snapshots: dict[str, dict[str, Any]],
    run_live: bool = False,
    force_refresh: bool = False,
    gemini_api_key: str | None = None,
    openai_api_key: str | None = None,
    finnhub_api_key: str | None = None,
) -> dict[str, dict[str, Any]]:
    """
    4.4 LLM News Valuation Engine.
    - Reads fresh cached predictions automatically if present.
    - When `run_live=True`, calls Gemini (API key or GCP ADC) / OpenAI concurrently for missing/stale tickers.
    - When unavailable or not yet run, returns available=False (mu=None) so weighted average skips it cleanly.
    """
    cache = _load_llm_cache()
    provider_info = detect_llm_provider(gemini_api_key, openai_api_key)
    now = time.time()

    out: dict[str, dict[str, Any]] = {}
    to_run: list[str] = []

    for sym in tickers:
        cached = cache.get(sym)
        is_valid_cache = (
            cached is not None
            and cached.get("available")
            and (now - float(cached.get("timestamp", 0))) < LLM_CACHE_TTL
        )
        if is_valid_cache and not force_refresh:
            # Re-anchor mu to latest live price so price drift stays consistent
            live_price = snapshots.get(sym, {}).get("price")
            entry = dict(cached)
            if live_price and entry.get("expected_price"):
                div_y = float(snapshots.get(sym, {}).get("dividend_yield") or 0.0)
                entry["current_price"] = round(float(live_price), 2)
                entry["mu"] = round(float((entry["expected_price"] - live_price) / live_price + div_y), 5)
            out[sym] = entry
        elif run_live and provider_info["available"]:
            to_run.append(sym)
        else:
            out[sym] = {
                "available": False,
                "reason": "点击「运行 LLM 新闻预测」生成" if provider_info["available"] else "未配置 LLM 凭证（自动跳过）",
                "mu": None,
                "headlines": [],
            }

    if to_run:
        def _worker(sym: str) -> tuple[str, dict[str, Any]]:
            try:
                headlines = fetch_ticker_news(sym, limit=8, finnhub_api_key=finnhub_api_key, force_refresh=force_refresh)
                res = _call_llm_for_ticker(
                    sym,
                    snapshots.get(sym, {}),
                    headlines,
                    provider_info,
                    gemini_api_key=gemini_api_key,
                    openai_api_key=openai_api_key,
                )
                return sym, res
            except Exception as exc:
                return sym, {"available": False, "reason": f"LLM 调用失败: {str(exc)[:80]}", "mu": None, "headlines": []}

        with ThreadPoolExecutor(max_workers=min(5, len(to_run))) as pool:
            futs = [pool.submit(_worker, s) for s in to_run]
            for fut in as_completed(futs):
                sym, res = fut.result()
                out[sym] = res
                if res.get("available"):
                    cache[sym] = res
        _save_llm_cache(cache)

    return out


# ---------------------------------------------------------------------------
# 4.5 Subjective Target Prices (User-Entered, Ignored When Blank)
# ---------------------------------------------------------------------------

def compute_subjective_mu(
    tickers: list[str],
    snapshots: dict[str, dict[str, Any]],
    subjective_targets: dict[str, float | None] | None = None,
) -> dict[str, dict[str, Any]]:
    """4.5 User-supplied 12-month subjective target price -> implied annualized return."""
    targets = {k.strip().upper(): v for k, v in (subjective_targets or {}).items()}
    out: dict[str, dict[str, Any]] = {}
    for sym in tickers:
        raw_t = targets.get(sym)
        price = snapshots.get(sym, {}).get("price")
        div_y = float(snapshots.get(sym, {}).get("dividend_yield") or 0.0)
        if raw_t is None or raw_t <= 0 or not price or price <= 0:
            out[sym] = {"available": False, "mu": None, "target_price": None}
        else:
            mu_val = float((float(raw_t) - float(price)) / float(price) + div_y)
            out[sym] = {
                "available": True,
                "mu": round(mu_val, 5),
                "current_price": round(float(price), 2),
                "target_price": round(float(raw_t), 2),
            }
    return out


# ---------------------------------------------------------------------------
# Master Aggregator: Weighted Average (skipping missing) OR Black-Litterman
# ---------------------------------------------------------------------------

DEFAULT_SOURCE_WEIGHTS = {
    "ols_trend": 0.0,          # 4.0 (5Y Price OLS -> +1Y extrapolation)
    "reverse_implied": 0.50,   # 4.1
    "fcf_valuation": 0.50,     # 4.2
    "analyst_consensus": 0.0,  # 4.3
    "llm_news": 0.0,           # 4.4 (default 0 -> 0 token burn)
    "subjective": 0.0,         # 4.5
}


def compute_expected_returns_panel(
    tickers: list[str],
    cov_df: pd.DataFrame,
    snapshots: dict[str, dict[str, Any]],
    risk_free_rate: float,
    source_weights: dict[str, float] | None = None,
    aggregation_mode: str = "weighted_avg",  # 'weighted_avg' | 'black_litterman'
    prior_mode: str = "risk_parity",
    risk_aversion: float = DEFAULT_RISK_AVERSION,
    deduct_sbc: bool = True,
    valuation_metric: str = "fcf",
    fcf_probs: tuple[float, float, float] = (0.25, 0.50, 0.25),
    use_live_42_snapshot: bool = False,
    as_of_date: pd.Timestamp | None = None,
    pit_ctx: dict[str, Any] | None = None,
    prices_df: pd.DataFrame | None = None,
    subjective_targets: dict[str, float | None] | None = None,
    run_llm: bool = False,
    force_refresh_llm: bool = False,
    gemini_api_key: str | None = None,
    openai_api_key: str | None = None,
    finnhub_api_key: str | None = None,
) -> dict[str, Any]:
    """
    Compute all 6 mu sources (4.0 OLS + 4.1..4.5) and aggregate per-asset with strict missing-source exclusion:
    If a source is unavailable (None) for asset i, it receives 0 weight and the remaining
    available sources are re-normalized to sum to 1.0.

    By default (`use_live_42_snapshot=False`), Sources 4.0, 4.1, and 4.2 call the EXACT SAME
    unified causal engines used by Module 5 Backtest, guaranteeing 0.00% discrepancy between
    Tab 4 and Tab 5 for any 4.0 + 4.1 + 4.2 blend.
    """
    weights_cfg = dict(DEFAULT_SOURCE_WEIGHTS)
    if source_weights:
        for k, v in source_weights.items():
            if k in weights_cfg and v is not None:
                weights_cfg[k] = max(0.0, float(v))

    s40 = compute_causal_ols_trend_mu(
        prices_df=prices_df,
        tickers=tickers,
        as_of_date=as_of_date,
        window_years=5,
        snapshots=snapshots,
    )
    s41 = compute_reverse_implied_mu(cov_df, snapshots, risk_free_rate, risk_aversion=risk_aversion, prior_mode=prior_mode)
    if use_live_42_snapshot:
        s42 = compute_fcf_scenario_mu(
            tickers,
            snapshots,
            deduct_sbc=deduct_sbc,
            scenario_probs=fcf_probs,
            valuation_metric=valuation_metric,
        )
    elif pit_ctx is not None or as_of_date is not None or weights_cfg.get("fcf_valuation", 0.0) > 1e-9:
        is_stock_map = {sym: not bool(snapshots.get(sym, {}).get("is_etf", False)) for sym in tickers}
        ctx_42 = (
            pit_ctx
            if pit_ctx is not None
            else load_pit_valuation_context(tickers, years=16, is_stock_map=is_stock_map)
        )
        eval_dt = pd.Timestamp(as_of_date) if as_of_date is not None else pd.Timestamp.today().normalize()
        s42 = {
            sym: evaluate_pit_42_at_date(
                sym=sym,
                as_of_date=eval_dt,
                ctx=ctx_42,
                deduct_sbc=deduct_sbc,
                scenario_probs=fcf_probs,
                valuation_metric=valuation_metric,
            )
            for sym in tickers
        }
    else:
        s42 = {sym: {"available": False, "reason": "未启用 C 估值权重", "mu": None} for sym in tickers}
    s43 = compute_analyst_consensus_mu(tickers, snapshots)
    if weights_cfg.get("llm_news", 0.0) <= 1e-9:
        s44 = {
            sym: {
                "available": False,
                "reason": "E. LLM 权重为 0%，已自动跳过（0 Token 消耗）",
                "mu": None,
                "headlines": [],
            }
            for sym in tickers
        }
    else:
        s44 = compute_llm_news_mu(
            tickers,
            snapshots,
            run_live=run_llm,
            force_refresh=force_refresh_llm,
            gemini_api_key=gemini_api_key,
            openai_api_key=openai_api_key,
            finnhub_api_key=finnhub_api_key,
        )
    s45 = compute_subjective_mu(tickers, snapshots, subjective_targets=subjective_targets)

    sources_by_key = {
        "ols_trend": s40,
        "reverse_implied": s41,
        "fcf_valuation": s42,
        "analyst_consensus": s43,
        "llm_news": s44,
        "subjective": s45,
    }

    from wealth_management.data.universe import CANDIDATE_CATALOG
    catalog_names = {c["ticker"]: c["name"] for c in CANDIDATE_CATALOG}

    combined_mu: dict[str, float] = {}
    rows: list[dict[str, Any]] = []

    # First pass: compute missing-aware weighted average (and non-prior view average for BL mode)
    views_for_bl: dict[str, float] = {}
    view_conf_for_bl: list[float] = []

    for sym in tickers:
        active_vals: dict[str, float] = {}
        active_raw_w: dict[str, float] = {}
        for key, src_map in sources_by_key.items():
            entry = src_map.get(sym, {})
            mu_k = entry.get("mu")
            w_k = weights_cfg.get(key, 0.0)
            if mu_k is not None and w_k > 0:
                active_vals[key] = float(mu_k)
                active_raw_w[key] = w_k

        total_w = sum(active_raw_w.values())
        if total_w > 0:
            eff_w = {k: v / total_w for k, v in active_raw_w.items()}
            mu_weighted = sum(eff_w[k] * active_vals[k] for k in active_vals)
        else:
            # Fallback strictly to 4.1 reverse implied if user zeroed out all available weights
            eff_w = {"reverse_implied": 1.0}
            mu_weighted = float(s41[sym]["mu"])

        # Track non-prior views (4.2 - 4.5) in case user selects Black-Litterman fusion
        non_prior_w = {k: v for k, v in active_raw_w.items() if k != "reverse_implied"}
        if sum(non_prior_w.values()) > 0:
            np_sum = sum(non_prior_w.values())
            views_for_bl[sym] = sum((non_prior_w[k] / np_sum) * active_vals[k] for k in non_prior_w)
            view_conf_for_bl.append(min(0.80, max(0.25, np_sum / max(sum(weights_cfg.values()), 1e-6))))

        combined_mu[sym] = float(mu_weighted)
        snap = snapshots.get(sym, {})
        rows.append(
            {
                "ticker": sym,
                "name": catalog_names.get(sym) or snap.get("name") or sym,
                "is_etf": bool(snap.get("is_etf", False)),
                "price": snap.get("price"),
                "dividend_yield": round(float(snap.get("dividend_yield") or 0.0), 5),
                "mu_40_ols": s40[sym]["mu"],
                "mu_41_reverse": s41[sym]["mu"],
                "mu_42_fcf": s42[sym]["mu"],
                "mu_43_analyst": s43[sym]["mu"],
                "mu_44_llm": s44[sym]["mu"],
                "mu_45_subjective": s45[sym]["mu"],
                "effective_weights": {k: round(v, 4) for k, v in eff_w.items()},
                "active_source_count": len(eff_w),
                "mu_combined": round(float(mu_weighted), 5),
                "implied_target_price": round(float(snap["price"] * (1.0 + mu_weighted)), 2)
                if snap.get("price")
                else None,
                "details": {
                    "ols_trend": s40[sym],
                    "reverse_implied": s41[sym],
                    "fcf_valuation": s42[sym],
                    "analyst_consensus": s43[sym],
                    "llm_news": s44[sym],
                    "subjective": s45[sym],
                },
            }
        )

    # Optional Black-Litterman Bayesian Fusion via PyPortfolioOpt
    bl_applied = False
    if aggregation_mode == "black_litterman" and views_for_bl:
        try:
            pi_series = pd.Series({sym: s41[sym]["mu"] for sym in tickers}, index=tickers)
            bl = BlackLittermanModel(
                cov_matrix=cov_df.loc[tickers, tickers],
                pi=pi_series,
                absolute_views=views_for_bl,
                omega="idzorek",
                view_confidences=view_conf_for_bl,
                tau=0.05,
            )
            bl_mu = bl.bl_returns()
            bl_applied = True
            for row in rows:
                sym = row["ticker"]
                val = float(bl_mu.loc[sym])
                combined_mu[sym] = val
                row["mu_combined"] = round(val, 5)
                if row.get("price"):
                    row["implied_target_price"] = round(float(row["price"] * (1.0 + val)), 2)
        except Exception:
            bl_applied = False

    return {
        "tickers": tickers,
        "aggregation_mode": "black_litterman" if bl_applied else "weighted_avg",
        "source_weights": weights_cfg,
        "llm_status": detect_llm_provider(gemini_api_key, openai_api_key),
        "mu_series": pd.Series(combined_mu, index=tickers),
        "rows": rows,
    }
