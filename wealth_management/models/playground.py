"""Independent Single-Asset Strategy Playground Engine.

Strictly isolated from the Track 1 portfolio workflow (Modules 1-6) while cleanly
reusing cached $0.00 data & PIT valuation primitives (`valuation_pit.py`, `market_data.py`).

Provides for any single ticker (ETF, Stock, BDC, MLP, Bond, Commodity):
  1. Daily price series (Total Return or Ex-Div Price) + custom overlays:
     - N-year log-OLS trendline (Causal Rolling N-Y OR Static Full-Window Regression Channel)
     - Volatility upper/lower rails (Trend-Residual ±kσ, EWMA Vol Envelope, or 200D Bollinger) + inner ±1σ
     - In-Trend Empirical Percentile (0%–100%) & Z-score inside the trend channel
     - Optional SMA50 / SMA200 moving averages
  2. Daily strictly-causal P/E & P/FCF multiples + Rolling Historical Percentiles (0%–100%):
     - Works for BOTH individual stocks (SEC 10-K/10-Q Rolling TTM) AND Equity ETFs
       (Index P/E + Look-Through Top-10 SEC Consolidated P/FCF & Cash Conversion Ratio)
     - Bond ETFs automatically substitute FRED benchmark Treasury yield & yield percentile
  3. Interactive Single-Asset Sizing/Timing Rule Sandbox (strictly causal t -> t+1)
     comparing dynamic percentile-driven exposure (+ FRED T-bill cash / financing) vs Buy & Hold.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from wealth_management.config import TRADING_DAYS_PER_YEAR
from wealth_management.data.market_data import (
    fetch_price_matrix,
    get_daily_risk_free_returns,
)
from wealth_management.data.universe import CANDIDATE_CATALOG
from wealth_management.models.valuation_pit import (
    BDC_FIN_TICKERS,
    BOND_ETF_DURATION_MAP,
    COMMODITY_ETFS,
    ETF_INDEX_PE_MAP,
    LEVERAGED_EQUITY_ETF_MULT,
    MIDSTREAM_MLP_TICKERS,
    _effective_causal_sec_dates,
    load_pit_valuation_context,
)


def _norm_cdf_vec(z: np.ndarray) -> np.ndarray:
    """Fast standard normal CDF using math.erf (no extra SciPy overhead)."""
    out = np.full_like(z, np.nan, dtype=float)
    mask = np.isfinite(z)
    if mask.any():
        vals = z[mask]
        out[mask] = np.array([0.5 * (1.0 + math.erf(float(v) / math.sqrt(2.0))) for v in vals], dtype=float)
    return out


def _rolling_causal_percentile(
    values: np.ndarray,
    vis_start: int,
    window_days: int,
    min_obs: int = 126,
) -> np.ndarray:
    """
    For each index i >= vis_start, compute empirical percentile rank of values[i]
    within trailing causal window values[max(0, i - window_days + 1) : i + 1].
    """
    n = len(values)
    out = np.full(n - vis_start, np.nan, dtype=float)
    for k, i in enumerate(range(vis_start, n)):
        v = values[i]
        if not np.isfinite(v):
            continue
        lo = max(0, i - window_days + 1)
        win = values[lo : i + 1]
        valid = win[np.isfinite(win)]
        if len(valid) >= min_obs:
            out[k] = float(np.mean(valid <= v))
    return out


def _compute_trend_and_bands(
    prices: np.ndarray,
    vis_start: int,
    trend_years: float,
    trend_mode: str,
    band_method: str,
    band_k: float,
    vol_window_days: int = 0,
) -> dict[str, Any]:
    """
    Compute trendline, inner (±1σ), outer (±kσ), and extreme (±3σ) volatility rails, z-score,
    annualized trend slope, and empirical in-trend percentile (0..1).

    `vol_window_days`:
      - 0 = auto default:
          * trend_residual: same length as trend window (`trend_years * 252` days, or full window in static mode)
          * ewma_vol: 60-day EWMA span scaled to 126-day (6M) envelope
          * bollinger: 200-day moving average & rolling std
      - >0 = explicit user-chosen trading-day lookback (e.g. 20 / 60 / 120 / 200 / 252 days).
    """
    n = len(prices)
    m_vis = n - vis_start
    log_p = np.log(np.maximum(prices, 1e-6))

    trend_px = np.full(m_vis, np.nan, dtype=float)
    upper_k = np.full(m_vis, np.nan, dtype=float)
    lower_k = np.full(m_vis, np.nan, dtype=float)
    upper_1 = np.full(m_vis, np.nan, dtype=float)
    lower_1 = np.full(m_vis, np.nan, dtype=float)
    upper_3 = np.full(m_vis, np.nan, dtype=float)
    lower_3 = np.full(m_vis, np.nan, dtype=float)
    trend_pct = np.full(m_vis, np.nan, dtype=float)
    z_score = np.full(m_vis, np.nan, dtype=float)
    slope_ann = np.full(m_vis, np.nan, dtype=float)
    channel_vol = np.full(m_vis, np.nan, dtype=float)

    # Precompute causal EWMA daily log-return vol with configurable span (`vol_window_days`, default 60d)
    ewma_span = int(vol_window_days) if vol_window_days > 0 else 60
    ewma_alpha = 2.0 / (max(ewma_span, 5) + 1.0)
    log_r = np.zeros(n, dtype=float)
    if n > 1:
        log_r[1:] = np.diff(log_p)
    ewma_var = np.full(n, np.nan, dtype=float)
    init_var = float(np.var(log_r[1 : min(n, max(ewma_span, 30))])) if n > 5 else (0.18 ** 2) / 252.0
    v_cur = max(init_var, 1e-8)
    for i in range(n):
        v_cur = (1.0 - ewma_alpha) * v_cur + ewma_alpha * (log_r[i] ** 2)
        ewma_var[i] = v_cur
    # Scale daily EWMA vol to a channel horizon matching max(ewma_span, 60) trading days (capped at 126d = 6M)
    ewma_horizon = min(max(ewma_span, 60), 126)
    ewma_sigma = np.sqrt(ewma_var * float(ewma_horizon))

    if band_method == "bollinger":
        w_bb = int(vol_window_days) if vol_window_days > 0 else 200
        eff_vol_days = w_bb
        vol_desc = f"{w_bb} 交易日对数布林通道（{w_bb}日均线 ± k·{w_bb}日标准差）"
        for k_i, i in enumerate(range(vis_start, n)):
            lo = max(0, i - w_bb + 1)
            sub = log_p[lo : i + 1]
            if len(sub) < min(20, w_bb):
                continue
            mu_l = float(np.mean(sub))
            sd_l = max(float(np.std(sub, ddof=1)), 1e-5)
            resid_cur = log_p[i] - mu_l
            trend_px[k_i] = math.exp(mu_l)
            upper_1[k_i] = math.exp(mu_l + sd_l)
            lower_1[k_i] = math.exp(mu_l - sd_l)
            upper_k[k_i] = math.exp(mu_l + band_k * sd_l)
            lower_k[k_i] = math.exp(mu_l - band_k * sd_l)
            upper_3[k_i] = math.exp(mu_l + 3.0 * sd_l)
            lower_3[k_i] = math.exp(mu_l - 3.0 * sd_l)
            z_score[k_i] = resid_cur / sd_l
            channel_vol[k_i] = sd_l
            w_pct = max(int(round(trend_years * 252)), 252)
            lo_p = max(0, i - w_pct + 1)
            sub_p = log_p[lo_p : i + 1]
            if len(sub_p) >= 60:
                s_ser = pd.Series(sub_p)
                devs = (s_ser - s_ser.rolling(min(w_bb, len(sub_p)), min_periods=20).mean()).dropna().values
                if len(devs) >= 30:
                    trend_pct[k_i] = float(np.mean(devs <= resid_cur))
            if not np.isfinite(trend_pct[k_i]):
                trend_pct[k_i] = float(0.5 * (1.0 + math.erf(z_score[k_i] / math.sqrt(2.0))))
            if i >= 252:
                slope_ann[k_i] = math.exp(log_p[i] - log_p[i - 252]) - 1.0
        return {
            "trend_price": trend_px,
            "upper_k": upper_k,
            "lower_k": lower_k,
            "upper_1": upper_1,
            "lower_1": lower_1,
            "upper_3": upper_3,
            "lower_3": lower_3,
            "trend_pct": trend_pct,
            "z_score": z_score,
            "slope_ann": slope_ann,
            "channel_vol": channel_vol,
            "effective_vol_window_days": eff_vol_days,
            "vol_description": vol_desc,
        }

    if trend_mode == "static":
        sub = log_p[vis_start:]
        m = len(sub)
        if m >= 30:
            x = np.arange(m, dtype=float)
            x_mean = 0.5 * (m - 1)
            xc = x - x_mean
            sxx = float(np.dot(xc, xc))
            b = float(np.dot(xc, sub) / max(sxx, 1e-12))
            a = float(np.mean(sub) - b * x_mean)
            y_hat = a + b * x
            resid = sub - y_hat
            sd_res = max(float(np.std(resid, ddof=1)), 1e-5)
            ann_s = math.exp(b * TRADING_DAYS_PER_YEAR) - 1.0

            if band_method == "ewma_vol":
                sig_arr = np.maximum(ewma_sigma[vis_start:], 1e-5)
                eff_vol_days = ewma_span
                vol_desc = f"EWMA 日收益波动率（{ewma_span}日衰减跨度，按 {ewma_horizon} 交易日振幅包络）"
            elif vol_window_days > 0:
                w_r = int(vol_window_days)
                sig_arr = (
                    pd.Series(resid).rolling(w_r, min_periods=min(20, w_r)).std(ddof=1).bfill().fillna(sd_res).values.astype(float)
                )
                sig_arr = np.maximum(sig_arr, 1e-5)
                eff_vol_days = w_r
                vol_desc = f"趋势残差滚动标准差（近 {w_r} 交易日残差波动）"
            else:
                sig_arr = np.full(m, sd_res, dtype=float)
                eff_vol_days = m
                vol_desc = f"全周期固定趋势残差标准差（共 {m} 交易日）"

            trend_px = np.exp(y_hat)
            upper_1 = np.exp(y_hat + sig_arr)
            lower_1 = np.exp(y_hat - sig_arr)
            upper_k = np.exp(y_hat + band_k * sig_arr)
            lower_k = np.exp(y_hat - band_k * sig_arr)
            upper_3 = np.exp(y_hat + 3.0 * sig_arr)
            lower_3 = np.exp(y_hat - 3.0 * sig_arr)
            z_score = resid / sig_arr
            slope_ann = np.full(m, ann_s, dtype=float)
            channel_vol = sig_arr
            if band_method == "ewma_vol":
                trend_pct = np.clip(_norm_cdf_vec(z_score), 0.0, 1.0)
            else:
                sorted_r = np.sort(resid)
                trend_pct = np.searchsorted(sorted_r, resid, side="right") / float(m)
        else:
            eff_vol_days = m
            vol_desc = "样本不足"
        return {
            "trend_price": trend_px,
            "upper_k": upper_k,
            "lower_k": lower_k,
            "upper_1": upper_1,
            "lower_1": lower_1,
            "upper_3": upper_3,
            "lower_3": lower_3,
            "trend_pct": trend_pct,
            "z_score": z_score,
            "slope_ann": slope_ann,
            "channel_vol": channel_vol,
            "effective_vol_window_days": eff_vol_days,
            "vol_description": vol_desc,
        }

    # Default: "rolling" — Strictly Causal Rolling N-Year Log-OLS Trendline (ZERO lookahead!)
    win_days = max(int(round(trend_years * TRADING_DAYS_PER_YEAR)), 126)
    res_vol_win = int(vol_window_days) if (band_method == "trend_residual" and vol_window_days > 0) else win_days
    if band_method == "ewma_vol":
        eff_vol_days = ewma_span
        vol_desc = f"EWMA 日收益波动率（{ewma_span}日衰减跨度，按 {ewma_horizon} 交易日振幅包络）"
    elif vol_window_days > 0:
        eff_vol_days = res_vol_win
        vol_desc = f"趋势残差标准差（{trend_years:g}年趋势线，近 {res_vol_win} 交易日残差波动）"
    else:
        eff_vol_days = win_days
        vol_desc = f"趋势残差标准差（同趋势窗 {trend_years:g} 年 = {win_days} 交易日残差波动）"

    for k_i, i in enumerate(range(vis_start, n)):
        lo = max(0, i - win_days + 1)
        sub = log_p[lo : i + 1]
        m = len(sub)
        if m < 60:
            continue
        x = np.arange(-(m - 1), 1, dtype=float)
        x_mean = -0.5 * (m - 1)
        sxx = m * (m * m - 1.0) / 12.0
        b = float(np.dot(x - x_mean, sub) / max(sxx, 1e-12))
        a = float(np.mean(sub) - b * x_mean)
        resid = sub - (a + b * x)
        cur_r = float(resid[-1])
        resid_for_sd = resid[-min(res_vol_win, m) :] if res_vol_win < m else resid
        sd_res = max(float(np.std(resid_for_sd, ddof=1)), 1e-5)

        sig = float(max(ewma_sigma[i], 1e-5)) if band_method == "ewma_vol" else sd_res
        trend_px[k_i] = math.exp(a)
        upper_1[k_i] = math.exp(a + sig)
        lower_1[k_i] = math.exp(a - sig)
        upper_k[k_i] = math.exp(a + band_k * sig)
        lower_k[k_i] = math.exp(a - band_k * sig)
        upper_3[k_i] = math.exp(a + 3.0 * sig)
        lower_3[k_i] = math.exp(a - 3.0 * sig)
        z_score[k_i] = cur_r / sig
        slope_ann[k_i] = math.exp(b * TRADING_DAYS_PER_YEAR) - 1.0
        channel_vol[k_i] = sig
        if band_method == "ewma_vol":
            trend_pct[k_i] = float(np.clip(0.5 * (1.0 + math.erf(z_score[k_i] / math.sqrt(2.0))), 0.0, 1.0))
        else:
            trend_pct[k_i] = float(np.mean(resid <= cur_r))

    return {
        "trend_price": trend_px,
        "upper_k": upper_k,
        "lower_k": lower_k,
        "upper_1": upper_1,
        "lower_1": lower_1,
        "upper_3": upper_3,
        "lower_3": lower_3,
        "trend_pct": trend_pct,
        "z_score": z_score,
        "slope_ann": slope_ann,
        "channel_vol": channel_vol,
        "effective_vol_window_days": eff_vol_days,
        "vol_description": vol_desc,
    }


def _compute_percentile_band_attribution(
    adj_prices: np.ndarray,
    pct_series: np.ndarray,
    metric_label: str,
) -> dict[str, Any] | None:
    """
    Strictly causal (`pct[t-1] -> return[t]`) return attribution across 5 percentile quintile bands:
      P0–P20, P20–P40, P40–P60, P60–P80, P80–P100.

    Computes BOTH:
      1) Geometric cumulative return contribution `prod(1 + r_t) - 1` (multiplicatively reconciles to total return!)
         and log-return contribution share `sum(ln(1+r_t)) / total_log_ret` (additively sums to 100%!).
      2) Forward 1Y (252 trading days) average return & win rate when entering inside each band.
    """
    n = len(adj_prices)
    if n < 40 or not np.isfinite(pct_series).any():
        return None

    daily_r = adj_prices[1:] / np.maximum(adj_prices[:-1], 1e-9) - 1.0
    sig_prev = pct_series[:-1]  # Strictly causal: yesterday's closing percentile classifies today's return!
    valid_mask = np.isfinite(sig_prev) & np.isfinite(daily_r)
    total_valid_days = int(valid_mask.sum())
    if total_valid_days < 30:
        return None

    # Forward 252-day total return from each day t (where t + 252 < n)
    fwd_1y = np.full(n, np.nan, dtype=float)
    if n > 252:
        fwd_1y[:-252] = adj_prices[252:] / np.maximum(adj_prices[:-252], 1e-9) - 1.0

    total_log_ret = float(np.sum(np.log1p(np.maximum(daily_r[valid_mask], -0.99))))
    total_geom_ret = float(np.prod(1.0 + daily_r[valid_mask]) - 1.0)
    latest_valid = pct_series[np.isfinite(pct_series)]
    cur_pct = float(latest_valid[-1]) if len(latest_valid) else None

    bins = [
        ("P0–P20", "极低 / 下沿区", 0.0, 0.20, False),
        ("P20–P40", "偏低区", 0.20, 0.40, False),
        ("P40–P60", "中性中枢区", 0.40, 0.60, False),
        ("P60–P80", "偏高区", 0.60, 0.80, False),
        ("P80–P100", "极高 / 上沿区", 0.80, 1.0001, True),
    ]
    rows: list[dict[str, Any]] = []
    for label, tag, lo, hi, inc_hi in bins:
        if inc_hi:
            b_mask = valid_mask & (sig_prev >= lo) & (sig_prev <= hi)
            fwd_mask = np.isfinite(pct_series) & np.isfinite(fwd_1y) & (pct_series >= lo) & (pct_series <= hi)
            is_cur = bool(cur_pct is not None and lo <= cur_pct <= hi)
        else:
            b_mask = valid_mask & (sig_prev >= lo) & (sig_prev < hi)
            fwd_mask = np.isfinite(pct_series) & np.isfinite(fwd_1y) & (pct_series >= lo) & (pct_series < hi)
            is_cur = bool(cur_pct is not None and lo <= cur_pct < hi)

        d_cnt = int(b_mask.sum())
        if d_cnt > 0:
            br = daily_r[b_mask]
            cum_c = float(np.prod(1.0 + br) - 1.0)
            log_c = float(np.sum(np.log1p(np.maximum(br, -0.99))))
            share = float(log_c / total_log_ret) if abs(total_log_ret) > 1e-4 else None
            yrs_b = max(d_cnt / TRADING_DAYS_PER_YEAR, 1e-4)
            band_cagr = float((1.0 + cum_c) ** (1.0 / yrs_b) - 1.0) if (1.0 + cum_c) > 0 and d_cnt >= 15 else None
            band_vol = float(np.std(br, ddof=1) * math.sqrt(TRADING_DAYS_PER_YEAR)) if d_cnt >= 10 else None
            win_day = float(np.mean(br > 0))
        else:
            cum_c = 0.0
            log_c = 0.0
            share = 0.0 if abs(total_log_ret) > 1e-4 else None
            band_cagr = None
            band_vol = None
            win_day = None

        f_cnt = int(fwd_mask.sum())
        fwd_avg = float(np.mean(fwd_1y[fwd_mask])) if f_cnt >= 10 else None
        fwd_win = float(np.mean(fwd_1y[fwd_mask] > 0)) if f_cnt >= 10 else None

        rows.append(
            {
                "band": label,
                "tag": tag,
                "days": d_cnt,
                "time_share": round(d_cnt / total_valid_days, 4),
                "cum_contrib": round(cum_c, 4),
                "log_contrib": round(log_c, 4),
                "return_share": round(share, 4) if share is not None else None,
                "band_cagr": round(float(np.clip(band_cagr, -0.95, 5.0)), 4) if band_cagr is not None else None,
                "band_ann_vol": round(band_vol, 4) if band_vol is not None else None,
                "win_day_rate": round(win_day, 4) if win_day is not None else None,
                "fwd_1y_avg": round(fwd_avg, 4) if fwd_avg is not None else None,
                "fwd_1y_win_rate": round(fwd_win, 4) if fwd_win is not None else None,
                "fwd_1y_n": f_cnt,
                "is_current": is_cur,
            }
        )

    return {
        "label": metric_label,
        "total_days": total_valid_days,
        "total_return": round(total_geom_ret, 4),
        "total_log_return": round(total_log_ret, 4),
        "current_pct": round(cur_pct, 4) if cur_pct is not None else None,
        "bands": rows,
    }


def _compute_perf_metrics(rets: np.ndarray, weights: np.ndarray | None = None, cost_drag: float = 0.0, turnover_ann: float = 0.0) -> dict[str, float]:
    n = len(rets)
    if n < 2:
        return {
            "total_return": 0.0,
            "cagr": 0.0,
            "ann_vol": 0.0,
            "sharpe": 0.0,
            "max_drawdown": 0.0,
            "calmar": 0.0,
            "avg_exposure": float(np.mean(weights)) if weights is not None and len(weights) else 1.0,
            "annual_turnover": round(turnover_ann, 4),
            "total_cost_drag": round(cost_drag, 5),
        }
    nav = np.cumprod(1.0 + rets)
    total_ret = float(nav[-1] - 1.0)
    yrs = max(n / TRADING_DAYS_PER_YEAR, 1e-4)
    cagr = float(nav[-1] ** (1.0 / yrs) - 1.0) if nav[-1] > 0 else -1.0
    ann_vol = float(np.std(rets, ddof=1) * math.sqrt(TRADING_DAYS_PER_YEAR))
    mean_ann = float(np.mean(rets) * TRADING_DAYS_PER_YEAR)
    # Approximate excess Sharpe over average T-bill ~ 2.5% or raw Sharpe — better: caller passes excess rets?
    # Keep standard arithmetic return / vol or excess return computed cleanly by caller!
    peak = np.maximum.accumulate(nav)
    dd = nav / np.maximum(peak, 1e-12) - 1.0
    max_dd = float(np.min(dd))
    calmar = float(cagr / abs(max_dd)) if abs(max_dd) > 1e-6 else 0.0
    return {
        "total_return": round(total_ret, 4),
        "cagr": round(cagr, 4),
        "ann_vol": round(ann_vol, 4),
        "sharpe": round(mean_ann / max(ann_vol, 1e-6), 3),
        "max_drawdown": round(max_dd, 4),
        "calmar": round(calmar, 3),
        "avg_exposure": round(float(np.mean(weights)) if weights is not None and len(weights) else 1.0, 4),
        "annual_turnover": round(turnover_ann, 4),
        "total_cost_drag": round(cost_drag, 5),
    }


def _run_single_asset_rule_backtest(
    dates: pd.DatetimeIndex,
    adj_prices: np.ndarray,
    rf_daily: np.ndarray,
    trend_pct: np.ndarray,
    pe_pct: np.ndarray,
    pfcf_pct: np.ndarray,
    rule_signal: str,
    sizing_mode: str,
    low_pct: float,
    high_pct: float,
    weight_low: float,
    weight_mid: float,
    weight_high: float,
    rebalance_freq: str,
    cost_bps: float,
) -> dict[str, Any]:
    """
    Strictly causal single-asset allocation sandbox (signal at close of day t -> weight on day t+1).
    Uninvested cash earns FRED DGS3MO T-bill yield; leverage > 1.0 pays DGS3MO + 40bps borrow spread.
    """
    n = len(dates)
    if n < 30:
        return {"available": False, "reason": "样本交易日不足"}

    # Build composite signal (0..1, lower = cheaper / nearer lower rail -> higher weight)
    sig = np.full(n, np.nan, dtype=float)
    for i in range(n):
        tp, pe, pf = trend_pct[i], pe_pct[i], pfcf_pct[i]
        if rule_signal == "trend_pct":
            sig[i] = tp
        elif rule_signal == "pe_pct":
            sig[i] = pe
        elif rule_signal == "pfcf_pct":
            sig[i] = pf
        elif rule_signal == "combo_trend_pe":
            vals = [v for v in (tp, pe) if np.isfinite(v)]
            sig[i] = float(np.mean(vals)) if vals else np.nan
        elif rule_signal == "combo_trend_pfcf":
            vals = [v for v in (tp, pf) if np.isfinite(v)]
            sig[i] = float(np.mean(vals)) if vals else np.nan
        else:  # combo_all
            vals = [v for v in (tp, pe, pf) if np.isfinite(v)]
            sig[i] = float(np.mean(vals)) if vals else np.nan

    if not np.isfinite(sig).any():
        return {"available": False, "reason": "所选信号在该标的上无可用历史分位序列（可改选「趋势内百分位」）"}

    lo_p = float(np.clip(low_pct, 0.02, 0.90))
    hi_p = float(np.clip(max(high_pct, lo_p + 0.05), 0.10, 0.98))

    def _target_weight(s_val: float) -> float:
        if not np.isfinite(s_val):
            return float(weight_mid)
        if sizing_mode == "linear":
            if s_val <= lo_p:
                return float(weight_low)
            if s_val >= hi_p:
                return float(weight_high)
            frac = (s_val - lo_p) / max(hi_p - lo_p, 1e-6)
            return float(weight_low + frac * (weight_high - weight_low))
        # Discrete 3-tier step sizing
        if s_val <= lo_p:
            return float(weight_low)
        if s_val >= hi_p:
            return float(weight_high)
        return float(weight_mid)

    # Determine allowed rebalance dates
    s_idx = pd.Series(np.arange(n), index=dates)
    if rebalance_freq == "W":
        iso = dates.isocalendar()
        rebal_pos = set(s_idx.groupby([iso.year.values, iso.week.values]).last().values.tolist())
    elif rebalance_freq == "M":
        rebal_pos = set(s_idx.groupby([dates.year, dates.month]).last().values.tolist())
    else:  # Daily with 5% deadband
        rebal_pos = set(range(n))
    rebal_pos.add(0)

    asset_rets = np.zeros(n, dtype=float)
    asset_rets[1:] = adj_prices[1:] / np.maximum(adj_prices[:-1], 1e-9) - 1.0

    strat_rets = np.zeros(n, dtype=float)
    bh_rets = asset_rets.copy()
    held_w = np.zeros(n, dtype=float)
    cur_w = _target_weight(sig[0])
    held_w[0] = cur_w
    cost_rate = max(cost_bps, 0.0) / 10000.0
    borrow_spread_daily = 0.0040 / TRADING_DAYS_PER_YEAR
    total_turnover = 0.0
    total_cost = 0.0
    trade_markers: list[dict[str, Any]] = []

    for i in range(1, n):
        # Day i return uses weight decided at close of day i-1 (STRICTLY CAUSAL t-1 -> t)
        w_prev = cur_w
        rf_i = float(rf_daily[i])
        if w_prev <= 1.0:
            r_day = w_prev * asset_rets[i] + (1.0 - w_prev) * rf_i
        else:
            r_day = w_prev * asset_rets[i] - (w_prev - 1.0) * (rf_i + borrow_spread_daily)

        # End-of-day drifted weight
        if abs(1.0 + r_day) > 1e-9:
            drifted_w = w_prev * (1.0 + asset_rets[i]) / (1.0 + r_day)
        else:
            drifted_w = w_prev

        # Rebalance check at close of day i (takes effect starting day i+1!)
        cost_today = 0.0
        if i in rebal_pos and np.isfinite(sig[i]):
            tgt_w = _target_weight(sig[i])
            diff = tgt_w - drifted_w
            min_band = 0.05 if rebalance_freq == "D" else 0.02
            if abs(diff) >= min_band:
                cost_today = abs(diff) * cost_rate
                total_turnover += abs(diff)
                total_cost += cost_today
                if abs(tgt_w - w_prev) >= 0.05:
                    trade_markers.append(
                        {
                            "date": dates[i].strftime("%Y-%m-%d"),
                            "action": "UP" if tgt_w > w_prev else "DOWN",
                            "from_w": round(w_prev, 3),
                            "to_w": round(tgt_w, 3),
                            "signal_pct": round(float(sig[i]), 3),
                        }
                    )
                cur_w = tgt_w
            else:
                cur_w = drifted_w
        else:
            cur_w = drifted_w

        strat_rets[i] = r_day - cost_today
        held_w[i] = cur_w

    nav_strat = np.cumprod(1.0 + strat_rets)
    nav_bh = np.cumprod(1.0 + bh_rets)
    dd_strat = nav_strat / np.maximum.accumulate(nav_strat) - 1.0
    dd_bh = nav_bh / np.maximum.accumulate(nav_bh) - 1.0

    yrs = max((n - 1) / TRADING_DAYS_PER_YEAR, 1e-4)
    ann_to = total_turnover / yrs

    # Compute excess Sharpe accurately against actual daily FRED T-bill rate
    m_strat = _compute_perf_metrics(strat_rets[1:], held_w[1:], cost_drag=total_cost, turnover_ann=ann_to)
    m_bh = _compute_perf_metrics(bh_rets[1:], np.ones(n - 1), cost_drag=0.0, turnover_ann=0.0)
    ex_s = strat_rets[1:] - rf_daily[1:]
    ex_b = bh_rets[1:] - rf_daily[1:]
    m_strat["sharpe"] = round(float(np.mean(ex_s) / max(np.std(ex_s, ddof=1), 1e-9) * math.sqrt(TRADING_DAYS_PER_YEAR)), 3)
    m_bh["sharpe"] = round(float(np.mean(ex_b) / max(np.std(ex_b, ddof=1), 1e-9) * math.sqrt(TRADING_DAYS_PER_YEAR)), 3)

    return {
        "available": True,
        "rule_signal": rule_signal,
        "sizing_mode": sizing_mode,
        "current_signal_pct": round(float(sig[-1]), 4) if np.isfinite(sig[-1]) else None,
        "current_target_weight": round(float(_target_weight(sig[-1])), 4) if np.isfinite(sig[-1]) else round(float(weight_mid), 4),
        "trade_count": len(trade_markers),
        "metrics": {
            "strategy": m_strat,
            "buy_hold": m_bh,
        },
        "curves": {
            "dates": [d.strftime("%Y-%m-%d") for d in dates],
            "strategy": [round(float(v), 4) for v in nav_strat],
            "buy_hold": [round(float(v), 4) for v in nav_bh],
            "dd_strategy": [round(float(v), 4) for v in dd_strat],
            "dd_buy_hold": [round(float(v), 4) for v in dd_bh],
            "weights": [round(float(v), 4) for v in held_w],
            "signal_pct": [round(float(v), 4) if np.isfinite(v) else None for v in sig],
        },
        "trade_markers": trade_markers[-120:],
    }


def compute_threshold_event_study(
    dates: pd.DatetimeIndex,
    adj_prices: np.ndarray,
    pct_series: np.ndarray,
    direction: str = "below",   # "below" (<= threshold) | "above" (>= threshold)
    threshold: float = 0.20,
    dedup_mode: str = "cross",  # "cross" (fresh breach + cooldown) | "all_days"
    cooldown_days: int = 20,
) -> dict[str, Any]:
    """
    Event study for threshold breaches (`pct <= threshold` or `pct >= threshold`):
    measures forward 30D (21td), 90D (63td), and 1Y (252td) End Return,
    Maximum Favorable Excursion (`max_gain`, 期间最高收益), and Maximum Adverse Excursion (`max_loss`).
    """
    n = len(dates)
    if n < 30 or not np.isfinite(pct_series).any():
        return {"available": False, "events": [], "horizons": []}

    is_below = direction != "above"
    cond = np.where(
        np.isfinite(pct_series),
        (pct_series <= threshold) if is_below else (pct_series >= threshold),
        False,
    )

    trigger_indices: list[int] = []
    last_trig = -10**9
    for i in range(n):
        if not cond[i]:
            continue
        if dedup_mode == "all_days":
            trigger_indices.append(i)
        else:
            prev_ok = (i == 0) or (not cond[i - 1])
            if (prev_ok and (i - last_trig) >= cooldown_days) or (i - last_trig) >= max(cooldown_days * 3, 60):
                # Prefer clean fresh crossings with cooldown; also allow re-entry after extended stay (>=60d)
                if prev_ok or (i - last_trig) >= max(cooldown_days * 3, 60):
                    trigger_indices.append(i)
                    last_trig = i

    horizon_defs = [
        ("30D", "30天 (21交易日)", 21),
        ("90D", "90天 (63交易日)", 63),
        ("1Y", "1年 (252交易日)", 252),
    ]

    events_out: list[dict[str, Any]] = []
    per_h_end: dict[str, list[float]] = {k: [] for k, _, _ in horizon_defs}
    per_h_max: dict[str, list[float]] = {k: [] for k, _, _ in horizon_defs}
    per_h_min: dict[str, list[float]] = {k: [] for k, _, _ in horizon_defs}

    for idx in trigger_indices:
        p0 = float(adj_prices[idx])
        if p0 <= 0:
            continue
        ev: dict[str, Any] = {
            "date": dates[idx].strftime("%Y-%m-%d"),
            "price": round(p0, 2),
            "pct": round(float(pct_series[idx]), 4),
        }
        for hk, _, h_days in horizon_defs:
            if idx + h_days < n:
                end_r = float(adj_prices[idx + h_days] / p0 - 1.0)
                seg = adj_prices[idx + 1 : idx + h_days + 1]
                max_r = float(np.max(seg) / p0 - 1.0)
                min_r = float(np.min(seg) / p0 - 1.0)
                per_h_end[hk].append(end_r)
                per_h_max[hk].append(max_r)
                per_h_min[hk].append(min_r)
                ev[f"end_{hk}"] = round(end_r, 4)
                ev[f"max_{hk}"] = round(max_r, 4)
                ev[f"min_{hk}"] = round(min_r, 4)
            else:
                ev[f"end_{hk}"] = None
                ev[f"max_{hk}"] = None
                ev[f"min_{hk}"] = None
        events_out.append(ev)

    horizons_out = []
    for hk, h_lbl, h_days in horizon_defs:
        ends = np.asarray(per_h_end[hk], dtype=float)
        maxs = np.asarray(per_h_max[hk], dtype=float)
        mins = np.asarray(per_h_min[hk], dtype=float)
        cnt = int(len(ends))

        # Unconditional window baseline across ALL valid trading days in the display window
        b_ends: list[float] = []
        b_maxs: list[float] = []
        if n > h_days:
            for j in range(n - h_days):
                pj0 = float(adj_prices[j])
                if pj0 <= 0:
                    continue
                b_ends.append(float(adj_prices[j + h_days] / pj0 - 1.0))
                b_maxs.append(float(np.max(adj_prices[j + 1 : j + h_days + 1]) / pj0 - 1.0))
        b_avg_ret = float(np.mean(b_ends)) if b_ends else None
        b_avg_max = float(np.mean(b_maxs)) if b_maxs else None

        exp_ann = TRADING_DAYS_PER_YEAR / float(h_days)

        def _ann(r: float | None) -> float | None:
            if r is None or r <= -0.99:
                return None
            return float((1.0 + r) ** exp_ann - 1.0)

        avg_ret = float(np.mean(ends)) if cnt else None
        avg_max = float(np.mean(maxs)) if cnt else None
        ann_ret = _ann(avg_ret)
        bench_ann_ret = _ann(b_avg_ret)
        ann_max = _ann(avg_max)
        bench_ann_max = _ann(b_avg_max)

        excess_ann = (ann_ret - bench_ann_ret) if (ann_ret is not None and bench_ann_ret is not None) else None
        ratio_ann = (
            (ann_ret / bench_ann_ret)
            if (ann_ret is not None and bench_ann_ret is not None and abs(bench_ann_ret) >= 0.01)
            else None
        )
        max_ratio_ann = (
            (ann_max / bench_ann_max)
            if (ann_max is not None and bench_ann_max is not None and abs(bench_ann_max) >= 0.01)
            else None
        )

        horizons_out.append(
            {
                "key": hk,
                "label": h_lbl,
                "trading_days": h_days,
                "n": cnt,
                "avg_return": round(avg_ret, 4) if avg_ret is not None else None,
                "median_return": round(float(np.median(ends)), 4) if cnt else None,
                "win_rate": round(float(np.mean(ends > 0)), 4) if cnt else None,
                "ann_return": round(ann_ret, 4) if ann_ret is not None else None,
                "bench_avg_return": round(b_avg_ret, 4) if b_avg_ret is not None else None,
                "bench_ann_return": round(bench_ann_ret, 4) if bench_ann_ret is not None else None,
                "excess_ann_return": round(excess_ann, 4) if excess_ann is not None else None,
                "ann_ratio_vs_bench": round(ratio_ann, 3) if ratio_ann is not None else None,
                "avg_max_gain": round(avg_max, 4) if avg_max is not None else None,
                "median_max_gain": round(float(np.median(maxs)), 4) if cnt else None,
                "best_max_gain": round(float(np.max(maxs)), 4) if cnt else None,
                "ann_max_gain": round(ann_max, 4) if ann_max is not None else None,
                "bench_ann_max_gain": round(bench_ann_max, 4) if bench_ann_max is not None else None,
                "max_gain_ratio_vs_bench": round(max_ratio_ann, 3) if max_ratio_ann is not None else None,
                "avg_max_loss": round(float(np.mean(mins)), 4) if cnt else None,
                "worst_max_loss": round(float(np.min(mins)), 4) if cnt else None,
            }
        )

    return {
        "available": len(events_out) > 0,
        "direction": direction,
        "threshold": round(float(threshold), 4),
        "dedup_mode": dedup_mode,
        "total_triggers": len(events_out),
        "horizons": horizons_out,
        "events": events_out,
    }


def _eval_weight_series(
    dates: pd.DatetimeIndex,
    adj_prices: np.ndarray,
    rf_daily: np.ndarray,
    w_target: np.ndarray,
    cost_bps: float = 5.0,
    band: float = 0.05,
    rebalance_freq: str = "D",
) -> dict[str, Any]:
    """Strictly causal single-asset simulator: weight decided at close of day t-1 earns day t return."""
    n = len(dates)
    if n < 5:
        return {"metrics": _compute_perf_metrics(np.zeros(1)), "nav": [1.0] * n, "dd": [0.0] * n, "weights": [1.0] * n, "trades": 0}
    asset_r = np.zeros(n, dtype=float)
    asset_r[1:] = adj_prices[1:] / np.maximum(adj_prices[:-1], 1e-9) - 1.0
    sr = np.zeros(n, dtype=float)
    hw = np.zeros(n, dtype=float)
    cur_w = float(w_target[0])
    hw[0] = cur_w
    cost_r = max(cost_bps, 0.0) / 10000.0
    borrow_d = 0.0040 / TRADING_DAYS_PER_YEAR
    to_tot = 0.0
    cost_tot = 0.0
    trades = 0

    s_idx = pd.Series(np.arange(n), index=dates)
    if rebalance_freq == "M":
        rebal_set = set(s_idx.groupby([dates.year, dates.month]).last().values.tolist())
    elif rebalance_freq == "W":
        iso = dates.isocalendar()
        rebal_set = set(s_idx.groupby([iso.year.values, iso.week.values]).last().values.tolist())
    else:
        rebal_set = None

    for k in range(1, n):
        wp = cur_w
        rf_i = float(rf_daily[k])
        ra = float(asset_r[k])
        rd = (wp * ra + (1.0 - wp) * rf_i) if wp <= 1.0 else (wp * ra - (wp - 1.0) * (rf_i + borrow_d))
        drifted = wp * (1.0 + ra) / max(1.0 + rd, 1e-9)
        do_check = True if rebal_set is None else (k in rebal_set)
        ct = 0.0
        if do_check:
            tw = float(w_target[k])
            if abs(tw - drifted) >= band:
                ct = abs(tw - drifted) * cost_r
                to_tot += abs(tw - drifted)
                cost_tot += ct
                trades += 1
                cur_w = tw
            else:
                cur_w = drifted
        else:
            cur_w = drifted
        sr[k] = rd - ct
        hw[k] = cur_w

    nav = np.cumprod(1.0 + sr)
    dd = nav / np.maximum.accumulate(nav) - 1.0
    yrs = max((n - 1) / TRADING_DAYS_PER_YEAR, 1e-4)
    m = _compute_perf_metrics(sr[1:], hw[1:], cost_drag=cost_tot, turnover_ann=to_tot / yrs)
    ex = sr[1:] - rf_daily[1:]
    m["sharpe"] = round(float(np.mean(ex) / max(np.std(ex, ddof=1), 1e-9) * math.sqrt(TRADING_DAYS_PER_YEAR)), 3)
    return {
        "metrics": m,
        "nav": [round(float(v), 4) for v in nav],
        "dd": [round(float(v), 4) for v in dd],
        "weights": [round(float(v), 4) for v in hw],
        "trades": trades,
        "current_target_weight": round(float(w_target[-1]), 4),
    }


def compute_event_ledger_and_strategy_suite(
    dates: pd.DatetimeIndex,
    adj_prices: np.ndarray,
    plot_prices: np.ndarray,
    rf_daily: np.ndarray,
    trend_years: float,
    vis_start: int,
    low_thr: float = 0.20,
    high_thr: float = 0.80,
    cooldown_days: int = 20,
    enable_price_in: bool = True,
    enable_falsify: bool = True,
    falsify_z: float = 2.2,
    sma_buffer_pct: float = 0.01,
    max_weight_cap: float = 1.0,
    cost_bps: float = 5.0,
    overwrite_high_pct: float = 0.85,
    overwrite_use_time_exit: bool = True,
    overwrite_use_mfe_exit: bool = True,
    overwrite_rest_days: int = 63,
) -> dict[str, Any]:
    """
    Strictly causal single-asset Strategy Lab Suite comparing:
      0. Buy & Hold (100%)
      1A. SMA200 Pure Daily (P > SMA200 -> 100%, else FRED 3M T-Bill)
      1B. SMA200 Buffered (±buffer% hysteresis)
      2.  Active 30D/90D/1Y Trend-Event Ledger (one-way latching Price-In realization + Z-score Falsification!)
      3.  Combo: SMA200 Buffered Macro Shield + Active Event Ledger (cuts bear DD while catching deep P20 bounces!)

    Every historical calibration uses ONLY completed past events (`e + H <= t`) -> ZERO look-ahead bias!
    """
    n = len(adj_prices)
    m_vis = n - vis_start
    if m_vis < 60:
        return {"available": False, "reason": "历史数据不足 60 个交易日"}

    # Full-history causal SMA200, EWMA daily vol, and rolling N-year trend-in-channel percentile
    sma200_full = pd.Series(plot_prices, index=dates).rolling(200, min_periods=120).mean().values.astype(float)
    log_r = np.zeros(n, dtype=float)
    log_r[1:] = np.log(np.maximum(adj_prices[1:], 1e-9) / np.maximum(adj_prices[:-1], 1e-9))
    ewma_vol_d = np.zeros(n, dtype=float)
    v_cur = (0.20 ** 2) / TRADING_DAYS_PER_YEAR
    for i in range(n):
        v_cur = 0.94 * v_cur + 0.06 * (log_r[i] ** 2)
        ewma_vol_d[i] = math.sqrt(max(v_cur, 1e-10))

    tb_full = _compute_trend_and_bands(
        prices=plot_prices,
        vis_start=0,
        trend_years=float(trend_years),
        trend_mode="rolling",
        band_method="trend_residual",
        band_k=2.0,
    )
    tp_full = tb_full["trend_pct"]

    # Detect strictly causal fresh breach events across full history
    def _detect(thr: float, below: bool) -> list[int]:
        out_i: list[int] = []
        last = -10**9
        for i in range(1, n):
            if not np.isfinite(tp_full[i]):
                continue
            c_now = (tp_full[i] <= thr) if below else (tp_full[i] >= thr)
            c_prev = (tp_full[i - 1] <= thr) if np.isfinite(tp_full[i - 1]) else False
            if c_now and (not c_prev) and (i - last >= cooldown_days):
                out_i.append(i)
                last = i
        return out_i

    low_ev = _detect(low_thr, below=True)
    high_ev = _detect(high_thr, below=False)
    low_set = set(low_ev)
    high_set = set(high_ev)

    def _causal_stats(t_idx: int, evs: list[int], H: int, def_mu: float, def_mfe: float) -> tuple[float, float]:
        vals = [adj_prices[e + H] / adj_prices[e] - 1.0 for e in evs if e + H <= t_idx and adj_prices[e] > 0]
        mfes = [
            float(np.max(adj_prices[e + 1 : e + H + 1])) / adj_prices[e] - 1.0
            for e in evs
            if e + H <= t_idx and adj_prices[e] > 0
        ]
        if len(vals) < 3:
            return def_mu, def_mfe
        w = min(len(vals) / 10.0, 1.0)
        return w * float(np.mean(vals)) + (1.0 - w) * def_mu, w * float(np.mean(mfes)) + (1.0 - w) * def_mfe

    def _causal_bench(t_idx: int, H: int) -> float:
        lo = max(200, t_idx - 2520)
        if t_idx - H <= lo + 20:
            return (1.12 ** (H / float(TRADING_DAYS_PER_YEAR))) - 1.0
        return float(np.mean(adj_prices[lo + H : t_idx + 1] / np.maximum(adj_prices[lo : t_idx + 1 - H], 1e-9) - 1.0))

    # One-way latching Event Ticket Ledger across H in {21 (30D), 63 (90D), 252 (1Y)}
    edge_vis = np.zeros(m_vis, dtype=float)
    tickets: list[dict[str, Any]] = []
    closed_log: list[dict[str, Any]] = []
    counts = {"opened": 0, "realized": 0, "falsified": 0, "expired": 0}
    calib_cache: dict[tuple[int, int], dict[int, Any]] = {}
    warmup_start = max(200, vis_start - 260)
    h_defs = [
        (21, "30D", 0.30, 0.03, 0.06, 0.008, 0.04),
        (63, "90D", 0.35, 0.08, 0.14, 0.02, 0.08),
        (252, "1Y", 0.35, 0.25, 0.35, 0.12, 0.20),
    ]

    for i in range(warmup_start, n):
        ym = (dates[i].year, dates[i].month)
        if ym not in calib_cache:
            calib_cache[ym] = {
                H: (_causal_stats(i, low_ev, H, dl, dlm), _causal_stats(i, high_ev, H, dh, dhm), _causal_bench(i, H))
                for H, _, _, dl, dlm, dh, dhm in h_defs
            }
        sig_d = max(float(ewma_vol_d[i]), 0.008)

        if i in low_set:
            for H, h_lbl, h_wt, *_ in h_defs:
                (mu_l, mfe_l), _, mu_b = calib_cache[ym][H]
                ex_ann = max(((1.0 + mu_l) ** (252.0 / H) - 1.0) - ((1.0 + mu_b) ** (252.0 / H) - 1.0), 0.0)
                tickets.append(
                    {
                        "side": "BULL",
                        "horizon": h_lbl,
                        "t0": i,
                        "open_date": dates[i].strftime("%Y-%m-%d"),
                        "p0": float(adj_prices[i]),
                        "plot_p0": float(plot_prices[i]),
                        "H": H,
                        "hw": h_wt,
                        "mu_tgt": float(mu_l),
                        "mfe_tgt": float(mfe_l),
                        "mu_b": float(mu_b),
                        "ex_ann": float(ex_ann),
                    }
                )
                if i >= vis_start:
                    counts["opened"] += 1
        if i in high_set:
            for H, h_lbl, h_wt, *_ in h_defs:
                _, (mu_h, _), mu_b = calib_cache[ym][H]
                ex_ann = min(((1.0 + mu_h) ** (252.0 / H) - 1.0) - ((1.0 + mu_b) ** (252.0 / H) - 1.0), 0.0)
                tickets.append(
                    {
                        "side": "BEAR",
                        "horizon": h_lbl,
                        "t0": i,
                        "open_date": dates[i].strftime("%Y-%m-%d"),
                        "p0": float(adj_prices[i]),
                        "plot_p0": float(plot_prices[i]),
                        "H": H,
                        "hw": h_wt,
                        "mu_tgt": float(mu_h),
                        "mfe_tgt": float(mu_h),
                        "mu_b": float(mu_b),
                        "ex_ann": float(ex_ann),
                    }
                )
                if i >= vis_start:
                    counts["opened"] += 1

        still: list[dict[str, Any]] = []
        slots: dict[tuple[str, int], float] = {}
        for tk in tickets:
            el = i - tk["t0"]
            h_rem = tk["H"] - el
            r_now = float(adj_prices[i] / max(tk["p0"], 1e-9) - 1.0)
            sig_rem = sig_d * math.sqrt(max(h_rem, 1))
            if h_rem <= 0:
                if i >= vis_start:
                    counts["expired"] += 1
                    closed_log.append(
                        {
                            "side": tk["side"],
                            "horizon": tk["horizon"],
                            "open_date": tk["open_date"],
                            "open_price": round(tk["plot_p0"], 2),
                            "target_return": round(tk["mu_tgt"], 4),
                            "mfe_target": round(tk["mfe_tgt"], 4),
                            "realized": round(r_now, 4),
                            "remaining_days": 0,
                            "z_req": None,
                            "status": "EXPIRED",
                            "close_date": dates[i].strftime("%Y-%m-%d"),
                            "reason": f"自然到期（{tk['H']}交易日）",
                        }
                    )
                continue

            status_close = None
            reason_close = ""
            z_val: float | None = None
            if el >= 3:
                if tk["side"] == "BULL":
                    pi_thr = max(tk["mfe_tgt"], tk["mu_tgt"] * 1.15)
                    r_rem = (1.0 + tk["mu_tgt"]) / max(1.0 + r_now, 0.1) - 1.0
                    z_val = float(math.log(max(1.0 + r_rem, 0.05)) / max(sig_rem, 1e-4))
                    if enable_price_in and r_now >= pi_thr:
                        status_close = "REALIZED"
                        reason_close = f"已兑现 Price-In（实涨 {r_now*100:+.1f}% ≥ 目标 {pi_thr*100:+.1f}%）"
                    elif enable_falsify and r_now < -0.05 and z_val > falsify_z:
                        status_close = "FALSIFIED"
                        reason_close = f"已证伪（浮亏 {r_now*100:+.1f}%，剩 {h_rem} 天需 +{z_val:.1f}σ）"
                else:
                    r_drop = (1.0 + tk["mu_tgt"]) / max(1.0 + r_now, 0.1) - 1.0
                    z_val = float(abs(min(0.0, math.log(max(1.0 + r_drop, 0.05)))) / max(sig_rem, 1e-4))
                    if enable_price_in and (r_now <= -0.08 or (np.isfinite(tp_full[i]) and tp_full[i] <= 0.25)):
                        status_close = "REALIZED"
                        reason_close = f"过热已降温（实跌 {r_now*100:+.1f}% 或回归低位）"
                    elif enable_falsify and r_now > tk["mu_tgt"] + 0.06 and z_val > falsify_z:
                        status_close = "FALSIFIED"
                        reason_close = f"逼空证伪（续涨 {r_now*100:+.1f}%，剩 {h_rem} 天回归需 -{z_val:.1f}σ）"

            if status_close is not None:
                if i >= vis_start:
                    counts["realized" if status_close == "REALIZED" else "falsified"] += 1
                    closed_log.append(
                        {
                            "side": tk["side"],
                            "horizon": tk["horizon"],
                            "open_date": tk["open_date"],
                            "open_price": round(tk["plot_p0"], 2),
                            "target_return": round(tk["mu_tgt"], 4),
                            "mfe_target": round(tk["mfe_tgt"], 4),
                            "realized": round(r_now, 4),
                            "remaining_days": int(h_rem),
                            "z_req": round(z_val, 2) if z_val is not None else None,
                            "status": status_close,
                            "close_date": dates[i].strftime("%Y-%m-%d"),
                            "reason": reason_close,
                        }
                    )
                continue

            tk["last_r"] = r_now
            tk["last_rem"] = h_rem
            tk["last_z"] = z_val
            still.append(tk)
            if tk["side"] == "BULL":
                prog = (
                    float(np.clip((tk["mfe_tgt"] - r_now) / max(tk["mfe_tgt"], 0.02), 0.15, 1.2))
                    if enable_price_in
                    else 1.0
                )
                slots[(tk["side"], tk["H"])] = tk["hw"] * tk["ex_ann"] * prog * math.sqrt(h_rem / float(tk["H"]))
            else:
                slots[(tk["side"], tk["H"])] = tk["hw"] * tk["ex_ann"] * math.sqrt(h_rem / float(tk["H"]))

        tickets = still
        if i >= vis_start:
            edge_vis[i - vis_start] = sum(slots.values())

    # Format currently OPEN tickets as of final trading day + latest closed tickets
    open_tickets_out = [
        {
            "side": tk["side"],
            "horizon": tk["horizon"],
            "open_date": tk["open_date"],
            "open_price": round(tk["plot_p0"], 2),
            "target_return": round(tk["mu_tgt"], 4),
            "mfe_target": round(tk["mfe_tgt"], 4),
            "realized": round(float(tk.get("last_r", 0.0)), 4),
            "remaining_days": int(tk.get("last_rem", tk["H"])),
            "z_req": round(float(tk["last_z"]), 2) if tk.get("last_z") is not None else None,
            "status": "OPEN",
            "close_date": None,
            "reason": f"活跃有效（剩余 {int(tk.get('last_rem', tk['H']))} 交易日）",
        }
        for tk in reversed(tickets)
    ]

    # Construct causal target weight vectors on visible window [vis_start : n]
    vis_dates = dates[vis_start:]
    vis_adj = adj_prices[vis_start:]
    vis_plot = plot_prices[vis_start:]
    vis_rf = rf_daily[vis_start:]
    vis_sma = sma200_full[vis_start:]

    # 1A: Pure SMA200 Daily
    w_sma_raw = np.where(np.isfinite(vis_sma) & (vis_plot > vis_sma), 1.0, 0.0)
    # 1B: SMA200 ±buffer hysteresis
    buf = max(float(sma_buffer_pct), 0.0)
    w_sma_buf = np.zeros(m_vis, dtype=float)
    st_s = 1.0 if (np.isfinite(vis_sma[0]) and vis_plot[0] > vis_sma[0]) else 0.0
    for k in range(m_vis):
        if np.isfinite(vis_sma[k]):
            if vis_plot[k] > vis_sma[k] * (1.0 + buf):
                st_s = 1.0
            elif vis_plot[k] < vis_sma[k] * (1.0 - buf):
                st_s = 0.0
        w_sma_buf[k] = st_s

    cap_hi = float(np.clip(max_weight_cap, 0.50, 1.50))
    # 2: Active 30D/90D/1Y Event Ledger (scales smoothly with cap_hi: 1.0 -> [30%, 100%], 1.3 -> [55%, 130%])
    ev_base = 0.80 if cap_hi <= 1.05 else min(0.80 + 0.70 * (cap_hi - 1.0), 1.10)
    ev_lo = 0.30 if cap_hi <= 1.05 else 0.55
    w_ev_ledger = np.clip(ev_base + 4.5 * edge_vis, ev_lo, cap_hi)

    # 3: Combo SMA200 Buffered Macro Shield + Active Event Ledger
    bull_base = 0.95 if cap_hi <= 1.05 else min(0.95 + 0.65 * (cap_hi - 1.0), 1.20)
    bull_lo = 0.55 if cap_hi <= 1.05 else 0.65
    w_combo = np.where(
        w_sma_buf > 0.5,
        np.clip(bull_base + 3.5 * edge_vis, bull_lo, cap_hi),
        np.where(edge_vis > 0.03, np.clip(0.55 + 4.5 * edge_vis, 0.40, min(cap_hi, 1.0)), 0.0),
    )

    # 4: Single-Event Overwrite Strategy ("只看当前事件，尽可能常持，达到超额窗口时长/期间最高收益中值退出，后事件直接覆盖前事件")
    def _detect_ui(thr: float, below: bool) -> list[int]:
        out_u: list[int] = []
        last_u = -10**9
        for idx_u in range(n):
            if not np.isfinite(tp_full[idx_u]):
                continue
            c_n = (tp_full[idx_u] <= thr) if below else (tp_full[idx_u] >= thr)
            if not c_n:
                continue
            prev_ok = (
                (idx_u == 0)
                or (not np.isfinite(tp_full[idx_u - 1]))
                or (not ((tp_full[idx_u - 1] <= thr) if below else (tp_full[idx_u - 1] >= thr)))
            )
            if (prev_ok and (idx_u - last_u) >= cooldown_days) or (idx_u - last_u) >= max(cooldown_days * 3, 60):
                out_u.append(idx_u)
                last_u = idx_u
        return out_u

    ow_low_list = _detect_ui(low_thr, below=True)
    ow_high_list = _detect_ui(float(overwrite_high_pct), below=False)
    ow_low_set, ow_high_set = set(ow_low_list), set(ow_high_list)
    ow_horizons = [(21, "30D"), (63, "90D"), (252, "1Y")]

    def _ow_causal_excess(t_idx: int, ev_src: list[int]) -> tuple[int, str, float]:
        lo_w = max(0, t_idx - 2520)
        best_h, best_lbl, best_mfe = 0, "无超额", 0.0
        for H, h_lbl in ow_horizons:
            evs_w = [e for e in ev_src if e >= lo_w and e + H <= t_idx and adj_prices[e] > 0]
            if len(evs_w) < 3:
                evs_w = [e for e in ev_src if e + H <= t_idx and adj_prices[e] > 0]
            if len(evs_w) < 2:
                continue
            ends = np.array([adj_prices[e + H] / adj_prices[e] - 1.0 for e in evs_w], dtype=float)
            mfes = np.array([float(np.max(adj_prices[e + 1 : e + H + 1])) / adj_prices[e] - 1.0 for e in evs_w], dtype=float)
            exp_ann = TRADING_DAYS_PER_YEAR / float(H)
            avg_r = float(np.mean(ends))
            ann_r = ((1.0 + avg_r) ** exp_ann - 1.0) if avg_r > -0.99 else -1.0
            b_lo = max(200, lo_w)
            if t_idx - H > b_lo + 20:
                b_avg = float(np.mean(adj_prices[b_lo + H : t_idx + 1] / np.maximum(adj_prices[b_lo : t_idx + 1 - H], 1e-9) - 1.0))
                b_ann = ((1.0 + b_avg) ** exp_ann - 1.0) if b_avg > -0.99 else 0.10
            else:
                b_ann = 0.10
            if ann_r > b_ann:
                best_h, best_lbl, best_mfe = H, h_lbl, float(np.median(mfes))
        return best_h, best_lbl, best_mfe

    w_ow_full = np.ones(n, dtype=float)
    ow_holding = True
    ow_cur: dict[str, Any] | None = None
    ow_log: list[dict[str, Any]] = []
    ow_counts = {"overwrites": 0, "time_exits": 0, "mfe_exits": 0, "no_excess_exits": 0, "rest_reentries": 0}
    rest_d = int(max(overwrite_rest_days, 0))

    for i in range(warmup_start, n):
        new_k = "LOW" if i in ow_low_set else ("HIGH" if i in ow_high_set else None)
        if new_k is not None:
            H_ex, H_lbl, mfe_med = _ow_causal_excess(i, ow_low_list if new_k == "LOW" else ow_high_list)
            ow_cur = {
                "kind": new_k,
                "t0": i,
                "open_date": dates[i].strftime("%Y-%m-%d"),
                "p0": float(adj_prices[i]),
                "plot_p0": float(plot_prices[i]),
                "H_ex": H_ex,
                "H_lbl": H_lbl,
                "mfe_med": mfe_med,
                "exited": False,
                "exit_t": None,
                "exit_reason": None,
            }
            if i >= vis_start:
                ow_counts["overwrites"] += 1
            if H_ex > 0:
                ow_holding = True
                if i >= vis_start:
                    ow_log.append(
                        {
                            "date": dates[i].strftime("%Y-%m-%d"),
                            "action": "OVERWRITE_HOLD",
                            "kind": new_k,
                            "price": round(float(plot_prices[i]), 2),
                            "detail": f"新事件覆盖 → 持有（超额窗 {H_lbl} · 中值峰值 {mfe_med*100:+.1f}%）",
                        }
                    )
            else:
                ow_holding = False
                ow_cur["exited"] = True
                ow_cur["exit_t"] = i
                ow_cur["exit_reason"] = "无历史超额窗口（H=0 立即退出）"
                if i >= vis_start:
                    ow_counts["no_excess_exits"] += 1
                    ow_log.append(
                        {
                            "date": dates[i].strftime("%Y-%m-%d"),
                            "action": "EXIT_NO_EXCESS",
                            "kind": new_k,
                            "price": round(float(plot_prices[i]), 2),
                            "detail": "新事件覆盖 → 退出空仓（该事件过去无超额收益窗口）",
                        }
                    )

        if ow_cur is not None and not ow_cur["exited"]:
            el = i - ow_cur["t0"]
            r_now = float(adj_prices[i] / max(ow_cur["p0"], 1e-9) - 1.0)
            hit_t = bool(overwrite_use_time_exit) and (ow_cur["H_ex"] > 0) and (el >= ow_cur["H_ex"])
            hit_m = bool(overwrite_use_mfe_exit) and (ow_cur["mfe_med"] > 0) and (r_now >= ow_cur["mfe_med"])
            if hit_t or hit_m:
                ow_cur["exited"] = True
                ow_cur["exit_t"] = i
                ow_holding = False
                why_txt = (
                    f"到达超额窗口时长 ({el}天 ≥ {ow_cur['H_lbl']})"
                    if hit_t
                    else f"到达最高收益中值 ({r_now*100:+.1f}% ≥ {ow_cur['mfe_med']*100:+.1f}%)"
                )
                ow_cur["exit_reason"] = why_txt
                if i >= vis_start:
                    ow_counts["time_exits" if hit_t else "mfe_exits"] += 1
                    ow_log.append(
                        {
                            "date": dates[i].strftime("%Y-%m-%d"),
                            "action": "EXIT_TIME" if hit_t else "EXIT_MFE",
                            "kind": ow_cur["kind"],
                            "price": round(float(plot_prices[i]), 2),
                            "detail": f"触发退出 → 空仓吃息（{why_txt}）",
                        }
                    )

        if (not ow_holding) and rest_d > 0 and ow_cur is not None and ow_cur["exit_t"] is not None:
            if (i - ow_cur["exit_t"] >= rest_d) and (np.isfinite(tp_full[i]) and tp_full[i] < float(overwrite_high_pct)):
                ow_holding = True
                ow_cur = None
                if i >= vis_start:
                    ow_counts["rest_reentries"] += 1
                    ow_log.append(
                        {
                            "date": dates[i].strftime("%Y-%m-%d"),
                            "action": "REENTER_REST",
                            "kind": "COOL",
                            "price": round(float(plot_prices[i]), 2),
                            "detail": f"冷静期满 {rest_d} 交易日且未过热（P{tp_full[i]*100:.0f}）→ 恢复常持 100%",
                        }
                    )

        w_ow_full[i] = 1.0 if ow_holding else 0.0

    w_overwrite = w_ow_full[vis_start:]

    sim_bh = _eval_weight_series(vis_dates, vis_adj, vis_rf, np.ones(m_vis), cost_bps=0.0, band=0.0)
    sim_sma_raw = _eval_weight_series(vis_dates, vis_adj, vis_rf, w_sma_raw, cost_bps=cost_bps, band=0.01)
    sim_sma_buf = _eval_weight_series(vis_dates, vis_adj, vis_rf, w_sma_buf, cost_bps=cost_bps, band=0.01)
    sim_ledger = _eval_weight_series(vis_dates, vis_adj, vis_rf, w_ev_ledger, cost_bps=cost_bps, band=0.05)
    sim_combo = _eval_weight_series(vis_dates, vis_adj, vis_rf, w_combo, cost_bps=cost_bps, band=0.05)
    sim_overwrite = _eval_weight_series(vis_dates, vis_adj, vis_rf, w_overwrite, cost_bps=cost_bps, band=0.01)

    buf_lbl = f"±{buf*100:.1f}%" if buf > 0 else "0%"
    tag_pf = (
        "兑现+证伪"
        if (enable_price_in and enable_falsify)
        else ("仅兑现" if enable_price_in else ("仅证伪" if enable_falsify else "无过滤"))
    )
    ow_exit_parts = []
    if overwrite_use_time_exit:
        ow_exit_parts.append("超时")
    if overwrite_use_mfe_exit:
        ow_exit_parts.append("中值")
    ow_exit_tag = "+".join(ow_exit_parts) if ow_exit_parts else "仅无超额"
    ow_rest_tag = f"冷静{rest_d}天" if rest_d > 0 else "纯覆盖"

    rows = [
        {
            "key": "buy_hold",
            "label": "0. 100% 买入持有 (含息基准)",
            "trades": 0,
            "current_target_weight": 1.0,
            **sim_bh["metrics"],
        },
        {
            "key": "sma200_raw",
            "label": "1A. SMA200 日频（破200日线空仓）",
            "trades": sim_sma_raw["trades"],
            "current_target_weight": sim_sma_raw["current_target_weight"],
            **sim_sma_raw["metrics"],
        },
        {
            "key": "sma200_buf",
            "label": f"1B. SMA200 {buf_lbl} 缓冲带",
            "trades": sim_sma_buf["trades"],
            "current_target_weight": sim_sma_buf["current_target_weight"],
            **sim_sma_buf["metrics"],
        },
        {
            "key": "event_ledger",
            "label": f"2. 30D/90D/1Y 事件账本 ({tag_pf})",
            "trades": sim_ledger["trades"],
            "current_target_weight": sim_ledger["current_target_weight"],
            **sim_ledger["metrics"],
        },
        {
            "key": "sma200_event_combo",
            "label": f"3. 融合：SMA200缓冲 + 事件账本 ({tag_pf})",
            "trades": sim_combo["trades"],
            "current_target_weight": sim_combo["current_target_weight"],
            **sim_combo["metrics"],
        },
        {
            "key": "single_event_overwrite",
            "label": f"4. 单事件覆盖 P{int(round(low_thr*100))}/P{int(round(overwrite_high_pct*100))} ({ow_exit_tag} · {ow_rest_tag})",
            "trades": sim_overwrite["trades"],
            "current_target_weight": sim_overwrite["current_target_weight"],
            **sim_overwrite["metrics"],
        },
    ]

    ow_cur_out = None
    if ow_cur is not None:
        r_last = float(adj_prices[-1] / max(ow_cur["p0"], 1e-9) - 1.0)
        ow_cur_out = {
            "kind": ow_cur["kind"],
            "open_date": ow_cur["open_date"],
            "open_price": round(float(ow_cur["plot_p0"]), 2),
            "excess_window_label": ow_cur["H_lbl"],
            "excess_window_days": int(ow_cur["H_ex"]),
            "elapsed_days": int((n - 1) - ow_cur["t0"]),
            "mfe_median_target": round(float(ow_cur["mfe_med"]), 4),
            "realized": round(r_last, 4),
            "holding": bool(ow_holding),
            "exited": bool(ow_cur["exited"]),
            "exit_reason": ow_cur["exit_reason"],
        }

    return {
        "available": True,
        "rows": rows,
        "curves": {
            "dates": [d.strftime("%Y-%m-%d") for d in vis_dates],
            "buy_hold": sim_bh["nav"],
            "sma200_raw": sim_sma_raw["nav"],
            "sma200_buf": sim_sma_buf["nav"],
            "event_ledger": sim_ledger["nav"],
            "sma200_event_combo": sim_combo["nav"],
            "single_event_overwrite": sim_overwrite["nav"],
            "w_sma200_raw": sim_sma_raw["weights"],
            "w_sma200_buf": sim_sma_buf["weights"],
            "w_event_ledger": sim_ledger["weights"],
            "w_sma200_event_combo": sim_combo["weights"],
            "w_single_event_overwrite": sim_overwrite["weights"],
            "edge_score": [round(float(v), 4) for v in edge_vis],
        },
        "ledger": {
            "stats": {**counts, "currently_open": len(open_tickets_out)},
            "active_edge_today": round(float(edge_vis[-1]), 4),
            "open_tickets": open_tickets_out[:12],
            "recent_closed": list(reversed(closed_log[-18:])),
        },
        "overwrite": {
            "stats": ow_counts,
            "holding_today": bool(ow_holding),
            "current_event": ow_cur_out,
            "recent_log": list(reversed(ow_log[-14:])),
        },
    }


def run_playground_analysis(
    ticker: str = "QQQ",
    years: int = 10,
    trend_years: float = 5.0,
    trend_mode: str = "rolling",          # "rolling" | "static"
    band_method: str = "trend_residual",  # "trend_residual" | "ewma_vol" | "bollinger"
    band_k: float = 2.0,
    vol_window_days: int = 0,             # 0 = auto default; or explicit 20/60/120/200/252 days
    percentile_window_years: int = 10,
    price_basis: str = "total_return",    # "total_return" | "price_only"
    deduct_sbc: bool = True,
    # Single-asset strategy sandbox params
    rule_signal: str = "trend_pct",       # "trend_pct" | "pe_pct" | "pfcf_pct" | "combo_trend_pe" | "combo_trend_pfcf" | "combo_all"
    sizing_mode: str = "step",            # "step" | "linear"
    low_pct: float = 0.25,
    high_pct: float = 0.80,
    weight_low: float = 1.00,
    weight_mid: float = 0.80,
    weight_high: float = 0.40,
    rebalance_freq: str = "M",            # "W" | "M" | "D"
    cost_bps: float = 5.0,
    # Strategy Lab Suite params (SMA200 + Event Ledger Price-In/Falsification)
    enable_price_in: bool = True,
    enable_falsify: bool = True,
    falsify_z: float = 2.2,
    sma_buffer_pct: float = 0.01,
    suite_max_weight: float = 1.0,
    event_low_pct: float = 0.20,
    event_high_pct: float = 0.80,
    overwrite_high_pct: float = 0.85,
    overwrite_use_time_exit: bool = True,
    overwrite_use_mfe_exit: bool = True,
    overwrite_rest_days: int = 63,
) -> dict[str, Any]:
    """Run full single-asset overlay & rule-backtest analysis for the independent Playground."""
    sym = ticker.strip().upper()
    if not sym:
        raise ValueError("请输入有效的标的代码（如 QQQ、SPY、NVDA、MSFT）。")

    cat_map = {c["ticker"]: c for c in CANDIDATE_CATALOG}
    cat_item = cat_map.get(sym)
    is_etf_guess = (
        (cat_item["asset_type"] == "ETF")
        if cat_item
        else (sym in ETF_INDEX_PE_MAP or sym in BOND_ETF_DURATION_MAP or sym in COMMODITY_ETFS)
    )
    asset_name = cat_item["name"] if cat_item else sym

    warmup_yrs = max(int(math.ceil(trend_years)), int(percentile_window_years), 5)
    fetch_yrs = min(max(int(years) + warmup_yrs + 1, 20), 28)

    adj_df = fetch_price_matrix([sym], years=fetch_yrs)
    if sym not in adj_df.columns or adj_df[sym].dropna().empty:
        raise ValueError(f"无法获取 {sym} 的历史行情数据，请检查代码是否正确。")
    adj_s = adj_df[sym].dropna().sort_index()

    ctx = load_pit_valuation_context([sym], years=fetch_yrs, is_stock_map={sym: not is_etf_guess})
    raw_close_df: pd.DataFrame = ctx["raw_close"]
    div_yield_df: pd.DataFrame = ctx["div_yield"]
    raw_s = (
        raw_close_df[sym].dropna().sort_index()
        if sym in raw_close_df.columns and not raw_close_df[sym].dropna().empty
        else adj_s.copy()
    )

    # Align daily calendar on adj_s (total-return price) and raw_s (split-adjusted ex-div price)
    common_idx = adj_s.index.intersection(raw_s.index)
    if len(common_idx) < 90:
        common_idx = adj_s.index
        raw_aligned = raw_s.reindex(common_idx, method="ffill").bfill()
    else:
        raw_aligned = raw_s.reindex(common_idx)
    adj_aligned = adj_s.reindex(common_idx).ffill()

    # Select plotted price basis (total_return uses adj_close which ends at exact live price!)
    plot_px_arr = (
        raw_aligned.values.astype(float)
        if price_basis == "price_only"
        else adj_aligned.values.astype(float)
    )
    raw_px_arr = raw_aligned.values.astype(float)
    adj_px_arr = adj_aligned.values.astype(float)

    # Locate display start index (`years` ago from latest date)
    as_of = common_idx[-1]
    start_cutoff = as_of - pd.Timedelta(days=int(years * 365.25))
    vis_start = int(np.searchsorted(common_idx, start_cutoff, side="left"))
    vis_start = min(vis_start, max(0, len(common_idx) - 60))
    vis_dates = common_idx[vis_start:]

    # 1. Trendline + Volatility Rails + In-Trend Percentile
    tb = _compute_trend_and_bands(
        prices=plot_px_arr,
        vis_start=vis_start,
        trend_years=float(trend_years),
        trend_mode=trend_mode,
        band_method=band_method,
        band_k=float(band_k),
        vol_window_days=int(vol_window_days),
    )

    # Optional moving averages (SMA50 & SMA200)
    px_ser = pd.Series(plot_px_arr, index=common_idx)
    sma50_vis = px_ser.rolling(50, min_periods=30).mean().iloc[vis_start:].values.astype(float)
    sma200_vis = px_ser.rolling(200, min_periods=100).mean().iloc[vis_start:].values.astype(float)

    # 2. Daily Causal P/E & P/FCF + Rolling Historical Percentiles (0%–100%)
    n_all = len(common_idx)
    pe_full = np.full(n_all, np.nan, dtype=float)
    pfcf_full = np.full(n_all, np.nan, dtype=float)
    cr_full = np.full(n_all, np.nan, dtype=float)
    yield_full = np.full(n_all, np.nan, dtype=float)

    pe_label: str | None = None
    pfcf_label: str | None = None
    lookthrough_meta: dict[str, Any] | None = None
    valuation_mode = "none"

    p_df = pd.DataFrame({"date": common_idx, "raw_px": raw_px_arr})

    if sym in ETF_INDEX_PE_MAP:
        valuation_mode = "etf"
        pe_col, _, _, style_lbl = ETF_INDEX_PE_MAP[sym]
        pe_label = f"指数 P/E ({style_lbl})"
        lev = LEVERAGED_EQUITY_ETF_MULT.get(sym, 1.0)
        pe_panel: pd.DataFrame = ctx["index_pe"]
        if pe_col in pe_panel.columns:
            pe_raw_s = pe_panel[pe_col].dropna().sort_index()
            if not pe_raw_s.empty:
                anc_df = pd.DataFrame({"anc_dt": pe_raw_s.index, "anc_pe": pe_raw_s.values}).sort_values("anc_dt")
                rc_ref = pd.DataFrame({"p_dt": common_idx, "anc_px": raw_px_arr})
                anc_m = pd.merge_asof(anc_df, rc_ref, left_on="anc_dt", right_on="p_dt", direction="backward").dropna(subset=["anc_px"])
                if not anc_m.empty:
                    m_pe = pd.merge_asof(p_df, anc_m[["anc_dt", "anc_pe", "anc_px"]], left_on="date", right_on="anc_dt", direction="backward")
                    ratio = np.where(m_pe["anc_px"] > 0, m_pe["raw_px"] / m_pe["anc_px"], 1.0)
                    if lev > 1.0:
                        ratio = np.power(np.maximum(ratio, 0.05), 1.0 / lev)
                    pe_calc = np.where(m_pe["anc_pe"].notna(), np.clip(m_pe["anc_pe"] * ratio, 6.0, 120.0), np.nan)
                    pe_full = pe_calc.astype(float)

        lt_panel = (ctx.get("etf_lt_panels") or {}).get(sym)
        if lt_panel is not None and not lt_panel["series"].empty:
            cr_col = "cr_sbc" if deduct_sbc else "cr_raw"
            cr_df = lt_panel["series"][[cr_col]].dropna().sort_index().reset_index()
            cr_df.columns = ["cr_dt", "cr_val"]
            m_cr = pd.merge_asof(p_df[["date"]], cr_df, left_on="date", right_on="cr_dt", direction="backward")
            cr_arr = m_cr["cr_val"].values.astype(float)
            cr_full = cr_arr
            valid_lt = np.isfinite(pe_full) & np.isfinite(cr_arr) & (cr_arr > 0.15)
            pfcf_full = np.where(valid_lt, np.clip(pe_full / np.where(valid_lt, cr_arr, 1.0), 6.0, 180.0), np.nan)
            base_e = str(lt_panel.get("base_etf", sym))
            n_h = len(lt_panel.get("holdings", []))
            cov_w = float(lt_panel.get("coverage_weight", 0.0))
            pfcf_label = f"穿透 P/FCF ({base_e} Top{n_h}" + (" · 扣SBC)" if deduct_sbc else ")")
            lookthrough_meta = {
                "base_etf": base_e,
                "holdings_count": n_h,
                "coverage_weight": round(cov_w, 4),
                "current_cr": round(float(cr_arr[-1]), 4) if np.isfinite(cr_arr[-1]) else None,
            }
    elif sym in BOND_ETF_DURATION_MAP:
        valuation_mode = "bond"
        dur, fred_id = BOND_ETF_DURATION_MAP[sym]
        f_ser = ctx["fred_yields"].get(fred_id)
        if f_ser is not None and not f_ser.empty:
            y_aligned = f_ser.reindex(common_idx, method="ffill").values.astype(float)
            yield_full = y_aligned
            pe_label = f"FRED {fred_id} 国债收益率 (久期 {dur:.1f}Y)"
    elif sym not in COMMODITY_ETFS:
        valuation_mode = "stock"
        sec_df = (ctx.get("sec_fund") or {}).get(sym)
        is_bdc_fin = sym in BDC_FIN_TICKERS
        is_mlp = sym in MIDSTREAM_MLP_TICKERS
        if sec_df is not None and not sec_df.empty:
            if "eps" in sec_df.columns:
                ve = sec_df[sec_df["eps"].notna() & (sec_df["eps"] > 0)][["end", "filed", "eps"]].copy()
                if not ve.empty:
                    ve["eff_dt"] = _effective_causal_sec_dates(ve)
                    ve = ve.sort_values("eff_dt")
                    me = pd.merge_asof(p_df, ve[["eff_dt", "eps"]], left_on="date", right_on="eff_dt", direction="backward")
                    pe_full = np.where(
                        me["eps"].notna() & (me["eps"] > 0),
                        np.clip(me["raw_px"] / me["eps"], 4.0, 250.0),
                        np.nan,
                    ).astype(float)
                    pe_label = "SEC 滚动 TTM P/E"

            if not is_bdc_fin and not is_mlp:
                fcf_col = "true_fcf_per_share" if deduct_sbc else "fcf_per_share"
                if fcf_col not in sec_df.columns or not (sec_df[fcf_col].notna() & (sec_df[fcf_col] > 0)).any():
                    fcf_col = "fcf_per_share"
                if fcf_col in sec_df.columns:
                    vf = sec_df[sec_df[fcf_col].notna() & (sec_df[fcf_col] > 0)][["end", "filed", fcf_col]].copy()
                    if not vf.empty:
                        vf["eff_dt"] = _effective_causal_sec_dates(vf)
                        vf = vf.sort_values("eff_dt")
                        mf = pd.merge_asof(p_df, vf[["eff_dt", fcf_col]], left_on="date", right_on="eff_dt", direction="backward")
                        pfcf_full = np.where(
                            mf[fcf_col].notna() & (mf[fcf_col] > 0),
                            np.clip(mf["raw_px"] / mf[fcf_col], 4.0, 250.0),
                            np.nan,
                        ).astype(float)
                        pfcf_label = "SEC 滚动 TTM P/FCF" + (" (扣SBC)" if fcf_col == "true_fcf_per_share" else "")

    pct_win_days = max(int(round(percentile_window_years * TRADING_DAYS_PER_YEAR)), 252)
    pe_vis = pe_full[vis_start:]
    pfcf_vis = pfcf_full[vis_start:]
    cr_vis = cr_full[vis_start:]
    yield_vis = yield_full[vis_start:]

    if valuation_mode == "bond":
        # For bond ETFs, higher yield = cheaper! Keep raw yield percentile so user sees interest-rate level
        pe_pct_vis = _rolling_causal_percentile(yield_full, vis_start, pct_win_days, min_obs=126)
        pfcf_pct_vis = np.full(len(vis_dates), np.nan, dtype=float)
    else:
        pe_pct_vis = _rolling_causal_percentile(pe_full, vis_start, pct_win_days, min_obs=126)
        pfcf_pct_vis = _rolling_causal_percentile(pfcf_full, vis_start, pct_win_days, min_obs=126)

    # 3. Strictly Causal Percentile-Band Return Attribution (P0-P20 ... P80-P100)
    band_attribution: dict[str, Any] = {}
    attr_trend = _compute_percentile_band_attribution(
        adj_px_arr[vis_start:],
        tb["trend_pct"],
        f"趋势内百分位 ({trend_years:g}Y 通道)",
    )
    if attr_trend is not None:
        band_attribution["trend_pct"] = attr_trend
    attr_pe = _compute_percentile_band_attribution(
        adj_px_arr[vis_start:],
        pe_pct_vis,
        f"{'基准利率' if valuation_mode == 'bond' else 'P/E'} 历史百分位 ({percentile_window_years}Y 滚动)",
    )
    if attr_pe is not None:
        band_attribution["pe_pct"] = attr_pe
    attr_pfcf = _compute_percentile_band_attribution(
        adj_px_arr[vis_start:],
        pfcf_pct_vis,
        f"{'穿透 ' if valuation_mode == 'etf' else ''}P/FCF 历史百分位 ({percentile_window_years}Y 滚动)",
    )
    if attr_pfcf is not None:
        band_attribution["pfcf_pct"] = attr_pfcf

    # 4. Single-Asset Causal Rule Backtest + Strategy Lab Suite (SMA200 & Event Ledger with Price-In / Falsification)
    rf_all = get_daily_risk_free_returns(common_idx)
    rf_vis = rf_all.iloc[vis_start:].values.astype(float)
    backtest = _run_single_asset_rule_backtest(
        dates=vis_dates,
        adj_prices=adj_px_arr[vis_start:],
        rf_daily=rf_vis,
        trend_pct=tb["trend_pct"],
        pe_pct=pe_pct_vis,
        pfcf_pct=pfcf_pct_vis,
        rule_signal=rule_signal,
        sizing_mode=sizing_mode,
        low_pct=low_pct,
        high_pct=high_pct,
        weight_low=weight_low,
        weight_mid=weight_mid,
        weight_high=weight_high,
        rebalance_freq=rebalance_freq,
        cost_bps=cost_bps,
    )
    strategy_suite = compute_event_ledger_and_strategy_suite(
        dates=common_idx,
        adj_prices=adj_px_arr,
        plot_prices=plot_px_arr,
        rf_daily=rf_all.values.astype(float),
        trend_years=float(trend_years),
        vis_start=vis_start,
        low_thr=float(event_low_pct),
        high_thr=float(event_high_pct),
        cooldown_days=20,
        enable_price_in=bool(enable_price_in),
        enable_falsify=bool(enable_falsify),
        falsify_z=float(falsify_z),
        sma_buffer_pct=float(sma_buffer_pct),
        max_weight_cap=float(suite_max_weight),
        cost_bps=float(cost_bps),
        overwrite_high_pct=float(overwrite_high_pct),
        overwrite_use_time_exit=bool(overwrite_use_time_exit),
        overwrite_use_mfe_exit=bool(overwrite_use_mfe_exit),
        overwrite_rest_days=int(overwrite_rest_days),
    )

    # 4. Snapshot Summary Cards
    def _last_finite(arr: np.ndarray) -> float | None:
        valid = arr[np.isfinite(arr)]
        return float(valid[-1]) if len(valid) else None

    cur_px = float(plot_px_arr[-1])
    cur_trend_px = _last_finite(tb["trend_price"])
    cur_upper_k = _last_finite(tb["upper_k"])
    cur_lower_k = _last_finite(tb["lower_k"])
    cur_trend_pct = _last_finite(tb["trend_pct"])
    cur_z = _last_finite(tb["z_score"])
    cur_slope = _last_finite(tb["slope_ann"])
    cur_pe = _last_finite(pe_vis)
    cur_pe_pct = _last_finite(pe_pct_vis)
    cur_pfcf = _last_finite(pfcf_vis)
    cur_pfcf_pct = _last_finite(pfcf_pct_vis)
    cur_yield = _last_finite(yield_vis)
    cur_div = (
        float(div_yield_df[sym].dropna().iloc[-1])
        if (sym in div_yield_df.columns and not div_yield_df[sym].dropna().empty)
        else 0.0
    )

    pe_valid = pe_vis[np.isfinite(pe_vis)]
    pfcf_valid = pfcf_vis[np.isfinite(pfcf_vis)]

    # Human-readable Quadrant Regime Diagnostic
    regime_parts = []
    if cur_trend_pct is not None:
        if cur_trend_pct >= 0.80:
            regime_parts.append(f"趋势上沿偏热 (P{round(cur_trend_pct*100)})")
        elif cur_trend_pct <= 0.20:
            regime_parts.append(f"趋势下沿超跌 (P{round(cur_trend_pct*100)})")
        else:
            regime_parts.append(f"趋势通道中段 (P{round(cur_trend_pct*100)})")
    if cur_pe_pct is not None and valuation_mode != "bond":
        regime_parts.append(f"P/E P{round(cur_pe_pct*100)}")
    if cur_pfcf_pct is not None:
        regime_parts.append(f"P/FCF P{round(cur_pfcf_pct*100)}")
    if cur_pe_pct is not None and cur_pfcf_pct is not None and (cur_pfcf_pct - cur_pe_pct) >= 0.25:
        regime_parts.append("⚠ CapEx/现金流背离")

    def _round_list(arr: np.ndarray, nd: int = 2) -> list[float | None]:
        return [round(float(v), nd) if np.isfinite(v) else None for v in arr]

    return {
        "ticker": sym,
        "name": asset_name,
        "valuation_mode": valuation_mode,
        "pe_label": pe_label,
        "pfcf_label": pfcf_label,
        "has_pe": bool(np.isfinite(pe_vis).any() or (valuation_mode == "bond" and np.isfinite(yield_vis).any())),
        "has_pfcf": bool(np.isfinite(pfcf_vis).any()),
        "lookthrough": lookthrough_meta,
        "params": {
            "years": years,
            "trend_years": trend_years,
            "trend_mode": trend_mode,
            "band_method": band_method,
            "band_k": band_k,
            "vol_window_days": vol_window_days,
            "effective_vol_window_days": int(tb["effective_vol_window_days"]),
            "vol_description": str(tb["vol_description"]),
            "percentile_window_years": percentile_window_years,
            "price_basis": price_basis,
            "deduct_sbc": deduct_sbc,
        },
        "snapshot": {
            "as_of": as_of.strftime("%Y-%m-%d"),
            "price": round(cur_px, 2),
            "dividend_yield": round(cur_div, 4),
            "trend_price": round(cur_trend_px, 2) if cur_trend_px is not None else None,
            "trend_deviation": round(cur_px / cur_trend_px - 1.0, 4) if (cur_trend_px and cur_trend_px > 0) else None,
            "upper_k": round(cur_upper_k, 2) if cur_upper_k is not None else None,
            "lower_k": round(cur_lower_k, 2) if cur_lower_k is not None else None,
            "dist_to_upper": round(cur_upper_k / cur_px - 1.0, 4) if (cur_upper_k and cur_px > 0) else None,
            "dist_to_lower": round(cur_lower_k / cur_px - 1.0, 4) if (cur_lower_k and cur_px > 0) else None,
            "trend_pct": round(cur_trend_pct, 4) if cur_trend_pct is not None else None,
            "z_score": round(cur_z, 2) if cur_z is not None else None,
            "slope_ann": round(cur_slope, 4) if cur_slope is not None else None,
            "pe": round(cur_pe, 2) if cur_pe is not None else None,
            "pe_pct": round(cur_pe_pct, 4) if cur_pe_pct is not None else None,
            "pe_median": round(float(np.median(pe_valid)), 2) if len(pe_valid) else None,
            "pfcf": round(cur_pfcf, 2) if cur_pfcf is not None else None,
            "pfcf_pct": round(cur_pfcf_pct, 4) if cur_pfcf_pct is not None else None,
            "pfcf_median": round(float(np.median(pfcf_valid)), 2) if len(pfcf_valid) else None,
            "bond_yield": round(cur_yield, 4) if cur_yield is not None else None,
            "regime_summary": " · ".join(regime_parts) if regime_parts else "数据就绪",
        },
        "series": {
            "dates": [d.strftime("%Y-%m-%d") for d in vis_dates],
            "price": _round_list(plot_px_arr[vis_start:], 2),
            "adj_price": _round_list(adj_px_arr[vis_start:], 2),
            "trend_price": _round_list(tb["trend_price"], 2),
            "upper_k": _round_list(tb["upper_k"], 2),
            "lower_k": _round_list(tb["lower_k"], 2),
            "upper_1": _round_list(tb["upper_1"], 2),
            "lower_1": _round_list(tb["lower_1"], 2),
            "upper_3": _round_list(tb["upper_3"], 2),
            "lower_3": _round_list(tb["lower_3"], 2),
            "sma50": _round_list(sma50_vis, 2),
            "sma200": _round_list(sma200_vis, 2),
            "trend_pct": _round_list(tb["trend_pct"], 4),
            "z_score": _round_list(tb["z_score"], 2),
            "pe": _round_list(pe_vis, 2),
            "pe_pct": _round_list(pe_pct_vis, 4),
            "pfcf": _round_list(pfcf_vis, 2),
            "pfcf_pct": _round_list(pfcf_pct_vis, 4),
            "cash_conversion": _round_list(cr_vis, 4),
            "bond_yield": _round_list(yield_vis, 4),
        },
        "percentile_attribution": band_attribution,
        "backtest": backtest,
        "strategy_suite": strategy_suite,
    }
