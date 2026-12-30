"""Module 2: Portfolio Optimization Solvers (Unlevered Default, Half-Kelly, Full-Kelly + RP/HRP/MaxSharpe)."""

from __future__ import annotations

from typing import Any

import cvxpy as cp
import numpy as np
import pandas as pd
from pypfopt import EfficientFrontier, HRPOpt
from scipy.optimize import minimize


def _portfolio_metrics(
    w: np.ndarray,
    mu: np.ndarray,
    cov: np.ndarray,
    rf: float,
    kelly_fraction: float | None = None,
) -> dict[str, Any]:
    """Compute expected return, vol, log growth rate g, Sharpe, leverage, cash, and risk contributions."""
    w = np.asarray(w, dtype=float)
    gross_lev = float(np.sum(np.abs(w)))
    net_exposure = float(np.sum(w))
    cash_weight = float(1.0 - net_exposure)

    # Excess return + risk-free base
    exp_ret = float(rf + w @ (mu - rf))
    var = float(max(w @ cov @ w, 1e-12))
    vol = float(np.sqrt(var))
    # Continuous-time expected compound growth rate: g = mu_p - 0.5 * sigma_p^2
    log_growth = float(exp_ret - 0.5 * var)
    sharpe = float((exp_ret - rf) / vol) if vol > 1e-8 else 0.0

    # Risk contributions: RC_i = w_i * (Sigma w)_i / (w' Sigma w)
    marginal = cov @ w
    rc = (w * marginal) / var if var > 1e-11 else np.zeros_like(w)

    # Drawdown risk intuition: P(drawdown <= 50%) = 0.5^(2/k - 1) under continuous Kelly
    prob_halving: float | None = None
    if kelly_fraction is not None and kelly_fraction > 0:
        prob_halving = float(0.5 ** (2.0 / kelly_fraction - 1.0))

    return {
        "expected_return": round(exp_ret, 5),
        "expected_vol": round(vol, 5),
        "log_growth_g": round(log_growth, 5),
        "sharpe": round(sharpe, 3),
        "gross_leverage": round(gross_lev, 3),
        "net_exposure": round(net_exposure, 4),
        "cash_weight": round(cash_weight, 4),
        "prob_50pct_drawdown": round(prob_halving, 4) if prob_halving is not None else None,
        "risk_contributions": rc,
    }


def solve_unlevered_kelly(
    mu: np.ndarray,
    cov: np.ndarray,
    rf: float,
    gamma: float = 2.0,  # gamma=2 -> Half-Kelly risk aversion; gamma=1 -> Full-Kelly
    max_weight: float = 0.35,
    allow_cash: bool = True,
) -> np.ndarray:
    """
    Strictly Unlevered Kelly / Half-Kelly Utility Maximization via cvxpy:
        max_w   r_f + w^T (mu - r_f) - (gamma / 2) * w^T Sigma w
        s.t.    0 <= w_i <= max_weight
                sum(w) <= 1  (if allow_cash else sum(w) == 1)
    """
    n = len(mu)
    eff_max_w = max(float(max_weight), 1.0 / n + 1e-4) if not allow_cash else float(max_weight)
    eff_max_w = min(eff_max_w, 1.0)

    w = cp.Variable(n)
    excess = mu - rf
    quad_form = cp.quad_form(w, cp.psd_wrap(cov))
    objective = cp.Maximize(rf + excess @ w - 0.5 * gamma * quad_form)
    constraints = [w >= 0, w <= eff_max_w]
    if allow_cash:
        constraints.append(cp.sum(w) <= 1.0)
    else:
        constraints.append(cp.sum(w) == 1.0)

    prob = cp.Problem(objective, constraints)
    for solver in (cp.OSQP, cp.CLARABEL, cp.SCS):
        try:
            prob.solve(solver=solver)
            if w.value is not None and prob.status in {cp.OPTIMAL, cp.OPTIMAL_INACCURATE}:
                sol = np.clip(np.asarray(w.value, dtype=float).ravel(), 0.0, eff_max_w)
                if np.sum(sol) > 1.0:
                    sol = sol / np.sum(sol)
                sol[sol < 1e-4] = 0.0
                return sol
        except Exception:
            continue

    # Scipy SLSQP fallback
    def neg_obj(x: np.ndarray) -> float:
        return -(rf + float(excess @ x) - 0.5 * gamma * float(x @ cov @ x))

    x0 = np.full(n, min(1.0 / n, eff_max_w))
    cons = [{"type": "ineq" if allow_cash else "eq", "fun": lambda x: 1.0 - np.sum(x)}]
    res = minimize(neg_obj, x0, method="SLSQP", bounds=[(0.0, eff_max_w)] * n, constraints=cons)
    sol = np.clip(res.x, 0.0, eff_max_w)
    if np.sum(sol) > 1.0:
        sol /= np.sum(sol)
    return sol


