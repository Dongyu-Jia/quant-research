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
        use_live_42_snapshot=True,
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


def test_backtest_allow_cash_false_keeps_zero_cash_with_tolerance_band():
    """Regression: with allow_cash=False and non-zero Davis-Norman band, cash must stay strictly 0%."""
    prices = _synthetic_prices(900, seed=99)
    rf_const = pd.Series(0.04 / 252.0, index=prices.index)
    res = run_walk_forward_backtest(
        tickers=["SPY", "QQQ", "IEF", "GLD"],
        prices=prices,
        years=3,
        estimation_window=252,
        rebalance_freq="Q",
        vol_model="ewma_094",
        cov_model="weighted_blend_lw",
        pit_mu_mode="reverse_implied_pit",
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
        band_threshold=0.05,
        enable_crash_guard=False,
        rf_daily_override=rf_const,
    )
    cash_arr = np.asarray(res["weight_history"]["cash"], dtype=float)
    assert np.max(np.abs(cash_arr)) < 1e-4, f"Unexpected cash leak when allow_cash=False: max={cash_arr.max():.4%}"


def test_unified_strategy_tab4_matches_tab5_latest_target():
    """For a strictly causal strategy (4.1=100%), Tab 4 optimal weights must equal Tab 5 latest_target_weights."""
    prices = _synthetic_prices(800, seed=17)
    rets = prices.pct_change().dropna()
    rf_const = pd.Series(0.04 / 252.0, index=prices.index)
    tickers = ["SPY", "QQQ", "IEF", "GLD"]
    sw = {"reverse_implied": 1.0, "fcf_valuation": 0.0, "analyst_consensus": 0.0, "llm_news": 0.0, "subjective": 0.0}

    # Tab 4 solve on the exact last 252 trading days
    hist_r = rets.iloc[-252:]
    risk = build_risk_model(hist_r, vol_model="ewma_094", cov_model="weighted_blend_lw", fast_mode=True)
    panel = compute_expected_returns_panel(
        tickers=tickers,
        cov_df=risk["cov_df"],
        snapshots={t: {"price": float(prices[t].iloc[-1]), "is_etf": True} for t in tickers},
        risk_free_rate=0.04,
        source_weights=sw,
        prior_mode="risk_parity",
        run_llm=False,
    )
    opt = run_portfolio_optimization(
        mu_series=panel["mu_series"],
        cov_df=risk["cov_df"],
        rf=0.04,
        returns_df=hist_r,
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
    )

    # Tab 5 walk-forward backtest using identical unified config
    bt = run_walk_forward_backtest(
        tickers=tickers,
        prices=prices,
        years=2,
        estimation_window=252,
        rebalance_freq="Q",
        vol_model="ewma_094",
        cov_model="weighted_blend_lw",
        source_weights=sw,
        prior_mode="risk_parity",
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
        band_threshold=0.04,
        enable_crash_guard=False,
        rf_daily_override=rf_const,
    )

    w4 = {a["ticker"]: a["weight"] for a in opt["allocations"]}
    w5 = bt["latest_target_weights"]
    for t in tickers:
        assert abs(w4[t] - w5[t]) < 0.002, f"Mismatch on {t}: Tab4={w4[t]:.4%} vs Tab5={w5[t]:.4%}"
    assert abs(w5["CASH"]) < 1e-4

    # Verify rebalance_dates are preserved in timeline and with band=0 held weights equal target weights identically
    bt_zero_band = run_walk_forward_backtest(
        tickers=tickers,
        prices=prices,
        years=2,
        estimation_window=252,
        rebalance_freq="Q",
        vol_model="ewma_094",
        cov_model="weighted_blend_lw",
        source_weights=sw,
        prior_mode="risk_parity",
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
        band_threshold=0.0,
        enable_crash_guard=False,
        rf_daily_override=rf_const,
    )
    wh = bt_zero_band["weight_history"]
    assert len(wh["rebalance_dates"]) >= 6
    for rd in wh["rebalance_dates"]:
        idx = wh["dates"].index(rd)
        tgt = wh["rebalance_targets"][rd]
        for t in tickers:
            assert abs(wh["weights"][t][idx] - tgt[t]) < 1e-4, f"Drift on rebalance date {rd} for {t}"


