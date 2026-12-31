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
  ols_trend: number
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
  mu_40_ols: number | null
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
    ols_trend?: Record<string, any>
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

export interface MuAuditModelMetrics {
  key: string
  label: string
  is_active: boolean
  n_obs: number
  n_quarters: number
  rank_ic: number | null
  ic_hit_rate: number | null
  ic_t_stat: number | null
  top_bottom_spread: number | null
  cs_rmse: number | null
  cs_mse: number | null
  cs_oos_r2: number | null
  total_rmse: number | null
  total_mae: number | null
  bias: number | null
  raw_oos_r2: number | null
  timing_r2: number | null
  linear_r: number | null
}

export interface MuAuditHorizonBlock {
  key: '3M' | '1Y' | '3Y'
  label: string
  is_annualized: boolean
  n_quarters: number
  benchmark_cs_rmse: number | null
  models: MuAuditModelMetrics[]
  ic_timeline: {
    dates: string[]
    blend: (number | null)[]
    m40?: (number | null)[]
    m41: (number | null)[]
    m42: (number | null)[]
    m43?: (number | null)[]
    hist: (number | null)[]
  }
}

export interface MuAuditScatterPoint {
  date: string
  ticker: string
  pred_blend: number
  pred_40?: number | null
  pred_41: number
  pred_42: number | null
  pred_43?: number | null
  realized: number
}

export interface MuAuditPerAssetRow {
  ticker: string
  is_leveraged: boolean
  n_1y: number
  avg_40?: number | null
  avg_41: number | null
  avg_42: number | null
  avg_43?: number | null
  avg_blend: number | null
  real_1y: number | null
  rmse_1y: number | null
  bias_1y: number | null
  ts_r_41_1y: number | null
  ts_r_42_1y: number | null
  ts_r_42_3y: number | null
  ts_r2_42_3y: number | null
}

export interface MuAccuracyAuditResponse {
  meta: {
    start_date: string
    end_date: string
    n_quarters: number
    n_obs: number
    tickers_evaluated: string[]
    excluded_leveraged_tickers: string[]
    w40_norm?: number
    w41_norm: number
    w42_norm: number
    active_blend_label: string
  }
  verdict: {
    status: 'strong' | 'moderate' | 'weak'
    headline: string
    bullets: string[]
  }
  horizons: MuAuditHorizonBlock[]
  scatter_1y: MuAuditScatterPoint[]
  scatter_3y: MuAuditScatterPoint[]
  per_asset: MuAuditPerAssetRow[]
}

export type ValuationMetric = 'fcf' | 'pe' | 'blend'

export interface TickerValuationHistoryResponse {
  ticker: string
  mode: 'equity' | 'bond' | 'commodity'
  years: number
  active_metric?: 'fcf' | 'pe' | null
  available_metrics?: ('fcf' | 'pe')[]
  earning_label: string | null
  multiple_label: string | null
  dates: string[]
  prices: number[]
  earnings: (number | null)[]
  multiples: (number | null)[]
  div_yields: number[]
  eps_growth: {
    kind: 'monthly_yoy' | 'annual_fy'
    label: string
    dates: string[]
    values: number[]
    median: number
    latest: number
  } | null
  quantiles: {
    p25: number
    p50: number
    p75: number
    current: number
    current_percentile: number
  } | null
  note: string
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
    live_overlay_excluded_weight?: number
    fully_unified_with_solver?: boolean
    risk_free_source: string
    blocked_snapshot_sources: string[]
    rebalance_count: number
    last_rebalance_date?: string
    estimation_window_days?: number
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
    rebalance_dates?: string[]
    rebalance_targets?: Record<string, Record<string, number>>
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
  latest_target_weights?: Record<string, number>
}

export interface StrategyConfig {
  tickers: string[]
  lookback_years: number
  vol_model: string
  cov_model: string
  w_short: number
  w_long: number
  w_crisis: number
  source_weights: SourceWeights
  aggregation_mode: 'weighted_avg' | 'black_litterman'
  prior_mode: 'risk_parity' | 'market_cap'
  risk_aversion?: number
  deduct_sbc: boolean
  valuation_metric?: ValuationMetric
  use_live_42_snapshot?: boolean
  subjective_targets: Record<string, string>
  solver_mode: string
  unlevered_gamma: number
  max_weight: number
  max_single_stock_weight: number
  max_sector_weight: number
  min_assets: number
  min_sectors: number
  min_active_weight: number
  allow_cash: boolean
  allow_short: boolean
  max_leverage: number
  bt_years: number
  rebalance_freq: string
  cost_bps: number
  band_threshold: number
  enable_crash_guard: boolean
  crash_guard_vol_cap: number
}

export interface StrategyItem {
  id: string
  name: string
  description: string
  updated_at: number
  config: StrategyConfig
}

