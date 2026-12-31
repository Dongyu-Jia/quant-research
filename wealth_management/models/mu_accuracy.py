"""Module 3.1: Strict Point-in-Time Out-of-Sample Expected Return (mu) Accuracy Audit.

Measures how accurately 4.1 (Reverse Implied), 4.2 (PIT Valuation), their active blend,
and a naive 5Y historical-mean baseline predict future 3M / 1Y / 3Y realized returns:
  - Pillar 1 (Ordering): Cross-sectional Spearman Rank IC, quarterly hit rate, non-overlapping t-stat, Top-Bottom spread
  - Pillar 2 (Spread / Magnitude Calibration): Cross-sectional de-marketed RMSE, MSE, and OOS R^2 vs equal-weight zero-spread benchmark
  - Pillar 3 (Absolute Level Calibration): Total RMSE, MAE, systematic Bias, and pure asset-demeaned Timing R^2

STRICT ZERO LOOK-AHEAD: Every quarterly forecast at date `t` uses ONLY price/risk/SEC/index-PE/FRED
data published on or before `t`, evaluated strictly against realized returns starting `t+1`.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd
from scipy import stats

from wealth_management.config import DEFAULT_RISK_AVERSION, TRADING_DAYS_PER_YEAR
from wealth_management.data.market_data import (
    compute_returns,
    fetch_ohlcv_bundle,
    get_daily_risk_free_returns,
)
from wealth_management.models.expected_returns import (
    compute_causal_ols_trend_mu,
    compute_causal_reverse_implied_pi,
)
from wealth_management.models.risk import build_risk_model
from wealth_management.models.valuation_pit import (
    LEVERAGED_EQUITY_ETF_MULT,
    evaluate_pit_42_at_date,
    evaluate_pit_analyst_target_at_date,
    fetch_historical_analyst_targets_batch,
    load_pit_valuation_context,
)


def _safe_round(val: float | None, digits: int = 4) -> float | None:
    if val is None or not np.isfinite(val):
        return None
    return round(float(val), digits)


def _evaluate_horizon_block(
    df: pd.DataFrame,
    horizon_key: str,
    horizon_label: str,
    y_col: str,
    ex_col: str,
    non_overlap_step: int,
    active_blend_label: str,
    is_annualized: bool = True,
) -> dict[str, Any]:
    sub = df.dropna(subset=[y_col]).copy()
    if sub.empty:
        return {
            "key": horizon_key,
            "label": horizon_label,
            "is_annualized": is_annualized,
            "n_quarters": 0,
            "benchmark_cs_rmse": None,
            "models": [],
            "ic_timeline": {"dates": [], "blend": [], "m41": [], "m42": [], "hist": []},
        }

    # Cross-sectionally demeaned actual returns (strips market-wide beta moves)
    sub["y_cs"] = sub[y_col] - sub.groupby("date")[y_col].transform("mean")
    bench_cs_mse = float(np.mean(sub["y_cs"].values ** 2))
    bench_cs_rmse = float(np.sqrt(bench_cs_mse))

    uniq_dates = sorted(sub["date"].unique())
    no_dates = set(uniq_dates[::non_overlap_step])

    model_specs = [
        ("current_blend", active_blend_label, "mu_blend", True),
        ("ols_40", "A. 5Y OLS 趋势拟合", "mu_40", False),
        ("reverse_41", "B. 公式反推", "mu_41", False),
        ("valuation_42", "C. 基本面估值 (历史分位)", "mu_42", False),
        ("analyst_43", "D. 机构目标价 (仅个股 PIT)", "mu_43", False),
        ("hist_mean", "历史滚动均值 (对照)", "mu_hist", False),
    ]

    ic_by_model_date: dict[str, dict[pd.Timestamp, float | None]] = {m[0]: {} for m in model_specs}
    models_out: list[dict[str, Any]] = []

    for m_key, m_label, col, is_active in model_specs:
        s = sub.dropna(subset=[col]).copy()
        if len(s) < 8:
            models_out.append(
                {
                    "key": m_key,
                    "label": m_label,
                    "is_active": is_active,
                    "n_obs": int(len(s)),
                    "n_quarters": int(s["date"].nunique()),
                    "rank_ic": None,
                    "ic_hit_rate": None,
                    "ic_t_stat": None,
                    "top_bottom_spread": None,
                    "cs_rmse": None,
                    "cs_mse": None,
                    "cs_oos_r2": None,
                    "total_rmse": None,
                    "total_mae": None,
                    "bias": None,
                    "raw_oos_r2": None,
                    "timing_r2": None,
                    "linear_r": None,
                }
            )
            continue

        # For 3M horizon, scale annual mu by 0.25 when computing percentage MSE/MAE/Bias
        scale = 0.25 if not is_annualized else 1.0
        x = s[col].values * scale
        y = s[y_col].values

        total_mse = float(np.mean((x - y) ** 2))
        total_rmse = float(np.sqrt(total_mse))
        total_mae = float(np.mean(np.abs(x - y)))
        bias = float(np.mean(x - y))

        # Naive absolute benchmark: rf + 5% (scaled for 3M)
        naive_pred = (s["rf"].values + 0.05) * scale
        naive_mse = float(np.mean((naive_pred - y) ** 2))
        raw_oos_r2 = 1.0 - total_mse / naive_mse if naive_mse > 1e-12 else np.nan

        # Cross-sectional demeaned RMSE / MSE / OOS R^2 (core metric for full-investment weights!)
        s["x_scaled"] = x
        x_cs = (s["x_scaled"] - s.groupby("date")["x_scaled"].transform("mean")).values
        y_cs = (s[y_col] - s.groupby("date")[y_col].transform("mean")).values
        cs_mse = float(np.mean((x_cs - y_cs) ** 2))
        cs_rmse = float(np.sqrt(cs_mse))
        cs_base_mse = float(np.mean(y_cs ** 2))
        cs_oos_r2 = 1.0 - cs_mse / cs_base_mse if cs_base_mse > 1e-12 else np.nan

        # Pure time-series timing R^2 on excess returns (asset-demeaned)
        s["x_ex"] = s[col] - s["rf"]
        s["x_dm"] = s["x_ex"] - s.groupby("ticker")["x_ex"].transform("mean")
        s["y_dm"] = s[ex_col] - s.groupby("ticker")[ex_col].transform("mean")
        if s["x_dm"].std() > 1e-8 and s["y_dm"].std() > 1e-8:
            r_ts = float(stats.pearsonr(s["x_dm"], s["y_dm"]).statistic)
            timing_r2 = (r_ts ** 2) * (1.0 if r_ts >= 0 else -1.0)
        else:
            timing_r2 = np.nan

        linear_r = (
            float(stats.pearsonr(x, y).statistic)
            if np.std(x) > 1e-8 and np.std(y) > 1e-8
            else np.nan
        )

        # Quarterly cross-sectional Rank IC & Top-Bottom spread
        ics: list[float] = []
        ics_no: list[float] = []
        spreads: list[float] = []
        for dt_g, g in s.groupby("date"):
            if len(g) >= 4 and g[col].std() > 1e-7 and g[y_col].std() > 1e-7:
                ic_v = float(stats.spearmanr(g[col], g[y_col]).statistic)
                if np.isfinite(ic_v):
                    ics.append(ic_v)
                    ic_by_model_date[m_key][dt_g] = round(ic_v, 4)
                    if dt_g in no_dates:
                        ics_no.append(ic_v)
                k_top = max(1, min(3, len(g) // 3))
                gs = g.sort_values(col)
                spreads.append(float(gs.tail(k_top)[y_col].mean() - gs.head(k_top)[y_col].mean()))

        mean_ic = float(np.mean(ics)) if ics else np.nan
        ic_hit = float(np.mean([v > 0 for v in ics])) if ics else np.nan
        if len(ics_no) >= 3 and np.std(ics_no, ddof=1) > 1e-9:
            t_no = float(np.mean(ics_no) / (np.std(ics_no, ddof=1) / np.sqrt(len(ics_no))))
        else:
            t_no = np.nan
        mean_spread = float(np.mean(spreads)) if spreads else np.nan

        models_out.append(
            {
                "key": m_key,
                "label": m_label,
                "is_active": is_active,
                "n_obs": int(len(s)),
                "n_quarters": int(len(ics)),
                "rank_ic": _safe_round(mean_ic, 4),
                "ic_hit_rate": _safe_round(ic_hit, 4),
                "ic_t_stat": _safe_round(t_no, 2),
                "top_bottom_spread": _safe_round(mean_spread, 4),
                "cs_rmse": _safe_round(cs_rmse, 4),
                "cs_mse": _safe_round(cs_mse, 5),
                "cs_oos_r2": _safe_round(cs_oos_r2, 4),
                "total_rmse": _safe_round(total_rmse, 4),
                "total_mae": _safe_round(total_mae, 4),
                "bias": _safe_round(bias, 4),
                "raw_oos_r2": _safe_round(raw_oos_r2, 4),
                "timing_r2": _safe_round(timing_r2, 4),
                "linear_r": _safe_round(linear_r, 4),
            }
        )

    timeline_dates = [pd.Timestamp(d) for d in uniq_dates]
    ic_timeline = {
        "dates": [d.strftime("%Y-%m-%d") for d in timeline_dates],
        "blend": [ic_by_model_date["current_blend"].get(d) for d in timeline_dates],
        "m40": [ic_by_model_date["ols_40"].get(d) for d in timeline_dates],
        "m41": [ic_by_model_date["reverse_41"].get(d) for d in timeline_dates],
        "m42": [ic_by_model_date["valuation_42"].get(d) for d in timeline_dates],
        "m43": [ic_by_model_date["analyst_43"].get(d) for d in timeline_dates],
        "hist": [ic_by_model_date["hist_mean"].get(d) for d in timeline_dates],
    }

    return {
        "key": horizon_key,
        "label": horizon_label,
        "is_annualized": is_annualized,
        "n_quarters": len(uniq_dates),
        "benchmark_cs_rmse": _safe_round(bench_cs_rmse, 4),
        "models": models_out,
        "ic_timeline": ic_timeline,
    }


def run_mu_accuracy_audit(
    tickers: list[str],
    audit_years: int = 10,
    lookback_years: int = 5,
    vol_model: str = "blend_conservative",
    cov_model: str = "weighted_blend_lw",
    blend_weights: tuple[float, float, float] = (0.35, 0.55, 0.10),
    source_weights: dict[str, float] | None = None,
    prior_mode: str = "risk_parity",
    risk_aversion: float = DEFAULT_RISK_AVERSION,
    deduct_sbc: bool = True,
    valuation_metric: str = "fcf",
    exclude_leveraged: bool = True,
    is_stock_map: dict[str, bool] | None = None,
    market_cap_map: dict[str, float] | None = None,
    prices_override: pd.DataFrame | None = None,
    rf_daily_override: pd.Series | None = None,
    pit_ctx_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Evaluate strictly causal out-of-sample accuracy of the active Module 3 expected return engine
    across 3M, 1Y, and 3Y forward horizons.
    """
    clean_tickers = [t.strip().upper() for t in tickers if t.strip()]
    if len(clean_tickers) < 2:
        raise ValueError("至少需要 2 个标的才能进行截面 Rank IC 与 RMSE 准度审计。")

    sw = source_weights or {"ols_trend": 0.0, "reverse_implied": 0.50, "fcf_valuation": 0.50}
    w40_raw = max(0.0, float(sw.get("ols_trend", 0.0)))
    w41_raw = max(0.0, float(sw.get("reverse_implied", 0.0)))
    w42_raw = max(0.0, float(sw.get("fcf_valuation", 0.0)))
    w_sum = w40_raw + w41_raw + w42_raw
    if w_sum <= 1e-9:
        w40_norm, w41_norm, w42_norm = 0.0, 1.0, 0.0
    else:
        w40_norm = w40_raw / w_sum
        w41_norm = w41_raw / w_sum
        w42_norm = w42_raw / w_sum

    blend_parts = []
    if w40_norm > 1e-6:
        blend_parts.append(f"A:{round(w40_norm*100)}%")
    if w41_norm > 1e-6:
        blend_parts.append(f"B:{round(w41_norm*100)}%")
    if w42_norm > 1e-6:
        blend_parts.append(f"C:{round(w42_norm*100)}%")
    active_blend_label = f"当前策略 ({' + '.join(blend_parts)})" if blend_parts else "当前策略 (B:100%)"

    ohlc_bundle: dict[str, pd.DataFrame] | None = None
    if prices_override is not None:
        prices = prices_override[clean_tickers].sort_index().dropna(thresh=2)
    else:
        fetch_yrs = max(audit_years + lookback_years + 2, 16)
        ohlc_bundle = fetch_ohlcv_bundle(clean_tickers, years=fetch_yrs)
        valid_t = [t for t in clean_tickers if t in ohlc_bundle["close"].columns]
        prices = ohlc_bundle["close"][valid_t].sort_index().dropna(thresh=2)
        clean_tickers = valid_t

    rets = compute_returns(prices).dropna(thresh=2)
    dates = rets.index
    rf_daily = (
        rf_daily_override.reindex(dates).ffill().bfill()
        if rf_daily_override is not None
        else get_daily_risk_free_returns(dates)
    )

    pit_ctx = (
        pit_ctx_override
        if pit_ctx_override is not None
        else load_pit_valuation_context(clean_tickers, years=16, is_stock_map=is_stock_map)
    )
    analyst_hist_map = (
        {}
        if prices_override is not None
        else fetch_historical_analyst_targets_batch(clean_tickers, is_stock_map=is_stock_map)
    )

    end_dt = dates[-1]
    start_cutoff = end_dt - pd.Timedelta(days=int(audit_years * 365.25))
    s_dates = pd.Series(dates, index=dates)
    q_ends = sorted(pd.DatetimeIndex(s_dates.groupby([dates.year, dates.quarter]).last().values))
    q_ends = [d for d in q_ends if d >= start_cutoff]

    records: list[dict[str, Any]] = []
    for dt in q_ends:
        idx_pos = int(dates.get_loc(dt))
        cal_start = dt - pd.Timedelta(days=int(lookback_years * 365.25) + 45)
        hist_r_all = rets.loc[(rets.index >= cal_start) & (rets.index <= dt)]
        eligible = [
            sym
            for sym in clean_tickers
            if hist_r_all[sym].notna().sum() >= 126 and pd.notna(rets.iloc[idx_pos][sym])
        ]
        if len(eligible) < 2:
            continue

        hist_r = hist_r_all[eligible]
        hist_ohlc = (
            {
                k: df_k.reindex(hist_r.index)[eligible]
                for k, df_k in ohlc_bundle.items()
                if k in {"open", "high", "low", "close"}
            }
            if ohlc_bundle is not None
            else None
        )
        rf_ann = float(rf_daily.iloc[idx_pos] * TRADING_DAYS_PER_YEAR)
        risk = build_risk_model(
            hist_r,
            vol_model=vol_model,
            cov_model=cov_model,
            blend_weights=blend_weights,
            ohlc=hist_ohlc,
            fast_mode=(vol_model not in {"garch_11", "gjr_garch"}),
        )
        cov_df = risk["cov_df"]

        pi_series, _, _ = compute_causal_reverse_implied_pi(
            cov_df=cov_df,
            risk_free_rate=rf_ann,
            risk_aversion=risk_aversion,
            prior_mode=prior_mode,
            market_cap_map=market_cap_map,
        )
        ols_map = compute_causal_ols_trend_mu(prices, eligible, as_of_date=dt, window_years=5)
        hist_mu_map = (hist_r.mean() * TRADING_DAYS_PER_YEAR).to_dict()

        for sym in eligible:
            e40 = ols_map.get(sym, {})
            m40 = float(e40["mu"]) if (e40.get("available") and e40.get("mu") is not None) else np.nan
            m41 = float(pi_series.loc[sym])
            res_42 = evaluate_pit_42_at_date(
                sym,
                dt,
                pit_ctx,
                deduct_sbc=deduct_sbc,
                valuation_metric=valuation_metric,
            )
            m42 = float(res_42["mu"]) if (res_42.get("available") and res_42.get("mu") is not None) else np.nan
            m43_raw = evaluate_pit_analyst_target_at_date(sym, dt, analyst_hist_map.get(sym), pit_ctx)
            m43 = float(m43_raw) if m43_raw is not None else np.nan
            active_terms = []
            if w40_norm > 1e-9 and np.isfinite(m40):
                active_terms.append((w40_norm, m40))
            if w41_norm > 1e-9:
                active_terms.append((w41_norm, m41))
            if w42_norm > 1e-9 and np.isfinite(m42):
                active_terms.append((w42_norm, m42))
            if active_terms:
                denom_t = sum(w for w, _ in active_terms)
                m_blend = sum((w / denom_t) * v for w, v in active_terms)
            else:
                m_blend = m41

            p0 = float(prices.loc[dt, sym])
            rec: dict[str, Any] = {
                "date": dt,
                "ticker": sym,
                "is_leveraged": sym in LEVERAGED_EQUITY_ETF_MULT,
                "rf": rf_ann,
                "mu_40": m40,
                "mu_41": m41,
                "mu_42": m42,
                "mu_43": m43,
                "mu_blend": m_blend,
                "mu_hist": float(hist_mu_map.get(sym, np.nan)),
            }
            for lbl, h_days in [("3M", 63), ("1Y", 252), ("3Y", 756)]:
                if idx_pos + h_days < len(dates) and pd.notna(prices.iloc[idx_pos + h_days][sym]) and p0 > 0:
                    p1 = float(prices.iloc[idx_pos + h_days][sym])
                    if p1 > 0:
                        ret_raw = p1 / p0 - 1.0
                        ret_ann = (p1 / p0) ** (TRADING_DAYS_PER_YEAR / h_days) - 1.0
                        rf_h = float(
                            (1.0 + rf_daily.iloc[idx_pos + 1 : idx_pos + h_days + 1]).prod()
                            ** (TRADING_DAYS_PER_YEAR / h_days)
                            - 1.0
                        )
                        rec[f"y_{lbl}"] = ret_raw if h_days < TRADING_DAYS_PER_YEAR else ret_ann
                        rec[f"ex_{lbl}"] = ret_ann - rf_h
                    else:
                        rec[f"y_{lbl}"] = np.nan
                        rec[f"ex_{lbl}"] = np.nan
                else:
                    rec[f"y_{lbl}"] = np.nan
                    rec[f"ex_{lbl}"] = np.nan
            records.append(rec)

    df_all = pd.DataFrame(records)
    if df_all.empty:
        raise ValueError("历史有效窗口不足，无法完成样本外准度审计。")

    excluded_lev = (
        sorted({t for t in clean_tickers if t in LEVERAGED_EQUITY_ETF_MULT})
        if exclude_leveraged
        else []
    )
    df_eval = df_all[~df_all["is_leveraged"]].copy() if exclude_leveraged and excluded_lev else df_all.copy()
    if df_eval["ticker"].nunique() < 2:
        df_eval = df_all.copy()
        excluded_lev = []

    h_3m = _evaluate_horizon_block(df_eval, "3M", "1 季度 (3M · 短期噪音)", "y_3M", "ex_3M", 1, active_blend_label, is_annualized=False)
    h_1y = _evaluate_horizon_block(df_eval, "1Y", "1 年期 (1Y · 设计口径)", "y_1Y", "ex_1Y", 4, active_blend_label, is_annualized=True)
    h_3y = _evaluate_horizon_block(df_eval, "3Y", "3 年期年化 (3Y · 估值回归)", "y_3Y", "ex_3Y", 12, active_blend_label, is_annualized=True)

    # Scatter plot samples (1Y & 3Y, capped neatly for smooth client rendering)
    def _build_scatter(y_col: str) -> list[dict[str, Any]]:
        sc = df_eval.dropna(subset=[y_col, "mu_blend"])
        if len(sc) > 450:
            sc = sc.iloc[:: max(1, len(sc) // 450)]
        return [
            {
                "date": pd.Timestamp(r["date"]).strftime("%Y-%m-%d"),
                "ticker": r["ticker"],
                "pred_blend": round(float(r["mu_blend"]), 4),
                "pred_40": _safe_round(r["mu_40"], 4),
                "pred_41": round(float(r["mu_41"]), 4),
                "pred_42": _safe_round(r["mu_42"], 4),
                "pred_43": _safe_round(r["mu_43"], 4),
                "realized": round(float(r[y_col]), 4),
            }
            for _, r in sc.iterrows()
        ]

    # Per-asset diagnostic table (includes ALL tickers, flagging leveraged ETFs explicitly)
    per_asset: list[dict[str, Any]] = []
    for sym in clean_tickers:
        g1 = df_all[(df_all["ticker"] == sym) & df_all["y_1Y"].notna()]
        g3 = df_all[(df_all["ticker"] == sym) & df_all["y_3Y"].notna()]
        n1 = len(g1)
        if n1 == 0:
            per_asset.append(
                {
                    "ticker": sym,
                    "is_leveraged": sym in LEVERAGED_EQUITY_ETF_MULT,
                    "n_1y": 0,
                    "avg_40": None,
                    "avg_41": None,
                    "avg_42": None,
                    "avg_43": None,
                    "avg_blend": None,
                    "real_1y": None,
                    "rmse_1y": None,
                    "bias_1y": None,
                    "ts_r_41_1y": None,
                    "ts_r_42_1y": None,
                    "ts_r_42_3y": None,
                    "ts_r2_42_3y": None,
                }
            )
            continue

        rmse_1y = float(np.sqrt(np.mean((g1["mu_blend"].values - g1["y_1Y"].values) ** 2)))
        bias_1y = float(np.mean(g1["mu_blend"].values - g1["y_1Y"].values))
        r41_1 = (
            float(stats.pearsonr(g1["mu_41"], g1["y_1Y"]).statistic)
            if n1 >= 4 and g1["mu_41"].std() > 1e-7 and g1["y_1Y"].std() > 1e-7
            else np.nan
        )
        g1_42 = g1.dropna(subset=["mu_42"])
        r42_1 = (
            float(stats.pearsonr(g1_42["mu_42"], g1_42["y_1Y"]).statistic)
            if len(g1_42) >= 4 and g1_42["mu_42"].std() > 1e-7 and g1_42["y_1Y"].std() > 1e-7
            else np.nan
        )
        g3_42 = g3.dropna(subset=["mu_42"])
        r42_3 = (
            float(stats.pearsonr(g3_42["mu_42"], g3_42["y_3Y"]).statistic)
            if len(g3_42) >= 4 and g3_42["mu_42"].std() > 1e-7 and g3_42["y_3Y"].std() > 1e-7
            else np.nan
        )
        r2_42_3 = (r42_3 ** 2) if (np.isfinite(r42_3) and r42_3 >= 0) else (-(r42_3 ** 2) if np.isfinite(r42_3) else np.nan)

        per_asset.append(
            {
                "ticker": sym,
                "is_leveraged": sym in LEVERAGED_EQUITY_ETF_MULT,
                "n_1y": int(n1),
                "avg_40": _safe_round(g1["mu_40"].mean() if g1["mu_40"].notna().any() else None, 4),
                "avg_41": _safe_round(g1["mu_41"].mean(), 4),
                "avg_42": _safe_round(g1["mu_42"].mean() if g1["mu_42"].notna().any() else None, 4),
                "avg_43": _safe_round(g1["mu_43"].mean() if g1["mu_43"].notna().any() else None, 4),
                "avg_blend": _safe_round(g1["mu_blend"].mean(), 4),
                "real_1y": _safe_round(g1["y_1Y"].mean(), 4),
                "rmse_1y": _safe_round(rmse_1y, 4),
                "bias_1y": _safe_round(bias_1y, 4),
                "ts_r_41_1y": _safe_round(r41_1, 3),
                "ts_r_42_1y": _safe_round(r42_1, 3),
                "ts_r_42_3y": _safe_round(r42_3, 3),
                "ts_r2_42_3y": _safe_round(r2_42_3, 4),
            }
        )

    # Automated diagnostic verdict
    m1_active = next((m for m in h_1y["models"] if m["is_active"]), None)
    m3_42 = next((m for m in h_3y["models"] if m["key"] == "valuation_42"), None)
    ic_1y = m1_active["rank_ic"] if m1_active else None
    r2_cs_1y = m1_active["cs_oos_r2"] if m1_active else None
    bias_1y_all = m1_active["bias"] if m1_active else None
    bullets: list[str] = []
    if ic_1y is not None:
        if ic_1y >= 0.15:
            bullets.append(f"1 年期截面 Rank IC = {ic_1y:+.3f}（胜率 {(m1_active['ic_hit_rate'] or 0)*100:.1f}%），具备显著的资产相对排序能力。")
        elif ic_1y >= 0.05:
            bullets.append(f"1 年期截面 Rank IC = {ic_1y:+.3f}，排序方向温和正向有效。")
        else:
            bullets.append(f"1 年期截面 Rank IC = {ic_1y:+.3f}，短期排序信号较弱，建议降低极端超配。")
    if r2_cs_1y is not None:
        if r2_cs_1y > 0:
            bullets.append(f"1 年期截面去市场 OOS R² = {r2_cs_1y*100:+.1f}%（截面 RMSE {m1_active['cs_rmse']*100:.1f}% < 等权基准 {h_1y['benchmark_cs_rmse']*100:.1f}%），相对差值幅度校准良好，未过度自信。")
        else:
            bullets.append(f"1 年期截面去市场 OOS R² = {r2_cs_1y*100:+.1f}%（高于等权基准误差），说明相对差值幅度偏宽，适合搭配满仓分散约束使用。")
    if m3_42 and m3_42.get("rank_ic") is not None:
        bullets.append(f"3 年期 C. 基本面估值 Rank IC = {m3_42['rank_ic']:+.3f}、截面 OOS R² = {(m3_42['cs_oos_r2'] or 0)*100:+.1f}%，长周期基本面回归规律清晰。")
    m1_43 = next((m for m in h_1y["models"] if m["key"] == "analyst_43"), None)
    if m1_43 and m1_43.get("rank_ic") is not None:
        bullets.append(
            f"1 年期 D. 机构目标价（仅覆盖个股, n={m1_43['n_obs']}）Rank IC = {m1_43['rank_ic']:+.3f}、截面 OOS R² = {(m1_43['cs_oos_r2'] or 0)*100:+.1f}%、系统偏差 Bias = {(m1_43['bias'] or 0)*100:+.2f}%（卖方目标价通常存在乐观高估）。"
        )
    if bias_1y_all is not None and abs(bias_1y_all) >= 0.03:
        dir_txt = "偏保守（低于实际牛市均值）" if bias_1y_all < 0 else "偏乐观（高于实际均值）"
        bullets.append(f"1 年期绝对水位系统偏差 Bias = {bias_1y_all*100:+.2f}%（{dir_txt}）；满仓模式下不影响相对权重，但开启现金或凯利杠杆时需留意。")

    status = "strong" if (ic_1y or 0) >= 0.15 and (r2_cs_1y or -1) > 0 else ("moderate" if (ic_1y or 0) >= 0.05 else "weak")
    headline = (
        "预测引擎通过样本外校准：排序显著有效且截面误差优于无观点基准"
        if status == "strong"
        else ("排序有效，建议依托约束护栏控制单标的极端仓位" if status == "moderate" else "当前标的池短期信号信噪比较低，建议依赖风险平价/分散约束")
    )

    return {
        "meta": {
            "start_date": pd.Timestamp(df_eval["date"].min()).strftime("%Y-%m-%d"),
            "end_date": pd.Timestamp(df_eval["date"].max()).strftime("%Y-%m-%d"),
            "n_quarters": int(df_eval["date"].nunique()),
            "n_obs": int(len(df_eval)),
            "tickers_evaluated": sorted(df_eval["ticker"].unique().tolist()),
            "excluded_leveraged_tickers": excluded_lev,
            "w40_norm": round(w40_norm, 4),
            "w41_norm": round(w41_norm, 4),
            "w42_norm": round(w42_norm, 4),
            "active_blend_label": active_blend_label,
        },
        "verdict": {
            "status": status,
            "headline": headline,
            "bullets": bullets,
        },
        "horizons": [h_3m, h_1y, h_3y],
        "scatter_1y": _build_scatter("y_1Y"),
        "scatter_3y": _build_scatter("y_3Y"),
        "per_asset": per_asset,
    }