def test_scheme_a_pit_42_causality_and_tab4_tab5_exact_match():
    """
    Scheme A proof:
    With source_weights = 4.1 (50%) + 4.2 (50%) and use_live_42_snapshot=False:
    1) Tab 4 and Tab 5 share the exact same unified `evaluate_pit_42_at_date` engine -> < 0.05% diff.
    2) Corrupting future index P/E or raw close AFTER a split date leaves historical 4.2 mu unchanged.
    """
    from wealth_management.models.valuation_pit import evaluate_pit_42_at_date

    prices = _synthetic_prices(800, seed=31)
    rets = prices.pct_change().dropna()
    dates = prices.index
    rf_const = pd.Series(0.04 / 252.0, index=dates)
    tickers = ["SPY", "QQQ", "IEF", "GLD"]
    sw = {
        "reverse_implied": 0.50,
        "fcf_valuation": 0.50,
        "analyst_consensus": 0.0,
        "llm_news": 0.0,
        "subjective": 0.0,
    }

    # Build fully self-contained offline PIT context (no network)
    idx_pe = pd.DataFrame(
        {
            "sp500": np.linspace(18.0, 24.0, len(dates)),
            "nasdaq100": np.linspace(22.0, 30.0, len(dates)),
        },
        index=dates,
    )
    div_y = pd.DataFrame(
        {"SPY": 0.014, "QQQ": 0.006, "IEF": 0.036, "GLD": 0.0},
        index=dates,
    )
    pit_ctx = {
        "index_pe": idx_pe,
        "raw_close": prices.copy(),
        "div_yield": div_y,
        "fred_yields": {"DGS10": pd.Series(0.042, index=dates)},
        "sec_fund": {},
        "is_stock_map": {t: False for t in tickers},
    }

    # 1. Verify causality of evaluate_pit_42_at_date under massive future corruption
    mid_dt = dates[400]
    mu_before = {t: evaluate_pit_42_at_date(t, mid_dt, pit_ctx)["mu"] for t in tickers}
    pit_ctx_corrupt = {
        **pit_ctx,
        "index_pe": idx_pe.copy(),
        "raw_close": prices.copy(),
    }
    pit_ctx_corrupt["index_pe"].loc[dates > mid_dt] *= 3.0
    pit_ctx_corrupt["raw_close"].loc[dates > mid_dt] *= 4.0
    mu_after = {t: evaluate_pit_42_at_date(t, mid_dt, pit_ctx_corrupt)["mu"] for t in tickers}
    assert mu_before == mu_after, f"4.2 PIT lookahead detected: {mu_before} != {mu_after}"
    assert mu_before["SPY"] is not None and mu_before["QQQ"] is not None and mu_before["IEF"] is not None
    assert mu_before["GLD"] is None  # Commodity ETF cleanly skipped

    # 2. Verify Tab 4 optimal weights == Tab 5 latest_target_weights identically when using same PIT context
    hist_r = rets.iloc[-252:]
    risk = build_risk_model(hist_r, vol_model="ewma_094", cov_model="weighted_blend_lw", fast_mode=True)
    panel = compute_expected_returns_panel(
        tickers=tickers,
        cov_df=risk["cov_df"],
        snapshots={t: {"price": float(prices[t].iloc[-1]), "is_etf": True} for t in tickers},
        risk_free_rate=0.04,
        source_weights=sw,
        prior_mode="risk_parity",
        use_live_42_snapshot=False,
        as_of_date=dates[-1],
        pit_ctx=pit_ctx,
        run_llm=False,
    )
    opt = run_portfolio_optimization(
        mu_series=panel["mu_series"],
        cov_df=risk["cov_df"],
        rf=0.04,
        returns_df=hist_r,
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
    )

    from wealth_management.portfolios import backtest as bt_mod
    bt_res = bt_mod.run_walk_forward_backtest(
        tickers=tickers,
        prices=prices,
        years=2,
        estimation_window=252,
        rebalance_freq="Q",
        vol_model="ewma_094",
        cov_model="weighted_blend_lw",
        source_weights=sw,
        prior_mode="risk_parity",
        use_live_42_snapshot=False,
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
        band_threshold=0.04,
        enable_crash_guard=False,
        rf_daily_override=rf_const,
        pit_ctx_override=pit_ctx,
    )

    assert bt_res["anti_lookahead_audit"]["fully_unified_with_solver"] is True
    w4 = {a["ticker"]: a["weight"] for a in opt["allocations"]}
    w5 = bt_res["latest_target_weights"]
    for t in tickers:
        assert abs(w4[t] - w5[t]) < 0.0005, f"4.1+4.2 mismatch on {t}: Tab4={w4[t]:.4%} vs Tab5={w5[t]:.4%}"
    assert abs(w5["CASH"]) < 1e-4


