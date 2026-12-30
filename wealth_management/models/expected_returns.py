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

LLM_CACHE_PATH = CACHE_DIR / "llm_news_predictions.json"


# ---------------------------------------------------------------------------
# 4.1 Formula-Implied Expected Return (Reverse Optimization / BL Equilibrium Prior)
# ---------------------------------------------------------------------------

def compute_reverse_implied_mu(
    cov_df: pd.DataFrame,
    snapshots: dict[str, dict[str, Any]],
    risk_free_rate: float,
    risk_aversion: float = DEFAULT_RISK_AVERSION,
    prior_mode: str = "risk_parity",  # 'risk_parity' | 'market_cap'
) -> dict[str, dict[str, Any]]:
    """
    4.1 Reverse Optimization: Pi = r_f + gamma * Sigma @ w_prior
    Uses PyPortfolioOpt `market_implied_prior_returns` when market_cap mode is chosen,
    or inverse-volatility prior weights for cross-asset (ETF + Stock) universes.
    """
    tickers = list(cov_df.columns)
    if prior_mode == "market_cap":
        caps: dict[str, float] = {}
        valid_caps = []
        for sym in tickers:
            snap = snapshots.get(sym, {})
            mc = snap.get("market_cap") or snap.get("total_assets")
            if mc and mc > 0:
                caps[sym] = float(mc)
                valid_caps.append(float(mc))
        median_cap = float(np.median(valid_caps)) if valid_caps else 50e9
        for sym in tickers:
            caps.setdefault(sym, median_cap)
        cap_series = pd.Series(caps, index=tickers)
        prior_weights = cap_series / cap_series.sum()
        # Leverage PyPortfolioOpt's Black-Litterman equilibrium prior function
        pi = black_litterman.market_implied_prior_returns(
            market_caps=cap_series,
            risk_aversion=risk_aversion,
            cov_matrix=cov_df,
            risk_free_rate=risk_free_rate,
        )
    else:
        # Cross-asset balanced prior: inverse volatility over RISKY assets only.
        # Ultra-low-vol cash-equivalent ETFs (e.g. SGOV/BIL with vol < 3%) belong to the
        # risk-free asset class and must not dominate 1/vol weights and crush risky asset premia.
        vols = np.sqrt(np.maximum(np.diag(cov_df.values), 1e-10))
        risky_mask = vols >= 0.03
        if np.any(risky_mask):
            inv_vol = np.where(risky_mask, 1.0 / vols, 0.0)
        else:
            inv_vol = 1.0 / vols
        w_prior = inv_vol / inv_vol.sum()
        prior_weights = pd.Series(w_prior, index=tickers)
        pi_vals = risk_free_rate + risk_aversion * (cov_df.values @ w_prior)
        pi = pd.Series(pi_vals, index=tickers)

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
            "risk_aversion": risk_aversion,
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


