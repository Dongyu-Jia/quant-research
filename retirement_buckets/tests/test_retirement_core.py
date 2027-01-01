"""Unit & integrity tests for `retirement_buckets/` (2000–2026 Two-Bucket Minimum-Capital System)."""

from __future__ import annotations

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from retirement_buckets.api.server import app
from retirement_buckets.data.historical_panel import (
    load_historical_dataset,
    make_causal_sma_shielded,
    synth_covered_call_daily,
)
from retirement_buckets.engine.simulator import (
    build_inflation_index,
    simulate_retirement_cohort,
    solve_minimum_capital,
)


def test_causal_sma_shield_strict_anti_lookahead():
    """Corrupting future prices after split leaves past SMA-shielded returns bit-for-bit identical."""
    rng = np.random.default_rng(42)
    n = 800
    dates = pd.bdate_range("2018-01-02", periods=n)
    r_base = 0.0005 + 0.015 * rng.standard_normal(n)
    r_gld = 0.0002 + 0.008 * rng.standard_normal(n)
    r_sgov = np.full(n, 0.04 / 252.0)

    df_r = pd.DataFrame({"QQQ": r_base, "GLD": r_gld, "SGOV": r_sgov}, index=dates)
    df_px = (1.0 + df_r).cumprod()

    s1 = make_causal_sma_shielded(df_r, df_px, "QQQ", ("GLD", "SGOV"), buf=0.01, cost_bps=5.0)

    split = 450
    df_r2 = df_r.copy()
    df_r2.iloc[split + 1 :, 0] = -0.05
    df_px2 = (1.0 + df_r2).cumprod()
    s2 = make_causal_sma_shielded(df_r2, df_px2, "QQQ", ("GLD", "SGOV"), buf=0.01, cost_bps=5.0)

    assert np.allclose(s1.values[: split + 1], s2.values[: split + 1], atol=1e-12)


def test_synthetic_covered_call_caps_parabolic_upside_and_cushions_flat():
    """Black-Scholes synthetic QQQI must earn premium in flat markets and lag in huge bull rallies."""
    dates = pd.bdate_range("2020-01-02", periods=120)
    # Flat market: covered call earns positive option income > 0
    flat_px = pd.Series(100.0, index=dates)
    iv = np.full(len(dates), 0.25)
    rf = np.full(len(dates), 0.04)
    r_flat = synth_covered_call_daily(flat_px, iv, rf, otm=0.015, cov_ratio=0.90, cap_spread_otm=0.07)
    assert float((1.0 + r_flat).prod() - 1.0) > 0.02

    # Parabolic +80% rally: covered call must strictly trail naked underlying
    bull_px = pd.Series(100.0 * np.linspace(1.0, 1.80, len(dates)), index=dates)
    r_bull = synth_covered_call_daily(bull_px, iv, rf, otm=0.015, cov_ratio=0.90, cap_spread_otm=0.07)
    assert float((1.0 + r_bull).prod() - 1.0) < 0.75


