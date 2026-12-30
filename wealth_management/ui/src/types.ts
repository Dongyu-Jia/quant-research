export interface CatalogItem {
  ticker: string
  name: string
  asset_type: 'ETF' | 'STOCK'
  asset_class: string
}

export interface PresetUniverse {
  name: string
  description: string
  tickers: string[]
}

export interface CatalogResponse {
  max_universe_size: number
  presets: Record<string, PresetUniverse>
  catalog: CatalogItem[]
  asset_classes: string[]
  default_source_weights: SourceWeights
}

export interface AssetStat {
  ticker: string
  name: string
  asset_type: string
  asset_class: string
  price: number
  history_years: number
  cagr: number
  ann_arith_return: number
  ann_vol: number
  sharpe: number
  max_drawdown: number
  dividend_yield: number
  market_cap_b: number
  avg_dollar_volume_m: number
}

export interface MatrixData {
  tickers: string[]
  matrix: number[][]
}

export interface UniverseOverviewResponse {
  tickers: string[]
  lookback_years: number
  common_start: string
  common_end: string
  n_obs: number
  risk_free_rate: number
  assets: AssetStat[]
  sample_covariance: MatrixData
  sample_correlation: MatrixData
  equity_curves: {
    dates: string[]
    series: Record<string, (number | null)[]>
  }
}

export interface AssetVolRow {
  ticker: string
  selected_vol: number
  sample_vol: number
  ewma_094: number
  ewma_097: number
  garch_11: number
  gjr_garch: number
  yang_zhang: number | null
  blend_conservative: number
  gjr_params: Record<string, number>
  garch_params: Record<string, number>
}

export interface RiskModelResponse {
  tickers: string[]
  vol_model: string
  cov_model: string
  blend_weights: { short: number; long: number; crisis: number }
  per_asset_vols: AssetVolRow[]
  diagnostics: {
    n_obs: number
    n_assets: number
    sample_corr_condition_number: number
    denoised_corr_condition_number: number
    sample_condition_number: number
    denoised_condition_number: number
    shrinkage_intensity: number | null
    mp_lambda_plus: number
    raw_eigenvalues: number[]
    denoised_eigenvalues: number[]
  }
  portfolio_vol_history: {
    dates: string[]
    rolling_60d: number[]
    ewma_094: number[]
    ewma_097: number[]
  }
  covariance: MatrixData
  correlation: MatrixData
}

export interface SourceWeights {
  reverse_implied: number
  fcf_valuation: number
  analyst_consensus: number
  llm_news: number
  subjective: number
}

export interface AnalystAction {
  date: string
  firm: string
  to_grade: string
  from_grade: string
  action: string
  price_target_action: string
  current_target: number | null
  prior_target: number | null
}

export interface ExpectedReturnRow {
  ticker: string
  name: string
  is_etf: boolean
  price: number | null
  dividend_yield: number
  mu_41_reverse: number
  mu_42_fcf: number | null
  mu_43_analyst: number | null
  mu_44_llm: number | null
  mu_45_subjective: number | null
  effective_weights: Record<string, number>
  active_source_count: number
  mu_combined: number
  implied_target_price: number | null
  details: {
    reverse_implied: Record<string, any>
    fcf_valuation: Record<string, any>
    analyst_consensus: Record<string, any> & { actions?: AnalystAction[] }
    llm_news: Record<string, any>
    subjective: Record<string, any>
  }
}

export interface ExpectedReturnsResponse {
  tickers: string[]
  risk_free_rate: number
  aggregation_mode: string
  source_weights: SourceWeights
  llm_status: { available: boolean; provider: string; model: string | null }
  rows: ExpectedReturnRow[]
}

export interface PortfolioSummary {
  expected_return: number
  expected_vol: number
  log_growth_g: number
  sharpe: number
  gross_leverage: number
  net_exposure: number
  cash_weight: number
  prob_50pct_drawdown: number | null
}

export interface AllocationRow {
  ticker: string
  is_stock?: boolean
  sector?: string
  weight: number
  mu: number
  vol: number
  risk_contribution: number
}

