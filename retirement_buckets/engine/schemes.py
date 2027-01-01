"""Curated Multi-Bucket Retirement Schemes & Global Minimax Minimum-Capital Auto-Optimizer."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from retirement_buckets.config import (
    ASSET_DIVIDEND_YIELDS,
    ASSET_REAL_RETURN_PRIORS,
    ASSET_SECTOR_MAP,
    BUCKET1_GROWTH_TICKERS,
    BUCKET2_INCOME_DEFENSE_TICKERS,
)
from retirement_buckets.engine.simulator import (
    build_inflation_index,
    solve_minimum_capital,
)

DEFAULT_CURATED_UNIVERSE: list[str] = [
    "QQQ",
    "QLD",
    "XLG",
    "BRK-B",
    "MLPX",
    "GLD",
    "XLE",
    "BDC_TOP",
    "QQQI",
    "SCHD",
    "XLP",
    "XLU",
    "SGOV",
]

# Strict economic bucket roles (zero single-business stocks; BRK-B is a diversified conglomerate & MLPX is an ETF):
# Bucket 1 = pure growth/capital compounders (QQQ, SPY, BRK-B, QLD); income/real assets belong ONLY in Bucket 2!
_B1_ELIGIBLE = set(BUCKET1_GROWTH_TICKERS)
_B2_ELIGIBLE = set(BUCKET2_INCOME_DEFENSE_TICKERS)

_OPT_CACHE: dict[tuple[Any, ...], dict[str, Any]] = {}
_ROBUST_CACHE: dict[tuple[Any, ...], dict[str, Any]] = {}


def _shrunk_mu_cov(
    m_ret: pd.DataFrame, inf_idx: np.ndarray, cols: list[str]
) -> tuple[np.ndarray, np.ndarray]:
    """
    Compute regime-balanced shrunk real expected returns (50% equal-half history + 50% structural prior)
    and Ledoit-Wolf-style shrunk annualized real covariance matrix (80% sample + 20% diagonal target).
    """
    R = m_ret[cols].to_numpy(dtype=float)
    inf_r = np.diff(inf_idx) / np.maximum(inf_idx[:-1], 1e-9)
    R_real = (1.0 + R) / np.maximum(1.0 + inf_r[:, None], 1e-9) - 1.0
    mid = len(R_real) // 2
    mu_hist = 0.5 * np.mean(R_real[:mid], axis=0) * 12.0 + 0.5 * np.mean(R_real[mid:], axis=0) * 12.0
    mu_prior = np.array([ASSET_REAL_RETURN_PRIORS.get(c, 0.03) for c in cols], dtype=float)
    mu_shrunk = 0.50 * mu_hist + 0.50 * mu_prior
    if len(cols) == 1:
        S_shrunk = np.array([[float(np.var(R_real[:, 0], ddof=1) * 12.0)]], dtype=float)
    else:
        S_raw = np.cov(R_real, rowvar=False) * 12.0
        S_shrunk = 0.80 * S_raw + 0.20 * np.diag(np.diag(S_raw))
    return mu_shrunk, S_shrunk


def _compute_portfolio_risk_profile(
    m_ret: pd.DataFrame, inf_idx: np.ndarray, eff_w: dict[str, float]
) -> dict[str, Any]:
    """Compute standardized real-volatility, shrunk Sharpe, single-asset max, and macro-sector diversification telemetry."""
    cols = [k for k in eff_w.keys() if k in m_ret.columns and eff_w[k] > 1e-4]
    if not cols:
        return {
            "ann_real_vol": 0.0,
            "shrunk_real_er": 0.0,
            "shrunk_sharpe": 0.0,
            "max_single_weight": 0.0,
            "active_sector_count": 0,
            "sector_breakdown": {},
        }
    w = np.array([eff_w[k] for k in cols], dtype=float)
    w = w / max(float(w.sum()), 1e-9)
    mu_s, S_s = _shrunk_mu_cov(m_ret, inf_idx, cols)
    er = float(mu_s @ w)
    vol = float(np.sqrt(max(float(w @ S_s @ w), 1e-9)))
    sec_map: dict[str, float] = {}
    for k, val in zip(cols, w):
        _, cn_label = ASSET_SECTOR_MAP.get(k, ("other", "其他"))
        sec_map[cn_label] = sec_map.get(cn_label, 0.0) + float(val)
    sec_clean = {k: round(v, 4) for k, v in sorted(sec_map.items(), key=lambda x: -x[1]) if v >= 0.01}
    active_sectors = sum(1 for v in sec_clean.values() if v >= 0.03)
    return {
        "ann_real_vol": round(vol, 4),
        "shrunk_real_er": round(er, 4),
        "shrunk_sharpe": round(er / max(vol, 1e-6), 2),
        "max_single_weight": round(float(np.max(w)), 4),
        "active_sector_count": int(active_sectors),
        "sector_breakdown": sec_clean,
    }


def _rescale_scheme_usd(sc: dict[str, Any], annual_expense_usd: float) -> dict[str, Any]:
    """Rescale USD dollar fields for a scale-invariant cached scheme solution."""
    out = dict(sc)
    mm = out.get("min_multiple")
    rm = out.get("rigid_multiple")
    out["min_capital_usd"] = round(mm * annual_expense_usd, 0) if mm is not None else None
    out["rigid_capital_usd"] = round(rm * annual_expense_usd, 0) if rm is not None else None
    out["disaster_saved_usd"] = (
        round(out["rigid_capital_usd"] - out["min_capital_usd"], 0)
        if (out["min_capital_usd"] is not None and out["rigid_capital_usd"] is not None)
        else None
    )
    if "mode_comparison" in out and isinstance(out["mode_comparison"], dict):
        mc = dict(out["mode_comparison"])
        tb = _rescale_scheme_usd(mc["two_bucket"], annual_expense_usd)
        rb = _rescale_scheme_usd(mc["annual_rebal"], annual_expense_usd)
        mc["two_bucket"] = tb
        mc["annual_rebal"] = rb
        mc["capital_diff_usd"] = round(
            abs((tb.get("min_capital_usd") or 0.0) - (rb.get("min_capital_usd") or 0.0)), 0
        )
        out["mode_comparison"] = mc
    return out


CURATED_SCHEMES: list[dict[str, Any]] = [
    {
        "id": "real_asset_cashflow_fortress",
        "name": "方案 S · 实业现金流双桶堡垒（管道ETF+黄金+石油+BDC+成长 · 零个股零杠杆）",
        "short_name": "方案S 实业现金流双桶",
        "tag": "高息实业",
        "risk_tier": "中",
        "description": "零单一业务个股、零杠杆：桶1纯进攻（40%）为 QQQ 55% + BRK-B 45%；桶2现金流稳健桶（60%）为 管道ETF MLPX 35% + 黄金 GLD 30% + 石油 XLE 20% + 头部BDC篮子 BDC_TOP 15%，分红优先发生活费且全面抗滞胀与科网崩盘。",
        "mode": "two_bucket",
        "b1_init_share": 0.40,
        "refill_target_yrs": 4.0,
        "b1_weights": {"QQQ": 0.55, "BRK-B": 0.45},
        "b2_weights": {"MLPX": 0.35, "GLD": 0.30, "XLE": 0.20, "BDC_TOP": 0.15},
        "is_baseline": False,
    },
    {
        "id": "all_weather_quadrant",
        "name": "方案 A · 全天候四象限平衡桶（零杠杆 · 零择时 · 最省心）",
        "short_name": "方案A 全天候平衡桶",
        "tag": "推荐首选",
        "risk_tier": "低-中",
        "description": "进攻桶（QQQ 30% + BRK-B 40% + SCHD 30%）与宏观防御桶（GLD 45% + XLE 25% + IEF 30%）按 70/30 年度再平衡。零杠杆、零择时，靠 2000s 黄金能源大牛与 2010s 科技红利大牛自然跨周期互补。",
        "mode": "annual_rebal",
        "b1_init_share": 0.70,
        "refill_target_yrs": 5.0,
        "b1_weights": {"QQQ": 0.30, "BRK-B": 0.40, "SCHD": 0.30},
        "b2_weights": {"GLD": 0.45, "XLE": 0.25, "IEF": 0.30},
        "is_baseline": False,
    },
    {
        "id": "qld_macro_barbell",
        "name": "方案 B · 效率杠杆趋势双桶（含 QLD 宏观护盾 · 资金效率最高）",
        "short_name": "方案B QLD趋势双桶",
        "tag": "最少本金",
        "risk_tier": "中-高",
        "description": "进攻桶用 QLD+SMA200宏观盾（55%，破200日线自动切 GLD/TLT/XLE 强势资产或美债，躲开 2000/2008 杠杆归零陷阱）搭配 BRK-B（45%）；生活桶（30%）配 GLD 40% + SCHD 30% + SGOV 30%，牛市新高补桶、熊市绝不割肉。",
        "mode": "two_bucket",
        "b1_init_share": 0.70,
        "refill_target_yrs": 5.0,
        "b1_weights": {"QLD_MACRO": 0.55, "BRK-B": 0.45},
        "b2_weights": {"GLD": 0.40, "SCHD": 0.30, "SGOV": 0.30},
        "is_baseline": False,
    },
    {
        "id": "qqq_macro_shield",
        "name": "方案 C · 无杠杆趋势护盾双桶（最低回撤 · 睡得最安稳）",
        "short_name": "方案C 无杠杆趋势盾",
        "tag": "最稳回撤",
        "risk_tier": "低",
        "description": "完全零杠杆：进攻桶（75%）配 QQQ+SMA200宏观盾（60%）+ BRK-B（40%），生活桶（25%）配 GLD 40% + SCHD 30% + SGOV 30%。灾年触发率仅 ~17%，全周期平均消费达标率高达 93%+，真实最大回撤最低。",
        "mode": "two_bucket",
        "b1_init_share": 0.75,
        "refill_target_yrs": 5.0,
        "b1_weights": {"QQQ_MACRO": 0.60, "BRK-B": 0.40},
        "b2_weights": {"GLD": 0.40, "SCHD": 0.30, "SGOV": 0.30},
        "is_baseline": False,
    },
    {
        "id": "pure_etf_zero_stock",
        "name": "方案 D · 纯 ETF 零个股高效双桶（完全不含 BRK-B）",
        "short_name": "方案D 纯ETF双桶",
        "tag": "纯ETF",
        "risk_tier": "中",
        "description": "剔除任何个股/控股公司，100% 指数 ETF：进攻桶（70%）为 QLD宏观盾 55% + SCHD 45%，生活桶（30%）为 GLD 45% + XLE 25% + SGOV 30%，适合只买纯指数 ETF 的投资者。",
        "mode": "two_bucket",
        "b1_init_share": 0.70,
        "refill_target_yrs": 5.0,
        "b1_weights": {"QLD_MACRO": 0.55, "SCHD": 0.45},
        "b2_weights": {"GLD": 0.45, "XLE": 0.25, "SGOV": 0.30},
        "is_baseline": False,
    },
    {
        "id": "income_fortress_qqqi",
        "name": "方案 E · 高息现金流双桶（含 SCHD + QQQI 期权收息）",
        "short_name": "方案E 高息现金流桶",
        "tag": "高息造血",
        "risk_tier": "中",
        "description": "进攻桶（65%）为 QQQ 45% + BRK-B 55%；生活桶（35%）用 SCHD 35% + QQQI 20% + GLD 25% + SGOV 20% 持续产生月度/季度现金流。客观测试表明 QQQI 仅宜作为生活桶辅佐（15–20%），绝不可替代进攻桶。",
        "mode": "two_bucket",
        "b1_init_share": 0.65,
        "refill_target_yrs": 5.0,
        "b1_weights": {"QQQ": 0.45, "BRK-B": 0.55},
        "b2_weights": {"SCHD": 0.35, "QQQI": 0.20, "GLD": 0.25, "SGOV": 0.20},
        "is_baseline": False,
    },
    {
        "id": "classic_two_bucket",
        "name": "方案 F · 经典极简双桶（零期权 · 零杠杆 · 零均线择时）",
        "short_name": "方案F 经典极简双桶",
        "tag": "极简基线",
        "risk_tier": "低-中",
        "description": "最纯正的教科书双桶：70% 进攻桶（50% QQQ + 50% BRK-B）+ 30% 生活安全垫（SGOV 35% + GLD 40% + IEF 25%），熊市只花生活桶、牛市新高补满 5 年生活费，不需要盯任何均线或衍生品。",
        "mode": "two_bucket",
        "b1_init_share": 0.70,
        "refill_target_yrs": 5.0,
        "b1_weights": {"QQQ": 0.50, "BRK-B": 0.50},
        "b2_weights": {"SGOV": 0.35, "GLD": 0.40, "IEF": 0.25},
        "is_baseline": False,
    },
    # Reference Baselines (showing why naive 1-bucket portfolios cost 2x–3x more capital!)
    {
        "id": "baseline_6040",
        "name": "对照基线 · 经典 60% SPY + 40% IEF 中债",
        "short_name": "对照 60/40",
        "tag": "对照",
        "risk_tier": "对照",
        "description": "传统华尔街 60/40 养老基准，直观对比在房租+美联储通胀双口径下多花多少启动资金。",
        "mode": "annual_rebal",
        "b1_init_share": 0.60,
        "refill_target_yrs": 5.0,
        "b1_weights": {"SPY": 1.0},
        "b2_weights": {"IEF": 1.0},
        "is_baseline": True,
    },
    {
        "id": "baseline_spy",
        "name": "对照基线 · 100% SPY 单桶（标普 500）",
        "short_name": "对照 100% SPY",
        "tag": "对照",
        "risk_tier": "对照",
        "description": "纯标普 500 单桶，在 2000–2009 失落十年期间面临严重收益率顺序风险。",
        "mode": "annual_rebal",
        "b1_init_share": 1.0,
        "refill_target_yrs": 5.0,
        "b1_weights": {"SPY": 1.0},
        "b2_weights": {"SGOV": 1.0},
        "is_baseline": True,
    },
    {
        "id": "baseline_qqq",
        "name": "对照基线 · 100% QQQ 单桶（纯纳指）",
        "short_name": "对照 100% QQQ",
        "tag": "对照",
        "risk_tier": "对照",
        "description": "纯纳指单桶：虽然 2010 年后 CAGR 极高，但 2000 年顶点 -81% 崩盘导致单桶需要天价初始本金才能扛过。",
        "mode": "annual_rebal",
        "b1_init_share": 1.0,
        "refill_target_yrs": 5.0,
        "b1_weights": {"QQQ": 1.0},
        "b2_weights": {"SGOV": 1.0},
        "is_baseline": True,
    },
]


def evaluate_single_scheme(
    m_ret: pd.DataFrame,
    annual_expense_usd: float,
    sc: dict[str, Any],
    inflation_mode: str = "max_rent_pce",
    disaster_cut: float = 0.60,
    min_real_principal: float = 1.00,
    min_path_floor: float = 0.60,
    min_div_coverage: float = 0.50,
    cohort_scope: str = "all_2000_2017",
    inf_idx: np.ndarray | None = None,
) -> dict[str, Any]:
    """Solve exact minimum starting capital (with disaster cut + rigid 100% delta) for ONE scheme."""
    if inf_idx is None:
        inf_idx = build_inflation_index(m_ret, inflation_mode=inflation_mode)

    sol = solve_minimum_capital(
        m_ret=m_ret,
        inf_idx=inf_idx,
        b1_weights=sc["b1_weights"],
        b2_weights=sc["b2_weights"],
        b1_init_share=float(sc["b1_init_share"]),
        disaster_cut=float(disaster_cut),
        mode=sc["mode"],
        refill_target_yrs=float(sc.get("refill_target_yrs", 5.0)),
        min_real_principal=float(min_real_principal),
        min_path_floor=float(min_path_floor),
        min_div_coverage=float(min_div_coverage),
        cohort_scope=cohort_scope,
        include_full_diagnostics=True,
    )
    if disaster_cut < 0.999:
        sol_rigid = solve_minimum_capital(
            m_ret=m_ret,
            inf_idx=inf_idx,
            b1_weights=sc["b1_weights"],
            b2_weights=sc["b2_weights"],
            b1_init_share=float(sc["b1_init_share"]),
            disaster_cut=1.0,
            mode=sc["mode"],
            refill_target_yrs=float(sc.get("refill_target_yrs", 5.0)),
            min_real_principal=float(min_real_principal),
            min_path_floor=float(min_path_floor),
            min_div_coverage=float(min_div_coverage),
            cohort_scope=cohort_scope,
            include_full_diagnostics=False,
        )
        rigid_mult = sol_rigid["min_multiple"]
    else:
        rigid_mult = sol["min_multiple"]

    min_mult = sol["min_multiple"]
    min_cap_usd = round(min_mult * annual_expense_usd, 0) if min_mult is not None else None
    rigid_cap_usd = round(rigid_mult * annual_expense_usd, 0) if rigid_mult is not None else None
    saved_usd = (
        round(rigid_cap_usd - min_cap_usd, 0)
        if (min_cap_usd is not None and rigid_cap_usd is not None)
        else None
    )

    sh1 = float(sc["b1_init_share"])
    eff_w: dict[str, float] = {}
    for k, v in sc["b1_weights"].items():
        eff_w[k] = eff_w.get(k, 0.0) + sh1 * float(v)
    for k, v in sc["b2_weights"].items():
        eff_w[k] = eff_w.get(k, 0.0) + (1.0 - sh1) * float(v)
    eff_w = {k: round(v, 4) for k, v in sorted(eff_w.items(), key=lambda x: -x[1]) if v > 1e-4}
    risk_profile = _compute_portfolio_risk_profile(m_ret, inf_idx, eff_w)

    return {
        **sc,
        "effective_weights": eff_w,
        "risk_profile": risk_profile,
        "feasible": sol["feasible"],
        "min_multiple": min_mult,
        "min_capital_usd": min_cap_usd,
        "swr": sol["swr"],
        "rigid_multiple": rigid_mult,
        "rigid_capital_usd": rigid_cap_usd,
        "disaster_saved_usd": saved_usd,
        "binding_start_year": sol.get("binding_start_year"),
        "worst_min_real_ratio": sol.get("worst_min_real_ratio"),
        "worst_trough_start_year": sol.get("worst_trough_start_year"),
        "cohort_2000": sol.get("cohort_2000"),
        "cohorts": sol.get("cohorts", []),
    }


def evaluate_all_schemes(
    m_ret: pd.DataFrame,
    annual_expense_usd: float,
    inflation_mode: str = "max_rent_pce",
    disaster_cut: float = 0.60,
    min_real_principal: float = 1.00,
    min_path_floor: float = 0.60,
    min_div_coverage: float = 0.50,
    cohort_scope: str = "all_2000_2017",
    extra_schemes: list[dict[str, Any]] | None = None,
    baselines_only: bool = False,
) -> list[dict[str, Any]]:
    """Solve exact minimum starting capital (both WITH disaster cut AND rigid 100% for savings delta)."""
    inf_idx = build_inflation_index(m_ret, inflation_mode=inflation_mode)
    base_defs = [s for s in CURATED_SCHEMES if s.get("is_baseline")] if baselines_only else list(CURATED_SCHEMES)
    all_defs = base_defs + (extra_schemes or [])
    return [
        evaluate_single_scheme(
            m_ret=m_ret,
            annual_expense_usd=annual_expense_usd,
            sc=sc,
            inflation_mode=inflation_mode,
            disaster_cut=disaster_cut,
            min_real_principal=min_real_principal,
            min_path_floor=min_path_floor,
            min_div_coverage=min_div_coverage,
            cohort_scope=cohort_scope,
            inf_idx=inf_idx,
        )
        for sc in all_defs
    ]


def _search_single_mode(
    m_ret: pd.DataFrame,
    inf_idx: np.ndarray,
    cohort_indices: list[int],
    b1_pool: list[str],
    b2_pool: list[str],
    search_mode: str,
    disaster_cut: float,
    min_real_principal: float,
    min_path_floor: float,
    min_div_coverage: float,
    max_single_weight: float,
    seed: int,
    n_global: int = 420,
    n_local: int = 120,
    warm_starts: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    """
    Minimax Dirichlet global sampling + local coordinate refinement for one withdrawal/rebalance mode.
    For `two_bucket`, also jointly optimizes `refill_target_yrs` in {3, 4, 5, 6}.
    """
    from retirement_buckets.engine.simulator import simulate_retirement_cohort

    rng = np.random.default_rng(seed)
    best_mult = 65.0
    best_cfg: dict[str, Any] | None = None
    refill_choices = [3.0, 4.0, 5.0, 6.0] if search_mode == "two_bucket" else [5.0]

    def _passes_fast(
        b1_w: dict[str, float], b2_w: dict[str, float], sh1: float, refill_yrs: float, mult: float
    ) -> bool:
        for ci in cohort_indices:
            r = simulate_retirement_cohort(
                m_ret,
                inf_idx,
                ci,
                mult,
                b1_w,
                b2_w,
                b1_init_share=sh1,
                disaster_cut=disaster_cut,
                mode=search_mode,
                refill_target_yrs=refill_yrs,
            )
            if (
                (not r["survived"])
                or (r["final_real_ratio"] < min_real_principal)
                or (r["min_real_ratio"] < min_path_floor)
                or (r.get("avg_div_coverage_pct", 0.0) < min_div_coverage)
            ):
                return False
        return True

    def _eval_cand(
        b1_w: dict[str, float], b2_w: dict[str, float], sh1: float, refill_yrs: float, cur_best: float
    ) -> float:
        eff: dict[str, float] = {}
        for k, v in b1_w.items():
            eff[k] = eff.get(k, 0.0) + sh1 * v
        for k, v in b2_w.items():
            eff[k] = eff.get(k, 0.0) + (1.0 - sh1) * v
        if max(eff.values()) > max_single_weight + 1e-4:
            return 999.0
        # Branch-and-bound pruning: immediately discard candidates worse than incumbent!
        if not _passes_fast(b1_w, b2_w, sh1, refill_yrs, cur_best - 0.05):
            return 999.0
        lo, hi = 6.0, cur_best - 0.05
        for _ in range(11):
            mid = 0.5 * (lo + hi)
            if _passes_fast(b1_w, b2_w, sh1, refill_yrs, mid):
                hi = mid
            else:
                lo = mid
        return hi

    def _rand_weights(pool: list[str], k_pick: int) -> dict[str, float]:
        chosen = [str(x) for x in rng.choice(pool, size=min(k_pick, len(pool)), replace=False)]
        raw = rng.dirichlet(np.ones(len(chosen)) * 1.4)
        q = np.maximum(np.round(raw * 20.0) / 20.0, 0.05)
        q = q / q.sum()
        return {chosen[i]: round(float(q[i]), 3) for i in range(len(chosen))}

    # Stage 0: Evaluate deterministic warm-start seeds (e.g., shrunk-covariance frontier) so branch-and-bound
    # prunes weak random candidates immediately and Historical Minimax is guaranteed <= Robust Recommended!
    for ws in warm_starts or []:
        b1_ws = {k: float(v) for k, v in (ws.get("b1_weights") or {}).items() if k in b1_pool and v > 0}
        b2_ws = {k: float(v) for k, v in (ws.get("b2_weights") or {}).items() if k in b2_pool and v > 0}
        if not b1_ws or not b2_ws:
            continue
        s1, s2 = sum(b1_ws.values()), sum(b2_ws.values())
        b1_ws = {k: round(v / s1, 4) for k, v in b1_ws.items()}
        b2_ws = {k: round(v / s2, 4) for k, v in b2_ws.items()}
        sh1_ws = float(ws.get("b1_init_share", 0.30))
        for rf_ws in (refill_choices if search_mode == "two_bucket" else [5.0]):
            m_val = _eval_cand(b1_ws, b2_ws, sh1_ws, rf_ws, best_mult)
            if m_val < best_mult:
                best_mult = m_val
                best_cfg = {
                    "b1_weights": b1_ws,
                    "b2_weights": b2_ws,
                    "b1_init_share": sh1_ws,
                    "refill_target_yrs": rf_ws,
                }

    # Stage 1: Global Dirichlet exploration across bucket splits, asset subsets & refill horizons
    for _ in range(n_global):
        sh1 = float(rng.choice([0.15, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45, 0.50, 0.55]))
        refill_yrs = float(rng.choice(refill_choices))
        min_k1 = min(len(b1_pool), max(1, int(np.ceil(sh1 / max(max_single_weight, 0.10)))))
        max_k1 = min(len(b1_pool), max(min_k1, 3))
        min_k2 = min(len(b2_pool), max(2, int(np.ceil((1.0 - sh1) / max(max_single_weight, 0.10)))))
        max_k2 = min(len(b2_pool), max(min_k2, 5))
        k1 = int(rng.integers(min_k1, max_k1 + 1)) if len(b1_pool) >= 1 else 1
        k2 = int(rng.integers(min_k2, max_k2 + 1)) if len(b2_pool) >= 1 else 1
        b1_w = _rand_weights(b1_pool, k1)
        b2_w = _rand_weights(b2_pool, k2)
        m_val = _eval_cand(b1_w, b2_w, sh1, refill_yrs, best_mult)
        if m_val < best_mult:
            best_mult = m_val
            best_cfg = {
                "b1_weights": b1_w,
                "b2_weights": b2_w,
                "b1_init_share": sh1,
                "refill_target_yrs": refill_yrs,
            }

    # Stage 2: Local coordinate refinement + asset-swap moves around the global incumbent
    if best_cfg is not None:
        for _ in range(n_local):
            sh1 = float(np.clip(best_cfg["b1_init_share"] + rng.choice([-0.05, 0.0, 0.05]), 0.10, 0.75))
            refill_yrs = (
                float(rng.choice(refill_choices))
                if (search_mode == "two_bucket" and rng.random() < 0.35)
                else best_cfg["refill_target_yrs"]
            )
            b1_c = dict(best_cfg["b1_weights"])
            b2_c = dict(best_cfg["b2_weights"])
            for d_map, pool in ((b1_c, b1_pool), (b2_c, b2_pool)):
                keys = list(d_map.keys())
                unused = [p for p in pool if p not in d_map]
                if unused and keys and rng.random() < 0.25:
                    # Try swapping one existing asset for an unselected asset from the universe
                    k_drop = str(rng.choice(keys))
                    k_add = str(rng.choice(unused))
                    d_map[k_add] = d_map.pop(k_drop)
                elif len(keys) >= 2:
                    k_a, k_b = [str(x) for x in rng.choice(keys, size=2, replace=False)]
                    delta = float(rng.choice([-0.05, 0.05]))
                    if d_map[k_a] + delta >= 0.05 and d_map[k_b] - delta >= 0.05:
                        d_map[k_a] = round(d_map[k_a] + delta, 3)
                        d_map[k_b] = round(d_map[k_b] - delta, 3)
            m_val = _eval_cand(b1_c, b2_c, sh1, refill_yrs, best_mult)
            if m_val < best_mult:
                best_mult = m_val
                best_cfg = {
                    "b1_weights": b1_c,
                    "b2_weights": b2_c,
                    "b1_init_share": sh1,
                    "refill_target_yrs": refill_yrs,
                }

    if best_cfg is None or best_mult >= 999.0:
        return None
    return best_cfg


def run_global_minimax_optimizer(
    m_ret: pd.DataFrame,
    annual_expense_usd: float,
    inflation_mode: str = "max_rent_pce",
    disaster_cut: float = 0.60,
    min_real_principal: float = 1.00,
    min_path_floor: float = 0.60,
    min_div_coverage: float = 0.50,
    cohort_scope: str = "all_2000_2017",
    allow_qld: bool = True,
    allow_trend_shield: bool = False,
    allow_brk: bool = True,
    allow_qqqi: bool = True,
    mode: str = "auto",
    max_single_weight: float = 0.25,
    allowed_tickers: list[str] | None = None,
) -> dict[str, Any]:
    """
    Joint Minimax Dirichlet + coordinate-refinement optimizer.
    When `mode == "auto"` (default), jointly searches BOTH `two_bucket` (with optimal refill horizon)
    AND `annual_rebal`, automatically selects whichever requires the MINIMUM starting capital `W0*`,
    while strictly enforcing `min_path_floor` on Bucket 1 + Bucket 2 (excluding Bucket 3) AND
    `min_div_coverage` direct cash-dividend funding of living expenses.
    """
    if allowed_tickers is not None and len(allowed_tickers) > 0:
        valid = [t for t in allowed_tickers if t in m_ret.columns]
        if not valid:
            return {"feasible": False, "reason": "所选资产池为空或无效，请至少选择 2 个资产。"}
        b1_pool = [t for t in valid if t in _B1_ELIGIBLE] or list(valid)
        b2_pool = [t for t in valid if t in _B2_ELIGIBLE] or list(valid)
        universe_desc = f"精选池 ({len(valid)} 标的：{', '.join(valid[:6])}{' 等' if len(valid) > 6 else ''})"
    else:
        b1_pool = ["QQQ", "XLG", "SPY"]
        if allow_brk:
            b1_pool.append("BRK-B")
        if allow_trend_shield:
            b1_pool.append("QQQ_MACRO")
        if allow_qld:
            b1_pool.append("QLD_MACRO" if allow_trend_shield else "QLD")

        b2_pool = ["GLD", "SGOV", "XLE", "XLP", "XLU", "SCHD", "MLPX", "BDC_TOP"]
        if allow_qqqi:
            b2_pool.append("QQQI")
        universe_desc = (
            f"允许QLD={'是' if allow_qld else '否'}，"
            f"BRK-B={'是' if allow_brk else '否'}，QQQI={'是' if allow_qqqi else '否'}"
        )

    cache_key = (
        inflation_mode,
        round(float(disaster_cut), 3),
        round(float(min_real_principal), 3),
        round(float(min_path_floor), 3),
        round(float(min_div_coverage), 3),
        cohort_scope,
        tuple(sorted(set(b1_pool))),
        tuple(sorted(set(b2_pool))),
        mode,
        round(float(max_single_weight), 3),
    )
    cached = _OPT_CACHE.get(cache_key)
    if cached is not None:
        return _rescale_scheme_usd(cached, annual_expense_usd)

    inf_idx = build_inflation_index(m_ret, inflation_mode=inflation_mode)

    dates = m_ret.index
    cohort_years = list(range(2000, 2018)) if cohort_scope == "all_2000_2017" else [2000]
    # Check hardest binding cohorts first (2008/2007 crash for path floor, 2000/2015 for principal) to prune 98%+ fast!
    priority = [2008, 2007, 2000, 2015, 2014, 2001, 2005]
    ordered_years = [y for y in priority if y in cohort_years] + [y for y in cohort_years if y not in priority]
    cohort_indices = [int(np.searchsorted(dates, pd.Timestamp(f"{yr}-01-31"))) for yr in ordered_years]

    def _clean_pct(d: dict[str, float]) -> dict[str, float]:
        s = sum(d.values())
        return {k: round(v / s, 3) for k, v in sorted(d.items(), key=lambda x: -x[1]) if v / s >= 0.03}

    def _build_and_eval(search_mode: str, cfg: dict[str, Any]) -> dict[str, Any]:
        mode_label = (
            f"双桶先后提取（补桶{int(cfg['refill_target_yrs'])}年）"
            if search_mode == "two_bucket"
            else "年度静态再平衡"
        )
        floor_txt = f" · 盘中≥{int(round(min_path_floor*100))}%" if min_path_floor > 0.0 else ""
        div_txt = f" · 分红≥{int(round(min_div_coverage*100))}%" if min_div_coverage > 0.0 else ""
        sc_def = {
            "id": f"auto_optimized_{search_mode}",
            "name": f"自动寻优方案 · {mode_label}（单资产≤{int(round(max_single_weight*100))}%{floor_txt}{div_txt}）",
            "short_name": f"自动寻优·{'双桶' if search_mode == 'two_bucket' else '年再平衡'}",
            "tag": "自动寻优",
            "risk_tier": "定制最优",
            "description": (
                f"系统在全历史 {cohort_scope} 起点、期末真实本金≥{min_real_principal:.2f}x"
                + (f"、全程前两桶≥{int(round(min_path_floor*100))}%" if min_path_floor > 0 else "")
                + (f"、分红直付生活费≥{int(round(min_div_coverage*100))}%" if min_div_coverage > 0 else "")
                + f" 的硬约束下联合寻优得到（{universe_desc}）。"
            ),
            "mode": search_mode,
            "b1_init_share": cfg["b1_init_share"],
            "refill_target_yrs": cfg["refill_target_yrs"],
            "b1_weights": _clean_pct(cfg["b1_weights"]),
            "b2_weights": _clean_pct(cfg["b2_weights"]),
            "is_baseline": False,
        }
        return evaluate_single_scheme(
            m_ret=m_ret,
            annual_expense_usd=annual_expense_usd,
            sc=sc_def,
            inflation_mode=inflation_mode,
            disaster_cut=disaster_cut,
            min_real_principal=min_real_principal,
            min_path_floor=min_path_floor,
            min_div_coverage=min_div_coverage,
            cohort_scope=cohort_scope,
            inf_idx=inf_idx,
        )

    # Build deterministic warm-start from the Shrunk-Covariance Robust frontier so Historical Minimax
    # always strictly dominates or matches Robust Recommended and prunes weak random trials faster.
    warm_starts: list[dict[str, Any]] = []
    combined_pool = sorted(set(b1_pool) | set(b2_pool))
    if len(combined_pool) >= 2:
        try:
            rob_seed = optimize_robust_covariance_scheme(
                m_ret=m_ret,
                annual_expense_usd=annual_expense_usd,
                inflation_mode=inflation_mode,
                disaster_cut=disaster_cut,
                min_real_principal=min_real_principal,
                min_path_floor=min_path_floor,
                min_div_coverage=min_div_coverage,
                cohort_scope=cohort_scope,
                max_single_weight=max_single_weight,
                allowed_tickers=combined_pool,
            )
            if rob_seed.get("feasible"):
                warm_starts.append(
                    {
                        "b1_weights": rob_seed["b1_weights"],
                        "b2_weights": rob_seed["b2_weights"],
                        "b1_init_share": rob_seed["b1_init_share"],
                    }
                )
        except Exception:
            pass

    modes_to_run = ["two_bucket", "annual_rebal"] if mode == "auto" else [mode]
    evaluated_by_mode: dict[str, dict[str, Any]] = {}
    for idx_m, m_name in enumerate(modes_to_run):
        cfg = _search_single_mode(
            m_ret=m_ret,
            inf_idx=inf_idx,
            cohort_indices=cohort_indices,
            b1_pool=b1_pool,
            b2_pool=b2_pool,
            search_mode=m_name,
            disaster_cut=disaster_cut,
            min_real_principal=min_real_principal,
            min_path_floor=min_path_floor,
            min_div_coverage=min_div_coverage,
            max_single_weight=max_single_weight,
            seed=2026 + idx_m * 17,
            n_global=420,
            n_local=130,
            warm_starts=warm_starts,
        )
        if cfg is not None:
            res_m = _build_and_eval(m_name, cfg)
            if res_m["feasible"]:
                evaluated_by_mode[m_name] = res_m

    if not evaluated_by_mode:
        return {"feasible": False, "reason": "当前约束下未找到可行解，请放宽单资产上限或勾选更多资产。"}

    def _rank_key(r: dict[str, Any]) -> tuple[float, float, float]:
        mm = float(r["min_multiple"]) if r["min_multiple"] is not None else 999.0
        c2000 = r.get("cohort_2000") or {}
        end_ratio = float(c2000.get("final_real_ratio", 0.0))
        max_dd = abs(float(c2000.get("max_real_dd", -1.0)))
        return (mm, -end_ratio, max_dd)

    best_mode_name = min(evaluated_by_mode.keys(), key=lambda m: _rank_key(evaluated_by_mode[m]))
    winner = dict(evaluated_by_mode[best_mode_name])
    winner["id"] = "auto_optimized"

    if mode == "auto" and len(evaluated_by_mode) == 2:
        tb_res = dict(evaluated_by_mode["two_bucket"])
        rebal_res = dict(evaluated_by_mode["annual_rebal"])
        tb_cap = tb_res.get("min_capital_usd") or 0.0
        rebal_cap = rebal_res.get("min_capital_usd") or 0.0
        winner["mode_comparison"] = {
            "selected_mode": best_mode_name,
            "two_bucket": tb_res,
            "annual_rebal": rebal_res,
            "capital_diff_usd": round(abs(tb_cap - rebal_cap), 0),
        }

    if len(_OPT_CACHE) > 64:
        _OPT_CACHE.clear()
    _OPT_CACHE[cache_key] = winner
    return _rescale_scheme_usd(winner, annual_expense_usd)


def optimize_robust_covariance_scheme(
    m_ret: pd.DataFrame,
    annual_expense_usd: float,
    inflation_mode: str = "max_rent_pce",
    disaster_cut: float = 0.60,
    min_real_principal: float = 1.00,
    min_path_floor: float = 0.60,
    min_div_coverage: float = 0.50,
    cohort_scope: str = "all_2000_2017",
    max_single_weight: float = 0.25,
    allowed_tickers: list[str] | None = None,
) -> dict[str, Any]:
    """
    Anti-Overfitting Institutional Recommended Allocation:
      1. Regime-balanced Shrunk Real Expected Returns (50% equal-half history + 50% economic prior).
      2. Ledoit-Wolf Shrunk Real Covariance Matrix (80% sample + 20% diagonal variance target).
      3. Hard Macro-Sector Caps AND strict single-asset cap `<= min(max_single_weight, 0.25)`.
      4. Sweeps a Shrunk-Sharpe / Low-Volatility / Dividend-Cashflow efficient frontier via exact SLSQP,
         splits into strict Bucket 1 (pure growth) & Bucket 2 (cashflow/defense), and picks the frontier
         point with the lowest verified starting capital satisfying `min_path_floor` AND `min_div_coverage`.
    """
    from scipy.optimize import minimize

    cols = [t for t in (allowed_tickers or DEFAULT_CURATED_UNIVERSE) if t in m_ret.columns]
    if len(cols) < 2:
        return {"feasible": False, "reason": "资产池标的不足，无法构建协方差分散组合。"}

    eff_single_cap = min(float(max_single_weight), 0.25)
    eff_single_cap = max(eff_single_cap, (1.10 / len(cols)))
    eff_single_cap = min(eff_single_cap, 1.0)

    cache_key = (
        inflation_mode,
        round(float(disaster_cut), 3),
        round(float(min_real_principal), 3),
        round(float(min_path_floor), 3),
        round(float(min_div_coverage), 3),
        cohort_scope,
        tuple(sorted(cols)),
        round(float(eff_single_cap), 3),
    )
    cached = _ROBUST_CACHE.get(cache_key)
    if cached is not None:
        return _rescale_scheme_usd(cached, annual_expense_usd)

    inf_idx = build_inflation_index(m_ret, inflation_mode=inflation_mode)
    mu_s, S_s = _shrunk_mu_cov(m_ret, inf_idx, cols)
    div_vec = np.array([ASSET_DIVIDEND_YIELDS.get(c, 0.0) for c in cols], dtype=float)
    n = len(cols)

    # Hard Macro-Sector Caps (gracefully scaled only if user unchecked so many sectors that caps sum < 1.15)
    base_sec_caps = {
        "tech_growth": 0.25,
        "quality_equity": 0.22,
        "dividend_equity": 0.20,
        "utilities_infra": 0.18,
        "energy_infra": 0.22,
        "private_credit": 0.18 if min_div_coverage >= 0.40 else 0.14,
        "gold_hedge": 0.22,
        "sovereign_rates": 0.36 if min_path_floor >= 0.70 else 0.30,
    }
    secs: dict[str, list[int]] = {}
    for i, c in enumerate(cols):
        sk, _ = ASSET_SECTOR_MAP.get(c, ("other", "其他"))
        secs.setdefault(sk, []).append(i)

    raw_cap_sum = sum(base_sec_caps.get(sk, 0.35) for sk in secs.keys())
    cap_scale = max(1.0, 1.15 / max(raw_cap_sum, 1e-6))

    cons: list[dict[str, Any]] = [{"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)}]
    for sk, idxs in secs.items():
        sc_cap = min(1.0, base_sec_caps.get(sk, 0.35) * cap_scale)
        cons.append({"type": "ineq", "fun": lambda w, ix=idxs, cp=sc_cap: float(cp - np.sum(w[ix]))})

    b1_ix = [i for i, c in enumerate(cols) if c in _B1_ELIGIBLE]
    b2_ix = [i for i, c in enumerate(cols) if c in _B2_ELIGIBLE]
    has_split = bool(b1_ix) and bool(b2_ix)
    if has_split:
        b1_lo = 0.18 if (min_path_floor >= 0.70 or min_div_coverage >= 0.50) else 0.25
        b1_hi = 0.40 if min_path_floor >= 0.70 else 0.50
        b1_max_possible = min(b1_hi, len(b1_ix) * eff_single_cap)
        if b1_max_possible >= b1_lo + 0.02:
            cons.append({"type": "ineq", "fun": lambda w, ix=b1_ix, lo=b1_lo: float(np.sum(w[ix]) - lo)})
            cons.append({"type": "ineq", "fun": lambda w, ix=b1_ix, hi=b1_max_possible: float(hi - np.sum(w[ix]))})

    # Sweep Shrunk-Sharpe / Low-Vol / High-Cashflow Covariance Efficient Frontier
    frontier_specs = [
        (0.0, 0.20, "均衡夏普前沿"),
        (1.6, 0.35, "稳健低波前沿"),
        (2.4, 0.65, "高息低波前沿"),
        (3.8, 0.90, "现金流防御前沿"),
        (6.0, 0.55, "全天候防灾前沿"),
        (9.0, 0.35, "极稳保底前沿"),
    ]

    best_candidate: dict[str, Any] | None = None
    best_mult = 999.0

    for vol_pen, div_bonus, f_tag in frontier_specs:
        def _obj(w: np.ndarray, vp: float = vol_pen, db: float = div_bonus) -> float:
            er = float(mu_s @ w) + db * float(div_vec @ w)
            vol = float(np.sqrt(max(float(w @ S_s @ w), 1e-8)))
            ent = -float(np.sum(w * np.log(np.maximum(w, 1e-6))))
            return -(er / vol - vp * vol + 0.035 * ent)

        res_opt = minimize(
            _obj,
            np.full(n, 1.0 / n, dtype=float),
            method="SLSQP",
            bounds=[(0.0, eff_single_cap)] * n,
            constraints=cons,
            options={"ftol": 1e-8, "maxiter": 180},
        )
        w = np.clip(res_opt.x if res_opt.success else np.full(n, 1.0 / n), 0.0, eff_single_cap)
        w = np.where(w >= 0.03, w, 0.0)
        if w.sum() <= 0:
            continue
        w = w / w.sum()

        if has_split:
            b1_raw = {cols[i]: float(w[i]) for i in b1_ix if w[i] >= 0.03}
            b2_raw = {cols[i]: float(w[i]) for i in b2_ix if w[i] >= 0.03}
        else:
            b1_raw = {cols[i]: float(w[i]) for i in range(n) if w[i] >= 0.03}
            b2_raw = dict(b1_raw)

        if not b1_raw or not b2_raw:
            continue

        sh1 = round(sum(b1_raw.values()), 3) if has_split else 0.50
        s1, s2 = sum(b1_raw.values()), sum(b2_raw.values())
        b1_w = {k: round(v / s1, 3) for k, v in sorted(b1_raw.items(), key=lambda x: -x[1])}
        b2_w = {k: round(v / s2, 3) for k, v in sorted(b2_raw.items(), key=lambda x: -x[1])}

        # Exact minimum capital check across (two_bucket / annual_rebal) & refill horizons
        for m_name in ("two_bucket", "annual_rebal"):
            ref_list = [3.0, 4.0, 5.0, 6.0] if m_name == "two_bucket" else [5.0]
            for ref in ref_list:
                sol = solve_minimum_capital(
                    m_ret=m_ret,
                    inf_idx=inf_idx,
                    b1_weights=b1_w,
                    b2_weights=b2_w,
                    b1_init_share=sh1,
                    disaster_cut=disaster_cut,
                    mode=m_name,
                    refill_target_yrs=ref,
                    min_real_principal=min_real_principal,
                    min_path_floor=min_path_floor,
                    min_div_coverage=min_div_coverage,
                    cohort_scope=cohort_scope,
                    include_full_diagnostics=False,
                )
                if sol["feasible"] and sol["min_multiple"] is not None and sol["min_multiple"] < best_mult:
                    best_mult = float(sol["min_multiple"])
                    best_candidate = {
                        "mode": m_name,
                        "b1_init_share": sh1,
                        "refill_target_yrs": ref,
                        "b1_weights": b1_w,
                        "b2_weights": b2_w,
                        "frontier_tag": f_tag,
                    }

    if best_candidate is None:
        return {"feasible": False, "reason": "当前资产池在行业硬约束、盘中底线与分红覆盖约束下未能找到可行解，请适当放宽分红比例或勾选更多高息/避险资产。"}

    mode_label = (
        f"双桶先后提取（补桶{int(best_candidate['refill_target_yrs'])}年）"
        if best_candidate["mode"] == "two_bucket"
        else "年度静态再平衡"
    )
    sc_def = {
        "id": "robust_recommended",
        "name": f"稳健推荐仓位 · 收益收缩 + 协方差 + 行业约束（{mode_label}）",
        "short_name": "稳健推荐·协方差分散",
        "tag": "抗过拟合推荐",
        "risk_tier": "低-中（均衡防过拟合）",
        "description": (
            f"防历史过拟合机构级配置（{best_candidate['frontier_tag']}）：采用前后半期平衡+先验收缩收益、"
            f"Ledoit-Wolf 收缩协方差矩阵及跨行业硬上限（单资产≤{int(round(eff_single_cap*100))}%"
            + (f"，分红直付≥{int(round(min_div_coverage*100))}%" if min_div_coverage > 0 else "")
            + "），不靠单押历史黑马，在多宏观象限下长期更稳健。"
        ),
        "mode": best_candidate["mode"],
        "b1_init_share": best_candidate["b1_init_share"],
        "refill_target_yrs": best_candidate["refill_target_yrs"],
        "b1_weights": best_candidate["b1_weights"],
        "b2_weights": best_candidate["b2_weights"],
        "is_baseline": False,
    }
    evaluated = evaluate_single_scheme(
        m_ret=m_ret,
        annual_expense_usd=annual_expense_usd,
        sc=sc_def,
        inflation_mode=inflation_mode,
        disaster_cut=disaster_cut,
        min_real_principal=min_real_principal,
        min_path_floor=min_path_floor,
        min_div_coverage=min_div_coverage,
        cohort_scope=cohort_scope,
        inf_idx=inf_idx,
    )
    if len(_ROBUST_CACHE) > 64:
        _ROBUST_CACHE.clear()
    _ROBUST_CACHE[cache_key] = evaluated
    return _rescale_scheme_usd(evaluated, annual_expense_usd)


def optimize_surplus_cagr(
    m_ret: pd.DataFrame,
    annual_expense_usd: float,
    base_min_multiple: float,
    base_b1_weights: dict[str, float],
    base_b2_weights: dict[str, float],
    base_b1_init_share: float,
    base_mode: str,
    base_refill_target_yrs: float,
    actual_capital_usd: float,
    allowed_tickers: list[str] | None = None,
    surplus_max_single: float = 0.35,
    inflation_mode: str = "max_rent_pce",
    disaster_cut: float = 0.60,
    cohort_scope: str = "all_2000_2017",
    cost_bps: float = 5.0,
) -> dict[str, Any]:
    """
    Once a retirement floor scheme `W0*` is chosen, ANY surplus starting capital
    `ΔW = max(0, actual_capital_usd - W0*)` does NOT increase living expenses `E0`;
    instead, `ΔW` is routed into a zero-withdrawal Pure-CAGR Growth Sleeve (Bucket 3),
    solved via exact SLSQP log-wealth maximization across all historical start cohorts.
    """
    from scipy.optimize import minimize

    from retirement_buckets.engine.simulator import simulate_retirement_cohort

    inf_idx = build_inflation_index(m_ret, inflation_mode=inflation_mode)
    dates = m_ret.index
    T = len(dates)

    base_cap_usd = round(float(base_min_multiple) * float(annual_expense_usd), 0)
    surplus_usd = round(max(0.0, float(actual_capital_usd) - base_cap_usd), 0)
    total_cap_usd = round(base_cap_usd + surplus_usd, 0)
    surplus_mult = surplus_usd / max(float(annual_expense_usd), 1.0)

    cols = [t for t in (allowed_tickers or DEFAULT_CURATED_UNIVERSE) if t in m_ret.columns]
    if not cols:
        cols = [t for t in DEFAULT_CURATED_UNIVERSE if t in m_ret.columns]

    n = len(cols)
    eff_cap = max(float(surplus_max_single), (1.0 / n) + 1e-6)
    eff_cap = min(eff_cap, 1.0)

    # Objective: Maximize average geometric Real CAGR across all start years in cohort_scope
    cohort_years = list(range(2000, 2018)) if cohort_scope == "all_2000_2017" else [2000]
    cohort_indices = [int(np.searchsorted(dates, pd.Timestamp(f"{yr}-01-31"))) for yr in cohort_years]

    R = m_ret[cols].to_numpy(dtype=float)
    inf_rel_log = np.log(inf_idx[-1] / np.maximum(inf_idx[cohort_indices], 1e-9))
    yrs_arr = (T - np.asarray(cohort_indices, dtype=float)) / 12.0

    def _neg_avg_real_cagr(w: np.ndarray) -> float:
        pr = R @ w
        log1p = np.log(np.maximum(1.0 + pr, 1e-6))
        csum = np.concatenate(([0.0], np.cumsum(log1p)))
        tot_log = csum[-1] - csum[cohort_indices]
        real_cagrs = np.exp((tot_log - inf_rel_log) / yrs_arr) - 1.0
        return -float(np.mean(real_cagrs))

    w0 = np.full(n, 1.0 / n, dtype=float)
    sol_opt = minimize(
        _neg_avg_real_cagr,
        w0,
        method="SLSQP",
        bounds=[(0.0, eff_cap)] * n,
        constraints={"type": "eq", "fun": lambda w: float(np.sum(w) - 1.0)},
        options={"ftol": 1e-9, "maxiter": 200},
    )
    w_raw = np.clip(sol_opt.x if sol_opt.success else w0, 0.0, eff_cap)
    w_raw = np.where(w_raw >= 0.01, w_raw, 0.0)
    if w_raw.sum() <= 0:
        w_raw = w0
    w_norm = w_raw / w_raw.sum()
    surplus_weights = {
        cols[i]: round(float(w_norm[i]), 4)
        for i in sorted(range(n), key=lambda idx: -w_norm[idx])
        if w_norm[i] >= 0.01
    }
    # Re-normalize clean dict to sum to 1.0
    sw_sum = sum(surplus_weights.values())
    surplus_weights = {k: round(v / sw_sum, 4) for k, v in surplus_weights.items()}

    # Exact zero-withdrawal annual-rebalancing simulator for the Surplus Pure-CAGR sleeve
    sw_cols = list(surplus_weights.keys())
    sw_vec = np.array([surplus_weights[k] for k in sw_cols], dtype=float)
    sw_vec = sw_vec / sw_vec.sum()
    R_sw = m_ret[sw_cols].to_numpy(dtype=float)
    cost_rate = cost_bps / 10_000.0

    def _sim_surplus_cohort(start_idx: int, return_series: bool = False) -> tuple[float, float, list[float]]:
        inf_rel = inf_idx[start_idx:] / inf_idx[start_idx]
        H = T - start_idx
        vals = sw_vec.copy()
        s_real: list[float] = []
        for t in range(H):
            vals = vals * (1.0 + R_sw[start_idx + t])
            if t % 12 == 11:
                tot = float(vals.sum())
                tgt = tot * sw_vec
                turnover = float(np.abs(tgt - vals).sum()) * 0.5
                tot = max(tot - turnover * cost_rate, 0.0)
                vals = tot * sw_vec
            if return_series:
                s_real.append(round(float(vals.sum() / inf_rel[t]) * surplus_mult, 4))
        end_real_ratio = float(vals.sum() / inf_rel[-1])
        real_cagr = (max(end_real_ratio, 1e-9) ** (12.0 / H)) - 1.0
        return end_real_ratio, real_cagr, s_real

    # Normalize base weights cleanly
    def _norm_w(d: dict[str, float]) -> dict[str, float]:
        pos = {k: float(v) for k, v in d.items() if float(v) > 0 and k in m_ret.columns}
        s = sum(pos.values())
        return {k: v / s for k, v in pos.items()} if s > 0 else {}

    b1_clean = _norm_w(base_b1_weights)
    b2_clean = _norm_w(base_b2_weights)

    # Cohort 2000 full trajectory (Base + Surplus)
    ci_2000 = int(np.searchsorted(dates, pd.Timestamp("2000-01-31")))
    base_2000 = simulate_retirement_cohort(
        m_ret,
        inf_idx,
        ci_2000,
        float(base_min_multiple),
        b1_clean,
        b2_clean,
        b1_init_share=float(base_b1_init_share),
        disaster_cut=float(disaster_cut),
        mode=base_mode,
        refill_target_yrs=float(base_refill_target_yrs),
        return_series=True,
    )
    surp_2000_ratio, surp_2000_cagr, b3_series = _sim_surplus_cohort(ci_2000, return_series=True)

    bs = base_2000.get("series") or {}
    s_dates = bs.get("dates", [])
    b1_s = bs.get("b1_real_mult", [])
    b2_s = bs.get("b2_real_mult", [])
    d_flags = bs.get("disaster_flag", [])
    tot_s = [round(b1_s[i] + b2_s[i] + b3_series[i], 4) for i in range(len(s_dates))]

    # Blended 2000 max real drawdown
    peak_tot = 1e-9
    max_dd_blend = 0.0
    for val in tot_s:
        peak_tot = max(peak_tot, val)
        max_dd_blend = min(max_dd_blend, val / peak_tot - 1.0)

    # Evaluate ALL 2000..2022 cohorts (Base + Surplus + Blended)
    cohorts_out = []
    scope_surp_cagrs = []
    for yr in range(2000, 2023):
        ci = int(np.searchsorted(dates, pd.Timestamp(f"{yr}-01-31")))
        if T - ci < 36:
            continue
        horizon_yrs = round((T - ci) / 12.0, 1)
        rb = simulate_retirement_cohort(
            m_ret,
            inf_idx,
            ci,
            float(base_min_multiple),
            b1_clean,
            b2_clean,
            b1_init_share=float(base_b1_init_share),
            disaster_cut=float(disaster_cut),
            mode=base_mode,
            refill_target_yrs=float(base_refill_target_yrs),
        )
        s_ratio, s_cagr, _ = _sim_surplus_cohort(ci, return_series=False)
        if yr in cohort_years:
            scope_surp_cagrs.append(s_cagr)

        base_end_usd = float(rb["final_real_ratio"]) * base_cap_usd
        surp_end_usd = s_ratio * surplus_usd
        blend_end_usd = base_end_usd + surp_end_usd
        blend_ratio = blend_end_usd / max(total_cap_usd, 1.0)

        cohorts_out.append(
            {
                "start_year": yr,
                "horizon_years": horizon_yrs,
                "in_constraint_scope": yr in cohort_years,
                "survived": bool(rb["survived"]),
                "base_final_real_ratio": round(float(rb["final_real_ratio"]), 4),
                "surplus_final_real_ratio": round(float(s_ratio), 4),
                "blended_final_real_ratio": round(float(blend_ratio), 4),
                "blended_end_real_usd": round(float(blend_end_usd), 0),
            }
        )

    horizon_2000 = (T - ci_2000) / 12.0
    base_2000_end_usd = round(float(base_2000["final_real_ratio"]) * base_cap_usd, 0)
    surp_2000_end_usd = round(surp_2000_ratio * surplus_usd, 0)
    blend_2000_end_usd = round(base_2000_end_usd + surp_2000_end_usd, 0)
    base_2000_cagr = (max(float(base_2000["final_real_ratio"]), 1e-9) ** (1.0 / horizon_2000)) - 1.0
    blend_2000_ratio = blend_2000_end_usd / max(total_cap_usd, 1.0)
    blend_2000_cagr = (max(blend_2000_ratio, 1e-9) ** (1.0 / horizon_2000)) - 1.0

    # Merged practical brokerage allocation (Base B1 + Base B2 + Surplus B3)
    sh1 = float(base_b1_init_share)
    base_usd_by_tk: dict[str, float] = {}
    for k, v in b1_clean.items():
        base_usd_by_tk[k] = base_usd_by_tk.get(k, 0.0) + base_cap_usd * sh1 * v
    for k, v in b2_clean.items():
        base_usd_by_tk[k] = base_usd_by_tk.get(k, 0.0) + base_cap_usd * (1.0 - sh1) * v

    surp_usd_by_tk: dict[str, float] = {k: surplus_usd * v for k, v in surplus_weights.items()}
    all_tks = sorted(set(base_usd_by_tk.keys()) | set(surp_usd_by_tk.keys()))
    merged_rows = []
    for tk in all_tks:
        bu = round(base_usd_by_tk.get(tk, 0.0), 0)
        su = round(surp_usd_by_tk.get(tk, 0.0), 0)
        tu = round(bu + su, 0)
        merged_rows.append(
            {
                "ticker": tk,
                "base_usd": bu,
                "surplus_usd": su,
                "total_usd": tu,
                "total_weight": round(tu / max(total_cap_usd, 1.0), 4),
            }
        )
    merged_rows.sort(key=lambda r: -r["total_usd"])

    return {
        "base_capital_usd": base_cap_usd,
        "surplus_usd": surplus_usd,
        "total_capital_usd": total_cap_usd,
        "surplus_share": round(surplus_usd / max(total_cap_usd, 1.0), 4),
        "surplus_max_single_used": round(eff_cap, 3),
        "surplus_weights": surplus_weights,
        "surplus_avg_real_cagr": round(float(np.mean(scope_surp_cagrs)), 4) if scope_surp_cagrs else 0.0,
        "surplus_2000_real_cagr": round(float(surp_2000_cagr), 4),
        "surplus_2000_end_real_usd": surp_2000_end_usd,
        "base_2000_end_real_usd": base_2000_end_usd,
        "blended_2000_end_real_usd": blend_2000_end_usd,
        "base_2000_real_cagr": round(float(base_2000_cagr), 4),
        "blended_2000_real_cagr": round(float(blend_2000_cagr), 4),
        "blended_2000_max_real_dd": round(float(max_dd_blend), 4),
        "merged_allocation": merged_rows,
        "series": {
            "dates": s_dates,
            "b1_real_mult": b1_s,
            "b2_real_mult": b2_s,
            "b3_real_mult": b3_series,
            "total_real_mult": tot_s,
            "disaster_flag": d_flags,
        },
        "cohorts": cohorts_out,
    }
