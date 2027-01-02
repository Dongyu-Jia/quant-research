#!/usr/bin/env python3
"""
Zero-dependency deterministic 21-year Two-Bucket Cash-Flow, ROC Deferral,
Roth 5-Year Conversion Ladder & ACA 400% FPL Subsidy Simulator (2026/2027 US Law).

Pure Python 3 stdlib — runs on any machine with `python3` installed.
"""

from __future__ import annotations

import argparse
import json
import math
from typing import Dict, List, Optional, Tuple

HOUSEHOLDS = {
    "1_single": {"label": "1-Person Single", "size": 1, "adults": 1, "children": 0, "filing": "single", "fpl": 15960},
    "2_couple": {"label": "2-Person Couple (MFJ)", "size": 2, "adults": 2, "children": 0, "filing": "mfj", "fpl": 21640},
    "3_family": {"label": "3-Person Family (MFJ)", "size": 3, "adults": 2, "children": 1, "filing": "mfj", "fpl": 27320},
    "4_family": {"label": "4-Person Family (MFJ)", "size": 4, "adults": 2, "children": 2, "filing": "mfj", "fpl": 33000},
}

STATES = {
    "WA": {"name": "Washington (Seattle)", "slcsp40": 590, "bonus250": 55, "k_free": 215, "k_low": 317, "k_mo": 25, "hi_fpl": False},
    "TX": {"name": "Texas (Houston/Austin)", "slcsp40": 560, "bonus250": 0, "k_free": 144, "k_low": 206, "k_mo": 15, "hi_fpl": False},
    "NV": {"name": "Nevada (Las Vegas)", "slcsp40": 545, "bonus250": 0, "k_free": 165, "k_low": 205, "k_mo": 20, "hi_fpl": False},
    "FL": {"name": "Florida (Miami/Orlando)", "slcsp40": 645, "bonus250": 0, "k_free": 140, "k_low": 215, "k_mo": 20, "hi_fpl": False},
    "AZ": {"name": "Arizona (Phoenix)", "slcsp40": 535, "bonus250": 0, "k_free": 147, "k_low": 225, "k_mo": 25, "hi_fpl": False},
    "IL": {"name": "Illinois (Chicago)", "slcsp40": 575, "bonus250": 0, "k_free": 147, "k_low": 318, "k_mo": 30, "hi_fpl": False},
    "GA": {"name": "Georgia (Atlanta)", "slcsp40": 565, "bonus250": 0, "k_free": 140, "k_low": 252, "k_mo": 20, "hi_fpl": False},
    "HI": {"name": "Hawaii (Honolulu)", "slcsp40": 615, "bonus250": 0, "k_free": 313, "k_low": 313, "k_mo": 0, "hi_fpl": True},
    "CA": {"name": "California (SF/LA)", "slcsp40": 655, "bonus250": 0, "k_free": 266, "k_low": 266, "k_mo": 0, "hi_fpl": False},
    "NY_NYC": {"name": "New York City (NY+NYC)", "slcsp40": 810, "bonus250": 0, "k_free": 222, "k_low": 405, "k_mo": 30, "hi_fpl": False},
}