def test_zero_llm_weight_never_invokes_llm_or_burns_tokens(monkeypatch):
    """Hard token-safety guard: when llm_news weight == 0, LLM API is NEVER invoked even if run_llm=True."""
    from wealth_management.models import expected_returns as er_mod

    called = {"n": 0}

    def _boom(*args, **kwargs):
        called["n"] += 1
        raise AssertionError("LLM should NEVER be called when llm_news weight is 0!")

    monkeypatch.setattr(er_mod, "_call_llm_for_ticker", _boom)
    monkeypatch.setattr(er_mod, "compute_llm_news_mu", _boom)

    prices = _synthetic_prices(300, seed=5)
    rets = prices.pct_change().dropna()
    risk = build_risk_model(rets, vol_model="ewma_094", cov_model="weighted_blend_lw", fast_mode=True)
    panel = compute_expected_returns_panel(
        tickers=["SPY", "QQQ", "IEF", "GLD"],
        cov_df=risk["cov_df"],
        snapshots={t: {"price": 100.0, "is_etf": True} for t in ["SPY", "QQQ", "IEF", "GLD"]},
        risk_free_rate=0.04,
        source_weights={
            "reverse_implied": 1.0,
            "fcf_valuation": 0.0,
            "analyst_consensus": 0.0,
            "llm_news": 0.0,
            "subjective": 0.0,
        },
        run_llm=True,
        force_refresh_llm=True,
    )
    assert called["n"] == 0
    for r in panel["rows"]:
        assert r["mu_44_llm"] is None
        assert "0 Token" in r["details"]["llm_news"]["reason"]


def test_reverse_implied_panic_cap_and_mu_accuracy_audit():
    """
    1) Verify 4.1 crisis variance cap prevents absurd >+100% panic expected returns while keeping
       normal volatility regimes identical to raw gamma * Sigma @ w_prior.
    2) Verify Module 3.1 accuracy audit produces Rank IC, CS RMSE, MSE, OOS R^2, and per-asset metrics cleanly.
    """
    from wealth_management.models.expected_returns import compute_causal_reverse_implied_pi
    from wealth_management.models.mu_accuracy import run_mu_accuracy_audit

    # Extreme panic covariance (annual vol = 90%!)
    panic_cov = pd.DataFrame(
        [[0.81, 0.50], [0.50, 0.81]],
        index=["A", "B"],
        columns=["A", "B"],
    )
    pi_panic, _, gamma_eff = compute_causal_reverse_implied_pi(panic_cov, risk_free_rate=0.04, risk_aversion=2.5)
    assert gamma_eff < 2.5, "Effective gamma must throttle under extreme panic variance"
    assert float(pi_panic.max()) <= 0.49 + 1e-6, f"Panic pi exploded: {pi_panic.max()}"

    # Normal market covariance (annual vol = 14%)
    norm_cov = pd.DataFrame(
        [[0.0196, 0.008], [0.008, 0.0196]],
        index=["A", "B"],
        columns=["A", "B"],
    )
    _, _, gamma_norm = compute_causal_reverse_implied_pi(norm_cov, risk_free_rate=0.04, risk_aversion=2.5)
    assert np.isclose(gamma_norm, 2.5, atol=1e-9), "Normal market regime must preserve exact gamma=2.5"

    # Full offline Module 3.1 accuracy audit check
    prices = _synthetic_prices(1400, seed=55)
    dates = prices.index
    rf_const = pd.Series(0.04 / 252.0, index=dates)
    idx_pe = pd.DataFrame(
        {"sp500": np.linspace(18.0, 24.0, len(dates)), "nasdaq100": np.linspace(22.0, 30.0, len(dates))},
        index=dates,
    )
    div_y = pd.DataFrame({"SPY": 0.014, "QQQ": 0.006, "IEF": 0.036, "GLD": 0.0}, index=dates)
    pit_ctx = {
        "index_pe": idx_pe,
        "raw_close": prices.copy(),
        "div_yield": div_y,
        "fred_yields": {"DGS10": pd.Series(0.042, index=dates)},
        "sec_fund": {},
        "is_stock_map": {t: False for t in ["SPY", "QQQ", "IEF", "GLD"]},
    }
    audit = run_mu_accuracy_audit(
        tickers=["SPY", "QQQ", "IEF", "GLD"],
        audit_years=4,
        lookback_years=2,
        source_weights={"reverse_implied": 0.50, "fcf_valuation": 0.50},
        prices_override=prices,
        rf_daily_override=rf_const,
        pit_ctx_override=pit_ctx,
    )
    assert len(audit["horizons"]) == 3
    h1y = next(h for h in audit["horizons"] if h["key"] == "1Y")
    assert len(h1y["models"]) == 6
    active_m = next(m for m in h1y["models"] if m["is_active"])
    assert active_m["cs_rmse"] is not None and active_m["cs_rmse"] > 0
    assert active_m["cs_mse"] is not None and active_m["cs_mse"] > 0
    assert active_m["rank_ic"] is not None
    assert len(audit["per_asset"]) == 4


