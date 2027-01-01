"""FastAPI application serving Track 1 Quant Wealth Management endpoints and built React UI."""

from __future__ import annotations

import base64
import os
import secrets
import pandas as pd
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from wealth_management.api.schemas import (
    ActivateStrategyRequest,
    BacktestRequest,
    BrokerConfig,
    ExecuteOrdersRequest,
    ExpectedReturnsRequest,
    MuAccuracyAuditRequest,
    OptimizeRequest,
    PlaygroundAnalyzeRequest,
    RebalancePlanRequest,
    ResetSimRequest,
    RiskModelRequest,
    SaveStrategyRequest,
    UniverseFilterRequest,
    UniverseOverviewRequest,
    ValidateTickerRequest,
)
from wealth_management.config import (
    ALPACA_API_KEY,
    ALPACA_API_SECRET,
    IBKR_CLIENT_ID,
    IBKR_HOST,
    IBKR_PORT,
    MAX_UNIVERSE_SIZE,
    WM_ACCESS_PASSWORD,
    WM_ROOT,
)
from wealth_management.execution.broker import (
    AlpacaBroker,
    BrokerAdapter,
    IBKRBroker,
    PaperSimBroker,
    read_audit_log,
)
from wealth_management.execution.rebalancer import build_rebalance_plan
from wealth_management.data.fundamentals import fetch_snapshots_batch, fetch_ticker_snapshot
from wealth_management.data.market_data import (
    compute_returns,
    fetch_ohlcv_bundle,
    fetch_price_matrix,
    get_current_risk_free_rate,
)
from wealth_management.data.universe import (
    CANDIDATE_CATALOG,
    PRESET_UNIVERSES,
    UniverseFilterRules,
    compute_universe_overview,
    filter_candidate_universe,
)
from wealth_management.models.expected_returns import (
    DEFAULT_SOURCE_WEIGHTS,
    compute_expected_returns_panel,
    detect_llm_provider,
)
from wealth_management.models.playground import run_playground_analysis
from wealth_management.models.mu_accuracy import run_mu_accuracy_audit
from wealth_management.models.optimizer import run_portfolio_optimization
from wealth_management.models.risk import build_risk_model
from wealth_management.models.valuation_pit import get_ticker_valuation_history
from wealth_management.portfolios.backtest import run_walk_forward_backtest
from wealth_management.portfolios.strategies import (
    delete_strategy,
    load_strategies,
    set_active_strategy,
    upsert_strategy,
)

app = FastAPI(
    title="Quant Research · Track 1 Wealth Management API",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def optional_cloud_basic_auth(request: Request, call_next):
    """
    When deployed to cloud platforms with `WM_ACCESS_PASSWORD` set in env,
    require HTTP Basic Auth for all UI and API routes except `/api/health`.
    Locally (when unset), access is frictionless.
    """
    required_pw = os.getenv("WM_ACCESS_PASSWORD", WM_ACCESS_PASSWORD).strip()
    if not required_pw or request.url.path == "/api/health":
        return await call_next(request)

    auth = request.headers.get("Authorization", "")
    if auth.startswith("Basic "):
        try:
            decoded = base64.b64decode(auth[6:]).decode("utf-8")
            _, password = decoded.split(":", 1)
            if secrets.compare_digest(password, required_pw):
                return await call_next(request)
        except Exception:
            pass

    return Response(
        status_code=401,
        headers={"WWW-Authenticate": 'Basic realm="Quant Research Workbench"'},
        content="Authentication required.",
    )


def _make_broker(cfg: BrokerConfig) -> BrokerAdapter:
    b = cfg.broker.lower().strip()
    if b == "ibkr":
        return IBKRBroker(
            host=cfg.ibkr_host or IBKR_HOST,
            port=cfg.ibkr_port or IBKR_PORT,
            client_id=cfg.ibkr_client_id or IBKR_CLIENT_ID,
            account=cfg.ibkr_account,
        )
    if b == "alpaca":
        return AlpacaBroker(
            api_key=(cfg.alpaca_api_key or ALPACA_API_KEY),
            api_secret=(cfg.alpaca_api_secret or ALPACA_API_SECRET),
            paper=cfg.alpaca_paper,
        )
    return PaperSimBroker(initial_cash=cfg.sim_initial_cash)


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "max_universe_size": MAX_UNIVERSE_SIZE,
        "risk_free_rate": round(get_current_risk_free_rate(), 5),
        "llm_provider": detect_llm_provider(),
    }