def test_real_dataset_inflation_max_and_binary_search_exactness():
    """Verify Max(Rent, Fed PCE) dominates both components and binary search satisfies hard constraints."""
    ds = load_historical_dataset()
    m_ret = ds["monthly_returns"]
    meta = ds["meta"]

    # Max inflation strictly >= Rent and >= Fed PCE
    inf_max = build_inflation_index(m_ret, "max_rent_pce")
    inf_rent = build_inflation_index(m_ret, "rent_only")
    inf_pce = build_inflation_index(m_ret, "pce_only")
    assert inf_max[-1] >= inf_rent[-1] - 1e-6
    assert inf_max[-1] >= inf_pce[-1] - 1e-6

    # Proxy calibration check: QLD & QQQI must have high correlation and small error
    aud = {row["asset"]: row for row in meta["proxy_audit"]}
    assert aud["QLD"]["corr"] > 0.99 and abs(aud["QLD"]["cagr_diff"]) < 0.01
    assert aud["QQQI"]["corr"] > 0.97 and abs(aud["QQQI"]["cagr_diff"]) < 0.01
    assert aud["MLPX"]["corr"] > 0.90 and abs(aud["MLPX"]["cagr_diff"]) < 0.01

    # Binary search minimum capital solution must pass every cohort 2000..2017 with >= 1.0x real principal
    sol = solve_minimum_capital(
        m_ret,
        inf_max,
        b1_weights={"QQQ": 0.55, "BRK-B": 0.45},
        b2_weights={"MLPX": 0.35, "GLD": 0.30, "XLE": 0.20, "BDC_TOP": 0.15},
        b1_init_share=0.40,
        disaster_cut=0.60,
        mode="two_bucket",
        min_real_principal=1.00,
        min_path_floor=0.0,
        min_div_coverage=0.0,
        cohort_scope="all_2000_2017",
    )
    assert sol["feasible"] is True
    assert 8.0 <= sol["min_multiple"] <= 22.0
    # Honest disaster rule must keep realized spending >= 85% (never stuck in 20y austerity!)
    assert sol["cohort_2000"]["avg_spend_pct"] >= 0.85
    for c in sol["cohorts"]:
        if c["in_constraint_scope"]:
            assert c["survived"] is True
            assert c["final_real_ratio"] >= 1.00 - 1e-4

    # Slightly below solved minimum should fail at least one cohort
    r_below = [
        simulate_retirement_cohort(
            m_ret,
            inf_max,
            int(np.searchsorted(m_ret.index, pd.Timestamp(f"{yr}-01-31"))),
            sol["min_multiple"] - 0.5,
            {"QQQ": 0.55, "BRK-B": 0.45},
            {"MLPX": 0.35, "GLD": 0.30, "XLE": 0.20, "BDC_TOP": 0.15},
            b1_init_share=0.40,
            disaster_cut=0.60,
            mode="two_bucket",
        )
        for yr in range(2000, 2018)
    ]
    assert any((not r["survived"]) or (r["final_real_ratio"] < 1.00) for r in r_below)