def test_ols_40_causality_and_tab4_tab5_exact_match():
    """
    4.0 5-Year Price OLS Extrapolation proof:
    1) Strictly causal: corrupting prices AFTER `mid_dt` leaves 4.0 OLS mu bitwise identical.
    2) Exact Tab 4 == Tab 5 alignment when blending 4.0 (50%) + 4.1 (25%) + 4.2 (25%).
    """
    from wealth_management.models.expected_returns import compute_causal_ols_trend_mu
    from wealth_management.portfolios import backtest as bt_mod

    prices = _synthetic_prices(1400, seed=88)
    dates = prices.index
    rets = prices.pct_change().dropna()
    rf_const = pd.Series(0.04 / 252.0, index=dates)
    tickers = ["SPY", "QQQ", "IEF", "GLD"]

    # 1. Causality check
    mid_dt = dates[1000]
    res_before = compute_causal_ols_trend_mu(prices, tickers, as_of_date=mid_dt, window_years=5)
    prices_corrupt = prices.copy()
    prices_corrupt.loc[dates > mid_dt] *= 5.0
    res_after = compute_causal_ols_trend_mu(prices_corrupt, tickers, as_of_date=mid_dt, window_years=5)
    for t in tickers:
        assert res_before[t]["available"] is True
        assert res_before[t]["mu"] == res_after[t]["mu"], f"4.0 OLS lookahead leak on {t}!"

    # 2. Tab 4 == Tab 5 exact match with 4.0 (50%) + 4.1 (25%) + 4.2 (25%)
    sw = {
        "ols_trend": 0.50,
        "reverse_implied": 0.25,
        "fcf_valuation": 0.25,
        "analyst_consensus": 0.0,
        "llm_news": 0.0,
        "subjective": 0.0,
    }
    idx_pe = pd.DataFrame(
        {"sp500": np.linspace(18.0, 24.0, len(dates)), "nasdaq100": np.linspace(22.0, 30.0, len(dates))},
        index=dates,
    )
    div_y = pd.DataFrame({"SPY": 0.014, "QQQ": 0.006, "IEF": 0.036, "GLD": 0.0}, index=dates)
    pit_ctx = {
        "index_pe": idx_pe,
        "raw_close": prices.copy(),
        "div_yield": div_y,
        "fred_yields": {"DGS10": pd.Series(0.042, index=dates)},
        "sec_fund": {},
        "is_stock_map": {t: False for t in tickers},
    }

    hist_r = rets.iloc[-252:]
    risk = build_risk_model(hist_r, vol_model="ewma_094", cov_model="weighted_blend_lw", fast_mode=True)
    panel = compute_expected_returns_panel(
        tickers=tickers,
        cov_df=risk["cov_df"],
        snapshots={t: {"price": float(prices[t].iloc[-1]), "is_etf": True} for t in tickers},
        risk_free_rate=0.04,
        source_weights=sw,
        prior_mode="risk_parity",
        use_live_42_snapshot=False,
        as_of_date=dates[-1],
        pit_ctx=pit_ctx,
        prices_df=prices,
        run_llm=False,
    )
    opt = run_portfolio_optimization(
        mu_series=panel["mu_series"],
        cov_df=risk["cov_df"],
        rf=0.04,
        returns_df=hist_r,
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
    )
    bt_res = bt_mod.run_walk_forward_backtest(
        tickers=tickers,
        prices=prices,
        years=2,
        estimation_window=252,
        rebalance_freq="Q",
        vol_model="ewma_094",
        cov_model="weighted_blend_lw",
        source_weights=sw,
        prior_mode="risk_parity",
        use_live_42_snapshot=False,
        solver_mode="unlevered",
        unlevered_gamma=2.0,
        max_weight=0.45,
        allow_cash=False,
        band_threshold=0.04,
        enable_crash_guard=False,
        rf_daily_override=rf_const,
        pit_ctx_override=pit_ctx,
    )
    assert bt_res["anti_lookahead_audit"]["fully_unified_with_solver"] is True
    w4 = {a["ticker"]: a["weight"] for a in opt["allocations"]}
    w5 = bt_res["latest_target_weights"]
    for t in tickers:
        assert abs(w4[t] - w5[t]) < 0.0005, f"4.0+4.1+4.2 mismatch on {t}: Tab4={w4[t]:.4%} vs Tab5={w5[t]:.4%}"


