"""Module 3: Volatility forecasting (arch GARCH/GJR-GARCH, EWMA, Yang-Zhang) & denoised covariance models."""

from __future__ import annotations

import warnings
from typing import Any

import numpy as np
import pandas as pd
from arch import arch_model
from pypfopt import risk_models as pf_risk
from sklearn.covariance import LedoitWolf, OAS

from wealth_management.config import TRADING_DAYS_PER_YEAR

warnings.filterwarnings("ignore", category=UserWarning)
warnings.filterwarnings("ignore", category=RuntimeWarning)


# ---------------------------------------------------------------------------
# Volatility Forecasting Models (Annualized)
# ---------------------------------------------------------------------------

def ewma_volatility_series(returns: pd.Series, lam: float = 0.94) -> pd.Series:
    """Compute RiskMetrics EWMA annualized volatility series (strictly causal)."""
    r = returns.dropna().values
    idx = returns.dropna().index
    if len(r) < 5:
        return pd.Series(dtype=float)
    var = np.empty(len(r), dtype=float)
    init_window = min(20, len(r))
    var[0] = float(np.var(r[:init_window], ddof=1)) if init_window > 1 else float(r[0] ** 2)
    for t in range(1, len(r)):
        var[t] = lam * var[t - 1] + (1.0 - lam) * (r[t - 1] ** 2)
    # Next-step forecast using last observation as well
    return pd.Series(np.sqrt(np.maximum(var, 1e-12) * TRADING_DAYS_PER_YEAR), index=idx)


def ewma_next_vol(returns: pd.Series, lam: float = 0.94) -> float:
    """One-step-ahead RiskMetrics EWMA annualized volatility forecast."""
    s = ewma_volatility_series(returns, lam=lam)
    if s.empty:
        return float(returns.std() * np.sqrt(TRADING_DAYS_PER_YEAR))
    last_var = (s.iloc[-1] ** 2) / TRADING_DAYS_PER_YEAR
    last_r = float(returns.dropna().iloc[-1])
    next_var = lam * last_var + (1.0 - lam) * (last_r ** 2)
    return float(np.sqrt(max(next_var, 1e-12) * TRADING_DAYS_PER_YEAR))


def yang_zhang_vol(
    open_s: pd.Series | None,
    high_s: pd.Series | None,
    low_s: pd.Series | None,
    close_s: pd.Series | None,
    window: int = 30,
) -> float | None:
    """Yang-Zhang OHLC annualized volatility estimator (incorporates overnight jumps)."""
    if open_s is None or high_s is None or low_s is None or close_s is None:
        return None
    df = pd.DataFrame({"o": open_s, "h": high_s, "l": low_s, "c": close_s}).dropna()
    if len(df) < window + 2:
        return None
    df = df.iloc[-(window + 1) :]
    prev_c = df["c"].shift(1)
    o = np.log(df["o"] / prev_c).dropna()
    c = np.log(df["c"] / df["o"]).iloc[1:]
    u = np.log(df["h"] / df["o"]).iloc[1:]
    d = np.log(df["l"] / df["o"]).iloc[1:]
    n = len(o)
    if n < 5:
        return None
    k = 0.34 / (1.34 + (n + 1) / (n - 1))
    var_o = float(o.var(ddof=1))
    var_c = float(c.var(ddof=1))
    var_rs = float((u * (u - c) + d * (d - c)).mean())
    yz_var = var_o + k * var_c + (1.0 - k) * var_rs
    if yz_var <= 0 or np.isnan(yz_var):
        return None
    return float(np.sqrt(yz_var * TRADING_DAYS_PER_YEAR))