export interface StrategyStoreResponse {
  active_id: string
  strategies: StrategyItem[]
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

export interface PlaygroundPerfMetrics {
  total_return: number
  cagr: number
  ann_vol: number
  sharpe: number
  max_drawdown: number
  calmar: number
  avg_exposure: number
  annual_turnover: number
  total_cost_drag: number
}

export interface PlaygroundAnalyzeResponse {
  ticker: string
  name: string
  valuation_mode: 'etf' | 'stock' | 'bond' | 'none'
  pe_label: string | null
  pfcf_label: string | null
  has_pe: boolean
  has_pfcf: boolean
  lookthrough: {
    base_etf: string
    holdings_count: number
    coverage_weight: number
    current_cr: number | null
  } | null
  params: {
    years: number
    trend_years: number
    trend_mode: 'rolling' | 'static'
    band_method: 'trend_residual' | 'ewma_vol' | 'bollinger'
    band_k: number
    vol_window_days?: number
    effective_vol_window_days?: number
    vol_description?: string
    percentile_window_years: number
    price_basis: 'total_return' | 'price_only'
    deduct_sbc: boolean
  }
  snapshot: {
    as_of: string
    price: number
    dividend_yield: number
    trend_price: number | null
    trend_deviation: number | null
    upper_k: number | null
    lower_k: number | null
    dist_to_upper: number | null
    dist_to_lower: number | null
    trend_pct: number | null
    z_score: number | null
    slope_ann: number | null
    pe: number | null
    pe_pct: number | null
    pe_median: number | null
    pfcf: number | null
    pfcf_pct: number | null
    pfcf_median: number | null
    bond_yield: number | null
    regime_summary: string
  }
  series: {
    dates: string[]
    price: (number | null)[]
    adj_price?: (number | null)[]
    trend_price: (number | null)[]
    upper_k: (number | null)[]
    lower_k: (number | null)[]
    upper_1: (number | null)[]
    lower_1: (number | null)[]
    upper_3?: (number | null)[]
    lower_3?: (number | null)[]
    sma50: (number | null)[]
    sma200: (number | null)[]
    trend_pct: (number | null)[]
    z_score: (number | null)[]
    pe: (number | null)[]
    pe_pct: (number | null)[]
    pfcf: (number | null)[]
    pfcf_pct: (number | null)[]
    cash_conversion: (number | null)[]
    bond_yield: (number | null)[]
  }
  percentile_attribution?: Record<
    string,
    {
      label: string
      total_days: number
      total_return: number
      total_log_return: number
      current_pct: number | null
      bands: {
        band: string
        tag: string
        days: number
        time_share: number
        cum_contrib: number
        log_contrib: number
        return_share: number | null
        band_cagr: number | null
        band_ann_vol: number | null
        win_day_rate: number | null
        fwd_1y_avg: number | null
        fwd_1y_win_rate: number | null
        fwd_1y_n: number
        is_current: boolean
      }[]
    }
  >
  backtest: {
    available: boolean
    reason?: string
    rule_signal?: string
    sizing_mode?: string
    current_signal_pct?: number | null
    current_target_weight?: number
    trade_count?: number
    metrics?: {
      strategy: PlaygroundPerfMetrics
      buy_hold: PlaygroundPerfMetrics
    }
    curves?: {
      dates: string[]
      strategy: number[]
      buy_hold: number[]
      dd_strategy: number[]
      dd_buy_hold: number[]
      weights: number[]
      signal_pct: (number | null)[]
    }
    trade_markers?: {
      date: string
      action: 'UP' | 'DOWN'
      from_w: number
      to_w: number
      signal_pct: number
    }[]
  }
  strategy_suite?: {
    available: boolean
    reason?: string
    rows?: (PlaygroundPerfMetrics & {
      key: string
      label: string
      trades: number
      current_target_weight: number
    })[]
    curves?: {
      dates: string[]
      buy_hold: number[]
      sma200_raw: number[]
      sma200_buf: number[]
      event_ledger: number[]
      sma200_event_combo: number[]
      single_event_overwrite?: number[]
      w_sma200_raw: number[]
      w_sma200_buf: number[]
      w_event_ledger: number[]
      w_sma200_event_combo: number[]
      w_single_event_overwrite?: number[]
      edge_score: number[]
    }
    overwrite?: {
      stats: {
        overwrites: number
        time_exits: number
        mfe_exits: number
        no_excess_exits: number
        rest_reentries: number
      }
      holding_today: boolean
      current_event: {
        kind: 'LOW' | 'HIGH'
        open_date: string
        open_price: number
        excess_window_label: string
        excess_window_days: number
        elapsed_days: number
        mfe_median_target: number
        realized: number
        holding: boolean
        exited: boolean
        exit_reason: string | null
      } | null
      recent_log: {
        date: string
        action: string
        kind: string
        price: number
        detail: string
      }[]
    }
    ledger?: {
      stats: {
        opened: number
        realized: number
        falsified: number
        expired: number
        currently_open: number
      }
      active_edge_today: number
      open_tickets: {
        side: 'BULL' | 'BEAR'
        horizon: '30D' | '90D' | '1Y'
        open_date: string
        open_price: number
        target_return: number
        mfe_target: number
        realized: number
        remaining_days: number
        z_req: number | null
        status: 'OPEN' | 'REALIZED' | 'FALSIFIED' | 'EXPIRED'
        close_date: string | null
        reason: string
      }[]
      recent_closed: {
        side: 'BULL' | 'BEAR'
        horizon: '30D' | '90D' | '1Y'
        open_date: string
        open_price: number
        target_return: number
        mfe_target: number
        realized: number
        remaining_days: number
        z_req: number | null
        status: 'OPEN' | 'REALIZED' | 'FALSIFIED' | 'EXPIRED'
        close_date: string | null
        reason: string
      }[]
    }
  }
}
