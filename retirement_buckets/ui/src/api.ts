import type { AnalyzeResponse, ExpenseConfig, SchemeResult, SurplusResult } from './types'

async function postJSON<T>(
  url: string,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<T> {
  let res: Response | null = null
  let lastErr: unknown = null

  // Automatic 1x retry on transient network errors (e.g. brief local server reload)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      })
      break
    } catch (e: any) {
      if (e?.name === 'AbortError' || signal?.aborted) {
        throw e
      }
      lastErr = e
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700))
      }
    }
  }

  if (!res) {
    const rawMsg = (lastErr as any)?.message || ''
    throw new Error(
      rawMsg === 'Failed to fetch' || rawMsg.includes('NetworkError')
        ? '本地测算服务连接中断或正在重启，请稍等 2 秒后点击「测算最优方案」重试'
        : rawMsg || '网络连接失败，请稍后重试'
    )
  }

  if (!res.ok) {
    let msg = `请求失败 (${res.status})`
    try {
      const err = await res.json()
      const d = err?.detail
      if (typeof d === 'string' && d.trim()) {
        msg = d
      } else if (Array.isArray(d)) {
        msg = d
          .map((item: any) => {
            const loc = Array.isArray(item?.loc) ? item.loc.slice(1).join('.') : ''
            return loc ? `${loc}: ${item?.msg || JSON.stringify(item)}` : item?.msg || JSON.stringify(item)
          })
          .join('；')
      } else if (d && typeof d === 'object') {
        msg = JSON.stringify(d)
      }
    } catch {}
    throw new Error(msg)
  }
  return res.json()
}

export const analyzeSchemes = (payload: Record<string, unknown>, signal?: AbortSignal) =>
  postJSON<AnalyzeResponse>('api/analyze', payload, signal)

export const evaluateCustomBucket = (payload: Record<string, unknown>, signal?: AbortSignal) =>
  postJSON<{ expense: ExpenseConfig; scheme: SchemeResult }>('api/custom', payload, signal)

export const runAutoOptimizer = (payload: Record<string, unknown>, signal?: AbortSignal) =>
  postJSON<{ expense: ExpenseConfig; scheme: SchemeResult; robust_scheme?: SchemeResult }>(
    'api/optimize',
    payload,
    signal
  )

export const evaluateSurplusCagr = (payload: Record<string, unknown>, signal?: AbortSignal) =>
  postJSON<{ expense: ExpenseConfig; surplus: SurplusResult }>('api/surplus', payload, signal)

export function fmtUsdM(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '不可行 (>65x)'
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`
  return `$${Math.round(v).toLocaleString('en-US')}`
}

export function fmtUsd(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return `$${Math.round(v).toLocaleString('en-US')}`
}

export function fmtPct(v: number | null | undefined, digits = 1, showSign = false): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  const sign = showSign && v > 0 ? '+' : ''
  return `${sign}${(v * 100).toFixed(digits)}%`
}