FED_ORD = {
    "mfj": [(23850, 0.10), (96950, 0.12), (206700, 0.22), (394600, 0.24), (501050, 0.32), (751600, 0.35), (math.inf, 0.37)],
    "single": [(11925, 0.10), (48475, 0.12), (103350, 0.22), (197300, 0.24), (250525, 0.32), (626350, 0.35), (math.inf, 0.37)],
}
FED_LTCG = {
    "mfj": [(96700, 0.0), (600050, 0.15), (math.inf, 0.20)],
    "single": [(48350, 0.0), (533400, 0.15), (math.inf, 0.20)],
}
CA_BRACKETS = {
    "mfj": [(21512, 0.01), (50998, 0.02), (80490, 0.04), (111732, 0.06), (141212, 0.08), (721318, 0.093), (865574, 0.103), (1000000, 0.113), (1442628, 0.123), (math.inf, 0.133)],
    "single": [(10756, 0.01), (25499, 0.02), (40245, 0.04), (55866, 0.06), (70606, 0.08), (360659, 0.093), (432787, 0.103), (721314, 0.113), (1000000, 0.123), (math.inf, 0.133)],
}
NY_BRACKETS = {
    "mfj": [(17150, 0.04), (23600, 0.045), (27900, 0.0525), (161550, 0.055), (323200, 0.06), (2155350, 0.0685), (5000000, 0.0965), (math.inf, 0.103)],
    "single": [(8500, 0.04), (11700, 0.045), (13900, 0.0525), (80650, 0.055), (215400, 0.06), (1077550, 0.0685), (5000000, 0.0965), (math.inf, 0.103)],
}
NYC_BRACKETS = {
    "mfj": [(21600, 0.03078), (45000, 0.03762), (90000, 0.03819), (math.inf, 0.03876)],
    "single": [(12000, 0.03078), (25000, 0.03762), (50000, 0.03819), (math.inf, 0.03876)],
}
HI_BRACKETS = {
    "mfj": [(19200, 0.014), (28800, 0.032), (38400, 0.055), (48000, 0.064), (72000, 0.068), (96000, 0.072), (250000, 0.076), (350000, 0.079), (450000, 0.0825), (550000, 0.09), (650000, 0.10), (math.inf, 0.11)],
    "single": [(9600, 0.014), (14400, 0.032), (19200, 0.055), (24000, 0.064), (36000, 0.068), (48000, 0.072), (125000, 0.076), (175000, 0.079), (225000, 0.0825), (275000, 0.09), (325000, 0.10), (math.inf, 0.11)],
}


def progressive_tax(taxable: float, brackets: List[Tuple[float, float]]) -> float:
    if taxable <= 0:
        return 0.0
    tax = 0.0
    prev = 0.0
    for limit, rate in brackets:
        if taxable <= prev:
            break
        tax += (min(taxable, limit) - prev) * rate
        prev = limit
    return tax


def cms_age_factor_rel40(age: int) -> float:
    a = max(21, min(64, int(round(age))))
    pts = [(21, 1.0), (25, 1.004), (30, 1.135), (35, 1.222), (40, 1.278), (45, 1.444), (50, 1.786), (55, 2.23), (60, 2.714), (64, 3.0)]
    for i in range(len(pts) - 1):
        a0, f0 = pts[i]
        a1, f1 = pts[i + 1]
        if a0 <= a <= a1:
            t = (a - a0) / max(a1 - a0, 1)
            return (f0 + t * (f1 - f0)) / 1.278
    return 1.0


def aca_applicable_pct(fpl_pct: float) -> Optional[float]:
    if fpl_pct > 400:
        return None
    if fpl_pct < 133:
        return 0.021
    if fpl_pct < 150:
        return 0.0314 + ((fpl_pct - 133) / 17) * (0.0419 - 0.0314)
    if fpl_pct < 200:
        return 0.0419 + ((fpl_pct - 150) / 50) * (0.066 - 0.0419)
    if fpl_pct < 250:
        return 0.066 + ((fpl_pct - 200) / 50) * (0.0844 - 0.066)
    if fpl_pct < 300:
        return 0.0844 + ((fpl_pct - 250) / 50) * (0.0996 - 0.0844)
    return 0.0996


def eval_aca(magi: float, state_id: str, hh: Dict, age: int) -> Tuple[float, float, float, float]:
    """Returns (cliff400, sticker, out_of_pocket, subsidy_saved)."""
    st = STATES[state_id]
    fpl = round(hh["fpl"] * (1.15 if st["hi_fpl"] else 1.0))
    cliff400 = fpl * 4
    if age >= 65:
        return cliff400, 0.0, 0.0, 0.0

    adult_mo = st["slcsp40"] * cms_age_factor_rel40(age)
    kid_mo = st["slcsp40"] * (0.765 / 1.278)
    adults_yr = adult_mo * hh["adults"] * 12
    kids_yr = kid_mo * hh["children"] * 12
    sticker = adults_yr + kids_yr

    safe_magi = max(0.0, magi)
    fpl_pct = (safe_magi / max(fpl, 1)) * 100.0
    ap = aca_applicable_pct(fpl_pct)

    kids_chip = False
    kids_pay = 0.0
    if hh["children"] > 0:
        if fpl_pct <= st["k_free"]:
            kids_chip = True
            kids_pay = 0.0
        elif fpl_pct <= st["k_low"]:
            kids_chip = True
            kids_pay = st["k_mo"] * hh["children"] * 12

    is_exp = state_id not in ("TX", "FL")
    if is_exp and fpl_pct < 138:
        oop = 0.0
    elif ap is None or ((not is_exp) and fpl_pct < 100):
        oop = adults_yr + (kids_pay if kids_chip else kids_yr)
    else:
        bonus = (st["bonus250"] * hh["adults"] * 12) if fpl_pct <= 250 else 0.0
        if kids_chip:
            oop = max(0.0, min(adults_yr, safe_magi * ap) - bonus) + kids_pay
        else:
            oop = max(0.0, min(sticker, safe_magi * ap) - bonus)

    saved = max(0.0, sticker - oop)
    return cliff400, round(sticker), round(oop), round(saved)


