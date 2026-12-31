import React, { useEffect, useMemo, useState } from 'react'
import { LineChart } from 'lucide-react'
import { fetchTickerValuationHistory, fmtNum, fmtPct } from '../api'
import type { TickerValuationHistoryResponse, ValuationMetric } from '../types'
import { PlotlyChart } from './PlotlyChart'

const historyCache = new Map<string, TickerValuationHistoryResponse>()

interface Props {
  ticker: string
  deductSbc: boolean
  valuationMetric: ValuationMetric
  modelBaseGrowth?: number | null
}

export const TickerHistoryCharts: React.FC<Props> = ({
  ticker,
  deductSbc,
  valuationMetric,
  modelBaseGrowth,
}) => {
  const [years, setYears] = useState<number>(10)
  const [chartMetric, setChartMetric] = useState<'fcf' | 'pe'>(
    valuationMetric === 'fcf' ? 'fcf' : 'pe'
  )
  const [data, setData] = useState<TickerValuationHistoryResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    setChartMetric(valuationMetric === 'fcf' ? 'fcf' : 'pe')
  }, [valuationMetric, ticker])

  useEffect(() => {
    const cacheKey = `${ticker}|${years}|${deductSbc}|${chartMetric}`
    const cached = historyCache.get(cacheKey)
    if (cached) {
      setData(cached)
      setErr(null)
      return
    }
    let cancelled = false
    setLoading(true)
    setErr(null)
    fetchTickerValuationHistory(ticker, years, deductSbc, chartMetric)
      .then((res) => {
        if (!cancelled) {
          historyCache.set(cacheKey, res)
          setData(res)
        }
      })
      .catch((e: any) => {
        if (!cancelled) setErr(e.message || '历史估值数据加载失败')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [ticker, years, deductSbc, chartMetric])

  const priceEarnTraces = useMemo(() => {
    if (!data) return []
    const traces: any[] = [
      {
        type: 'scatter',
        mode: 'lines',
        name: '历史股价 ($)',
        x: data.dates,
        y: data.prices,
        yaxis: 'y',
        line: { color: '#1D4ED8', width: 2.2 },
        hovertemplate: '%{x}<br>股价: $%{y:.2f}<extra></extra>',
      },
    ]
    const hasEarn = data.earnings.some((v) => v !== null && v !== undefined)
    if (hasEarn) {
      if (data.mode === 'bond') {
        traces.push({
          type: 'scatter',
          mode: 'lines',
          name: data.earning_label || '国债收益率 (%)',
          x: data.dates,
          y: data.earnings.map((v) => (v !== null ? v * 100 : null)),
          yaxis: 'y2',
          line: { color: '#047857', width: 1.8, dash: 'dot' },
          hovertemplate: '%{x}<br>基准利率: %{y:.2f}%<extra></extra>',
        })
      } else {
        traces.push({
          type: 'scatter',
          mode: 'lines',
          name: data.earning_label || '每股盈利 ($)',
          x: data.dates,
          y: data.earnings,
          yaxis: 'y2',
          line: {
            color: '#047857',
            width: 2.0,
            shape: data.earning_label?.includes('SEC') ? 'hv' : 'linear',
          },
          hovertemplate: '%{x}<br>盈利/FCF: $%{y:.2f}<extra></extra>',
        })
      }
    }
    return traces
  }, [data])

  const epsGrowthTraces = useMemo(() => {
    const eg = data?.eps_growth
    if (!eg || eg.dates.length === 0) return []
    const pctVals = eg.values.map((v) => v * 100)
    const colors = pctVals.map((v) => (v >= 0 ? '#047857' : '#BE123C'))
    const traces: any[] = [
      {
        type: 'bar',
        name: eg.label,
        x: eg.dates,
        y: pctVals,
        marker: { color: colors, opacity: 0.85 },
        hovertemplate: '%{x}<br>同比增速: %{y:+.1f}%<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `历史中位 (${fmtPct(eg.median, 1, true)})`,
        x: eg.dates,
        y: eg.dates.map(() => eg.median * 100),
        line: { color: '#64748B', width: 1.4, dash: 'dash' },
        hoverinfo: 'skip',
      },
    ]
    if (modelBaseGrowth !== null && modelBaseGrowth !== undefined) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `C 模型中性假设 (${fmtPct(modelBaseGrowth, 1, true)})`,
        x: eg.dates,
        y: eg.dates.map(() => modelBaseGrowth * 100),
        line: { color: '#1D4ED8', width: 1.8, dash: 'dot' },
        hoverinfo: 'skip',
      })
    }
    return traces
  }, [data, modelBaseGrowth])

  const multipleTraces = useMemo(() => {
    if (!data || data.mode === 'commodity') return []
    if (data.mode === 'bond') {
      return [
        {
          type: 'scatter',
          mode: 'lines',
          name: 'TTM 现金派息率 (%)',
          x: data.dates,
          y: data.multiples.map((v) => (v !== null ? v * 100 : null)),
          line: { color: '#7C3AED', width: 2.0 },
          hovertemplate: '%{x}<br>TTM 派息率: %{y:.2f}%<extra></extra>',
        },
        {
          type: 'scatter',
          mode: 'lines',
          name: data.earning_label || 'FRED 基准利率 (%)',
          x: data.dates,
          y: data.earnings.map((v) => (v !== null ? v * 100 : null)),
          line: { color: '#047857', width: 1.6, dash: 'dash' },
          hovertemplate: '%{x}<br>基准利率: %{y:.2f}%<extra></extra>',
        },
      ]
    }

    const traces: any[] = []
    const q = data.quantiles
    if (q) {
      // Shaded P25..P75 band
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `P75 高估分位 (${fmtNum(q.p75, 1)}x)`,
        x: data.dates,
        y: data.dates.map(() => q.p75),
        line: { color: '#BE123C', width: 1.2, dash: 'dot' },
        hoverinfo: 'skip',
      })
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `P25 低估分位 (${fmtNum(q.p25, 1)}x)`,
        x: data.dates,
        y: data.dates.map(() => q.p25),
        fill: 'tonexty',
        fillcolor: 'rgba(148, 163, 184, 0.14)',
        line: { color: '#047857', width: 1.2, dash: 'dot' },
        hoverinfo: 'skip',
      })
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `P50 中位数 (${fmtNum(q.p50, 1)}x)`,
        x: data.dates,
        y: data.dates.map(() => q.p50),
        line: { color: '#64748B', width: 1.2, dash: 'dash' },
        hoverinfo: 'skip',
      })
    }
    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: data.multiple_label || '历史估值倍数 (x)',
      x: data.dates,
      y: data.multiples,
      line: { color: '#7C3AED', width: 2.2 },
      hovertemplate: '%{x}<br>估值倍数: %{y:.1f}x<extra></extra>',
    })
    return traces
  }, [data])

  return (
    <div className="bg-surface border border-slate-200 rounded-md p-3.5 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LineChart className="w-3.5 h-3.5 text-brand" />
          <span className="font-semibold text-ink">
            {ticker} 历史股价 · 历史盈利 · 盈利增长率 · 估值倍数（近 {years} 年因果轨迹）
          </span>
        </div>
        <div className="flex items-center gap-2">
          {data?.quantiles && (
            <span className="text-[11px] num text-muted">
              当前 <strong className="text-brand">{fmtNum(data.quantiles.current, 1)}x</strong>（P
              {Math.round(data.quantiles.current_percentile * 100)} 分位 · 区间 {fmtNum(data.quantiles.p25, 1)}x–
              {fmtNum(data.quantiles.p75, 1)}x）
            </span>
          )}
          {data?.available_metrics && data.available_metrics.length > 1 && (
            <div className="flex items-center gap-1 bg-canvas border border-slate-200 rounded p-0.5 text-[11px]">
              {(['fcf', 'pe'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setChartMetric(m)}
                  className={`px-2 py-0.5 rounded transition ${
                    (data.active_metric ?? chartMetric) === m
                      ? 'bg-ink text-white font-medium'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {m === 'fcf' ? 'P/FCF' : 'P/E'}
                </button>
              ))}
            </div>
          )}
          <div className="flex items-center gap-1 bg-canvas border border-slate-200 rounded p-0.5 text-[11px]">
            {[5, 10].map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setYears(y)}
                className={`px-2 py-0.5 rounded transition ${
                  years === y ? 'bg-brand text-white font-medium' : 'text-muted hover:text-ink'
                }`}
              >
                {y}Y
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && !data && (
        <div className="py-8 text-center text-muted">正在加载 {ticker} 历史股价、盈利与倍数曲线...</div>
      )}
      {err && <div className="py-3 text-down">{err}</div>}

      {data && (
        <>
          <div
            className={`grid grid-cols-1 ${
              data.mode === 'commodity'
                ? ''
                : data.eps_growth
                ? 'lg:grid-cols-3'
                : 'lg:grid-cols-2'
            } gap-3`}
          >
            {/* Panel 1: Historical Price vs Historical Earnings / Yield */}
            <div className="border border-slate-200/70 rounded p-2 bg-canvas/30">
              <div className="text-[11px] font-medium text-ink px-1 mb-0.5">
                {data.mode === 'commodity'
                  ? '历史价格走势 ($)'
                  : data.mode === 'bond'
                  ? `历史价格 ($) vs ${data.earning_label}`
                  : `① 历史股价 ($) vs ${data.earning_label}`}
              </div>
              <PlotlyChart
                data={priceEarnTraces}
                height={245}
                layout={{
                  yaxis: { title: '股价 ($)', gridcolor: '#F1F5F9', automargin: true },
                  ...(data.earnings.some((v) => v !== null)
                    ? {
                        yaxis2: {
                          title: data.mode === 'bond' ? '收益率 (%)' : '每股盈利 ($)',
                          overlaying: 'y',
                          side: 'right',
                          showgrid: false,
                          automargin: true,
                        },
                      }
                    : {}),
                  xaxis: { gridcolor: '#F1F5F9', automargin: true },
                  legend: { orientation: 'h', x: 0, y: -0.24, yanchor: 'top', font: { size: 10 } },
                  margin: { t: 8, r: 48, b: 68, l: 44 },
                }}
              />
            </div>

            {/* Panel 2: Historical EPS / FCF YoY Growth Rate */}
            {data.eps_growth && (
              <div className="border border-slate-200/70 rounded p-2 bg-canvas/30">
                <div className="flex items-center justify-between gap-1 text-[11px] px-1 mb-0.5">
                  <span className="font-medium text-ink">② {data.eps_growth.label}</span>
                  <span className="num text-[10px] text-muted">
                    中位 {fmtPct(data.eps_growth.median, 1, true)}
                  </span>
                </div>
                <PlotlyChart
                  data={epsGrowthTraces}
                  height={245}
                  layout={{
                    yaxis: {
                      title: '同比增速 (%)',
                      gridcolor: '#F1F5F9',
                      zeroline: true,
                      zerolinecolor: '#94A3B8',
                      automargin: true,
                    },
                    xaxis: {
                      gridcolor: '#F1F5F9',
                      type: data.eps_growth.kind === 'annual_fy' ? 'category' : 'date',
                      automargin: true,
                    },
                    legend: { orientation: 'h', x: 0, y: -0.24, yanchor: 'top', font: { size: 10 } },
                    margin: { t: 8, r: 12, b: 68, l: 46 },
                  }}
                />
              </div>
            )}

            {/* Panel 3: Historical Valuation Multiple + P25/P50/P75 Percentile Band */}
            {data.mode !== 'commodity' && (
              <div className="border border-slate-200/70 rounded p-2 bg-canvas/30">
                <div className="text-[11px] font-medium text-ink px-1 mb-0.5">
                  {data.mode === 'bond'
                    ? '历史 TTM 派息率 (%) vs FRED 基准利率 (%)'
                    : `${data.eps_growth ? '③ ' : ''}${data.multiple_label} 与 P25/P50/P75 分位带`}
                </div>
                <PlotlyChart
                  data={multipleTraces}
                  height={245}
                  layout={{
                    yaxis: {
                      title: data.mode === 'bond' ? '收益率 (%)' : '估值倍数 (x)',
                      gridcolor: '#F1F5F9',
                      automargin: true,
                    },
                    xaxis: { gridcolor: '#F1F5F9', automargin: true },
                    legend: { orientation: 'h', x: 0, y: -0.24, yanchor: 'top', font: { size: 10 } },
                    margin: { t: 8, r: 12, b: 68, l: 44 },
                  }}
                />
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
            <span>{data.note}</span>
            {data.div_yields.length > 0 && (
              <span className="num">最新 TTM 现金分红率：{fmtPct(data.div_yields[data.div_yields.length - 1], 2)}</span>
            )}
          </div>
        </>
      )}
    </div>
  )
}