def fit_arch_vol_forecast(
    returns: pd.Series,
    model_type: str = "gjr_garch",
    horizon: int = 21,
) -> dict[str, Any]:
    """
    Fit GARCH(1,1) or GJR-GARCH(1,1,1) via Kevin Sheppard's `arch` library
    and compute multi-step average annualized volatility forecast.
    """
    r = returns.dropna()
    # Cap window to last ~1260 trading days (5 years) for regime relevance and speed
    if len(r) > 1260:
        r = r.iloc[-1260:]
    sample_vol = float(r.std() * np.sqrt(TRADING_DAYS_PER_YEAR)) if len(r) > 5 else 0.20
    if len(r) < 100:
        return {"vol": sample_vol, "converged": False, "params": {}}

    scaled = r * 100.0  # Percent returns for numerical stability in arch
    o_order = 1 if model_type == "gjr_garch" else 0
    try:
        am = arch_model(scaled, mean="Zero", vol="GARCH", p=1, o=o_order, q=1, dist="t")
        res = am.fit(disp="off", show_warning=False)
        # Analytical / simulation forecast across `horizon` trading days
        if o_order == 0:
            fcast = res.forecast(horizon=horizon, reindex=False)
        else:
            fcast = res.forecast(horizon=horizon, method="simulation", simulations=400, reindex=False)
        mean_daily_var_pct2 = float(np.mean(fcast.variance.values[-1]))
        ann_vol = float(np.sqrt(max(mean_daily_var_pct2, 1e-8)) / 100.0 * np.sqrt(TRADING_DAYS_PER_YEAR))
        # Guardrail against numerical explosion on ill-conditioned series
        ann_vol = float(np.clip(ann_vol, sample_vol * 0.35, sample_vol * 3.0))
        params = {k: round(float(v), 5) for k, v in res.params.items()}
        return {"vol": ann_vol, "converged": True, "params": params}
    except Exception:
        return {"vol": ewma_next_vol(r, lam=0.94), "converged": False, "params": {}}


def forecast_asset_volatilities(
    returns: pd.DataFrame,
    vol_model: str = "blend_conservative",
    ohlc: dict[str, pd.DataFrame] | None = None,
    fast_mode: bool = False,
) -> dict[str, Any]:
    """
    Forecast annualized volatility for every asset in `returns`.

    Supported `vol_model`:
      - 'blend_conservative' (default): 0.5 * max(EWMA_0.94, EWMA_0.97) + 0.5 * GJR-GARCH
      - 'ewma_094': RiskMetrics EWMA (lambda=0.94)
      - 'ewma_097': Medium-horizon EWMA (lambda=0.97)
      - 'garch_11': arch GARCH(1,1) Student-t 21d forecast
      - 'gjr_garch': arch GJR-GARCH(1,1,1) Student-t asymmetric 21d forecast
      - 'yang_zhang': Yang-Zhang OHLC (30d/60d blend)
      - 'sample': Sample historical volatility
    """
    tickers = list(returns.columns)
    per_asset: dict[str, dict[str, Any]] = {}
    selected_vols: dict[str, float] = {}

    for sym in tickers:
        s = returns[sym].dropna()
        sample_v = float(s.std() * np.sqrt(TRADING_DAYS_PER_YEAR)) if len(s) > 5 else 0.20
        ew94 = ewma_next_vol(s, lam=0.94)
        ew97 = ewma_next_vol(s, lam=0.97)

        yz_v: float | None = None
        if ohlc is not None and all(k in ohlc and sym in ohlc[k].columns for k in ("open", "high", "low", "close")):
            yz30 = yang_zhang_vol(ohlc["open"][sym], ohlc["high"][sym], ohlc["low"][sym], ohlc["close"][sym], window=30)
            yz60 = yang_zhang_vol(ohlc["open"][sym], ohlc["high"][sym], ohlc["low"][sym], ohlc["close"][sym], window=60)
            if yz30 is not None and yz60 is not None:
                yz_v = 0.5 * yz30 + 0.5 * yz60
            else:
                yz_v = yz30 or yz60

        if fast_mode and vol_model not in {"garch_11", "gjr_garch"}:
            garch_res = {"vol": ew97, "converged": False, "params": {}}
            gjr_res = {"vol": max(ew94, ew97), "converged": False, "params": {}}
        else:
            garch_res = fit_arch_vol_forecast(s, model_type="garch_11") if (not fast_mode or vol_model == "garch_11") else {"vol": ew97, "converged": False, "params": {}}
            gjr_res = fit_arch_vol_forecast(s, model_type="gjr_garch") if (not fast_mode or vol_model == "gjr_garch") else {"vol": max(ew94, ew97), "converged": False, "params": {}}

        garch_v = garch_res["vol"]
        gjr_v = gjr_res["vol"]
        blend_v = 0.5 * max(ew94, ew97) + 0.5 * gjr_v if gjr_res["converged"] else max(ew94, ew97)

        choice_map = {
            "blend_conservative": blend_v,
            "ewma_094": ew94,
            "ewma_097": ew97,
            "garch_11": garch_v,
            "gjr_garch": gjr_v,
            "yang_zhang": yz_v if yz_v is not None else ew94,
            "sample": sample_v,
        }
        chosen = float(choice_map.get(vol_model, blend_v))
        selected_vols[sym] = chosen

        per_asset[sym] = {
            "ticker": sym,
            "selected_vol": round(chosen, 5),
            "sample_vol": round(sample_v, 5),
            "ewma_094": round(ew94, 5),
            "ewma_097": round(ew97, 5),
            "garch_11": round(garch_v, 5),
            "gjr_garch": round(gjr_v, 5),
            "yang_zhang": round(yz_v, 5) if yz_v is not None else None,
            "blend_conservative": round(blend_v, 5),
            "gjr_params": gjr_res.get("params", {}),
            "garch_params": garch_res.get("params", {}),
        }

    return {
        "vol_model": vol_model,
        "selected_vols": pd.Series(selected_vols, index=tickers),
        "per_asset": per_asset,
    }