def test_retirement_api_endpoints():
    """Verify FastAPI /health, /analyze, and /custom endpoints work cleanly end-to-end."""
    client = TestClient(app)
    r_h = client.get("/api/health")
    assert r_h.status_code == 200 and r_h.json()["status"] == "ok"

    r_a = client.post(
        "/api/analyze",
        json={
            "income_basis": "household",
            "income_multiplier": 2.5,
            "inflation_mode": "max_rent_pce",
            "disaster_cut": 0.60,
            "min_real_principal": 1.00,
            "cohort_scope": "all_2000_2017",
        },
    )
    assert r_a.status_code == 200
    body = r_a.json()
    assert len(body["schemes"]) >= 9
    assert body["expense"]["annual_expense_usd"] > 180_000

    r_c = client.post(
        "/api/custom",
        json={
            "income_basis": "household",
            "income_multiplier": 2.5,
            "mode": "two_bucket",
            "min_path_floor": 0.0,
            "min_div_coverage": 0.0,
            "b1_init_share": 0.70,
            "b1_weights": {"QQQ": 50, "BRK-B": 50},
            "b2_weights": {"GLD": 40, "SGOV": 40, "XLE": 20},
        },
    )
    assert r_c.status_code == 200
    assert r_c.json()["scheme"]["feasible"] is True

    # Verify Surplus Pure-CAGR endpoint keeps living expenses fixed and strictly boosts ending wealth
    sc = r_c.json()["scheme"]
    base_cap = sc["min_capital_usd"]
    actual_cap = round(base_cap * 1.5, 0)
    r_s = client.post(
        "/api/surplus",
        json={
            "income_basis": "household",
            "income_multiplier": 2.5,
            "base_min_multiple": sc["min_multiple"],
            "base_mode": sc["mode"],
            "base_b1_init_share": sc["b1_init_share"],
            "base_refill_target_yrs": sc["refill_target_yrs"],
            "base_b1_weights": sc["b1_weights"],
            "base_b2_weights": sc["b2_weights"],
            "actual_capital_usd": actual_cap,
            "surplus_max_single": 0.35,
        },
    )
    assert r_s.status_code == 200
    sb = r_s.json()["surplus"]
    assert abs(sb["surplus_usd"] - (actual_cap - base_cap)) < 10.0
    assert abs(sum(sb["surplus_weights"].values()) - 1.0) < 0.01
    assert max(sb["surplus_weights"].values()) <= 0.351
    assert sb["blended_2000_end_real_usd"] > sb["base_2000_end_real_usd"]
    assert sb["blended_2000_real_cagr"] > sb["base_2000_real_cagr"]

    # Verify strict bucket taxonomy, default 60% real path floor on Bucket 1+2 (excl. Bucket 3), QLD + no IEF/TLT default pool
    r_opt = client.post(
        "/api/optimize",
        json={
            "income_basis": "household",
            "income_multiplier": 2.0,
            "mode": "auto",
            "min_path_floor": 0.60,
            "min_div_coverage": 0.50,
            "max_single_weight": 0.25,
            "allowed_tickers": ["QQQ", "QLD", "BRK-B", "MLPX", "GLD", "XLE", "BDC_TOP", "QQQI", "SCHD", "XLP", "SGOV"],
        },
    )
    assert r_opt.status_code == 200
    opt_body = r_opt.json()
    opt_sc = opt_body["scheme"]
    rob_sc = opt_body["robust_scheme"]
    assert opt_sc["feasible"] is True
    assert rob_sc["feasible"] is True
    assert rob_sc["worst_min_real_ratio"] >= 0.60 - 1e-4
    assert rob_sc["cohort_2000"]["avg_div_coverage_pct"] >= 0.50 - 1e-4
    assert opt_sc["cohort_2000"]["avg_div_coverage_pct"] >= 0.50 - 1e-4
    assert opt_sc["risk_profile"]["max_single_weight"] <= 0.26
    assert rob_sc["risk_profile"]["active_sector_count"] >= 4
    assert rob_sc["risk_profile"]["max_single_weight"] <= 0.26
    assert rob_sc["risk_profile"]["ann_real_vol"] > 0.03
    assert "MO" not in opt_sc["b1_weights"] and "MO" not in opt_sc["b2_weights"]
    assert "BIZD" not in opt_sc["b1_weights"] and "BIZD" not in opt_sc["b2_weights"]
    assert "IEF" not in opt_sc["b2_weights"] and "TLT" not in opt_sc["b2_weights"]
    assert "MO" not in sb["surplus_weights"] and "BIZD" not in sb["surplus_weights"]
    for forbidden_b1 in ("MO", "SCHD", "MLPX", "XLE", "BDC_TOP", "BIZD", "QQQI", "GLD", "SGOV", "IEF", "TLT", "XLP"):
        assert forbidden_b1 not in opt_sc["b1_weights"]
    # Hard 60% real floor across EVERY 2000-2017 start cohort on Bucket 1 + Bucket 2!
    assert opt_sc["worst_min_real_ratio"] >= 0.60 - 1e-4
    for c in opt_sc["cohorts"]:
        if c["in_constraint_scope"]:
            assert c["min_real_ratio"] >= 0.60 - 1e-4
            assert c["final_real_ratio"] >= 1.00 - 1e-4
    # Verify 2000-2026 annual living expense & disaster-year ledger is returned cleanly
    ledger = opt_sc["cohort_2000"]["annual_ledger"]
    assert len(ledger) >= 26
    assert ledger[0]["year"] == 2000
    assert all(
        abs((r["div_paid_real_mult"] + r["b2_sold_real_mult"] + r["b1_forced_real_mult"]) - r["real_spend_mult"]) < 0.01
        for r in ledger
    )