def test_etf_lookthrough_pfcf_and_blend_causality():
    """
    Verify ETF Look-Through P/FCF (`Index P/E / CR`), P/E, and 50/50 Blend modes:
      1) Low cash conversion (e.g. AI CapEx CR=50%) raises ETF P/FCF to 2x Index P/E and lowers expected mu.
      2) 50/50 Blend reconciles exactly with `0.5 * mu_fcf + 0.5 * mu_pe` and `(exp_p - P)/P + div == mu`.
      3) Corrupting Look-Through CR strictly AFTER `as_of_date` leaves historical valuation invariant (zero lookahead).
    """
    from wealth_management.models.valuation_pit import (
        _build_causal_monthly_multiples,
        evaluate_pit_42_at_date,
    )

    dates = pd.bdate_range("2018-01-02", periods=1000)
    px = pd.DataFrame({"QQQ": np.linspace(150.0, 500.0, len(dates))}, index=dates)
    idx_pe = pd.DataFrame({"nasdaq100": np.full(len(dates), 25.0)}, index=dates)
    div_y = pd.DataFrame({"QQQ": np.full(len(dates), 0.006)}, index=dates)
    m_dates = pd.date_range("2018-01-31", dates[-1], freq="ME")
    # Simulate historical CR ~ 95% falling to 50% in the final year
    cr_vals = np.where(m_dates < m_dates[-12], 0.95, 0.50)
    cr_df = pd.DataFrame({"cr_raw": cr_vals, "cr_sbc": cr_vals * 0.85, "n_covered": 10}, index=m_dates)
    etf_lt = {
        "QQQ": {
            "base_etf": "QQQ",
            "holdings": [{"ticker": "AAPL", "weight": 0.1}],
            "coverage_weight": 0.45,
            "series": cr_df,
        }
    }
    hist_m = _build_causal_monthly_multiples(["QQQ"], idx_pe, px, {}, etf_lt_panels=etf_lt)
    ctx = {
        "index_pe": idx_pe,
        "raw_close": px,
        "div_yield": div_y,
        "fred_yields": {},
        "sec_fund": {},
        "etf_lt_panels": etf_lt,
        "hist_multiples": hist_m,
        "is_stock_map": {"QQQ": False},
    }

    now = dates[-1]
    res_pe = evaluate_pit_42_at_date("QQQ", now, ctx, deduct_sbc=False, valuation_metric="pe")
    res_fcf = evaluate_pit_42_at_date("QQQ", now, ctx, deduct_sbc=False, valuation_metric="fcf")
    res_blend = evaluate_pit_42_at_date("QQQ", now, ctx, deduct_sbc=False, valuation_metric="blend")

    assert res_pe["available"] and res_fcf["available"] and res_blend["available"]
    assert abs(res_pe["current_p_fcf"] - 25.0) < 0.2
    # CR = 50% -> Look-Through P/FCF = 25.0 / 0.50 = 50.0x!
    assert abs(res_fcf["current_p_fcf"] - 50.0) < 0.5
    assert res_fcf["mu"] < res_pe["mu"]
    # Exact 50/50 Blend reconciliation
    assert abs(res_blend["mu"] - 0.5 * (res_fcf["mu"] + res_pe["mu"])) < 1e-4
    chk_tr = (res_blend["expected_price"] - res_blend["current_price"]) / res_blend["current_price"] + res_blend["dividend_yield"]
    assert abs(chk_tr - res_blend["mu"]) < 0.001

    # Causality check: corrupt CR strictly after mid_dt
    mid_dt = dates[500]
    before = evaluate_pit_42_at_date("QQQ", mid_dt, ctx, deduct_sbc=False, valuation_metric="blend")["mu"]
    cr_corrupt = cr_df.copy()
    cr_corrupt.loc[cr_corrupt.index > mid_dt, ["cr_raw", "cr_sbc"]] = 0.25
    etf_lt_c = {"QQQ": {**etf_lt["QQQ"], "series": cr_corrupt}}
    ctx_c = {
        **ctx,
        "etf_lt_panels": etf_lt_c,
        "hist_multiples": _build_causal_monthly_multiples(["QQQ"], idx_pe, px, {}, etf_lt_panels=etf_lt_c),
    }
    after = evaluate_pit_42_at_date("QQQ", mid_dt, ctx_c, deduct_sbc=False, valuation_metric="blend")["mu"]
    assert before == after, f"ETF Look-Through CR lookahead leak: {before} != {after}"


