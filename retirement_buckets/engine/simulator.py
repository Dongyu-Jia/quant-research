"""Exact Monthly Retirement Two-Bucket Simulator & Binary-Search Minimum Capital Solver.

Core design principles:
  1. Scale-invariance: simulated in multiples of Year-0 living expense `E0 = 1.0`, then scaled cleanly
     to exact Today's USD (`annual_expense_usd = median_income * multiplier_x`) so every result is
     instantly readable in real purchasing power!
  2. Strict Inflation Adjustment: supports `max_rent_pce` (default: annual max(Rent CPI, Fed PCE)),
     `rent_only`, `pce_only`, and `cpi_u`.
  3. Honest, Non-Gaming Disaster-Year Guardrail:
     - Disaster mode (`disaster_cut`, default 60%) triggers ONLY during genuine market crises
       (pre-withdrawal portfolio 12M real return <= -10% OR drawdown from trailing 36M rolling peak <= -18%),
       and exits once 12M real return >= 0% AND 36M drawdown >= -10%.
     - Never traps the retiree in multi-decade austerity just to artificially lower required capital!
  4. Hard Dual Constraints solved via exact binary search:
     - Constraint A: Zero ruin (`survived == True`) across every tested historical start cohort.
     - Constraint B: Real purchasing power preservation (`final_real_wealth >= min_real_principal * W0`).
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
import pandas as pd

from retirement_buckets.config import ASSET_DIVIDEND_YIELDS

INFLATION_COL_MAP = {
    "max_rent_pce": "__INF_MAX__",
    "rent_only": "__INF_RENT__",
    "pce_only": "__INF_PCE__",
    "cpi_u": "__INF_CPI__",
}


def _normalize_weights(weights: dict[str, float]) -> dict[str, float]:
    clean = {k: float(v) for k, v in weights.items() if float(v) > 1e-6}
    s = sum(clean.values())
    if s <= 1e-9:
        return {"SGOV": 1.0}
    return {k: v / s for k, v in clean.items()}


def build_inflation_index(m_ret: pd.DataFrame, inflation_mode: str = "max_rent_pce") -> np.ndarray:
    col = INFLATION_COL_MAP.get(inflation_mode, "__INF_MAX__")
    r_inf = m_ret[col].values.astype(float)
    idx = np.ones(len(r_inf) + 1, dtype=float)
    idx[1:] = np.cumprod(1.0 + r_inf)
    return idx


def simulate_retirement_cohort(
    m_ret: pd.DataFrame,
    inf_idx: np.ndarray,
    start_idx: int,
    init_multiple: float,
    b1_weights: dict[str, float],
    b2_weights: dict[str, float],
    b1_init_share: float = 0.70,
    disaster_cut: float = 0.60,
    mode: str = "two_bucket",     # "two_bucket" | "annual_rebal"
    refill_target_yrs: float = 5.0,
    cost_bps: float = 5.0,
    dividends_first: bool = True,
    return_series: bool = False,
) -> dict[str, Any]:
    """
    Simulate monthly retirement spending & bucket mechanics from `start_idx` to end of dataset.
    `init_multiple` = W0 / E0 (starting capital expressed in multiples of initial annual living expense).

    When `dividends_first=True` (default), executes the realistic 3-step cashflow waterfall:
      1. Cash dividends/coupons from Bucket 1 + Bucket 2 fund monthly living expenses FIRST (zero share sales),
         strictly deducted from each bucket's total-return NAV (exact wealth conservation, zero double counting).
      2. If dividends exceed monthly expenses, excess cash tops up Bucket 2 to `refill_target_yrs`, then flows
         into Bucket 1 to compound (or proportionally in `annual_rebal`).
      3. Only the remaining shortfall (`wd_nom - div_cash`) is liquidated from Bucket 2 shares; Bucket 1 stays
         untouched in bear markets and only trims profits near ATH (`dd >= -6%`) at year-end to refill Bucket 2.
    """
    dates = m_ret.index
    T = len(dates) - start_idx
    if T < 36:
        return {"survived": False, "final_real_ratio": 0.0, "min_real_ratio": 0.0, "max_real_dd": -1.0}

    w1 = _normalize_weights(b1_weights)
    w2 = _normalize_weights(b2_weights)

    r_b1 = np.zeros(T, dtype=float)
    y_b1 = np.zeros(T, dtype=float)
    for sym, w in w1.items():
        if sym in m_ret.columns:
            arr = m_ret[sym].values[start_idx:]
            r_b1 += w * arr
            if dividends_first:
                if sym == "SGOV":
                    y_b1 += w * np.clip(arr, 0.0, 0.015)
                else:
                    y_b1 += w * (ASSET_DIVIDEND_YIELDS.get(sym, 0.0) / 12.0)

    r_b2 = np.zeros(T, dtype=float)
    y_b2 = np.zeros(T, dtype=float)
    for sym, w in w2.items():
        if sym in m_ret.columns:
            arr = m_ret[sym].values[start_idx:]
            r_b2 += w * arr
            if dividends_first:
                if sym == "SGOV":
                    y_b2 += w * np.clip(arr, 0.0, 0.015)
                else:
                    y_b2 += w * (ASSET_DIVIDEND_YIELDS.get(sym, 0.0) / 12.0)

    inf_rel = inf_idx[start_idx + 1 :] / max(inf_idx[start_idx], 1e-9)
    cost_rate = max(cost_bps, 0.0) / 10000.0

    W0 = float(init_multiple)
    sh1 = float(np.clip(b1_init_share, 0.0, 1.0))
    b1 = W0 * sh1
    b2 = W0 * (1.0 - sh1)

    b1_nav = 1.0
    b1_ath = 1.0
    real_mkt_nav = [1.0]  # Pre-withdrawal pure market real NAV (honest crisis detector)

    in_disaster = False
    disaster_months = 0
    forced_b1_months = 0
    spent_real = 0.0
    target_real = 0.0
    div_covered_real = 0.0
    min_real_ratio = 1.0
    peak_real = W0
    max_real_dd = 0.0

    # Optional time-series & annual living-expense ledger capture for charts/tables
    s_dates: list[str] = []
    s_tot_real: list[float] = []
    s_b1_real: list[float] = []
    s_b2_real: list[float] = []
    s_spend_mult: list[float] = []
    s_disaster: list[int] = []
    ann_acc: dict[int, dict[str, Any]] = {}

    for t in range(T):
        tot_pre = b1 + b2
        cur_w1 = b1 / max(tot_pre, 1e-9)
        port_nom_r = cur_w1 * r_b1[t] + (1.0 - cur_w1) * r_b2[t]
        inf_m = (inf_rel[t] / inf_rel[t - 1] - 1.0) if t > 0 else (inf_rel[0] - 1.0)
        port_real_r = (1.0 + port_nom_r) / max(1.0 + inf_m, 1e-9) - 1.0
        real_mkt_nav.append(real_mkt_nav[-1] * (1.0 + port_real_r))

        # Apply total return, then strictly carve out cash dividends paid (exact wealth conservation!)
        b1_tot = b1 * (1.0 + r_b1[t])
        b2_tot = b2 * (1.0 + r_b2[t])
        div1 = min(max(b1 * y_b1[t], 0.0), max(b1_tot * 0.02, 0.0)) if dividends_first else 0.0
        div2 = min(max(b2 * y_b2[t], 0.0), max(b2_tot * 0.02, 0.0)) if dividends_first else 0.0
        b1 = b1_tot - div1
        b2 = b2_tot - div2

        b1_nav *= 1.0 + r_b1[t]
        b1_ath = max(b1_ath, b1_nav)
        b1_dd = b1_nav / max(b1_ath, 1e-9) - 1.0

        # Honest market-crisis guardrail (trailing 12M real return & 36M rolling peak drawdown)
        n_hist = len(real_mkt_nav)
        r12 = (real_mkt_nav[-1] / real_mkt_nav[max(0, n_hist - 13)] - 1.0) if n_hist > 12 else (real_mkt_nav[-1] - 1.0)
        pk36 = max(real_mkt_nav[max(0, n_hist - 37) :])
        dd36 = real_mkt_nav[-1] / max(pk36, 1e-9) - 1.0

        if not in_disaster:
            if (r12 <= -0.10) or (dd36 <= -0.18):
                in_disaster = True
        else:
            if (r12 >= 0.0) and (dd36 >= -0.10):
                in_disaster = False

        mult = float(disaster_cut) if in_disaster else 1.0
        if in_disaster:
            disaster_months += 1

        wd_nom = (1.0 / 12.0) * inf_rel[t] * mult
        target_real += 1.0 / 12.0
        spent_real += (1.0 / 12.0) * mult

        # Step 1: Cash dividends pay living expenses FIRST (zero share sales!)
        div_cash = div1 + div2
        div_used = min(div_cash, wd_nom)
        div_covered_real += div_used / max(inf_rel[t], 1e-9)
        shortfall = wd_nom - div_used
        surplus_div = div_cash - div_used

        b2_sold_nom = 0.0
        b1_forced_nom = 0.0
        refill_nom = 0.0

        if mode == "two_bucket":
            if surplus_div > 0.0:
                need_b2 = float(refill_target_yrs) * inf_rel[t]
                if b2 < need_b2:
                    add2 = min(surplus_div, need_b2 - b2)
                    b2 += add2
                    b1 += surplus_div - add2
                else:
                    b1 += surplus_div

            # Step 2: Only sell Bucket 2 shares for the dividend shortfall
            if shortfall > 0.0:
                if b2 >= shortfall:
                    b2 -= shortfall
                    b2_sold_nom = shortfall
                else:
                    b2_sold_nom = b2
                    rem = shortfall - b2
                    b2 = 0.0
                    if b1 <= rem:
                        return {
                            "survived": False,
                            "busted_year": round((t + 1) / 12.0, 1),
                            "final_real_ratio": 0.0,
                            "min_real_ratio": 0.0,
                            "max_real_dd": -1.0,
                            "disaster_pct": round(disaster_months / (t + 1), 4),
                            "avg_spend_pct": round(spent_real / max(target_real, 1e-9), 4),
                            "avg_div_coverage_pct": round(div_covered_real / max(spent_real, 1e-9), 4),
                            "forced_b1_months": forced_b1_months,
                        }
                    b1 -= rem
                    b1_forced_nom = rem
                    forced_b1_months += 1

            # Step 3: Annual Bucket-2 refill ONLY when Bucket 1 is healthy (near ATH -> sell high, never sell crash!)
            if t % 12 == 11:
                need_b2 = float(refill_target_yrs) * inf_rel[t]
                if (b1_dd >= -0.06) and (b2 < need_b2) and (b1 > 0.0):
                    xfer = min(need_b2 - b2, b1 * 0.35)
                    b1 -= xfer
                    b2 += xfer * (1.0 - cost_rate)
                    refill_nom = xfer
        else:
            if surplus_div > 0.0:
                b1 += surplus_div * sh1
                b2 += surplus_div * (1.0 - sh1)
            tot_nom = b1 + b2
            if shortfall > 0.0:
                if tot_nom <= shortfall:
                    return {
                        "survived": False,
                        "busted_year": round((t + 1) / 12.0, 1),
                        "final_real_ratio": 0.0,
                        "min_real_ratio": 0.0,
                        "max_real_dd": -1.0,
                        "disaster_pct": round(disaster_months / (t + 1), 4),
                        "avg_spend_pct": round(spent_real / max(target_real, 1e-9), 4),
                        "avg_div_coverage_pct": round(div_covered_real / max(spent_real, 1e-9), 4),
                        "forced_b1_months": 0,
                    }
                cur_sh = b1 / max(tot_nom, 1e-9)
                tot_nom -= shortfall
                b2_sold_nom = shortfall
                b1 = tot_nom * cur_sh
                b2 = tot_nom * (1.0 - cur_sh)
            if t % 12 == 11:
                tot_nom = b1 + b2
                tgt_b1 = tot_nom * sh1
                rebal_amt = abs(tgt_b1 - b1)
                tot_nom = max(tot_nom - rebal_amt * cost_rate, 0.0)
                b1 = tot_nom * sh1
                b2 = tot_nom * (1.0 - sh1)

        b1_real = b1 / inf_rel[t]
        b2_real = b2 / inf_rel[t]
        tot_real = b1_real + b2_real
        min_real_ratio = min(min_real_ratio, tot_real / W0)
        peak_real = max(peak_real, tot_real)
        max_real_dd = min(max_real_dd, tot_real / max(peak_real, 1e-9) - 1.0)

        if return_series:
            dt = dates[start_idx + t]
            s_dates.append(dt.strftime("%Y-%m-%d"))
            s_tot_real.append(round(tot_real, 4))
            s_b1_real.append(round(b1_real, 4))
            s_b2_real.append(round(b2_real, 4))
            s_spend_mult.append(round(mult, 3))
            s_disaster.append(1 if in_disaster else 0)

            yr = int(dt.year)
            row = ann_acc.get(yr)
            if row is None:
                row = {
                    "year": yr,
                    "months": 0,
                    "disaster_months": 0,
                    "target_real_mult": 0.0,
                    "real_spend_mult": 0.0,
                    "nom_spend_mult": 0.0,
                    "div_paid_real_mult": 0.0,
                    "b2_sold_real_mult": 0.0,
                    "b1_forced_real_mult": 0.0,
                    "refill_to_b2_real_mult": 0.0,
                    "inf_cum": 1.0,
                    "end_b1_real_mult": 0.0,
                    "end_b2_real_mult": 0.0,
                    "end_tot_real_mult": 0.0,
                }
                ann_acc[yr] = row
            row["months"] += 1
            if in_disaster:
                row["disaster_months"] += 1
            row["target_real_mult"] += 1.0 / 12.0
            row["real_spend_mult"] += (1.0 / 12.0) * mult
            row["nom_spend_mult"] += wd_nom
            row["div_paid_real_mult"] += div_used / max(inf_rel[t], 1e-9)
            row["b2_sold_real_mult"] += b2_sold_nom / max(inf_rel[t], 1e-9)
            row["b1_forced_real_mult"] += b1_forced_nom / max(inf_rel[t], 1e-9)
            row["refill_to_b2_real_mult"] += refill_nom / max(inf_rel[t], 1e-9)
            row["inf_cum"] = float(inf_rel[t])
            row["end_b1_real_mult"] = float(b1_real)
            row["end_b2_real_mult"] = float(b2_real)
            row["end_tot_real_mult"] = float(tot_real)

    final_real_ratio = ((b1 + b2) / inf_rel[-1]) / W0
    res: dict[str, Any] = {
        "survived": True,
        "busted_year": None,
        "final_real_ratio": round(float(final_real_ratio), 4),
        "min_real_ratio": round(float(min_real_ratio), 4),
        "max_real_dd": round(float(max_real_dd), 4),
        "disaster_pct": round(float(disaster_months / T), 4),
        "avg_spend_pct": round(float(spent_real / max(target_real, 1e-9)), 4),
        "avg_div_coverage_pct": round(float(div_covered_real / max(spent_real, 1e-9)), 4),
        "forced_b1_months": int(forced_b1_months),
    }
    if return_series:
        res["series"] = {
            "dates": s_dates,
            "total_real_mult": s_tot_real,
            "b1_real_mult": s_b1_real,
            "b2_real_mult": s_b2_real,
            "spend_mult": s_spend_mult,
            "disaster_flag": s_disaster,
        }
        ledger = []
        for yr in sorted(ann_acc.keys()):
            r = ann_acc[yr]
            dm = int(r["disaster_months"])
            ms = int(r["months"])
            status = "正常" if dm == 0 else ("灾年" if dm >= 6 else "部分灾年")
            sp_pct = r["real_spend_mult"] / max(r["target_real_mult"], 1e-9)
            ledger.append(
                {
                    "year": yr,
                    "months": ms,
                    "disaster_months": dm,
                    "status": status,
                    "spend_pct": round(float(sp_pct), 4),
                    "real_spend_mult": round(float(r["real_spend_mult"]), 4),
                    "nom_spend_mult": round(float(r["nom_spend_mult"]), 4),
                    "div_paid_real_mult": round(float(r["div_paid_real_mult"]), 4),
                    "b2_sold_real_mult": round(float(r["b2_sold_real_mult"]), 4),
                    "b1_forced_real_mult": round(float(r["b1_forced_real_mult"]), 4),
                    "refill_to_b2_real_mult": round(float(r["refill_to_b2_real_mult"]), 4),
                    "inf_cum": round(float(r["inf_cum"]), 3),
                    "end_b1_real_mult": round(float(r["end_b1_real_mult"]), 3),
                    "end_b2_real_mult": round(float(r["end_b2_real_mult"]), 3),
                    "end_tot_real_mult": round(float(r["end_tot_real_mult"]), 3),
                }
            )
        res["annual_ledger"] = ledger
    return res


def solve_minimum_capital(
    m_ret: pd.DataFrame,
    inf_idx: np.ndarray,
    b1_weights: dict[str, float],
    b2_weights: dict[str, float],
    b1_init_share: float = 0.70,
    disaster_cut: float = 0.60,
    mode: str = "two_bucket",
    refill_target_yrs: float = 5.0,
    min_real_principal: float = 1.00,
    min_path_floor: float = 0.60,
    min_div_coverage: float = 0.50,
    cohort_scope: str = "all_2000_2017",  # "all_2000_2017" | "only_2000"
    include_full_diagnostics: bool = True,
) -> dict[str, Any]:
    """
    Exact binary search for the minimum starting capital multiple `W0 / E0` that:
      - Never runs out of money (`survived == True`),
      - Ends with real purchasing power >= `min_real_principal * W0`,
      - NEVER drops below `min_path_floor * W0` at ANY month (Bucket 1 + Bucket 2 ONLY, excl. Bucket 3!), AND
      - Funds at least `min_div_coverage` share of average living expenses directly from cash dividends
    across EVERY start year in `cohort_scope`.
    """
    dates = m_ret.index
    cohort_years = list(range(2000, 2018)) if cohort_scope == "all_2000_2017" else [2000]
    cohort_indices = [int(np.searchsorted(dates, pd.Timestamp(f"{yr}-01-31"))) for yr in cohort_years]

    def _passes(mult: float) -> bool:
        for ci in cohort_indices:
            r = simulate_retirement_cohort(
                m_ret, inf_idx, ci, mult, b1_weights, b2_weights,
                b1_init_share=b1_init_share, disaster_cut=disaster_cut,
                mode=mode, refill_target_yrs=refill_target_yrs,
            )
            if (
                (not r["survived"])
                or (r["final_real_ratio"] < min_real_principal)
                or (r["min_real_ratio"] < min_path_floor)
                or (r.get("avg_div_coverage_pct", 0.0) < min_div_coverage)
            ):
                return False
        return True

    lo, hi = 4.0, 65.0
    if not _passes(hi):
        return {"feasible": False, "min_multiple": None, "swr": None}

    for _ in range(28):
        mid = 0.5 * (lo + hi)
        if _passes(mid):
            hi = mid
        else:
            lo = mid

    # Round conservatively upward by 0.05x so verification is guaranteed >= target
    min_mult = round(math.ceil(hi * 20.0) / 20.0, 2)
    swr = 1.0 / min_mult

    out: dict[str, Any] = {
        "feasible": True,
        "min_multiple": min_mult,
        "swr": round(swr, 4),
    }

    if include_full_diagnostics:
        r2000 = simulate_retirement_cohort(
            m_ret, inf_idx, cohort_indices[0], min_mult, b1_weights, b2_weights,
            b1_init_share=b1_init_share, disaster_cut=disaster_cut,
            mode=mode, refill_target_yrs=refill_target_yrs, return_series=True,
        )
        # Also evaluate ALL cohorts from 2000..2022 (showing survival even on recent 2020-2022 starts!)
        all_eval_years = list(range(2000, 2023))
        cohorts = []
        worst_year = 2000
        worst_ratio = r2000["final_real_ratio"]
        worst_min_ratio = r2000["min_real_ratio"]
        worst_trough_year = 2000
        for yr in all_eval_years:
            ci = int(np.searchsorted(dates, pd.Timestamp(f"{yr}-01-31")))
            if len(dates) - ci < 36:
                continue
            rc = simulate_retirement_cohort(
                m_ret, inf_idx, ci, min_mult, b1_weights, b2_weights,
                b1_init_share=b1_init_share, disaster_cut=disaster_cut,
                mode=mode, refill_target_yrs=refill_target_yrs,
            )
            cohorts.append(
                {
                    "start_year": yr,
                    "horizon_years": round((len(dates) - ci) / 12.0, 1),
                    "in_constraint_scope": yr in cohort_years,
                    **rc,
                }
            )
            if yr in cohort_years:
                if rc["final_real_ratio"] < worst_ratio:
                    worst_ratio = rc["final_real_ratio"]
                    worst_year = yr
                if rc["min_real_ratio"] < worst_min_ratio:
                    worst_min_ratio = rc["min_real_ratio"]
                    worst_trough_year = yr

        out.update(
            {
                "binding_start_year": worst_trough_year if min_path_floor > 0.0 and worst_min_ratio <= min_path_floor + 0.02 else worst_year,
                "worst_min_real_ratio": round(float(worst_min_ratio), 4),
                "worst_trough_start_year": int(worst_trough_year),
                "cohort_2000": r2000,
                "cohorts": cohorts,
            }
        )
    return out