# ---------------------------------------------------------------------------
# Covariance Estimation & Denoising (Weighted Blend + Ledoit-Wolf / OAS / RMT)
# ---------------------------------------------------------------------------

def _cov_to_corr(cov: np.ndarray) -> np.ndarray:
    d = np.sqrt(np.maximum(np.diag(cov), 1e-12))
    corr = cov / np.outer(d, d)
    corr = np.clip(corr, -1.0, 1.0)
    np.fill_diagonal(corr, 1.0)
    return 0.5 * (corr + corr.T)


def _rmt_marchenko_pastur_denoise(corr: np.ndarray, n_obs: int) -> tuple[np.ndarray, float, np.ndarray, np.ndarray]:
    """
    Denoise a correlation matrix via Marchenko-Pastur Random Matrix Theory (López de Prado).
    Replaces eigenvalues <= lambda_plus with their average (constant residual eigenvalue method).
    """
    n_assets = corr.shape[0]
    q = max(float(n_obs) / max(n_assets, 1), 1.05)
    lambda_plus = (1.0 + np.sqrt(1.0 / q)) ** 2

    eigvals, eigvecs = np.linalg.eigh(corr)
    order = np.argsort(eigvals)[::-1]
    eigvals = eigvals[order]
    eigvecs = eigvecs[:, order]

    denoised_vals = eigvals.copy()
    noise_mask = denoised_vals <= lambda_plus
    # Always keep at least the top market mode untouched
    noise_mask[0] = False
    if np.any(noise_mask):
        avg_noise = float(np.mean(denoised_vals[noise_mask]))
        denoised_vals[noise_mask] = max(avg_noise, 1e-4)

    denoised_corr = eigvecs @ np.diag(denoised_vals) @ eigvecs.T
    denoised_corr = _cov_to_corr(denoised_corr)
    return denoised_corr, float(lambda_plus), eigvals, denoised_vals


def _ensure_psd_cov(cov_df: pd.DataFrame) -> pd.DataFrame:
    """Use PyPortfolioOpt's PSD fixer to guarantee strictly valid covariance matrix."""
    fixed = pf_risk.fix_nonpositive_semidefinite(cov_df, fix_method="spectral")
    # Symmetrize & add tiny jitter if near-singular
    arr = 0.5 * (fixed.values + fixed.values.T)
    eigvals = np.linalg.eigvalsh(arr)
    if eigvals.min() < 1e-7:
        arr = arr + (1e-7 - eigvals.min()) * np.eye(arr.shape[0])
    return pd.DataFrame(arr, index=cov_df.index, columns=cov_df.columns)


def _condition_number(mat: np.ndarray) -> float:
    eigvals = np.linalg.eigvalsh(0.5 * (mat + mat.T))
    min_ev = max(float(eigvals.min()), 1e-12)
    max_ev = max(float(eigvals.max()), 1e-12)
    return float(max_ev / min_ev)


