import type {
  AccountSnapshot,
  BacktestResponse,
  CatalogResponse,
  ExpectedReturnsResponse,
  OptimizeResponse,
  RebalancePlanResponse,
  RiskModelResponse,
  UniverseOverviewResponse,
} from './types'

async function postJSON<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try {
      const err = await res.json()
      msg = err.detail || JSON.stringify(err)
    } catch {
      msg = await res.text()
    }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

export async function fetchHealth(): Promise<{
  status: string
  max_universe_size: number
  risk_free_rate: number
  llm_provider: { available: boolean; provider: string; model: string | null }
}> {
  const res = await fetch('/api/health')
  if (!res.ok) throw new Error(`Health check failed: ${res.status}`)
  return res.json()
}

export async function fetchCatalog(): Promise<CatalogResponse> {
  const res = await fetch('/api/universe/catalog')
  if (!res.ok) throw new Error(`Catalog load failed: ${res.status}`)
  return res.json()
}

export const filterUniverse = (payload: Record<string, unknown>) =>
  postJSON<{ count: number; tickers: string[]; assets: any[] }>('/api/universe/filter', payload)

export const validateTicker = (ticker: string) =>
  postJSON<{ ticker: string; name: string; asset_type: string; asset_class: string; price: number }>(
    '/api/universe/validate-ticker',
    { ticker }
  )

export const fetchUniverseOverview = (tickers: string[], lookback_years: number) =>
  postJSON<UniverseOverviewResponse>('/api/universe/overview', { tickers, lookback_years })

export const fetchRiskModel = (payload: Record<string, unknown>) =>
  postJSON<RiskModelResponse>('/api/risk/model', payload)

export const fetchExpectedReturns = (payload: Record<string, unknown>) =>
  postJSON<ExpectedReturnsResponse>('/api/expected-returns', payload)

export const fetchOptimize = (payload: Record<string, unknown>) =>
  postJSON<OptimizeResponse>('/api/optimize', payload)

export const runBacktest = (payload: Record<string, unknown>) =>
  postJSON<BacktestResponse>('/api/backtest', payload)

export const fetchBrokerAccount = (payload: Record<string, unknown>) =>
  postJSON<AccountSnapshot>('/api/execution/account', payload)

export const generateRebalancePlan = (payload: Record<string, unknown>) =>
  postJSON<RebalancePlanResponse>('/api/execution/plan', payload)

export const executeOrderBasket = (payload: Record<string, unknown>) =>
  postJSON<any>('/api/execution/execute', payload)

export const resetSimAccount = (cash: number) =>
  postJSON<AccountSnapshot>('/api/execution/sim/reset', { cash })

export async function fetchExecutionAudit(limit = 20): Promise<{ records: any[] }> {
  const res = await fetch(`/api/execution/audit?limit=${limit}`)
  if (!res.ok) throw new Error(`Audit load failed: ${res.status}`)
  return res.json()
}

export function fmtPct(v: number | null | undefined, digits = 2, showSign = false): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  const sign = showSign && v > 0 ? '+' : ''
  return `${sign}${(v * 100).toFixed(digits)}%`
}

export function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return v.toFixed(digits)
}

export function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