@app.get("/api/universe/catalog")
def get_catalog() -> dict:
    asset_classes = sorted({c["asset_class"] for c in CANDIDATE_CATALOG})
    return {
        "max_universe_size": MAX_UNIVERSE_SIZE,
        "presets": PRESET_UNIVERSES,
        "catalog": CANDIDATE_CATALOG,
        "asset_classes": asset_classes,
        "default_source_weights": DEFAULT_SOURCE_WEIGHTS,
    }


@app.post("/api/universe/filter")
def api_filter_universe(req: UniverseFilterRequest) -> dict:
    try:
        rules = UniverseFilterRules(
            asset_type=req.asset_type,
            asset_classes=req.asset_classes,
            min_dollar_volume_m=req.min_dollar_volume_m,
            min_history_years=req.min_history_years,
            max_annual_vol=req.max_annual_vol,
            require_positive_fcf=req.require_positive_fcf,
            max_assets=req.max_assets,
        )
        items = filter_candidate_universe(rules)
        return {"count": len(items), "tickers": [x["ticker"] for x in items], "assets": items}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/universe/validate-ticker")
def api_validate_ticker(req: ValidateTickerRequest) -> dict:
    sym = req.ticker.strip().upper()
    if not sym:
        raise HTTPException(status_code=400, detail="Ticker cannot be empty")
    try:
        snap = fetch_ticker_snapshot(sym)
        if not snap.get("price"):
            raise HTTPException(status_code=404, detail=f"未找到有效交易标的: {sym}")
        return {
            "ticker": sym,
            "name": snap.get("name", sym),
            "asset_type": "ETF" if snap.get("is_etf") else "STOCK",
            "asset_class": snap.get("sector", "Other"),
            "price": snap.get("price"),
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"无法获取 {sym} 数据: {exc}") from exc


@app.post("/api/universe/overview")
def api_universe_overview(req: UniverseOverviewRequest) -> dict:
    try:
        return compute_universe_overview(req.tickers, lookback_years=req.lookback_years)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/risk/model")
