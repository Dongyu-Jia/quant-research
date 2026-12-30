"""Pydantic v2 request schemas for Track 1 Wealth Management API."""

from __future__ import annotations

from pydantic import BaseModel, Field


class UniverseFilterRequest(BaseModel):
    asset_type: str = "ALL"  # ALL | ETF | STOCK
    asset_classes: list[str] | None = None
    min_dollar_volume_m: float = 20.0
    min_history_years: float = 3.0
    max_annual_vol: float = 0.70
    require_positive_fcf: bool = False
    max_assets: int = Field(default=12, ge=2, le=20)


class UniverseOverviewRequest(BaseModel):
    tickers: list[str] = Field(min_length=2, max_length=20)
    lookback_years: int = Field(default=5, ge=1, le=15)


class ValidateTickerRequest(BaseModel):
    ticker: str


class RiskModelRequest(BaseModel):
    tickers: list[str] = Field(min_length=2, max_length=20)
    lookback_years: int = Field(default=5, ge=1, le=15)
    vol_model: str = "blend_conservative"
    cov_model: str = "weighted_blend_lw"
    w_short: float = Field(default=0.35, ge=0.0, le=1.0)
    w_long: float = Field(default=0.55, ge=0.0, le=1.0)
    w_crisis: float = Field(default=0.10, ge=0.0, le=1.0)


class ExpectedReturnsRequest(BaseModel):
    tickers: list[str] = Field(min_length=2, max_length=20)
    lookback_years: int = Field(default=5, ge=1, le=15)
    vol_model: str = "blend_conservative"
    cov_model: str = "weighted_blend_lw"
    w_short: float = 0.35
    w_long: float = 0.55
    w_crisis: float = 0.10
    source_weights: dict[str, float] = Field(
        default_factory=lambda: {
            "reverse_implied": 0.30,
            "fcf_valuation": 0.25,
            "analyst_consensus": 0.20,
            "llm_news": 0.15,
            "subjective": 0.10,
        }
    )
    aggregation_mode: str = "weighted_avg"  # weighted_avg | black_litterman
    prior_mode: str = "risk_parity"         # risk_parity | market_cap
    risk_aversion: float = Field(default=2.5, ge=0.5, le=10.0)
    deduct_sbc: bool = True
    prob_bull: float = 0.25
    prob_base: float = 0.50
    prob_bear: float = 0.25
    subjective_targets: dict[str, float | None] = Field(default_factory=dict)
    run_llm: bool = False
    force_refresh_llm: bool = False
    gemini_api_key: str | None = None
    openai_api_key: str | None = None
    finnhub_api_key: str | None = None


class OptimizeRequest(ExpectedReturnsRequest):
    solver_mode: str = "unlevered"  # unlevered | half_kelly | full_kelly | max_sharpe | risk_parity | hrp
    unlevered_gamma: float = Field(default=2.0, ge=0.5, le=6.0)
    max_weight: float = Field(default=0.35, ge=0.05, le=1.0)
    max_single_stock_weight: float | None = Field(default=None, ge=0.02, le=1.0)
    max_sector_weight: float | None = Field(default=None, ge=0.05, le=1.0)
    min_assets: int = Field(default=0, ge=0, le=20)
    min_sectors: int = Field(default=0, ge=0, le=12)
    min_active_weight: float = Field(default=0.02, ge=0.005, le=0.20)
    allow_cash: bool = True
    allow_short: bool = False
    max_leverage: float = Field(default=2.0, ge=1.0, le=5.0)
    # Optional direct mu override from frontend so solver toggles run instantaneously without re-fetching
    mu_override: dict[str, float] | None = None


class BacktestRequest(BaseModel):
    tickers: list[str] = Field(min_length=2, max_length=20)
    years: int = Field(default=6, ge=2, le=15)
    estimation_window: int = Field(default=504, ge=126, le=1260)
    rebalance_freq: str = "Q"  # M | Q | W
    vol_model: str = "blend_conservative"
    cov_model: str = "weighted_blend_lw"
    w_short: float = 0.35
    w_long: float = 0.55
    w_crisis: float = 0.10
    pit_mu_mode: str = "reverse_implied_pit"  # reverse_implied_pit | sec_fcf_pit_blend | shrinkage_mean_pit | risk_parity_only
    solver_mode: str = "unlevered"
    unlevered_gamma: float = 2.0
    max_weight: float = 0.35
    max_single_stock_weight: float | None = Field(default=None, ge=0.02, le=1.0)
    max_sector_weight: float | None = Field(default=None, ge=0.05, le=1.0)
    min_assets: int = Field(default=0, ge=0, le=20)
    min_sectors: int = Field(default=0, ge=0, le=12)
    min_active_weight: float = Field(default=0.02, ge=0.005, le=0.20)
    allow_cash: bool = True
    allow_short: bool = False
    max_leverage: float = 2.0
    cost_bps: float = Field(default=5.0, ge=0.0, le=100.0)
    band_threshold: float = Field(default=0.04, ge=0.0, le=0.25)
    enable_crash_guard: bool = False
    crash_guard_vol_cap: float = Field(default=0.20, ge=0.06, le=0.60)


class BrokerConfig(BaseModel):
    broker: str = "paper_sim"  # paper_sim | ibkr | alpaca
    # IBKR params
    ibkr_host: str = "127.0.0.1"
    ibkr_port: int = 4002
    ibkr_client_id: int = 11
    ibkr_account: str | None = None
    # Alpaca params
    alpaca_api_key: str | None = None
    alpaca_api_secret: str | None = None
    alpaca_paper: bool = True
    # Local Paper Sim initial cash (only used if account uninitialized)
    sim_initial_cash: float = 100_000.0


class RebalancePlanRequest(BrokerConfig):
    target_weights: dict[str, float]
    order_type: str = "LIMIT"  # LIMIT | MIDPRICE | MARKET | MOC
    limit_slippage_bps: float = Field(default=15.0, ge=0.0, le=200.0)
    min_weight_diff: float = Field(default=0.02, ge=0.0, le=0.25)
    min_trade_usd: float = Field(default=200.0, ge=0.0, le=50000.0)
    cash_buffer_pct: float = Field(default=0.01, ge=0.0, le=0.20)
    allow_fractional: bool = False
    liquidate_unlisted: bool = False


class ExecuteOrdersRequest(BrokerConfig):
    orders: list[dict]
    dry_run: bool = True
    confirm_live: bool = False


class ResetSimRequest(BaseModel):
    cash: float = Field(default=100_000.0, ge=1000.0, le=100_000_000.0)