def solve_kelly_fractional(
    mu: np.ndarray,
    cov: np.ndarray,
    rf: float,
    kelly_fraction: float = 0.5,  # 0.5 for Half-Kelly, 1.0 for Full-Kelly
    allow_short: bool = False,
    max_leverage: float = 2.0,
    max_weight: float = 0.60,
) -> np.ndarray:
    """
    Solve fractional Kelly portfolio:
        max_w   r_f + w^T (mu - r_f) - (1 / (2 * k)) * w^T Sigma w
    Matches analytical w* = k * Sigma^{-1}(mu - r_f) when unconstrained,
    and cleanly enforces long-only and/or gross leverage guardrail via cvxpy.
    """
    n = len(mu)
    gamma = 1.0 / max(kelly_fraction, 1e-6)
    excess = mu - rf

    if allow_short and max_leverage >= 20.0:
        # Pure analytical closed-form Kelly solution
        w_raw = kelly_fraction * np.linalg.solve(cov, excess)
        return w_raw

    w = cp.Variable(n)
    quad_form = cp.quad_form(w, cp.psd_wrap(cov))
    objective = cp.Maximize(rf + excess @ w - 0.5 * gamma * quad_form)

    cap_w = max(float(max_weight), float(max_leverage) / n)
    constraints: list[Any] = [cp.norm1(w) <= float(max_leverage)]
    if allow_short:
        constraints.extend([w >= -cap_w, w <= cap_w])
    else:
        constraints.extend([w >= 0, w <= cap_w])

    prob = cp.Problem(objective, constraints)
    for solver in (cp.OSQP, cp.CLARABEL, cp.SCS):
        try:
            prob.solve(solver=solver)
            if w.value is not None and prob.status in {cp.OPTIMAL, cp.OPTIMAL_INACCURATE}:
                sol = np.asarray(w.value, dtype=float).ravel()
                sol[np.abs(sol) < 1e-4] = 0.0
                return sol
        except Exception:
            continue

    w_inv = kelly_fraction * np.linalg.solve(cov, excess)
    if not allow_short:
        w_inv = np.maximum(w_inv, 0.0)
    gross = np.sum(np.abs(w_inv))
    if gross > max_leverage and gross > 0:
        w_inv = w_inv * (max_leverage / gross)
    return w_inv


def solve_risk_parity_erc(cov: np.ndarray, max_weight: float = 1.0) -> np.ndarray:
    """Equal Risk Contribution (Risk Parity) portfolio via convex log-barrier formulation."""
    n = cov.shape[0]
    inv_vol = 1.0 / np.sqrt(np.maximum(np.diag(cov), 1e-12))
    x0 = inv_vol / inv_vol.sum()

    def obj(w: np.ndarray) -> float:
        var = float(w @ cov @ w)
        if var <= 1e-14:
            return 1e6
        rc = (w * (cov @ w)) / var
        target = 1.0 / n
        return float(np.sum((rc - target) ** 2))

    res = minimize(
        obj,
        x0,
        method="SLSQP",
        bounds=[(1e-4, max(max_weight, 1.0 / n + 1e-3))] * n,
        constraints=[{"type": "eq", "fun": lambda w: np.sum(w) - 1.0}],
        options={"ftol": 1e-12, "maxiter": 500},
    )
    w = np.clip(res.x if res.success else x0, 0.0, 1.0)
    return w / np.sum(w)


def solve_max_sharpe_pypfopt(
    mu_series: pd.Series,
    cov_df: pd.DataFrame,
    rf: float,
    max_weight: float = 0.35,
) -> np.ndarray:
    """Tangency (Max Sharpe) portfolio via PyPortfolioOpt EfficientFrontier."""
    n = len(mu_series)
    eff_max = max(float(max_weight), 1.0 / n + 1e-3)
    try:
        ef = EfficientFrontier(mu_series, cov_df, weight_bounds=(0.0, min(eff_max, 1.0)))
        ef.max_sharpe(risk_free_rate=rf)
        cleaned = ef.clean_weights()
        return np.array([cleaned.get(t, 0.0) for t in mu_series.index], dtype=float)
    except Exception:
        # If all mu <= rf, fall back to min volatility
        ef = EfficientFrontier(mu_series, cov_df, weight_bounds=(0.0, min(eff_max, 1.0)))
        ef.min_volatility()
        cleaned = ef.clean_weights()
        return np.array([cleaned.get(t, 0.0) for t in mu_series.index], dtype=float)


