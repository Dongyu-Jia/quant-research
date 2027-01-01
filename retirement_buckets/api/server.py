"""FastAPI server for the standalone Retirement Two-Bucket & Minimum-Capital Planner."""

from __future__ import annotations

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from retirement_buckets.api.schemas import (
    AutoOptimizeRequest,
    CustomBucketRequest,
    PlanAnalyzeRequest,
    SurplusCagrRequest,
)
from retirement_buckets.config import ASSET_METADATA, RB_ROOT
from retirement_buckets.data.historical_panel import load_historical_dataset
from retirement_buckets.engine.schemes import (
    _rescale_scheme_usd,
    evaluate_all_schemes,
    evaluate_single_scheme,
    optimize_robust_covariance_scheme,
    optimize_surplus_cagr,
    run_global_minimax_optimizer,
)

_ANALYZE_CACHE: dict[tuple, list[dict]] = {}
_SURPLUS_CACHE: dict[tuple, dict] = {}

app = FastAPI(
    title="Retirement Two-Bucket Minimum-Capital Planner (2000–2026)",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _resolve_annual_expense(req: PlanAnalyzeRequest, meta: dict) -> dict:
    inc = meta["income"]
    if req.income_basis == "personal":
        base = float(inc["personal_median_usd"])
        yr = inc["personal_year"]
        annual = base * float(req.income_multiplier)
        label = f"美国个人中位收入 (${base:,.0f}, {yr}) × {req.income_multiplier:.2f}倍"
    elif req.income_basis == "custom":
        base = float(req.custom_annual_expense)
        annual = base
        label = f"自定义年生活费 (${annual:,.0f}/年)"
    else:
        base = float(inc["household_median_usd"])
        yr = inc["household_year"]
        annual = base * float(req.income_multiplier)
        label = f"美国家庭中位收入 (${base:,.0f}, {yr}) × {req.income_multiplier:.2f}倍"
    return {
        "income_basis": req.income_basis,
        "income_multiplier": float(req.income_multiplier),
        "base_income_usd": round(base, 0),
        "annual_expense_usd": round(annual, 0),
        "monthly_expense_usd": round(annual / 12.0, 0),
        "disaster_monthly_usd": round((annual / 12.0) * float(req.disaster_cut), 0),
        "label": label,
    }


@app.get("/api/health")
def api_health() -> dict:
    return {"status": "ok", "service": "retirement_buckets"}


def _clean_meta(meta: dict) -> dict:
    """Filter cached metadata tables to active non-single-stock universe."""
    out = dict(meta)
    if "asset_stats" in out:
        out["asset_stats"] = [
            row for row in out["asset_stats"]
            if row.get("ticker") in ASSET_METADATA
            and not str(row.get("ticker", "")).endswith(("_SMA", "_MACRO"))
        ]
    return out


@app.get("/api/meta")
def api_meta(force_refresh: bool = False) -> dict:
    try:
        ds = load_historical_dataset(force_refresh=force_refresh)
        return _clean_meta(ds["meta"])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/analyze")
def api_analyze(req: PlanAnalyzeRequest) -> dict:
    try:
        ds = load_historical_dataset()
        m_ret = ds["monthly_returns"]
        meta = _clean_meta(ds["meta"])
        expense = _resolve_annual_expense(req, meta)
        cache_key = (
            req.inflation_mode,
            round(float(req.disaster_cut), 4),
            round(float(req.min_real_principal), 4),
            round(float(req.min_path_floor), 4),
            round(float(req.min_div_coverage), 4),
            req.cohort_scope,
            bool(req.baselines_only),
        )
        cached = _ANALYZE_CACHE.get(cache_key)
        if cached is not None:
            schemes = [_rescale_scheme_usd(sc, expense["annual_expense_usd"]) for sc in cached]
        else:
            schemes = evaluate_all_schemes(
                m_ret=m_ret,
                annual_expense_usd=expense["annual_expense_usd"],
                inflation_mode=req.inflation_mode,
                disaster_cut=req.disaster_cut,
                min_real_principal=req.min_real_principal,
                min_path_floor=req.min_path_floor,
                min_div_coverage=req.min_div_coverage,
                cohort_scope=req.cohort_scope,
                baselines_only=req.baselines_only,
            )
            if len(_ANALYZE_CACHE) >= 64:
                _ANALYZE_CACHE.clear()
            _ANALYZE_CACHE[cache_key] = schemes
        return {
            "meta": meta,
            "expense": expense,
            "params": req.model_dump(),
            "schemes": schemes,
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/custom")
def api_custom(req: CustomBucketRequest) -> dict:
    try:
        ds = load_historical_dataset()
        m_ret = ds["monthly_returns"]
        meta = ds["meta"]
        expense = _resolve_annual_expense(req, meta)
        custom_def = {
            "id": "custom_user",
            "name": req.name or "我的自定义双桶方案",
            "short_name": "自定义方案",
            "tag": "自定义",
            "risk_tier": "自定义",
            "description": f"用户自定义：桶1占比 {int(round(req.b1_init_share*100))}%（{'双桶' if req.mode=='two_bucket' else '年度再平衡'}），补桶目标 {req.refill_target_yrs:.1f} 年生活费。",
            "mode": req.mode,
            "b1_init_share": req.b1_init_share,
            "refill_target_yrs": req.refill_target_yrs,
            "b1_weights": req.b1_weights,
            "b2_weights": req.b2_weights,
            "is_baseline": False,
        }
        evaluated = evaluate_single_scheme(
            m_ret=m_ret,
            annual_expense_usd=expense["annual_expense_usd"],
            sc=custom_def,
            inflation_mode=req.inflation_mode,
            disaster_cut=req.disaster_cut,
            min_real_principal=req.min_real_principal,
            min_path_floor=req.min_path_floor,
            min_div_coverage=req.min_div_coverage,
            cohort_scope=req.cohort_scope,
        )
        return {"expense": expense, "scheme": evaluated}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/optimize")
def api_optimize(req: AutoOptimizeRequest) -> dict:
    try:
        ds = load_historical_dataset()
        m_ret = ds["monthly_returns"]
        meta = ds["meta"]
        expense = _resolve_annual_expense(req, meta)
        opt = run_global_minimax_optimizer(
            m_ret=m_ret,
            annual_expense_usd=expense["annual_expense_usd"],
            inflation_mode=req.inflation_mode,
            disaster_cut=req.disaster_cut,
            min_real_principal=req.min_real_principal,
            min_path_floor=req.min_path_floor,
            min_div_coverage=req.min_div_coverage,
            cohort_scope=req.cohort_scope,
            allow_qld=req.allow_qld,
            allow_trend_shield=req.allow_trend_shield,
            allow_brk=req.allow_brk,
            allow_qqqi=req.allow_qqqi,
            mode=req.mode,
            max_single_weight=req.max_single_weight,
            allowed_tickers=req.allowed_tickers,
        )
        robust = optimize_robust_covariance_scheme(
            m_ret=m_ret,
            annual_expense_usd=expense["annual_expense_usd"],
            inflation_mode=req.inflation_mode,
            disaster_cut=req.disaster_cut,
            min_real_principal=req.min_real_principal,
            min_path_floor=req.min_path_floor,
            min_div_coverage=req.min_div_coverage,
            cohort_scope=req.cohort_scope,
            max_single_weight=req.max_single_weight,
            allowed_tickers=req.allowed_tickers,
        )
        return {"expense": expense, "scheme": opt, "robust_scheme": robust}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/surplus")
def api_surplus(req: SurplusCagrRequest) -> dict:
    try:
        ds = load_historical_dataset()
        m_ret = ds["monthly_returns"]
        meta = ds["meta"]
        expense = _resolve_annual_expense(req, meta)
        cache_key = (
            round(float(expense["annual_expense_usd"]), 0),
            round(float(req.base_min_multiple), 4),
            tuple(sorted((k, round(float(v), 4)) for k, v in req.base_b1_weights.items())),
            tuple(sorted((k, round(float(v), 4)) for k, v in req.base_b2_weights.items())),
            round(float(req.base_b1_init_share), 4),
            req.base_mode,
            round(float(req.base_refill_target_yrs), 2),
            round(float(req.actual_capital_usd), 0),
            tuple(sorted(req.allowed_tickers or [])),
            round(float(req.surplus_max_single), 4),
            req.inflation_mode,
            round(float(req.disaster_cut), 4),
            req.cohort_scope,
        )
        cached = _SURPLUS_CACHE.get(cache_key)
        if cached is not None:
            return {"expense": expense, "surplus": cached}
        res = optimize_surplus_cagr(
            m_ret=m_ret,
            annual_expense_usd=expense["annual_expense_usd"],
            base_min_multiple=req.base_min_multiple,
            base_b1_weights=req.base_b1_weights,
            base_b2_weights=req.base_b2_weights,
            base_b1_init_share=req.base_b1_init_share,
            base_mode=req.base_mode,
            base_refill_target_yrs=req.base_refill_target_yrs,
            actual_capital_usd=req.actual_capital_usd,
            allowed_tickers=req.allowed_tickers,
            surplus_max_single=req.surplus_max_single,
            inflation_mode=req.inflation_mode,
            disaster_cut=req.disaster_cut,
            cohort_scope=req.cohort_scope,
        )
        if len(_SURPLUS_CACHE) >= 64:
            _SURPLUS_CACHE.clear()
        _SURPLUS_CACHE[cache_key] = res
        return {"expense": expense, "surplus": res}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# Serve built viral Mobile Passport frontend at `/mobile/` when `retirement_buckets/mobile_ui/dist` exists
MOBILE_DIST_DIR = RB_ROOT / "mobile_ui" / "dist"
if (MOBILE_DIST_DIR / "assets").exists():
    app.mount("/mobile/assets", StaticFiles(directory=str(MOBILE_DIST_DIR / "assets")), name="mobile_assets")


@app.get("/mobile")
def redirect_mobile_slash():
    return RedirectResponse(url="mobile/", status_code=307)


@app.get("/mobile/{full_path:path}")
def serve_mobile_spa(full_path: str):
    asset_file = MOBILE_DIST_DIR / full_path
    if full_path and asset_file.is_file():
        return FileResponse(str(asset_file))
    index_file = MOBILE_DIST_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return {"message": "Mobile UI not built yet. Run `cd retirement_buckets/mobile_ui && npm run build`."}


# Serve built React frontend when `retirement_buckets/ui/dist` exists
UI_DIST_DIR = RB_ROOT / "ui" / "dist"
if (UI_DIST_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(UI_DIST_DIR / "assets")), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API route not found")
    index_file = UI_DIST_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return {"message": "Retirement Buckets API running. Build UI in retirement_buckets/ui/."}