def build_risk_model(
    returns: pd.DataFrame,
    vol_model: str = "blend_conservative",
    cov_model: str = "weighted_blend_lw",
    blend_weights: tuple[float, float, float] = (0.35, 0.55, 0.10),
    ohlc: dict[str, pd.DataFrame] | None = None,
    fast_mode: bool = False,
) -> dict[str, Any]:
    """
    Build full decoupled volatility + denoised covariance model:
        Sigma_hat = diag(sigma_hat) @ R_denoised @ diag(sigma_hat)

    Supported `cov_model`:
      - 'weighted_blend_lw'  (default): Multi-horizon weighted blend (EWMA + Long + Crisis) -> Ledoit-Wolf shrinkage
      - 'weighted_blend_rmt'          : Multi-horizon weighted blend -> Marchenko-Pastur RMT eigenvalue clipping
      - 'ledoit_wolf'                 : Standard Ledoit-Wolf shrinkage (PyPortfolioOpt / sklearn)
      - 'oas'                         : Oracle Approximating Shrinkage (sklearn.covariance.OAS)
      - 'exp_cov'                     : Exponentially weighted covariance (PyPortfolioOpt)
      - 'sample'                      : Raw sample covariance (baseline for comparison)
    """
    # Keep full non-empty history so newer listings (e.g., QQQI) do not truncate older assets' volatility or long correlations
    full_rets = returns.dropna(how="all")
    common_rets = full_rets.dropna(how="any")
    if len(common_rets) < 40:
        common_rets = full_rets.fillna(0.0)

    tickers = list(full_rets.columns)
    n_obs = int(len(full_rets))
    n_assets = len(tickers)

    # 1. Forecast asset volatilities using each asset's full available history
    vol_out = forecast_asset_volatilities(
        full_rets,
        vol_model=vol_model,
        ohlc=ohlc,
        fast_mode=fast_mode,
    )
    sigma_vec = vol_out["selected_vols"].loc[tickers].values

    # 2. Pairwise sample correlation & covariance baseline
    sample_corr_df = full_rets.corr(min_periods=40).fillna(0.0)
    sample_corr_mat = sample_corr_df.loc[tickers, tickers].values.copy()
    np.fill_diagonal(sample_corr_mat, 1.0)
    sample_corr_mat = 0.5 * (sample_corr_mat + sample_corr_mat.T)
    sample_vols = np.array([full_rets[t].dropna().std() * np.sqrt(TRADING_DAYS_PER_YEAR) for t in tickers], dtype=float)
    sample_cov_mat = np.outer(sample_vols, sample_vols) * sample_corr_mat

    # 3. Construct multi-horizon weighted blend correlation (Short EWMA + Long Sample + Crisis Regime)
    w_short, w_long, w_crisis = blend_weights
    w_sum = max(w_short + w_long + w_crisis, 1e-9)
    w_short, w_long, w_crisis = w_short / w_sum, w_long / w_sum, w_crisis / w_sum

    # Short-horizon EWMA correlation on recent common dates via PyPortfolioOpt exp_cov
    try:
        exp_cov_df = pf_risk.exp_cov(common_rets, returns_data=True, span=60, frequency=TRADING_DAYS_PER_YEAR)
        short_corr = _cov_to_corr(exp_cov_df.loc[tickers, tickers].values)
    except Exception:
        short_corr = sample_corr_mat

    # Crisis-regime correlation: top 15% highest-turbulence days of equal-weight market move
    ew_ret = full_rets.mean(axis=1, skipna=True)
    thresh = float(ew_ret.abs().quantile(0.85))
    crisis_rets = full_rets.loc[ew_ret.abs() >= thresh]
    if len(crisis_rets) >= max(n_assets + 5, 25):
        c_corr = crisis_rets.corr(min_periods=20).fillna(pd.DataFrame(sample_corr_mat, index=tickers, columns=tickers))
        crisis_corr = _cov_to_corr(c_corr.loc[tickers, tickers].values)
    else:
        crisis_corr = sample_corr_mat

    blended_corr = w_short * short_corr + w_long * sample_corr_mat + w_crisis * crisis_corr
    blended_corr = _cov_to_corr(blended_corr)

    # Fit sklearn LedoitWolf on common standardized returns to get analytical shrinkage intensity
    std_rets = (common_rets - common_rets.mean()) / (common_rets.std().replace(0, 1.0))
    lw_corr_fit = LedoitWolf(assume_centered=True).fit(std_rets.values)
    lw_shrinkage = float(np.clip(lw_corr_fit.shrinkage_, 0.0, 0.85))

    # Marchenko-Pastur theoretical upper edge (based on common overlap sample size)
    q = max(float(len(common_rets)) / max(n_assets, 1), 1.05)
    mp_lambda_plus = float((1.0 + np.sqrt(1.0 / q)) ** 2)

    shrinkage_used: float | None = None
    if cov_model == "weighted_blend_lw":
        # Shrink blended correlation toward identity using analytical Ledoit-Wolf shrinkage
        target_corr = (1.0 - lw_shrinkage) * blended_corr + lw_shrinkage * np.eye(n_assets)
        target_corr = _cov_to_corr(target_corr)
        cov_mat = np.outer(sigma_vec, sigma_vec) * target_corr
        shrinkage_used = lw_shrinkage
    elif cov_model == "weighted_blend_rmt":
        target_corr, mp_lambda_plus, _, _ = _rmt_marchenko_pastur_denoise(blended_corr, len(common_rets))
        cov_mat = np.outer(sigma_vec, sigma_vec) * target_corr
    elif cov_model == "ledoit_wolf":
        lw_full = LedoitWolf().fit(common_rets.values)
        lw_corr = _cov_to_corr(lw_full.covariance_)
        target_corr = lw_corr
        cov_mat = np.outer(sigma_vec, sigma_vec) * target_corr
        shrinkage_used = float(lw_full.shrinkage_)
    elif cov_model == "oas":
        oas_fit = OAS().fit(common_rets.values)
        target_corr = _cov_to_corr(oas_fit.covariance_)
        cov_mat = np.outer(sigma_vec, sigma_vec) * target_corr
        shrinkage_used = float(oas_fit.shrinkage_)
    elif cov_model == "exp_cov":
        target_corr = short_corr
        cov_mat = np.outer(sigma_vec, sigma_vec) * target_corr
    else:  # 'sample'
        target_corr = sample_corr_mat
        cov_mat = sample_cov_mat

    cov_df = _ensure_psd_cov(pd.DataFrame(cov_mat, index=tickers, columns=tickers))
    final_corr = _cov_to_corr(cov_df.values)

    # Eigenvalue spectra for diagnostics (on correlation matrices)
    raw_eigs = np.sort(np.linalg.eigvalsh(sample_corr_mat))[::-1]
    denoised_eigs = np.sort(np.linalg.eigvalsh(final_corr))[::-1]

    # Rolling volatility history for equal-weight portfolio (EWMA 0.94 vs 60d rolling) for chart
    port_ew = full_rets.mean(axis=1, skipna=True).dropna()
    roll60 = (port_ew.rolling(60).std() * np.sqrt(TRADING_DAYS_PER_YEAR)).dropna()
    ewma94_s = ewma_volatility_series(port_ew, lam=0.94).reindex(roll60.index)
    ewma97_s = ewma_volatility_series(port_ew, lam=0.97).reindex(roll60.index)
    step = max(1, len(roll60) // 240)
    idx_sub = roll60.index[::step]
    if len(roll60) > 0 and idx_sub[-1] != roll60.index[-1]:
        idx_sub = idx_sub.append(roll60.index[[-1]])

    return {
        "tickers": tickers,
        "vol_model": vol_model,
        "cov_model": cov_model,
        "blend_weights": {"short": round(w_short, 3), "long": round(w_long, 3), "crisis": round(w_crisis, 3)},
        "cov_df": cov_df,
        "corr_df": pd.DataFrame(final_corr, index=tickers, columns=tickers),
        "selected_vols": vol_out["selected_vols"],
        "per_asset_vols": list(vol_out["per_asset"].values()),
        "diagnostics": {
            "n_obs": n_obs,
            "n_assets": n_assets,
            "sample_corr_condition_number": round(_condition_number(sample_corr_mat), 2),
            "denoised_corr_condition_number": round(_condition_number(final_corr), 2),
            "sample_condition_number": round(_condition_number(sample_cov_mat), 2),
            "denoised_condition_number": round(_condition_number(cov_df.values), 2),
            "shrinkage_intensity": round(shrinkage_used, 4) if shrinkage_used is not None else None,
            "mp_lambda_plus": round(mp_lambda_plus, 4),
            "raw_eigenvalues": [round(float(x), 4) for x in raw_eigs],
            "denoised_eigenvalues": [round(float(x), 4) for x in denoised_eigs],
        },
        "portfolio_vol_history": {
            "dates": [d.strftime("%Y-%m-%d") for d in idx_sub],
            "rolling_60d": [round(float(roll60.loc[d]), 4) for d in idx_sub],
            "ewma_094": [round(float(ewma94_s.loc[d]), 4) for d in idx_sub],
            "ewma_097": [round(float(ewma97_s.loc[d]), 4) for d in idx_sub],
        },
    }
