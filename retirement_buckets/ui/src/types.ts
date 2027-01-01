export interface ProxyAuditRow {
  asset: string
  method: string
  real_inception: string
  overlap_days: number
  corr: number
  real_cagr: number
  syn_cagr: number
  cagr_diff: number
  tracking_error: number
}

export interface AssetStatRow {
  ticker: string
  name: string
  role: string
  proxy_note: string
  nominal_cagr: number
  real_cagr_vs_max: number
  ann_vol: number
  max_drawdown: number
}

export interface DatasetMeta {
  start_date: string
  end_date: string
  total_months: number
  total_years: number
  income: {
    household_median_usd: number
    household_year: number
    personal_median_usd: number
    personal_year: number
  }
  inflation_summary: {
    rent_cum: number
    rent_cagr: number
    pce_cum: number
    pce_cagr: number
    cpi_cum: number
    cpi_cagr: number
    max_cum: number
    max_cagr: number
    dates: string[]
    rent_curve: number[]
    pce_curve: number[]
    cpi_curve: number[]
    max_curve: number[]
  }
  proxy_audit: ProxyAuditRow[]
  asset_stats: AssetStatRow[]
}

export interface ExpenseConfig {
  income_basis: 'household' | 'personal' | 'custom'
  income_multiplier: number
  base_income_usd: number
  annual_expense_usd: number
  monthly_expense_usd: number
  disaster_monthly_usd: number
  label: string
}

export interface AnnualLedgerRow {
  year: number
  months: number
  disaster_months: number
  status: '正常' | '部分灾年' | '灾年'
  spend_pct: number
  real_spend_mult: number
  nom_spend_mult: number
  div_paid_real_mult: number
  b2_sold_real_mult: number
  b1_forced_real_mult: number
  refill_to_b2_real_mult: number
  inf_cum: number
  end_b1_real_mult: number
  end_b2_real_mult: number
  end_tot_real_mult: number
}

export interface CohortResult {
  start_year: number
  horizon_years: number
  in_constraint_scope: boolean
  survived: boolean
  busted_year: number | null
  final_real_ratio: number
  min_real_ratio: number
  max_real_dd: number
  disaster_pct: number
  avg_spend_pct: number
  avg_div_coverage_pct?: number
  forced_b1_months: number
  series?: {
    dates: string[]
    total_real_mult: number[]
    b1_real_mult: number[]
    b2_real_mult: number[]
    spend_mult: number[]
    disaster_flag: number[]
  }
  annual_ledger?: AnnualLedgerRow[]
}

export interface ModeComparison {
  selected_mode: 'two_bucket' | 'annual_rebal'
  two_bucket: SchemeResult
  annual_rebal: SchemeResult
  capital_diff_usd: number
}

export interface PortfolioRiskProfile {
  ann_real_vol: number
  shrunk_real_er: number
  shrunk_sharpe: number
  max_single_weight: number
  active_sector_count: number
  sector_breakdown: Record<string, number>
}

export interface SchemeResult {
  id: string
  name: string
  short_name: string
  tag: string
  risk_tier: string
  description: string
  mode: 'two_bucket' | 'annual_rebal'
  b1_init_share: number
  refill_target_yrs: number
  b1_weights: Record<string, number>
  b2_weights: Record<string, number>
  effective_weights: Record<string, number>
  risk_profile?: PortfolioRiskProfile
  is_baseline: boolean
  feasible: boolean
  min_multiple: number | null
  min_capital_usd: number | null
  swr: number | null
  rigid_multiple: number | null
  rigid_capital_usd: number | null
  disaster_saved_usd: number | null
  binding_start_year: number | null
  worst_min_real_ratio?: number | null
  worst_trough_start_year?: number | null
  cohort_2000: CohortResult | null
  cohorts: CohortResult[]
  mode_comparison?: ModeComparison
}

export interface SurplusAllocationRow {
  ticker: string
  base_usd: number
  surplus_usd: number
  total_usd: number
  total_weight: number
}

export interface SurplusCohortRow {
  start_year: number
  horizon_years: number
  in_constraint_scope: boolean
  survived: boolean
  base_final_real_ratio: number
  surplus_final_real_ratio: number
  blended_final_real_ratio: number
  blended_end_real_usd: number
}

export interface SurplusResult {
  base_capital_usd: number
  surplus_usd: number
  total_capital_usd: number
  surplus_share: number
  surplus_max_single_used: number
  surplus_weights: Record<string, number>
  surplus_avg_real_cagr: number
  surplus_2000_real_cagr: number
  surplus_2000_end_real_usd: number
  base_2000_end_real_usd: number
  blended_2000_end_real_usd: number
  base_2000_real_cagr: number
  blended_2000_real_cagr: number
  blended_2000_max_real_dd: number
  merged_allocation: SurplusAllocationRow[]
  series: {
    dates: string[]
    b1_real_mult: number[]
    b2_real_mult: number[]
    b3_real_mult: number[]
    total_real_mult: number[]
    disaster_flag: number[]
  }
  cohorts: SurplusCohortRow[]
}

export interface AnalyzeResponse {
  meta: DatasetMeta
  expense: ExpenseConfig
  params: Record<string, any>
  schemes: SchemeResult[]
}