def api_risk_model(req: RiskModelRequest) -> dict:
    try:
        bundle = fetch_ohlcv_bundle(req.tickers, years=req.lookback_years)
        rets = compute_returns(bundle["close"])
        risk = build_risk_model(
            returns=rets,
            vol_model=req.vol_model,
            cov_model=req.cov_model,
            blend_weights=(req.w_short, req.w_long, req.w_crisis),
            ohlc=bundle,
        )
        tickers = risk["tickers"]
        return {
            "tickers": tickers,
            "vol_model": risk["vol_model"],
            "cov_model": risk["cov_model"],
            "blend_weights": risk["blend_weights"],
            "per_asset_vols": risk["per_asset_vols"],
            "diagnostics": risk["diagnostics"],
            "portfolio_vol_history": risk["portfolio_vol_history"],
            "covariance": {
                "tickers": tickers,
                "matrix": risk["cov_df"].loc[tickers, tickers].round(6).values.tolist(),
            },
            "correlation": {
                "tickers": tickers,
                "matrix": risk["corr_df"].loc[tickers, tickers].round(4).values.tolist(),
            },
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/expected-returns")
def api_expected_returns(req: ExpectedReturnsRequest) -> dict:
    try:
        bundle = fetch_ohlcv_bundle(req.tickers, years=req.lookback_years)
        rets = compute_returns(bundle["close"])
        risk = build_risk_model(
            returns=rets,
            vol_model=req.vol_model,
            cov_model=req.cov_model,
            blend_weights=(req.w_short, req.w_long, req.w_crisis),
            ohlc=bundle,
            fast_mode=(req.vol_model not in {"garch_11", "gjr_garch"}),
        )
        tickers = risk["tickers"]
        rf = get_current_risk_free_rate()
        snaps = fetch_snapshots_batch(tickers)
        prices_5y = (
            bundle["close"][tickers]
            if req.lookback_years >= 5
            else fetch_price_matrix(tickers, years=5)
        )

        panel = compute_expected_returns_panel(
            tickers=tickers,
            cov_df=risk["cov_df"],
            snapshots=snaps,
            risk_free_rate=rf,
            source_weights=req.source_weights,
            aggregation_mode=req.aggregation_mode,
            prior_mode=req.prior_mode,
            risk_aversion=req.risk_aversion,
            deduct_sbc=req.deduct_sbc,
            valuation_metric=req.valuation_metric,
            fcf_probs=(req.prob_bull, req.prob_base, req.prob_bear),
            use_live_42_snapshot=req.use_live_42_snapshot,
            as_of_date=pd.Timestamp(rets.index[-1]),
            prices_df=prices_5y,
            subjective_targets=req.subjective_targets,
            run_llm=req.run_llm,
            force_refresh_llm=req.force_refresh_llm,
            gemini_api_key=req.gemini_api_key,
            openai_api_key=req.openai_api_key,
            finnhub_api_key=req.finnhub_api_key,
        )
        return {
            "tickers": panel["tickers"],
            "risk_free_rate": round(rf, 5),
            "aggregation_mode": panel["aggregation_mode"],
            "source_weights": panel["source_weights"],
            "llm_status": panel["llm_status"],
            "rows": panel["rows"],
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/expected-returns/audit")
def api_expected_returns_audit(req: MuAccuracyAuditRequest) -> dict:
    try:
        clean_syms = [t.strip().upper() for t in req.tickers]
        is_stock_map, _ = _resolve_asset_metadata_maps(clean_syms)
        market_cap_map: dict[str, float] | None = None
        if req.prior_mode == "market_cap":
            snaps = fetch_snapshots_batch(clean_syms)
            market_cap_map = {
                s: float(snaps.get(s, {}).get("market_cap") or snaps.get(s, {}).get("total_assets") or 0.0)
                for s in clean_syms
            }
        return run_mu_accuracy_audit(
            tickers=clean_syms,
            audit_years=req.audit_years,
            lookback_years=req.lookback_years,
            vol_model=req.vol_model,
            cov_model=req.cov_model,
            blend_weights=(req.w_short, req.w_long, req.w_crisis),
            source_weights=req.source_weights,
            prior_mode=req.prior_mode,
            risk_aversion=req.risk_aversion,
            deduct_sbc=req.deduct_sbc,
            valuation_metric=req.valuation_metric,
            exclude_leveraged=req.exclude_leveraged,
            is_stock_map=is_stock_map,
            market_cap_map=market_cap_map,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/expected-returns/history/{ticker}")
def api_ticker_valuation_history(
    ticker: str,
    years: int = 10,
    deduct_sbc: bool = True,
    valuation_metric: str = "fcf",
) -> dict:
    try:
        sym = ticker.strip().upper()
        years_clamped = max(3, min(15, int(years)))
        is_stock_map, _ = _resolve_asset_metadata_maps([sym])
        return get_ticker_valuation_history(
            ticker=sym,
            years=years_clamped,
            deduct_sbc=deduct_sbc,
            is_stock=is_stock_map.get(sym),
            valuation_metric=valuation_metric,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _resolve_asset_metadata_maps(tickers: list[str], snaps: dict[str, dict] | None = None) -> tuple[dict[str, bool], dict[str, str]]:
    """Map each ticker to (is_stock, sector_group) using curated catalog first and yfinance snapshot fallback."""
    cat_map = {c["ticker"]: c for c in CANDIDATE_CATALOG}
    need_snaps = [t for t in tickers if t not in cat_map]
    loaded_snaps = dict(snaps or {})
    if need_snaps:
        missing = [t for t in need_snaps if t not in loaded_snaps]
        if missing:
            loaded_snaps.update(fetch_snapshots_batch(missing))

    is_stock_map: dict[str, bool] = {}
    sector_map: dict[str, str] = {}
    for sym in tickers:
        cat = cat_map.get(sym)
        snap = loaded_snaps.get(sym, {})
        if cat:
            is_stock_map[sym] = cat["asset_type"] == "STOCK"
            sector_map[sym] = cat["asset_class"]
        else:
            is_stock_map[sym] = not bool(snap.get("is_etf", False))
            sector_map[sym] = str(snap.get("sector") or ("ETF" if not is_stock_map[sym] else "Equity"))
    return is_stock_map, sector_map


@app.post("/api/optimize")
def api_optimize(req: OptimizeRequest) -> dict:
    try:
        bundle = fetch_ohlcv_bundle(req.tickers, years=req.lookback_years)
        rets = compute_returns(bundle["close"])
        risk = build_risk_model(
            returns=rets,
            vol_model=req.vol_model,
            cov_model=req.cov_model,
            blend_weights=(req.w_short, req.w_long, req.w_crisis),
            ohlc=bundle,
            fast_mode=(req.vol_model not in {"garch_11", "gjr_garch"}),
        )
        tickers = risk["tickers"]
        rf = get_current_risk_free_rate()
        snaps: dict[str, dict] | None = None

        if req.mu_override and all(t in req.mu_override for t in tickers):
            mu_series = pd.Series({t: float(req.mu_override[t]) for t in tickers}, index=tickers)
            er_rows = None
        else:
            snaps = fetch_snapshots_batch(tickers)
            prices_5y = (
                bundle["close"][tickers]
                if req.lookback_years >= 5
                else fetch_price_matrix(tickers, years=5)
            )
            panel = compute_expected_returns_panel(
                tickers=tickers,
                cov_df=risk["cov_df"],
                snapshots=snaps,
                risk_free_rate=rf,
                source_weights=req.source_weights,
                aggregation_mode=req.aggregation_mode,
                prior_mode=req.prior_mode,
                risk_aversion=req.risk_aversion,
                deduct_sbc=req.deduct_sbc,
                valuation_metric=req.valuation_metric,
                fcf_probs=(req.prob_bull, req.prob_base, req.prob_bear),
                use_live_42_snapshot=req.use_live_42_snapshot,
                as_of_date=pd.Timestamp(rets.index[-1]),
                prices_df=prices_5y,
                subjective_targets=req.subjective_targets,
                run_llm=req.run_llm,
                force_refresh_llm=req.force_refresh_llm,
                gemini_api_key=req.gemini_api_key,
                openai_api_key=req.openai_api_key,
                finnhub_api_key=req.finnhub_api_key,
            )
            mu_series = panel["mu_series"]
            er_rows = panel["rows"]

        is_stock_map, sector_map = _resolve_asset_metadata_maps(tickers, snaps)

        opt = run_portfolio_optimization(
            mu_series=mu_series,
            cov_df=risk["cov_df"],
            rf=rf,
            returns_df=rets[tickers],
            solver_mode=req.solver_mode,
            unlevered_gamma=req.unlevered_gamma,
            max_weight=req.max_weight,
            max_single_stock_weight=req.max_single_stock_weight,
            max_sector_weight=req.max_sector_weight,
            min_assets=req.min_assets,
            min_sectors=req.min_sectors,
            min_active_weight=req.min_active_weight,
            is_stock_map=is_stock_map,
            sector_map=sector_map,
            allow_cash=req.allow_cash,
            allow_short=req.allow_short,
            max_leverage=req.max_leverage,
        )
        if er_rows is not None:
            opt["expected_return_rows"] = er_rows
        return opt
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/strategies")
def api_list_strategies() -> dict:
    return load_strategies()


@app.post("/api/strategies")
def api_save_strategy(req: SaveStrategyRequest) -> dict:
    try:
        return upsert_strategy(
            name=req.name,
            config=req.config,
            strategy_id=req.id,
            description=req.description,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/strategies/activate")
def api_activate_strategy(req: ActivateStrategyRequest) -> dict:
    try:
        return set_active_strategy(req.id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/strategies/{strategy_id}")
def api_delete_strategy(strategy_id: str) -> dict:
    try:
        return delete_strategy(strategy_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/backtest")
def api_backtest(req: BacktestRequest) -> dict:
    try:
        clean_syms = [t.strip().upper() for t in req.tickers]
        is_stock_map, sector_map = _resolve_asset_metadata_maps(clean_syms)
        market_cap_map: dict[str, float] | None = None
        if req.prior_mode == "market_cap":
            snaps = fetch_snapshots_batch(clean_syms)
            market_cap_map = {
                s: float(snaps.get(s, {}).get("market_cap") or snaps.get(s, {}).get("total_assets") or 0.0)
                for s in clean_syms
            }
        return run_walk_forward_backtest(
            tickers=req.tickers,
            years=req.years,
            lookback_years=req.lookback_years,
            estimation_window=req.estimation_window,
            rebalance_freq=req.rebalance_freq,
            vol_model=req.vol_model,
            cov_model=req.cov_model,
            blend_weights=(req.w_short, req.w_long, req.w_crisis),
            pit_mu_mode=req.pit_mu_mode,
            source_weights=req.source_weights,
            prior_mode=req.prior_mode,
            risk_aversion=req.risk_aversion,
            deduct_sbc=req.deduct_sbc,
            valuation_metric=req.valuation_metric,
            use_live_42_snapshot=req.use_live_42_snapshot,
            market_cap_map=market_cap_map,
            solver_mode=req.solver_mode,
            unlevered_gamma=req.unlevered_gamma,
            max_weight=req.max_weight,
            max_single_stock_weight=req.max_single_stock_weight,
            max_sector_weight=req.max_sector_weight,
            min_assets=req.min_assets,
            min_sectors=req.min_sectors,
            min_active_weight=req.min_active_weight,
            is_stock_map=is_stock_map,
            sector_map=sector_map,
            allow_cash=req.allow_cash,
            allow_short=req.allow_short,
            max_leverage=req.max_leverage,
            cost_bps=req.cost_bps,
            band_threshold=req.band_threshold,
            enable_crash_guard=req.enable_crash_guard,
            crash_guard_vol_cap=req.crash_guard_vol_cap,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Module 6: One-Click Execution (IBKR via ib_async / Alpaca REST / PaperSim)
# ---------------------------------------------------------------------------

@app.post("/api/execution/account")
def api_execution_account(req: BrokerConfig) -> dict:
    try:
        broker = _make_broker(req)
        return broker.get_account_snapshot().to_dict()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"券商连接或账户读取失败: {exc}") from exc


@app.post("/api/execution/plan")
def api_execution_plan(req: RebalancePlanRequest) -> dict:
    try:
        broker = _make_broker(req)
        acct = broker.get_account_snapshot()
        return build_rebalance_plan(
            account=acct,
            target_weights=req.target_weights,
            order_type=req.order_type,
            limit_slippage_bps=req.limit_slippage_bps,
            min_weight_diff=req.min_weight_diff,
            min_trade_usd=req.min_trade_usd,
            cash_buffer_pct=req.cash_buffer_pct,
            allow_fractional=req.allow_fractional,
            liquidate_unlisted=req.liquidate_unlisted,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"调仓单生成失败: {exc}") from exc


@app.post("/api/execution/execute")
def api_execution_execute(req: ExecuteOrdersRequest) -> dict:
    try:
        broker = _make_broker(req)
        return broker.execute_orders(
            orders=req.orders,
            dry_run=req.dry_run,
            confirm_live=req.confirm_live,
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"下单执行失败: {exc}") from exc


@app.post("/api/execution/sim/reset")
def api_execution_sim_reset(req: ResetSimRequest) -> dict:
    return PaperSimBroker(initial_cash=req.cash).reset(req.cash)


@app.get("/api/execution/audit")
def api_execution_audit(limit: int = 25) -> dict:
    return {"records": read_audit_log(limit=limit)}


@app.post("/api/playground/analyze")
def api_playground_analyze(req: PlaygroundAnalyzeRequest) -> dict:
    try:
        return run_playground_analysis(
            ticker=req.ticker,
            years=req.years,
            trend_years=req.trend_years,
            trend_mode=req.trend_mode,
            band_method=req.band_method,
            band_k=req.band_k,
            vol_window_days=req.vol_window_days,
            percentile_window_years=req.percentile_window_years,
            price_basis=req.price_basis,
            deduct_sbc=req.deduct_sbc,
            rule_signal=req.rule_signal,
            sizing_mode=req.sizing_mode,
            low_pct=req.low_pct,
            high_pct=req.high_pct,
            weight_low=req.weight_low,
            weight_mid=req.weight_mid,
            weight_high=req.weight_high,
            rebalance_freq=req.rebalance_freq,
            cost_bps=req.cost_bps,
            enable_price_in=req.enable_price_in,
            enable_falsify=req.enable_falsify,
            falsify_z=req.falsify_z,
            sma_buffer_pct=req.sma_buffer_pct,
            suite_max_weight=req.suite_max_weight,
            event_low_pct=req.event_low_pct,
            event_high_pct=req.event_high_pct,
            overwrite_high_pct=req.overwrite_high_pct,
            overwrite_use_time_exit=req.overwrite_use_time_exit,
            overwrite_use_mfe_exit=req.overwrite_use_mfe_exit,
            overwrite_rest_days=req.overwrite_rest_days,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# Mount Retirement Forever (`retirement_buckets`) seamlessly at `/retirement` under the same single-port website
try:
    from retirement_buckets.api.server import app as retirement_app
    from retirement_buckets.config import RB_ROOT as _RB_ROOT

    app.mount("/retirement", retirement_app)

    _MOBILE_DIST_DIR = _RB_ROOT / "mobile_ui" / "dist"
    if (_MOBILE_DIST_DIR / "assets").exists():
        app.mount(
            "/mobile/assets",
            StaticFiles(directory=str(_MOBILE_DIST_DIR / "assets")),
            name="root_mobile_assets",
        )

    @app.get("/atlas")
    @app.get("/atlas/")
    @app.get("/mobile/atlas/")
    def redirect_root_atlas():
        return RedirectResponse(url="/mobile/atlas", status_code=307)

    @app.get("/mobile/atlas")
    def serve_root_mobile_atlas():
        atlas_idx = _MOBILE_DIST_DIR / "atlas.html"
        if atlas_idx.exists():
            return FileResponse(str(atlas_idx))
        idx = _MOBILE_DIST_DIR / "index.html"
        if idx.exists():
            return FileResponse(str(idx))
        raise HTTPException(status_code=404, detail="Mobile atlas not built yet")

    @app.get("/mobile")
    def redirect_root_mobile():
        return RedirectResponse(url="/mobile/", status_code=307)

    @app.get("/mobile/{full_path:path}")
    def serve_root_mobile(full_path: str):
        candidate = _MOBILE_DIST_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        idx = _MOBILE_DIST_DIR / "index.html"
        if idx.exists():
            return FileResponse(str(idx))
        raise HTTPException(status_code=404, detail="Mobile app not built yet")
except Exception as _exc:  # pragma: no cover - optional if retirement_buckets unavailable
    pass

# Serve built React frontend from single port when `wealth_management/ui/dist` exists
UI_DIST_DIR = WM_ROOT / "ui" / "dist"
if (UI_DIST_DIR / "assets").exists():
    app.mount("/assets", StaticFiles(directory=str(UI_DIST_DIR / "assets")), name="assets")


@app.get("/{full_path:path}")
def serve_spa(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API route not found")
    index_file = UI_DIST_DIR / "index.html"
    if index_file.exists():
        return FileResponse(str(index_file))
    return {
        "message": "Track 1 API is running. Build frontend with `cd wealth_management/ui && npm run build`."
    }