def calc_taxes(state_id: str, hh: Dict, ord_inc: float, pref_inc: float, trad401k_conv: float, ltcg_only: float) -> Tuple[int, int]:
    filing = hh["filing"]
    std_ded = 32200.0 if filing == "mfj" else 16100.0
    niit_thr = 250000.0 if filing == "mfj" else 200000.0

    safe_ord = max(0.0, ord_inc)
    safe_pref = max(0.0, pref_inc)
    agi = safe_ord + safe_pref

    tax_ord = max(0.0, safe_ord - std_ded)
    rem_ded = max(0.0, std_ded - safe_ord)
    tax_pref = max(0.0, safe_pref - rem_ded)

    fed_ord = progressive_tax(tax_ord, FED_ORD[filing])
    fed_pref = progressive_tax(tax_ord + tax_pref, FED_LTCG[filing]) - progressive_tax(tax_ord, FED_LTCG[filing])

    nii = max(0.0, agi - max(0.0, trad401k_conv))
    niit = min(nii, max(0.0, agi - niit_thr)) * 0.038

    raw_fed = fed_ord + fed_pref
    ctc_thr = 400000.0 if filing == "mfj" else 200000.0
    max_ctc = hh["children"] * 2300.0
    phase = math.ceil(max(0.0, agi - ctc_thr) / 1000.0)
    ctc = min(raw_fed, max(0.0, max_ctc - phase * 50.0))
    fed_net = max(0.0, raw_fed - ctc) + niit

    st_tax = 0.0
    if state_id == "CA":
        ca_ded = 11080.0 if filing == "mfj" else 5540.0
        ca_raw = progressive_tax(max(0.0, agi - ca_ded), CA_BRACKETS[filing])
        ca_dep = hh["children"] * 491.0 if agi < 490000.0 else 0.0
        st_tax = max(0.0, ca_raw - ca_dep)
    elif state_id == "NY_NYC":
        ny_ded = 16050.0 if filing == "mfj" else 8000.0
        ny_taxable = max(0.0, agi - ny_ded)
        st_tax = progressive_tax(ny_taxable, NY_BRACKETS[filing]) + progressive_tax(ny_taxable, NYC_BRACKETS[filing])
    elif state_id == "WA":
        st_tax = max(0.0, ltcg_only - 270000.0) * 0.07
    elif state_id == "AZ":
        st_tax = max(0.0, agi - std_ded) * 0.025
    elif state_id == "IL":
        il_agi = max(0.0, agi - max(0.0, trad401k_conv))
        st_tax = max(0.0, il_agi - hh["size"] * 2925.0) * 0.0495
    elif state_id == "GA":
        ga_ded = (24000.0 if filing == "mfj" else 12000.0) + hh["children"] * 4000.0
        st_tax = max(0.0, agi - ga_ded) * 0.0519
    elif state_id == "HI":
        hi_ded = 8800.0 if filing == "mfj" else 4400.0
        hi_ord_b = max(0.0, safe_ord - hi_ded)
        hi_rem = max(0.0, hi_ded - safe_ord)
        hi_ltcg = max(0.0, safe_pref - hi_rem)
        hi_ord_t = progressive_tax(hi_ord_b, HI_BRACKETS[filing])
        hi_ltcg_at_ord = progressive_tax(hi_ord_b + hi_ltcg, HI_BRACKETS[filing]) - hi_ord_t
        st_tax = hi_ord_t + min(hi_ltcg_at_ord, hi_ltcg * 0.0725)

    return round(fed_net), round(st_tax)