def solve_hrp_pypfopt(returns: pd.DataFrame) -> np.ndarray:
    """Hierarchical Risk Parity (HRP) via PyPortfolioOpt HRPOpt."""
    try:
        hrp = HRPOpt(returns=returns.dropna(how="any"))
        weights = hrp.optimize()
        return np.array([weights.get(t, 0.0) for t in returns.columns], dtype=float)
    except Exception:
        n = returns.shape[1]
        return np.full(n, 1.0 / n)


def compute_efficient_frontier_curve(
    mu: np.ndarray,
    cov: np.ndarray,
    max_weight: float = 1.0,
    n_points: int = 28,
) -> list[dict[str, float]]:
    """Trace the unlevered long-only Markowitz Efficient Frontier via cvxpy."""
    n = len(mu)
    eff_max = min(1.0, max(float(max_weight), 1.0 / n + 1e-3))

    # Find Min Volatility point first
    w = cp.Variable(n)
    prob_min = cp.Problem(
        cp.Minimize(cp.quad_form(w, cp.psd_wrap(cov))),
        [cp.sum(w) == 1.0, w >= 0, w <= eff_max],
    )
    prob_min.solve(solver=cp.OSQP)
    if w.value is None:
        return []
    w_min = np.asarray(w.value).ravel()
    ret_min = float(mu @ w_min)

    # Find Max feasible Return point
    prob_max = cp.Problem(
        cp.Maximize(mu @ w),
        [cp.sum(w) == 1.0, w >= 0, w <= eff_max],
    )
    prob_max.solve(solver=cp.OSQP)
    ret_max = float(mu @ np.asarray(w.value).ravel()) if w.value is not None else float(np.max(mu))

    if ret_max <= ret_min + 1e-5:
        vol_min = float(np.sqrt(max(w_min @ cov @ w_min, 1e-12)))
        return [{"vol": round(vol_min, 5), "ret": round(ret_min, 5), "g": round(ret_min - 0.5 * vol_min ** 2, 5)}]

    targets = np.linspace(ret_min, ret_max, n_points)
    pts: list[dict[str, float]] = []
    for tr in targets:
        wv = cp.Variable(n)
        pr = cp.Problem(
            cp.Minimize(cp.quad_form(wv, cp.psd_wrap(cov))),
            [cp.sum(wv) == 1.0, wv >= 0, wv <= eff_max, mu @ wv >= float(tr) - 1e-7],
        )
        try:
            pr.solve(solver=cp.OSQP)
            if wv.value is not None and pr.status in {cp.OPTIMAL, cp.OPTIMAL_INACCURATE}:
                ws = np.asarray(wv.value).ravel()
                v = float(np.sqrt(max(ws @ cov @ ws, 1e-12)))
                r = float(mu @ ws)
                pts.append({"vol": round(v, 5), "ret": round(r, 5), "g": round(r - 0.5 * v * v, 5)})
        except Exception:
            continue
    return pts


