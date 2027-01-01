"""Precompute exact 2000–2026 retirement schemes & surplus CAGR curves for the viral mobile app.

Uses the exact production engine (`run_global_minimax_optimizer`,
`optimize_robust_covariance_scheme`, and `optimize_surplus_cagr`) so the mobile
app renders 100% real backtested numbers instantaneously (and works even as a
pure static site when shared online, while also supporting live `/api/surplus`).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from retirement_buckets.config import RB_ROOT
from retirement_buckets.data.historical_panel import load_historical_dataset
from retirement_buckets.engine.schemes import (
    DEFAULT_CURATED_UNIVERSE,
    optimize_robust_covariance_scheme,
    optimize_surplus_cagr,
    run_global_minimax_optimizer,
)

DISASTER_CUTS = [0.00, 0.60, 1.00]
BASE_REF_EXPENSE = 100_000.0  # Scale-invariant reference ($100k/yr)


def _compact_scheme(sc: dict[str, Any]) -> dict[str, Any]:
    c2000 = sc.get("cohort_2000") or {}
    s = c2000.get("series") or {}
    dates = s.get("dates", [])
    tot = s.get("total_real_mult", [])
    dflags = s.get("disaster_flag", [])
    # Sample yearly (every 12 months + final point) for lightweight crisp mobile sparkline
    idxs = list(range(0, len(dates), 12))
    if dates and (not idxs or idxs[-1] != len(dates) - 1):
        idxs.append(len(dates) - 1)

    spark_dates = [dates[i][:4] for i in idxs]
    spark_tot = [round(float(tot[i]), 3) for i in idxs]
    spark_disaster = [bool(dflags[i]) for i in idxs]

    # Combine effective initial weights across Bucket 1 + Bucket 2
    sh1 = float(sc.get("b1_init_share", 0.5))
    b1_w = sc.get("b1_weights") or {}
    b2_w = sc.get("b2_weights") or {}
    eff: dict[str, float] = {}
    for k, v in b1_w.items():
        eff[k] = eff.get(k, 0.0) + sh1 * float(v)
    for k, v in b2_w.items():
        eff[k] = eff.get(k, 0.0) + (1.0 - sh1) * float(v)
    eff_clean = {k: round(v, 4) for k, v in sorted(eff.items(), key=lambda x: -x[1]) if v >= 0.005}

    # Compact 27-year annual payout ledger (2000–2026) in multiples of initial annual expense E0
    ledger = c2000.get("annual_ledger") or []
    disaster_years = [int(r["year"]) for r in ledger if int(r.get("disaster_months", 0)) >= 3]
    ledger_compact = [
        {
            "y": int(r["year"]),
            "dm": int(r.get("disaster_months", 0)),
            "st": str(r.get("status", "正常")),
            "sp": round(float(r.get("spend_pct", 1.0)), 3),
            "rm": round(float(r.get("real_spend_mult", 0.0)), 3),
            "nm": round(float(r.get("nom_spend_mult", 0.0)), 3),
            "dv": round(float(r.get("div_paid_real_mult", 0.0)), 3),
            "b2": round(float(r.get("b2_sold_real_mult", 0.0)), 3),
            "b1": round(float(r.get("b1_forced_real_mult", 0.0)), 3),
            "inf": round(float(r.get("inf_cum", 1.0)), 3),
            "end": round(float(r.get("end_tot_real_mult", 0.0)), 3),
        }
        for r in ledger
    ]

    cohorts = sc.get("cohorts") or []
    in_scope = [c for c in cohorts if c.get("in_constraint_scope", True)]
    div_vals = [float(c.get("avg_div_coverage_pct", 0.0)) for c in in_scope if c.get("avg_div_coverage_pct") is not None]
    min_div_cov = min(div_vals) if div_vals else float(c2000.get("avg_div_coverage_pct", 0.0))

    return {
        "id": sc.get("id"),
        "name": sc.get("name"),
        "short_name": sc.get("short_name"),
        "mode": sc.get("mode"),
        "b1_init_share": round(sh1, 4),
        "refill_target_yrs": float(sc.get("refill_target_yrs", 5.0)),
        "b1_weights": {k: round(float(v), 4) for k, v in b1_w.items()},
        "b2_weights": {k: round(float(v), 4) for k, v in b2_w.items()},
        "effective_weights": eff_clean,
        "min_multiple": round(float(sc["min_multiple"]), 3),
        "rigid_multiple": round(float(sc["rigid_multiple"]), 3) if sc.get("rigid_multiple") else None,
        "swr_pct": round(float(sc.get("swr", 0.0)), 4),
        "min_div_coverage_ratio": round(float(min_div_cov), 4),
        "cohort_2000_div_coverage": round(float(c2000.get("avg_div_coverage_pct", min_div_cov)), 4),
        "min_path_multiple": round(float(sc.get("worst_min_real_ratio") or c2000.get("min_real_ratio") or 0.6), 4),
        "worst_cohort": int(sc.get("binding_start_year") or 2000),
        "cohort_2000_end_ratio": round(float(c2000.get("final_real_ratio") or 1.0), 3),
        "cohort_2000_max_real_dd": round(float(c2000.get("max_real_dd") or 0.0), 4),
        "disaster_pct_2000": round(float(c2000.get("disaster_pct") or 0.0), 4),
        "portfolio_profile": sc.get("risk_profile") or {},
        "disaster_years": disaster_years,
        "annual_ledger": ledger_compact,
        "spark": {
            "years": spark_dates,
            "real_mult": spark_tot,
            "disaster": spark_disaster,
        },
    }


def _compute_surplus_curve(m_ret, sc_raw: dict[str, Any], cut: float) -> dict[str, Any]:
    mm = float(sc_raw["min_multiple"])
    base_cap = mm * BASE_REF_EXPENSE
    # First get exact surplus portfolio weights & 2000–2026 pure surplus metrics
    sample = optimize_surplus_cagr(
        m_ret=m_ret,
        annual_expense_usd=BASE_REF_EXPENSE,
        base_min_multiple=mm,
        base_b1_weights=sc_raw["b1_weights"],
        base_b2_weights=sc_raw["b2_weights"],
        base_b1_init_share=float(sc_raw["b1_init_share"]),
        base_mode=sc_raw["mode"],
        base_refill_target_yrs=float(sc_raw.get("refill_target_yrs", 5.0)),
        actual_capital_usd=base_cap * 1.5,
        allowed_tickers=DEFAULT_CURATED_UNIVERSE,
        surplus_max_single=0.35,
        inflation_mode="max_rent_pce",
        disaster_cut=cut,
        cohort_scope="all_2000_2017",
    )
    # Also compute exact 2000 horizon years
    n_months = len((sample.get("series") or {}).get("dates", []))
    horizon_yrs = round(max(n_months / 12.0, 20.0), 2)
    base_end_mult_of_base = (
        float(sample["base_2000_end_real_usd"]) / max(base_cap, 1.0)
    )
    surplus_end_mult_of_surplus = (
        float(sample["surplus_2000_end_real_usd"]) / max(base_cap * 0.5, 1.0)
    )
    cohorts_compact = [
        {
            "y": int(c["start_year"]),
            "h": float(c["horizon_years"]),
            "b": round(float(c["base_final_real_ratio"]), 4),
            "s": round(float(c["surplus_final_real_ratio"]), 4),
        }
        for c in (sample.get("cohorts") or [])
        if c.get("in_constraint_scope", True)
    ]
    return {
        "surplus_weights": sample["surplus_weights"],
        "surplus_avg_real_cagr": round(float(sample["surplus_avg_real_cagr"]), 4),
        "surplus_2000_real_cagr": round(float(sample["surplus_2000_real_cagr"]), 4),
        "base_2000_real_cagr": round(float(sample["base_2000_real_cagr"]), 4),
        "base_2000_end_ratio": round(base_end_mult_of_base, 4),
        "surplus_2000_end_ratio": round(surplus_end_mult_of_surplus, 4),
        "horizon_years": horizon_yrs,
        "cohorts": cohorts_compact,
    }


def main() -> None:
    ds = load_historical_dataset()
    m_ret = ds["monthly_returns"]
    meta = ds["meta"]

    presets: dict[str, Any] = {
        "meta": {
            "data_start": meta.get("data_start", "2000-01"),
            "data_end": meta.get("data_end", "2026-03"),
            "inflation_mode": "max_rent_pce",
            "min_path_floor": 0.60,
            "min_div_coverage": 0.50,
            "max_single_weight": 0.25,
            "universe": DEFAULT_CURATED_UNIVERSE,
            "bdc_top_constituents": meta.get("bdc_top_constituents", []),
        },
        "by_cut": {},
    }

    for cut in DISASTER_CUTS:
        key = f"{int(round(cut * 100))}"
        print(f"Solving robust recommended plan for disaster_cut={cut:.2f} ({key}%)...")
        rob = optimize_robust_covariance_scheme(
            m_ret=m_ret,
            annual_expense_usd=BASE_REF_EXPENSE,
            inflation_mode="max_rent_pce",
            disaster_cut=cut,
            min_real_principal=1.00,
            min_path_floor=0.60,
            min_div_coverage=0.50,
            cohort_scope="all_2000_2017",
            max_single_weight=0.25,
            allowed_tickers=DEFAULT_CURATED_UNIVERSE,
        )
        rob_surp = _compute_surplus_curve(m_ret, rob, cut)
        rob_c = _compact_scheme(rob)
        presets["by_cut"][key] = {
            "disaster_cut": cut,
            "robust": {
                **rob_c,
                "surplus_model": rob_surp,
            },
        }
        print(
            f"  -> Robust: {rob_c['min_multiple']:.2f}x (div {rob_c['min_div_coverage_ratio']*100:.1f}%, ledger {len(rob_c['annual_ledger'])} yrs, surp CAGR {rob_surp['surplus_avg_real_cagr']*100:.1f}%)"
        )

    out_path = RB_ROOT / "mobile_ui" / "src" / "data" / "verifiedPresets.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(presets, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {out_path} ({out_path.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
