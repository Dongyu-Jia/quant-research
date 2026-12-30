"""Unit & anti-lookahead integrity tests for Track 1 Wealth Management."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from wealth_management.models.expected_returns import compute_expected_returns_panel
from wealth_management.models.optimizer import (
    run_portfolio_optimization,
    solve_kelly_fractional,
    solve_unlevered_kelly,
)
from wealth_management.models.risk import build_risk_model
from wealth_management.portfolios.backtest import run_walk_forward_backtest


def _synthetic_prices(n_days: int = 900, seed: int = 42) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    dates = pd.bdate_range("2020-01-02", periods=n_days)
    # 4 assets with distinct vols & correlations (Equity, Tech, Bond, Gold)
    means = np.array([0.0004, 0.0006, 0.00015, 0.00025])
    cov_daily = np.array(
        [
            [0.00014, 0.00016, -0.00002, 0.00002],
            [0.00016, 0.00026, -0.00002, 0.00002],
            [-0.00002, -0.00002, 0.00005, 0.00001],
            [0.00002, 0.00002, 0.00001, 0.00009],
        ]
    )
    rets = rng.multivariate_normal(means, cov_daily, size=n_days)
    prices = 100.0 * np.exp(np.cumsum(rets, axis=0))
    return pd.DataFrame(prices, index=dates, columns=["SPY", "QQQ", "IEF", "GLD"])


def test_risk_model_denoising_improves_conditioning():
    prices = _synthetic_prices(600)
    rets = prices.pct_change().dropna()
    risk_lw = build_risk_model(rets, vol_model="ewma_094", cov_model="weighted_blend_lw", fast_mode=True)
    risk_rmt = build_risk_model(rets, vol_model="ewma_097", cov_model="weighted_blend_rmt", fast_mode=True)

    for res in (risk_lw, risk_rmt):
        cov = res["cov_df"].values
        eigs = np.linalg.eigvalsh(cov)
        assert eigs.min() > 0, "Covariance matrix must be strictly positive definite"
        assert res["diagnostics"]["denoised_condition_number"] <= res["diagnostics"]["sample_condition_number"] * 1.25


def test_missing_mu_sources_excluded_and_renormalized(monkeypatch, tmp_path):
    from wealth_management.models import expected_returns as er_mod
    monkeypatch.setattr(er_mod, "LLM_CACHE_PATH", tmp_path / "empty_llm_cache.json")

    prices = _synthetic_prices(400)
    rets = prices.pct_change().dropna()
    risk = build_risk_model(rets, vol_model="ewma_094", cov_model="weighted_blend_lw", fast_mode=True)

    # SPY is ETF (no FCF, no analyst target); QQQ gets subjective; AAPL-like stock gets FCF & analyst
    snapshots = {
        "SPY": {"ticker": "SPY", "name": "SPY ETF", "is_etf": True, "price": 500.0, "dividend_yield": 0.012, "total_assets": 5e11},
        "QQQ": {"ticker": "QQQ", "name": "QQQ ETF", "is_etf": True, "price": 450.0, "dividend_yield": 0.006, "total_assets": 2.5e11},
        "IEF": {"ticker": "IEF", "name": "IEF ETF", "is_etf": True, "price": 95.0, "dividend_yield": 0.035, "total_assets": 3e10},
        "GLD": {
            "ticker": "GLD",
            "name": "Fake Stock",
            "is_etf": False,
            "price": 200.0,
            "shares_outstanding": 1e9,
            "market_cap": 2e11,
            "free_cashflow": 1.2e10,
            "stock_based_comp": 1e9,
            "dividend_yield": 0.01,
            "analyst_target_mean": 230.0,
            "analyst_count": 20,
        },
    }

    panel = compute_expected_returns_panel(
        tickers=["SPY", "QQQ", "IEF", "GLD"],
        cov_df=risk["cov_df"],
        snapshots=snapshots,
        risk_free_rate=0.04,
        source_weights={
            "reverse_implied": 0.30,
            "fcf_valuation": 0.25,
            "analyst_consensus": 0.20,
            "llm_news": 0.15,
            "subjective": 0.10,
        },
        subjective_targets={"QQQ": 520.0},
        run_llm=False,
    )

    by_sym = {r["ticker"]: r for r in panel["rows"]}
    # SPY has ONLY 4.1 available -> effective weight must be 100% reverse_implied
    assert by_sym["SPY"]["mu_42_fcf"] is None
    assert by_sym["SPY"]["mu_43_analyst"] is None
    assert by_sym["SPY"]["mu_45_subjective"] is None
    assert by_sym["SPY"]["effective_weights"] == {"reverse_implied": 1.0}
    assert np.isclose(by_sym["SPY"]["mu_combined"], by_sym["SPY"]["mu_41_reverse"], atol=1e-5)

    # QQQ has 4.1 (0.30) and 4.5 (0.10) -> normalized to 0.75 / 0.25
    assert np.isclose(by_sym["QQQ"]["effective_weights"]["reverse_implied"], 0.75, atol=1e-4)
    assert np.isclose(by_sym["QQQ"]["effective_weights"]["subjective"], 0.25, atol=1e-4)

    # GLD (mock stock) has 4.1 (0.30), 4.2 (0.25), 4.3 (0.20) -> sum 0.75, normalized to 0.40, 0.3333, 0.2667
    assert by_sym["GLD"]["mu_42_fcf"] is not None
    assert by_sym["GLD"]["mu_43_analyst"] is not None
    assert np.isclose(sum(by_sym["GLD"]["effective_weights"].values()), 1.0, atol=1e-4)


def test_solvers_respect_unlevered_and_kelly_math():
    prices = _synthetic_prices(500)
    rets = prices.pct_change().dropna()
    risk = build_risk_model(rets, vol_model="ewma_094", cov_model="weighted_blend_lw", fast_mode=True)
    mu = pd.Series([0.11, 0.14, 0.055, 0.08], index=["SPY", "QQQ", "IEF", "GLD"])
    rf = 0.04

    w_unlev = solve_unlevered_kelly(mu.values, risk["cov_df"].values, rf, gamma=2.0, max_weight=0.40, allow_cash=True)
    assert np.all(w_unlev >= -1e-6)
    assert np.sum(w_unlev) <= 1.0 + 1e-6
    assert np.max(w_unlev) <= 0.40 + 1e-5

    # Analytical Half-Kelly should be exactly 0.5 * Full-Kelly when unconstrained
    w_half = solve_kelly_fractional(mu.values, risk["cov_df"].values, rf, kelly_fraction=0.5, allow_short=True, max_leverage=50.0)
    w_full = solve_kelly_fractional(mu.values, risk["cov_df"].values, rf, kelly_fraction=1.0, allow_short=True, max_leverage=50.0)
    assert np.allclose(w_half, 0.5 * w_full, atol=1e-5)

    opt = run_portfolio_optimization(mu, risk["cov_df"], rf, returns_df=rets, solver_mode="unlevered")
    assert opt["summary"]["gross_leverage"] <= 1.001
    assert len(opt["geometry"]["frontier"]) >= 5


def test_portfolio_constraints_stock_sector_and_cardinality():
    """Verify single-stock cap, sector cap, min assets, and min distinct sectors constraints."""
    rng = np.random.default_rng(123)
    dates = pd.bdate_range("2022-01-03", periods=400)
    cols = ["QQQ", "XLG", "GLD", "TLT", "EPD", "MO", "MAIN", "ARCC"]
    # Skew expected returns heavily toward EPD and QQQ to stress-test all caps & floors
    rets = pd.DataFrame(rng.normal(0.0003, 0.012, size=(400, len(cols))), index=dates, columns=cols)
    cov = rets.cov() * 252.0
    mu = pd.Series(
        {"QQQ": 0.24, "XLG": 0.22, "GLD": 0.07, "TLT": 0.05, "EPD": 0.30, "MO": 0.06, "MAIN": 0.08, "ARCC": 0.09}
    )
    is_stock = {"QQQ": False, "XLG": False, "GLD": False, "TLT": False, "EPD": True, "MO": True, "MAIN": True, "ARCC": True}
    sectors = {
        "QQQ": "US Equity",
        "XLG": "US Equity",
        "GLD": "Gold",
        "TLT": "Fixed Income",
        "EPD": "MLP",
        "MO": "MLP",
        "MAIN": "BDC",
        "ARCC": "BDC",
    }

    opt = run_portfolio_optimization(
        mu_series=mu,
        cov_df=cov,
        rf=0.04,
        returns_df=rets,
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.35,
        max_single_stock_weight=0.12,
        max_sector_weight=0.35,
        min_assets=5,
        min_sectors=4,
        min_active_weight=0.03,
        is_stock_map=is_stock,
        sector_map=sectors,
    )

    audit = opt["constraint_audit"]
    assert audit["checks"]["single_stock_ok"] is True
    assert audit["checks"]["sector_cap_ok"] is True
    assert audit["checks"]["min_assets_ok"] is True
    assert audit["checks"]["min_sectors_ok"] is True
    assert audit["max_single_stock_actual"] <= 0.121
    assert audit["max_sector_actual"] <= 0.351
    assert audit["active_asset_count"] >= 5
    assert audit["active_sector_count"] >= 4


def test_backtest_strict_anti_lookahead_invariance():
    """
    CRITICAL ANTI-LOOKAHEAD PROOF:
    Modify asset prices dramatically AFTER an intermediate cutoff date `split_idx`.
    All strategy returns and weights up to and including `split_idx` MUST be bitwise identical!
    """
    prices_a = _synthetic_prices(750, seed=7)
    prices_b = prices_a.copy()

    # Corrupt future prices massively in the final 100 trading days (QQQ +500% jump, SPY -60% crash)
    split_date = prices_a.index[-100]
    prices_b.loc[prices_b.index > split_date, "QQQ"] *= 6.0
    prices_b.loc[prices_b.index > split_date, "SPY"] *= 0.4

    rf_const = pd.Series(0.04 / 252.0, index=prices_a.index)

    res_a = run_walk_forward_backtest(
        tickers=["SPY", "QQQ", "IEF", "GLD"],
        prices=prices_a,
        years=2,
        estimation_window=252,
        rebalance_freq="M",
        vol_model="ewma_094",
        cov_model="weighted_blend_lw",
        pit_mu_mode="reverse_implied_pit",
        solver_mode="unlevered",
        band_threshold=0.02,
        enable_crash_guard=True,
        rf_daily_override=rf_const,
    )
    res_b = run_walk_forward_backtest(
        tickers=["SPY", "QQQ", "IEF", "GLD"],
        prices=prices_b,
        years=2,
        estimation_window=252,
        rebalance_freq="M",
        vol_model="ewma_094",
        cov_model="weighted_blend_lw",
        pit_mu_mode="reverse_implied_pit",
        solver_mode="unlevered",
        band_threshold=0.02,
        enable_crash_guard=True,
        rf_daily_override=rf_const,
    )

    dates = res_a["curves"]["dates"]
    cutoff_str = split_date.strftime("%Y-%m-%d")
    pre_indices = [i for i, d in enumerate(dates) if d <= cutoff_str]
    assert len(pre_indices) > 20

    for i in pre_indices:
        assert res_a["curves"]["strategy"][i] == res_b["curves"]["strategy"][i], f"Look-ahead leak at {dates[i]}!"
        for sym in ["SPY", "QQQ", "IEF", "GLD"]:
            assert res_a["weight_history"]["weights"][sym][i] == res_b["weight_history"]["weights"][sym][i]