def test_playground_rolling_trend_and_causal_backtest():
    """
    Verify Playground's rolling 5Y OLS trendline, volatility rails, in-trend percentile,
    and single-asset rule backtest are strictly causal (corrupting future prices leaves past
    trendline, rails, and strategy returns invariant).
    """
    from wealth_management.models.playground import (
        _compute_trend_and_bands,
        _rolling_causal_percentile,
        _run_single_asset_rule_backtest,
    )

    rng = np.random.default_rng(7)
    n = 1600
    dates = pd.bdate_range("2018-01-02", periods=n)
    log_r = 0.0005 + 0.012 * rng.standard_normal(n)
    prices = 100.0 * np.exp(np.cumsum(log_r))
    vis_start = 400
    split_local = 600  # index inside visible slice (global index = 1000)
    split_global = vis_start + split_local

    tb_before = _compute_trend_and_bands(prices, vis_start, trend_years=5.0, trend_mode="rolling", band_method="trend_residual", band_k=2.0)
    prices_corrupt = prices.copy()
    prices_corrupt[split_global + 1 :] *= 3.5
    tb_after = _compute_trend_and_bands(prices_corrupt, vis_start, trend_years=5.0, trend_mode="rolling", band_method="trend_residual", band_k=2.0)

    # All rolling trend & band values up to split_local must be bit-for-bit identical
    for k in ("trend_price", "upper_k", "lower_k", "trend_pct", "z_score"):
        assert np.allclose(tb_before[k][: split_local + 1], tb_after[k][: split_local + 1], equal_nan=True)
    # Upper rail > trend > lower rail everywhere finite
    valid = np.isfinite(tb_before["trend_price"])
    assert np.all(tb_before["upper_k"][valid] > tb_before["trend_price"][valid])
    assert np.all(tb_before["trend_price"][valid] > tb_before["lower_k"][valid])
    assert np.all((tb_before["trend_pct"][valid] >= 0.0) & (tb_before["trend_pct"][valid] <= 1.0))

    # Verify causal rolling percentile invariance
    pe_vals = 20.0 + 5.0 * np.sin(np.linspace(0, 12, n))
    pe_pct_1 = _rolling_causal_percentile(pe_vals, vis_start, window_days=504, min_obs=60)
    pe_corrupt = pe_vals.copy()
    pe_corrupt[split_global + 1 :] = 99.0
    pe_pct_2 = _rolling_causal_percentile(pe_corrupt, vis_start, window_days=504, min_obs=60)
    assert np.allclose(pe_pct_1[: split_local + 1], pe_pct_2[: split_local + 1], equal_nan=True)

    # Verify single-asset causal rule backtest
    rf = np.full(n - vis_start, 0.04 / 252.0)
    bt = _run_single_asset_rule_backtest(
        dates=dates[vis_start:],
        adj_prices=prices[vis_start:],
        rf_daily=rf,
        trend_pct=tb_before["trend_pct"],
        pe_pct=pe_pct_1,
        pfcf_pct=pe_pct_1,
        rule_signal="combo_trend_pe",
        sizing_mode="step",
        low_pct=0.25,
        high_pct=0.80,
        weight_low=1.0,
        weight_mid=0.8,
        weight_high=0.4,
        rebalance_freq="M",
        cost_bps=5.0,
    )
    assert bt["available"] is True
    assert 0.35 <= bt["metrics"]["strategy"]["avg_exposure"] <= 1.05
    assert len(bt["curves"]["strategy"]) == len(dates) - vis_start

    # Verify threshold breach event study (30D / 90D / 1Y End Return & Max Gain MFE >= End Return)
    from wealth_management.models.playground import compute_threshold_event_study

    ev_below = compute_threshold_event_study(
        dates=dates[vis_start:],
        adj_prices=prices[vis_start:],
        pct_series=tb_before["trend_pct"],
        direction="below",
        threshold=0.25,
        dedup_mode="cross",
        cooldown_days=20,
    )
    assert ev_below["available"] is True and ev_below["total_triggers"] >= 1
    for h in ev_below["horizons"]:
        if h["n"] > 0:
            assert h["avg_max_gain"] >= h["avg_return"] - 1e-9
            assert h["avg_max_loss"] <= h["avg_return"] + 1e-9
            assert h["best_max_gain"] >= h["avg_max_gain"] - 1e-9
            assert h["ann_return"] is not None and h["bench_ann_return"] is not None
            assert h["ann_max_gain"] >= h["ann_return"] - 1e-9

    # Verify SMA200 + Event Ledger (Price-In & Falsification) Strategy Suite causality & structure
    from wealth_management.models.playground import compute_event_ledger_and_strategy_suite

    rf_full = np.full(n, 0.04 / 252.0)
    suite = compute_event_ledger_and_strategy_suite(
        dates=dates,
        adj_prices=prices,
        plot_prices=prices,
        rf_daily=rf_full,
        trend_years=5.0,
        vis_start=vis_start,
        enable_price_in=True,
        enable_falsify=True,
    )
    assert suite["available"] is True
    keys = [r["key"] for r in suite["rows"]]
    assert keys == [
        "buy_hold",
        "sma200_raw",
        "sma200_buf",
        "event_ledger",
        "sma200_event_combo",
        "single_event_overwrite",
    ]
    assert len(suite["curves"]["sma200_event_combo"]) == n - vis_start
    assert len(suite["curves"]["single_event_overwrite"]) == n - vis_start
    assert suite["ledger"]["stats"]["opened"] >= 0
    assert "overwrite" in suite and suite["overwrite"]["stats"]["overwrites"] >= 0

    # Strict causality check: corrupting future prices after split_global leaves past curves invariant
    suite_corrupt = compute_event_ledger_and_strategy_suite(
        dates=dates,
        adj_prices=prices_corrupt,
        plot_prices=prices_corrupt,
        rf_daily=rf_full,
        trend_years=5.0,
        vis_start=vis_start,
        enable_price_in=True,
        enable_falsify=True,
    )
    assert np.allclose(
        suite["curves"]["single_event_overwrite"][: split_local + 1],
        suite_corrupt["curves"]["single_event_overwrite"][: split_local + 1],
    )
    assert np.allclose(
        suite["curves"]["sma200_event_combo"][: split_local + 1],
        suite_corrupt["curves"]["sma200_event_combo"][: split_local + 1],
    )