def simulate(
    state_id: str,
    household_id: str,
    placement: str,
    income_base: float,
    target_magi: float,
    attack_div: float,
    init_401k: float,
    init_roth: float,
    start_age: int,
    bridge_sell: float,
    bridge_gain_ratio: float,
    post595_roth_pull: float,
    weights: Tuple[float, float, float, float] = (0.35, 0.25, 0.25, 0.15),
    yields: Tuple[float, float, float, float] = (0.065, 0.114, 0.140, 0.030),
    roc_shares: Tuple[float, float] = (0.85, 0.95),
    years: int = 21,
) -> Dict:
    hh = HOUSEHOLDS[household_id]
    w_sum = sum(max(0.0, x) for x in weights) or 1.0
    w_og, w_bdc, w_qqqi, w_def = [max(0.0, x) / w_sum for x in weights]
    y_og, y_bdc, y_qqqi, y_def = yields
    og_roc_pct, q_roc_pct = roc_shares

    og_usd = round(income_base * w_og)
    bdc_usd = round(income_base * w_bdc)
    qqqi_usd = round(income_base * w_qqqi)
    def_usd = round(income_base * w_def)

    bdc_taxable = placement == "all_taxable"
    qqqi_taxable = placement != "bdc_qqqi_in_ret"

    og_basis = float(og_usd)
    qqqi_basis = float(qqqi_usd) if qqqi_taxable else 0.0
    og_div = og_usd * y_og
    bdc_div = bdc_usd * y_bdc
    qqqi_div = qqqi_usd * y_qqqi
    def_div = def_usd * y_def
    atk_div = float(attack_div)

    trad_401k = float(init_401k)
    roth_bal = float(init_roth)
    conv_hist: Dict[int, float] = {}

    rows = []
    for yr in range(1, years + 1):
        age = start_age + yr - 1

        og_roc_pot = og_div * og_roc_pct
        if og_basis >= og_roc_pot:
            og_roc, og_basis, og_ord, og_ltcg = og_roc_pot, og_basis - og_roc_pot, og_div - og_roc_pot, 0.0
        elif og_basis > 0:
            og_roc, og_basis, og_ord = og_basis, 0.0, og_div * (1.0 - og_roc_pct)
            og_ltcg = max(0.0, og_div - og_roc - og_ord)
        else:
            og_roc, og_ord, og_ltcg = 0.0, og_div * (1.0 - og_roc_pct), og_div * og_roc_pct

        q_roc, q_ord, q_ltcg = 0.0, 0.0, 0.0
        if qqqi_taxable and qqqi_usd > 0:
            q_roc_pot = qqqi_div * q_roc_pct
            if qqqi_basis >= q_roc_pot:
                q_roc, qqqi_basis, q_ord = q_roc_pot, qqqi_basis - q_roc_pot, qqqi_div - q_roc_pot
            elif qqqi_basis > 0:
                q_roc, qqqi_basis, q_ord = qqqi_basis, 0.0, qqqi_div * (1.0 - q_roc_pct)
                q_ltcg = max(0.0, qqqi_div - q_roc - q_ord)
            else:
                q_roc, q_ord, q_ltcg = 0.0, qqqi_div * (1.0 - q_roc_pct), qqqi_div * q_roc_pct

        bdc_ord = bdc_div if bdc_taxable else 0.0
        taxable_cash = og_div + def_div + atk_div + (qqqi_div if qqqi_taxable else 0.0) + (bdc_div if bdc_taxable else 0.0)

        base_ord = og_ord + q_ord + bdc_ord
        base_pref = og_ltcg + q_ltcg + def_div + atk_div
        base_magi = base_ord + base_pref
        headroom = max(0.0, target_magi - base_magi)

        roth_unlocked = conv_hist.get(yr - 5, 0.0)
        if yr <= 5:
            sell_cash = bridge_sell
            sell_gain = sell_cash * bridge_gain_ratio
            roth_conv = min(trad_401k, max(0.0, headroom - sell_gain))
            roth_pull = 0.0
        elif age < 60:
            sell_cash, sell_gain = 0.0, 0.0
            roth_pull = min(roth_bal, roth_unlocked)
            roth_conv = min(trad_401k, headroom)
        else:
            sell_cash, sell_gain = 0.0, 0.0
            roth_pull = min(roth_bal, post595_roth_pull)
            roth_conv = min(trad_401k, headroom)

        conv_hist[yr] = roth_conv
        tot_ord = base_ord + roth_conv
        tot_pref = base_pref + sell_gain
        tot_magi = tot_ord + tot_pref

        fed_tax, st_tax = calc_taxes(state_id, hh, tot_ord, tot_pref, roth_conv, og_ltcg + q_ltcg + sell_gain)
        cliff400, sticker, aca_oop, aca_saved = eval_aca(tot_magi, state_id, hh, age)
        net_spend = taxable_cash + sell_cash + roth_pull - fed_tax - st_tax

        trad_401k = max(0.0, (trad_401k - roth_conv) * 1.06)
        roth_bal = max(0.0, (roth_bal + roth_conv - roth_pull) * 1.065)

        rows.append({
            "year": yr, "age": age, "taxable_div": round(taxable_cash), "sell_cash": round(sell_cash),
            "roth_pull": round(roth_pull), "roth_conv": round(roth_conv), "base_magi": round(base_magi),
            "tot_magi": round(tot_magi), "cliff400": cliff400, "fed_tax": fed_tax, "state_tax": st_tax,
            "aca_saved": aca_saved, "aca_oop": aca_oop, "net_spend": round(net_spend),
            "og_basis": round(og_basis), "qqqi_basis": round(qqqi_basis), "roth_end": round(roth_bal),
        })

        og_div *= 1.015
        def_div *= 1.025
        atk_div = min(attack_div * 1.10, atk_div * 1.005)

    return {
        "placement": placement,
        "state": state_id,
        "household": household_id,
        "income_base_usd": round(income_base),
        "allocation": {
            "taxable": {
                "EPD": round(og_usd * 0.65),
                "MPLX": og_usd - round(og_usd * 0.65),
                "SCHD": round(def_usd * 0.5),
                "XLU": def_usd - round(def_usd * 0.5),
                **({"QQQI": qqqi_usd} if qqqi_taxable else {}),
                **({"ARCC": round(bdc_usd * 0.65), "OBDC": bdc_usd - round(bdc_usd * 0.65)} if bdc_taxable else {}),
            },
            "retirement_401k_or_roth": {
                **({"ARCC": round(bdc_usd * 0.65), "OBDC": bdc_usd - round(bdc_usd * 0.65)} if not bdc_taxable else {}),
                **({"QQQI": qqqi_usd} if not qqqi_taxable else {}),
            },
        },
        "summary": {
            "avg_net_spend_after_tax": round(sum(r["net_spend"] for r in rows) / len(rows)),
            "zero_fed_tax_years": sum(1 for r in rows if r["fed_tax"] == 0),
            "total_fed_tax_21y": sum(r["fed_tax"] for r in rows),
            "total_state_tax_21y": sum(r["state_tax"] for r in rows),
            "total_aca_subsidy_saved_21y": sum(r["aca_saved"] for r in rows),
            "ending_roth_vault": rows[-1]["roth_end"],
            "breaches_target_magi": any(r["tot_magi"] > target_magi + 250 for r in rows[:20]),
            "breaches_400_cliff": any(r["tot_magi"] > r["cliff400"] and r["age"] < 65 for r in rows),
        },
        "rows": rows,
    }