export interface SectorExposureRow {
  sector: string
  weight: number
  asset_count: number
  tickers: string[]
}

export interface ConstraintAudit {
  active_asset_count: number
  active_sector_count: number
  max_single_stock_actual: number
  max_sector_actual: number
  max_sector_name: string
  checks: {
    single_stock_ok: boolean
    sector_cap_ok: boolean
    min_assets_ok: boolean
    min_sectors_ok: boolean
  }
  sector_exposures: SectorExposureRow[]
  notes?: string[]
}

export interface SolverComparisonRow extends PortfolioSummary {
  solver: string
  label: string
  is_selected: boolean
  weights: Record<string, number>
}

export interface OptimizeResponse {
  solver_mode: string
  solver_label: string
  risk_free_rate: number
  params: Record<string, any>
  summary: PortfolioSummary
  constraint_audit?: ConstraintAudit
  allocations: AllocationRow[]
  comparison: SolverComparisonRow[]
  geometry: {
    frontier: { vol: number; ret: number; g: number }[]
    cml: { vol: number; ret: number }[]
    iso_parabola: { vol: number; ret: number }[]
    parabola_gamma: number
    selected_point: { vol: number; ret: number; g: number; label: string }
    tangency_point: { vol: number; ret: number; sharpe: number }
    assets: { ticker: string; vol: number; ret: number }[]
  }
}

export interface PerformanceMetrics {
  total_return: number
  cagr: number
  ann_vol: number
  sharpe: number
  sortino: number
  calmar: number
  max_drawdown: number
  cvar_95_daily: number
  win_month_rate: number
  annual_turnover: number
  total_cost_drag: number
}

export interface BacktestResponse {
  anti_lookahead_audit: {
    passed: boolean
    execution_lag: string
    pit_mu_mode: string
    risk_free_source: string
    blocked_snapshot_sources: string[]
    rebalance_count: number
    crash_guard_active_days: number
  }
  period: {
    start: string
    end: string
    trading_days: number
    years: number
  }
  metrics: {
    strategy: PerformanceMetrics
    bench_6040: PerformanceMetrics
    equal_weight: PerformanceMetrics
    spy: PerformanceMetrics
    qqq: PerformanceMetrics
  }
  curves: {
    dates: string[]
    strategy: number[]
    bench_6040: number[]
    equal_weight: number[]
    spy: number[]
    qqq: number[]
    dd_strategy: number[]
    dd_6040: number[]
    dd_spy: number[]
    dd_qqq: number[]
  }
  weight_history: {
    dates: string[]
    tickers: string[]
    weights: Record<string, number[]>
    cash: number[]
  }
  annual_returns: {
    year: number
    strategy: number
    bench_6040: number
    equal_weight: number
    spy: number
    qqq: number
  }[]
  latest_oos_weights: Record<string, number>
}

export interface BrokerPosition {
  ticker: string
  qty: number
  avg_cost: number
  market_price: number
  market_value: number
  current_weight: number
}

export interface AccountSnapshot {
  broker: string
  mode: string
  account_id: string
  connected: boolean
  currency: string
  net_liquidation: number
  cash: number
  buying_power: number
  positions: BrokerPosition[]
  note: string
}

export interface RebalanceOrder {
  ticker: string
  side: 'BUY' | 'SELL'
  qty: number
  order_type: string
  ref_price: number
  limit_price: number
  est_notional: number
  est_commission: number
  current_qty: number
  current_weight: number
  target_weight: number
  weight_diff: number
}

export interface RebalancePlanResponse {
  account: AccountSnapshot
  orders: RebalanceOrder[]
  skipped: { ticker: string; reason: string; current_weight: number; target_weight: number }[]
  summary: {
    order_count: number
    sell_count: number
    buy_count: number
    total_sell_usd: number
    total_buy_usd: number
    turnover_pct: number
    est_total_commission: number
    projected_cash_after: number
  }
  pre_trade_checks: {
    sell_first_ordered: boolean
    cash_sufficient_no_margin: boolean
    warnings: string[]
    all_clear: boolean
  }
}