def compute_fcf_scenario_mu(
    tickers: list[str],
    snapshots: dict[str, dict[str, Any]],
    deduct_sbc: bool = True,
    scenario_probs: tuple[float, float, float] = (0.25, 0.50, 0.25),  # (bull, base, bear)
) -> dict[str, dict[str, Any]]:
    """
    4.2 FCF x Valuation Multiple 3-Scenario Model (Bull / Base / Bear).
    Returns available=False (mu=None) for ETFs or negative-FCF assets so they are excluded from weighted average.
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

        if is_etf or not price or not shares or shares <= 0 or raw_fcf is None:
            out[sym] = {
                "available": False,
                "reason": "ETF 无企业自由现金流" if is_etf else "缺少 FCF/股本数据",
                "mu": None,
            }
            continue

        effective_fcf = float(raw_fcf - sbc) if deduct_sbc else float(raw_fcf)
        if effective_fcf <= 0:
            # Fall back to raw FCF if deducting SBC flips it slightly negative, else unavailable
            if raw_fcf > 0:
                effective_fcf = float(raw_fcf)
                sbc_note = "扣SBC后为负，改用原始FCF"
            else:
                out[sym] = {
                    "available": False,
                    "reason": "当前自由现金流为负，不适用 P/FCF 倍数估值",
                    "mu": None,
                }
                continue
        else:
            sbc_note = "已扣除股权激励 (SBC)" if deduct_sbc and sbc > 0 else "使用报告 FCF"

        fcf_per_share = effective_fcf / float(shares)
        current_multiple = float(price / fcf_per_share)
        fcf_yield = float(fcf_per_share / price)

        # Estimate historical FCF / revenue growth with shrinkage toward 10%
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
        # Bayesian shrinkage of growth toward 8% long-term corporate average
        base_growth = float(np.clip(0.65 * raw_g + 0.35 * 0.08, -0.05, 0.28))
        bull_growth = float(np.clip(base_growth + 0.06, 0.0, 0.36))
        bear_growth = float(np.clip(base_growth - 0.07, -0.15, 0.18))

        # Valuation multiple mean-reversion anchor: quality growth stocks anchor between 18x and 32x
        fair_anchor = float(np.clip(16.0 + 70.0 * max(base_growth, 0.0), 14.0, 32.0))
        # Base multiple gently mean-reverts 35% of the way from current multiple toward fair_anchor
        base_mult = float(np.clip(0.65 * current_multiple + 0.35 * fair_anchor, 10.0, 48.0))
        bull_mult = float(np.clip(max(base_mult * 1.15, current_multiple * 1.06), 12.0, 55.0))
        bear_mult = float(np.clip(min(base_mult * 0.78, fair_anchor * 0.85), 8.0, 35.0))

        # Account for share buyback accretion (capped at 4%)
        buyback_yield = 0.0
        if snap.get("buyback_amount") and mcap and mcap > 0:
            buyback_yield = float(np.clip(snap["buyback_amount"] / mcap, 0.0, 0.04))

        bull_price = fcf_per_share * (1.0 + bull_growth + buyback_yield) * bull_mult
        base_price = fcf_per_share * (1.0 + base_growth + buyback_yield) * base_mult
        bear_price = fcf_per_share * (1.0 + bear_growth) * bear_mult

        expected_price = p_bull * bull_price + p_base * base_price + p_bear * bear_price
        mu_val = float((expected_price - price) / price + div_yield)
        mu_val = float(np.clip(mu_val, -0.45, 0.65))

        rev_dcf_g = _solve_reverse_dcf_growth(
            market_cap=float(mcap or (price * shares)),
            fcf0=effective_fcf,
        )

        out[sym] = {
            "available": True,
            "mu": round(mu_val, 5),
            "current_price": round(float(price), 2),
            "expected_price": round(float(expected_price), 2),
            "bull_price": round(float(bull_price), 2),
            "base_price": round(float(base_price), 2),
            "bear_price": round(float(bear_price), 2),
            "fcf_per_share": round(float(fcf_per_share), 2),
            "fcf_yield": round(fcf_yield, 4),
            "current_p_fcf": round(current_multiple, 2),
            "base_growth": round(base_growth, 4),
            "base_multiple": round(base_mult, 2),
            "bull_multiple": round(bull_mult, 2),
            "bear_multiple": round(bear_mult, 2),
            "reverse_dcf_implied_growth": round(rev_dcf_g, 4) if rev_dcf_g is not None else None,
            "note": sbc_note,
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
    "reverse_implied": 0.30,   # 4.1
    "fcf_valuation": 0.25,     # 4.2
    "analyst_consensus": 0.20, # 4.3
    "llm_news": 0.15,          # 4.4
    "subjective": 0.10,        # 4.5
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
    fcf_probs: tuple[float, float, float] = (0.25, 0.50, 0.25),
    subjective_targets: dict[str, float | None] | None = None,
    run_llm: bool = False,
    force_refresh_llm: bool = False,
    gemini_api_key: str | None = None,
    openai_api_key: str | None = None,
    finnhub_api_key: str | None = None,
) -> dict[str, Any]:
    """
    Compute all 5 mu sources and aggregate per-asset with strict missing-source exclusion:
    If a source is unavailable (None) for asset i, it receives 0 weight and the remaining
    available sources are re-normalized to sum to 1.0.
    """
    weights_cfg = dict(DEFAULT_SOURCE_WEIGHTS)
    if source_weights:
        for k, v in source_weights.items():
            if k in weights_cfg and v is not None:
                weights_cfg[k] = max(0.0, float(v))

    s41 = compute_reverse_implied_mu(cov_df, snapshots, risk_free_rate, risk_aversion=risk_aversion, prior_mode=prior_mode)
    s42 = compute_fcf_scenario_mu(tickers, snapshots, deduct_sbc=deduct_sbc, scenario_probs=fcf_probs)
    s43 = compute_analyst_consensus_mu(tickers, snapshots)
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