def run_portfolio_optimization(
    mu_series: pd.Series,
    cov_df: pd.DataFrame,
    rf: float,
    returns_df: pd.DataFrame | None = None,
    solver_mode: str = "unlevered",  # 'unlevered' (default) | 'half_kelly' | 'full_kelly' | 'risk_parity' | 'hrp' | 'max_sharpe'
    unlevered_gamma: float = 2.0,    # 2.0 = half-kelly risk aversion, 1.0 = full-kelly risk aversion
    max_weight: float = 0.35,
    allow_cash: bool = True,
    allow_short: bool = False,
    max_leverage: float = 2.0,
) -> dict[str, Any]:
    """
    Solve the primary selected solver AND benchmark portfolios side by side,
    plus efficient frontier curve & Kelly iso-growth parabola for visualization.
    """
    tickers = list(mu_series.index)
    mu = mu_series.loc[tickers].values.astype(float)
    cov = cov_df.loc[tickers, tickers].values.astype(float)

    # Compute all key portfolios for transparent side-by-side comparison
    w_unlev_half = solve_unlevered_kelly(mu, cov, rf, gamma=unlevered_gamma, max_weight=max_weight, allow_cash=allow_cash)
    w_half_kelly = solve_kelly_fractional(mu, cov, rf, kelly_fraction=0.5, allow_short=allow_short, max_leverage=max_leverage, max_weight=max_weight)
    w_full_kelly = solve_kelly_fractional(mu, cov, rf, kelly_fraction=1.0, allow_short=allow_short, max_leverage=max(max_leverage, 3.0), max_weight=max(max_weight, 0.5))
    w_max_sharpe = solve_max_sharpe_pypfopt(mu_series, cov_df, rf, max_weight=max_weight)
    w_rp = solve_risk_parity_erc(cov, max_weight=max(max_weight, 0.5))
    w_hrp = solve_hrp_pypfopt(returns_df[tickers]) if returns_df is not None else w_rp

    solver_map = {
        "unlevered": ("无杠杆最优 (默认)", w_unlev_half, 1.0 / unlevered_gamma),
        "half_kelly": ("半凯利 (Half-Kelly)", w_half_kelly, 0.5),
        "full_kelly": ("满凯利 (Full-Kelly)", w_full_kelly, 1.0),
        "max_sharpe": ("最大夏普切点 (Tangency)", w_max_sharpe, None),
        "risk_parity": ("风险平价 (ERC)", w_rp, None),
        "hrp": ("层级风险平价 (HRP)", w_hrp, None),
    }

    label, primary_w, primary_kf = solver_map.get(solver_mode, solver_map["unlevered"])
    primary_stats = _portfolio_metrics(primary_w, mu, cov, rf, kelly_fraction=primary_kf)

    # Asset allocation table for selected solver
    rc_vec = primary_stats.pop("risk_contributions")
    allocations = []
    for i, sym in enumerate(tickers):
        allocations.append(
            {
                "ticker": sym,
                "weight": round(float(primary_w[i]), 5),
                "mu": round(float(mu[i]), 5),
                "vol": round(float(np.sqrt(max(cov[i, i], 1e-12))), 5),
                "risk_contribution": round(float(rc_vec[i]), 5),
            }
        )

    # Comparison summary across all solvers
    comparison = []
    for key, (lbl, w_vec, kf) in solver_map.items():
        st = _portfolio_metrics(w_vec, mu, cov, rf, kelly_fraction=kf)
        st.pop("risk_contributions", None)
        comparison.append(
            {
                "solver": key,
                "label": lbl,
                "is_selected": key == solver_mode,
                **st,
                "weights": {sym: round(float(w_vec[i]), 4) for i, sym in enumerate(tickers)},
            }
        )

    # Efficient frontier curve + Tangency point + Iso-growth parabola through selected point
    frontier_pts = compute_efficient_frontier_curve(mu, cov, max_weight=max_weight, n_points=28)
    tangency_stats = _portfolio_metrics(w_max_sharpe, mu, cov, rf)
    tangency_stats.pop("risk_contributions", None)

    gamma_plot = unlevered_gamma if solver_mode == "unlevered" else (2.0 if solver_mode == "half_kelly" else 1.0)
    u_star = primary_stats["expected_return"] - 0.5 * gamma_plot * (primary_stats["expected_vol"] ** 2)
    max_vol_axis = max(
        [p["vol"] for p in frontier_pts]
        + [primary_stats["expected_vol"], tangency_stats["expected_vol"]]
        + [float(np.sqrt(cov[i, i])) for i in range(len(tickers))]
    ) * 1.12
    sig_grid = np.linspace(0.0, max(max_vol_axis, 0.35), 40)
    parabola_pts = [
        {"vol": round(float(s), 5), "ret": round(float(u_star + 0.5 * gamma_plot * s * s), 5)}
        for s in sig_grid
    ]
    cml_slope = tangency_stats["sharpe"]
    cml_pts = [
        {"vol": round(float(s), 5), "ret": round(float(rf + cml_slope * s), 5)}
        for s in sig_grid
    ]

    return {
        "solver_mode": solver_mode,
        "solver_label": label,
        "risk_free_rate": round(rf, 5),
        "params": {
            "unlevered_gamma": unlevered_gamma,
            "max_weight": max_weight,
            "allow_cash": allow_cash,
            "allow_short": allow_short,
            "max_leverage": max_leverage,
        },
        "summary": primary_stats,
        "allocations": allocations,
        "comparison": comparison,
        "geometry": {
            "frontier": frontier_pts,
            "cml": cml_pts,
            "iso_parabola": parabola_pts,
            "parabola_gamma": gamma_plot,
            "selected_point": {
                "vol": primary_stats["expected_vol"],
                "ret": primary_stats["expected_return"],
                "g": primary_stats["log_growth_g"],
                "label": label,
            },
            "tangency_point": {
                "vol": tangency_stats["expected_vol"],
                "ret": tangency_stats["expected_return"],
                "sharpe": tangency_stats["sharpe"],
            },
            "assets": [
                {
                    "ticker": sym,
                    "vol": round(float(np.sqrt(max(cov[i, i], 1e-12))), 5),
                    "ret": round(float(mu[i]), 5),
                }
                for i, sym in enumerate(tickers)
            ],
        },
    }