def solve_max_safe_base(**kwargs) -> int:
    lo, hi = 100_000.0, 4_000_000.0
    for _ in range(24):
        mid = (lo + hi) / 2.0
        res = simulate(income_base=mid, **kwargs)
        max_bm = max(r["base_magi"] for r in res["rows"][:20])
        if max_bm <= kwargs["target_magi"]:
            lo = mid
        else:
            hi = mid
    return max(100_000, int(lo // 10_000) * 10_000)


def main() -> None:
    p = argparse.ArgumentParser(description="21-Year Two-Bucket ROC + Roth Ladder + ACA Tax Simulator")
    p.add_argument("--state", default="WA", choices=list(STATES.keys()))
    p.add_argument("--household", default="3_family", choices=list(HOUSEHOLDS.keys()))
    p.add_argument("--placement", default="bdc_in_ret", choices=["bdc_in_ret", "bdc_qqqi_in_ret", "all_taxable"])
    p.add_argument("--base", type=float, default=920_000.0, help="Total Income Base capital ($)")
    p.add_argument("--solve-max-base", action="store_true", help="Auto-solve max 20Y safe Income Base <= target MAGI")
    p.add_argument("--target-magi", type=float, default=78_000.0)
    p.add_argument("--attack-div", type=float, default=9_500.0)
    p.add_argument("--trad-401k", type=float, default=700_000.0)
    p.add_argument("--roth", type=float, default=100_000.0)
    p.add_argument("--age", type=int, default=40)
    p.add_argument("--bridge-sell", type=float, default=40_000.0)
    p.add_argument("--bridge-gain", type=float, default=0.20)
    p.add_argument("--post595-roth", type=float, default=50_000.0)
    p.add_argument("--weights", default="0.35,0.25,0.25,0.15", help="Comma-separated weights: oilGas,bdc,optInc,defDiv")
    p.add_argument("--yields", default="0.065,0.114,0.140,0.030", help="Comma-separated annual cash yields for the 4 segments")
    p.add_argument("--roc-shares", default="0.85,0.95", help="Comma-separated ROC shares for oilGas and optInc")
    p.add_argument("--json", action="store_true", help="Emit JSON output")
    args = p.parse_args()

    w_tuple = tuple(float(x) for x in args.weights.split(","))
    y_tuple = tuple(float(x) for x in args.yields.split(","))
    r_tuple = tuple(float(x) for x in args.roc_shares.split(","))
    common = dict(
        state_id=args.state, household_id=args.household, placement=args.placement,
        target_magi=args.target_magi, attack_div=args.attack_div,
        init_401k=args.trad_401k, init_roth=args.roth, start_age=args.age,
        bridge_sell=args.bridge_sell, bridge_gain_ratio=args.bridge_gain,
        post595_roth_pull=args.post595_roth,
        weights=w_tuple, yields=y_tuple, roc_shares=r_tuple,
    )
    base = solve_max_safe_base(**common) if args.solve_max_base else args.base
    res = simulate(income_base=base, **common)

    if args.json:
        print(json.dumps(res, indent=2))
        return

    s = res["summary"]
    print(f"=== Two-Bucket 21Y Plan | {STATES[args.state]['name']} | {HOUSEHOLDS[args.household]['label']} | mode={args.placement} ===")
    print(f"Income Base: ${res['income_base_usd']:,} | Taxable: {res['allocation']['taxable']} | Retirement: {res['allocation']['retirement_401k_or_roth']}")
    print(f"Avg Spendable (After-Tax): ${s['avg_net_spend_after_tax']:,}/yr | Zero-Fed-Tax Years: {s['zero_fed_tax_years']}/21")
    print(f"21Y Total Tax: Fed ${s['total_fed_tax_21y']:,} + State ${s['total_state_tax_21y']:,} | 21Y ACA Subsidy Saved: +${s['total_aca_subsidy_saved_21y']:,}")
    print(f"Ending Roth Vault (Yr 21): ${s['ending_roth_vault']:,} | Breaches Target: {s['breaches_target_magi']} | Breaches 400% Cliff: {s['breaches_400_cliff']}\n")
    hdr = f"{'Yr':>2} {'Age':>3} {'TaxDiv':>8} {'Sell':>7} {'RothPull':>8} {'RothConv':>8} {'MAGI':>8} {'FedTax':>6} {'StTax':>6} {'ACASav':>7} {'NetSpend':>9} {'OG_Bas':>7} {'Q_Bas':>7}"
    print(hdr)
    print("-" * len(hdr))
    for r in res["rows"]:
        print(
            f"{r['year']:>2} {r['age']:>3} {r['taxable_div']:>8,} {r['sell_cash']:>7,} "
            f"{r['roth_pull']:>8,} {r['roth_conv']:>8,} {r['tot_magi']:>8,} "
            f"{r['fed_tax']:>6,} {r['state_tax']:>6,} {r['aca_saved']:>7,} {r['net_spend']:>9,} "
            f"{r['og_basis']:>7,} {r['qqqi_basis']:>7,}"
        )


if __name__ == "__main__":
    main()
