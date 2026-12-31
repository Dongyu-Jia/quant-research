"""Module 2: Portfolio Optimization Solvers (Unlevered Default, Half-Kelly, Full-Kelly + RP/HRP/MaxSharpe)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import cvxpy as cp
import numpy as np
import pandas as pd
from pypfopt import EfficientFrontier, HRPOpt
from scipy.optimize import minimize


@dataclass
class PortfolioConstraints:
    max_weight: float = 0.35
    max_single_stock_weight: float | None = None  # Cap applied strictly to non-ETF stocks
    max_sector_weight: float | None = None        # Cap on sum of weights per sector/asset class
    min_assets: int = 0                           # Minimum number of active holdings (>= min_active_weight)
    min_sectors: int = 0                          # Minimum number of distinct active sectors
    min_active_weight: float = 0.02               # Floor weight for each required holding (e.g. 2%)
    is_stock_map: dict[str, bool] | None = None
    sector_map: dict[str, str] | None = None


def _build_asset_upper_bounds(
    tickers: list[str],
    c: PortfolioConstraints,
    base_max_w: float,
) -> np.ndarray:
    ub = np.full(len(tickers), float(base_max_w), dtype=float)
    if c.max_single_stock_weight is not None and c.is_stock_map:
        stock_cap = min(float(base_max_w), max(0.01, float(c.max_single_stock_weight)))
        for i, sym in enumerate(tickers):
            if c.is_stock_map.get(sym, False):
                ub[i] = stock_cap
    return ub


def _sector_groups(tickers: list[str], sector_map: dict[str, str] | None) -> dict[str, list[int]]:
    groups: dict[str, list[int]] = {}
    for i, sym in enumerate(tickers):
        sec = (sector_map or {}).get(sym) or "Other"
        groups.setdefault(sec, []).append(i)
    return groups


def _solve_cvxpy_utility_with_constraints(
    mu: np.ndarray,
    cov: np.ndarray,
    rf: float,
    gamma: float,
    tickers: list[str],
    c: PortfolioConstraints,
    unlevered: bool = True,
    allow_cash: bool = True,
    allow_short: bool = False,
    max_leverage: float = 1.0,
    required_indices: set[int] | None = None,
) -> np.ndarray | None:
    """Solve quadratic utility maximization subject to per-asset, stock, sector, and optional floor constraints."""
    n = len(tickers)
    base_cap = float(c.max_weight) if unlevered else max(float(c.max_weight), float(max_leverage) / max(n, 1))
    ub = _build_asset_upper_bounds(tickers, c, base_cap)
    groups = _sector_groups(tickers, c.sector_map)

    w = cp.Variable(n)
    excess = mu - rf
    quad_form = cp.quad_form(w, cp.psd_wrap(cov))
    objective = cp.Maximize(rf + excess @ w - 0.5 * gamma * quad_form)

    lb = np.full(n, -ub if (not unlevered and allow_short) else 0.0) if not unlevered else np.zeros(n)
    if required_indices:
        floor_w = float(c.min_active_weight)
        for idx in required_indices:
            lb[idx] = min(floor_w, ub[idx] * 0.95)

    constraints: list[Any] = [w >= lb, w <= ub]

    if unlevered:
        constraints.append(cp.sum(w) <= 1.0 if allow_cash else cp.sum(w) == 1.0)
    else:
        constraints.append(cp.norm1(w) <= float(max_leverage))

    if c.max_sector_weight is not None and c.max_sector_weight < 0.999:
        sec_cap = float(c.max_sector_weight)
        for sec, idxs in groups.items():
            if not idxs:
                continue
            # Feasibility guard: ensure required floors in this sector don't exceed sec_cap
            req_floor_sum = sum(lb[i] for i in idxs if lb[i] > 0)
            eff_sec_cap = max(sec_cap, req_floor_sum + 1e-4)
            if unlevered or not allow_short:
                constraints.append(cp.sum(w[idxs]) <= eff_sec_cap)
            else:
                constraints.append(cp.norm1(w[idxs]) <= eff_sec_cap)

    prob = cp.Problem(objective, constraints)
    for solver in (cp.OSQP, cp.CLARABEL, cp.SCS):
        try:
            prob.solve(solver=solver)
            if w.value is not None and prob.status in {cp.OPTIMAL, cp.OPTIMAL_INACCURATE}:
                sol = np.asarray(w.value, dtype=float).ravel()
                if unlevered or not allow_short:
                    sol = np.clip(sol, 0.0, ub)
                    if unlevered and np.sum(sol) > 1.0:
                        sol = sol / np.sum(sol)
                sol[np.abs(sol) < 1e-4] = 0.0
                if unlevered and not allow_cash and np.sum(sol) > 1e-8:
                    sol = sol / np.sum(sol)
                return sol
        except Exception:
            continue
    return None


def _enforce_cardinality_and_sector_constraints(
    mu: np.ndarray,
    cov: np.ndarray,
    rf: float,
    gamma: float,
    tickers: list[str],
    c: PortfolioConstraints,
    unlevered: bool = True,
    allow_cash: bool = True,
    allow_short: bool = False,
    max_leverage: float = 1.0,
) -> tuple[np.ndarray, list[str]]:
    """
    Two-stage institutional constrained solver:
      1) Solve convex QP with asset cap + single-stock cap + sector cap.
      2) If min_assets or min_sectors is not yet satisfied, greedily select highest
         marginal-utility assets/sectors (gradient of utility at stage-1 optimum) and
         re-solve the exact convex QP with floor weight `min_active_weight`.
    """
    n = len(tickers)
    notes: list[str] = []
    groups = _sector_groups(tickers, c.sector_map)
    max_possible_sectors = len(groups)

    # Stage 1: Exact convex solution with linear bounds (stock cap + sector cap)
    w0 = _solve_cvxpy_utility_with_constraints(
        mu, cov, rf, gamma, tickers, c,
        unlevered=unlevered, allow_cash=allow_cash, allow_short=allow_short, max_leverage=max_leverage,
    )
    if w0 is None:
        # Relaxed fallback if constraints were infeasible
        notes.append("约束组合过紧导致无可行解，已自动放宽行业/单标的上限重算。")
        min_needed_cap = 1.0 / max(n, 1) + 0.02
        relaxed = PortfolioConstraints(
            max_weight=max(c.max_weight, min_needed_cap),
            max_single_stock_weight=(
                max(c.max_single_stock_weight, min_needed_cap)
                if (c.max_single_stock_weight is not None and (not unlevered or allow_cash))
                else (None if (unlevered and not allow_cash) else c.max_single_stock_weight)
            ),
            max_sector_weight=None,
            is_stock_map=c.is_stock_map,
            sector_map=c.sector_map,
        )
        w0 = _solve_cvxpy_utility_with_constraints(
            mu, cov, rf, gamma, tickers, relaxed,
            unlevered=unlevered, allow_cash=allow_cash, allow_short=allow_short, max_leverage=max_leverage,
        )
        if w0 is None:
            w0 = np.full(n, 1.0 / max(n, 1))

    target_min_assets = min(max(0, int(c.min_assets)), n)
    target_min_sectors = min(max(0, int(c.min_sectors)), max_possible_sectors)
    if c.min_sectors > max_possible_sectors:
        notes.append(f"当前标的池仅包含 {max_possible_sectors} 个行业，最少行业要求已自动封顶为 {max_possible_sectors}。")

    if target_min_assets <= 0 and target_min_sectors <= 0:
        return w0, notes

    eps = max(0.005, float(c.min_active_weight) * 0.9)
    active_set = {i for i in range(n) if abs(w0[i]) >= eps}
    active_sectors = {(c.sector_map or {}).get(tickers[i], "Other") for i in active_set}

    if len(active_set) >= target_min_assets and len(active_sectors) >= target_min_sectors:
        return w0, notes

    # Marginal utility gradient at w0: dU/dw = (mu - rf) - gamma * Sigma @ w0
    grad = (mu - rf) - gamma * (cov @ w0)
    required = set(active_set)
    covered_sectors = set(active_sectors)

    # First ensure minimum distinct sectors by picking highest marginal-utility asset per uncovered sector
    if len(covered_sectors) < target_min_sectors:
        uncovered = [sec for sec in groups if sec not in covered_sectors]
        # Rank uncovered sectors by their best candidate asset's marginal utility
        uncovered.sort(key=lambda sec: max(float(grad[i]) for i in groups[sec]), reverse=True)
        for sec in uncovered:
            if len(covered_sectors) >= target_min_sectors:
                break
            best_i = max(groups[sec], key=lambda i: float(grad[i]))
            required.add(best_i)
            covered_sectors.add(sec)

    # Next ensure minimum distinct assets by picking highest marginal-utility remaining assets
    if len(required) < target_min_assets:
        remaining = [i for i in range(n) if i not in required]
        remaining.sort(key=lambda i: float(grad[i]), reverse=True)
        for i in remaining:
            if len(required) >= target_min_assets:
                break
            required.add(i)

    # Cap floor weight so sum of floors never exceeds total budget
    eff_c = PortfolioConstraints(
        max_weight=c.max_weight,
        max_single_stock_weight=c.max_single_stock_weight,
        max_sector_weight=c.max_sector_weight,
        min_assets=target_min_assets,
        min_sectors=target_min_sectors,
        min_active_weight=min(float(c.min_active_weight), (0.90 if unlevered else max_leverage * 0.85) / max(len(required), 1)),
        is_stock_map=c.is_stock_map,
        sector_map=c.sector_map,
    )

    w1 = _solve_cvxpy_utility_with_constraints(
        mu, cov, rf, gamma, tickers, eff_c,
        unlevered=unlevered, allow_cash=allow_cash, allow_short=allow_short, max_leverage=max_leverage,
        required_indices=required,
    )
    if w1 is not None:
        return w1, notes

    notes.append("无法同时满足全部行业/标的数约束，已保留阶段一可行解。")
    return w0, notes


def evaluate_constraint_audit(
    w: np.ndarray,
    tickers: list[str],
    c: PortfolioConstraints,
) -> dict[str, Any]:
    """Compute transparent post-optimization constraint verification & sector exposure breakdown."""
    eps = max(0.005, float(c.min_active_weight) * 0.9)
    groups = _sector_groups(tickers, c.sector_map)

    active_assets = [tickers[i] for i in range(len(tickers)) if abs(w[i]) >= eps]
    sector_exposures: list[dict[str, Any]] = []
    active_sectors = 0
    max_sec_actual = 0.0
    max_sec_name = ""

    for sec, idxs in groups.items():
        sec_w = float(sum(abs(w[i]) for i in idxs))
        if sec_w >= eps:
            active_sectors += 1
        if sec_w > max_sec_actual:
            max_sec_actual = sec_w
            max_sec_name = sec
        sector_exposures.append(
            {
                "sector": sec,
                "weight": round(sec_w, 5),
                "asset_count": sum(1 for i in idxs if abs(w[i]) >= eps),
                "tickers": [tickers[i] for i in idxs if abs(w[i]) >= eps],
            }
        )
    sector_exposures.sort(key=lambda x: x["weight"], reverse=True)

    stock_weights = [
        abs(float(w[i])) for i, sym in enumerate(tickers) if (c.is_stock_map or {}).get(sym, False)
    ]
    max_stock_actual = max(stock_weights) if stock_weights else 0.0

    return {
        "active_asset_count": len(active_assets),
        "active_sector_count": active_sectors,
        "max_single_stock_actual": round(max_stock_actual, 5),
        "max_sector_actual": round(max_sec_actual, 5),
        "max_sector_name": max_sec_name,
        "checks": {
            "single_stock_ok": (
                c.max_single_stock_weight is None
                or max_stock_actual <= float(c.max_single_stock_weight) + 1e-3
            ),
            "sector_cap_ok": (
                c.max_sector_weight is None
                or max_sec_actual <= float(c.max_sector_weight) + 1e-3
            ),
            "min_assets_ok": len(active_assets) >= min(int(c.min_assets), len(tickers)),
            "min_sectors_ok": active_sectors >= min(int(c.min_sectors), len(groups)),
        },
        "sector_exposures": sector_exposures,
    }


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
    max_single_stock_weight: float | None = None,
    max_sector_weight: float | None = None,
    min_assets: int = 0,
    min_sectors: int = 0,
    min_active_weight: float = 0.02,
    is_stock_map: dict[str, bool] | None = None,
    sector_map: dict[str, str] | None = None,
) -> dict[str, Any]:
    """
    Solve the primary selected solver AND benchmark portfolios side by side,
    applying institutional constraints (single-stock cap, sector cap, min assets, min sectors),
    plus efficient frontier curve & Kelly iso-growth parabola for visualization.
    """
    tickers = list(mu_series.index)
    mu = mu_series.loc[tickers].values.astype(float)
    cov = cov_df.loc[tickers, tickers].values.astype(float)

    constraints_cfg = PortfolioConstraints(
        max_weight=max_weight,
        max_single_stock_weight=max_single_stock_weight,
        max_sector_weight=max_sector_weight,
        min_assets=min_assets,
        min_sectors=min_sectors,
        min_active_weight=min_active_weight,
        is_stock_map=is_stock_map,
        sector_map=sector_map,
    )

    # Apply full constraints to Unlevered, Half-Kelly, and Full-Kelly solvers
    w_unlev_half, notes_unlev = _enforce_cardinality_and_sector_constraints(
        mu, cov, rf, gamma=unlevered_gamma, tickers=tickers, c=constraints_cfg,
        unlevered=True, allow_cash=allow_cash,
    )
    w_half_kelly, notes_hk = _enforce_cardinality_and_sector_constraints(
        mu, cov, rf, gamma=2.0, tickers=tickers, c=constraints_cfg,
        unlevered=False, allow_short=allow_short, max_leverage=max_leverage,
    )
    w_full_kelly, notes_fk = _enforce_cardinality_and_sector_constraints(
        mu, cov, rf, gamma=1.0, tickers=tickers, c=constraints_cfg,
        unlevered=False, allow_short=allow_short, max_leverage=max(max_leverage, 3.0),
    )
    w_max_sharpe = solve_max_sharpe_pypfopt(mu_series, cov_df, rf, max_weight=max_weight)
    w_rp = solve_risk_parity_erc(cov, max_weight=max(max_weight, 0.5))
    w_hrp = solve_hrp_pypfopt(returns_df[tickers]) if returns_df is not None else w_rp

    solver_map = {
        "unlevered": ("无杠杆最优 (默认)", w_unlev_half, 1.0 / unlevered_gamma, notes_unlev),
        "half_kelly": ("半凯利 (Half-Kelly)", w_half_kelly, 0.5, notes_hk),
        "full_kelly": ("满凯利 (Full-Kelly)", w_full_kelly, 1.0, notes_fk),
        "max_sharpe": ("最大夏普切点 (Tangency)", w_max_sharpe, None, []),
        "risk_parity": ("风险平价 (ERC)", w_rp, None, []),
        "hrp": ("层级风险平价 (HRP)", w_hrp, None, []),
    }

    label, primary_w, primary_kf, constraint_notes = solver_map.get(solver_mode, solver_map["unlevered"])
    primary_stats = _portfolio_metrics(primary_w, mu, cov, rf, kelly_fraction=primary_kf)
    constraint_audit = evaluate_constraint_audit(primary_w, tickers, constraints_cfg)
    constraint_audit["notes"] = constraint_notes

    # Asset allocation table for selected solver
    rc_vec = primary_stats.pop("risk_contributions")
    allocations = []
    for i, sym in enumerate(tickers):
        allocations.append(
            {
                "ticker": sym,
                "is_stock": bool((is_stock_map or {}).get(sym, False)),
                "sector": (sector_map or {}).get(sym, "Other"),
                "weight": round(float(primary_w[i]), 5),
                "mu": round(float(mu[i]), 5),
                "vol": round(float(np.sqrt(max(cov[i, i], 1e-12))), 5),
                "risk_contribution": round(float(rc_vec[i]), 5),
            }
        )

    # Comparison summary across all solvers
    comparison = []
    for key, (lbl, w_vec, kf, _) in solver_map.items():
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
            "max_single_stock_weight": max_single_stock_weight,
            "max_sector_weight": max_sector_weight,
            "min_assets": min_assets,
            "min_sectors": min_sectors,
            "min_active_weight": min_active_weight,
            "allow_cash": allow_cash,
            "allow_short": allow_short,
            "max_leverage": max_leverage,
        },
        "summary": primary_stats,
        "constraint_audit": constraint_audit,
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
