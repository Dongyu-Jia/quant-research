import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BarChart3,
  Crosshair,
  FlaskConical,
  Layers,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react'
import { fetchPlaygroundAnalysis, fmtNum, fmtPct, fmtPrice } from '../api'
import type { PlaygroundAnalyzeResponse } from '../types'
import { PlotlyChart } from './PlotlyChart'

interface Props {
  universeTickers: string[]
}

const DEFAULT_QUICK_TICKERS = [
  'QQQ',
  'XLG',
  'SCHD',
  'SPY',
  'NVDA',
  'MSFT',
  'GOOGL',
  'META',
  'AMZN',
  'AAPL',
  'MO',
  'MAIN',
  'GLD',
  'TLT',
]

const RULE_SIGNAL_OPTIONS: { id: string; label: string }[] = [
  { id: 'trend_pct', label: '趋势内百分位 (通道位置)' },
  { id: 'pe_pct', label: 'P/E 历史百分位' },
  { id: 'pfcf_pct', label: 'P/FCF 历史百分位' },
  { id: 'combo_trend_pe', label: '趋势 + P/E 综合 (50/50)' },
  { id: 'combo_trend_pfcf', label: '趋势 + P/FCF 综合 (50/50)' },
  { id: 'combo_all', label: '三信号等权综合 (趋势+PE+PFCF)' },
]

export const PlaygroundView: React.FC<Props> = ({ universeTickers }) => {
  // Target ticker & quick search
  const [ticker, setTicker] = useState<string>('QQQ')
  const [tickerInput, setTickerInput] = useState<string>('QQQ')

  // Core chart & overlay model params (server-computed)
  const [years, setYears] = useState<number>(10)
  const [trendYears, setTrendYears] = useState<number>(5)
  const [trendMode, setTrendMode] = useState<'rolling' | 'static'>('rolling')
  const [bandMethod, setBandMethod] = useState<'trend_residual' | 'ewma_vol' | 'bollinger'>('trend_residual')
  const [bandK, setBandK] = useState<number>(2.0)
  const [volWindowDays, setVolWindowDays] = useState<number>(0)
  const [pctWindowYears, setPctWindowYears] = useState<number>(10)
  const [priceBasis, setPriceBasis] = useState<'total_return' | 'price_only'>('total_return')
  const [deductSbc, setDeductSbc] = useState<boolean>(true)

  // Client-side instant visual overlay toggles
  const [chartLayout, setChartLayout] = useState<'overlay' | 'stacked'>('overlay')
  const [logScale, setLogScale] = useState<boolean>(true)
  const [showTrend, setShowTrend] = useState<boolean>(true)
  const [showOuterBand, setShowOuterBand] = useState<boolean>(true)
  const [showInnerBand, setShowInnerBand] = useState<boolean>(false)
  const [showBand3, setShowBand3] = useState<boolean>(true)
  const [showSma200, setShowSma200] = useState<boolean>(false)
  const [showSma50, setShowSma50] = useState<boolean>(false)
  const [showTrendPct, setShowTrendPct] = useState<boolean>(true)
  const [showPePct, setShowPePct] = useState<boolean>(true)
  const [showPfcfPct, setShowPfcfPct] = useState<boolean>(true)
  const [showCashConv, setShowCashConv] = useState<boolean>(false)
  const [showTradeMarkers, setShowTradeMarkers] = useState<boolean>(false)
  const [showEventMarkers, setShowEventMarkers] = useState<boolean>(false)
  const [attrMetric, setAttrMetric] = useState<'trend_pct' | 'pe_pct' | 'pfcf_pct'>('trend_pct')

  // Instant Threshold Breach Event Study controls (0ms client-side computation on causal daily series!)
  const [evMetric, setEvMetric] = useState<'trend_pct' | 'pe_pct' | 'pfcf_pct'>('trend_pct')
  const [evDirection, setEvDirection] = useState<'below' | 'above'>('below')
  const [evThreshold, setEvThreshold] = useState<number>(0.20)
  const [evDedup, setEvDedup] = useState<'cross' | 'all_days'>('cross')
  const [evCooldown, setEvCooldown] = useState<number>(20)
  const [evChartMode, setEvChartMode] = useState<'ann' | 'raw'>('ann')

  // Strategy Lab Suite params (SMA200 + 30D/90D/1Y Event Ledger with Price-In & Falsification)
  const [enablePriceIn, setEnablePriceIn] = useState<boolean>(true)
  const [enableFalsify, setEnableFalsify] = useState<boolean>(true)
  const [falsifyZ, setFalsifyZ] = useState<number>(2.2)
  const [smaBufferPct, setSmaBufferPct] = useState<number>(0.01)
  const [suiteMaxWeight, setSuiteMaxWeight] = useState<number>(1.0)
  const [owHighPct, setOwHighPct] = useState<number>(0.85)
  const [owUseTimeExit, setOwUseTimeExit] = useState<boolean>(true)
  const [owUseMfeExit, setOwUseMfeExit] = useState<boolean>(true)
  const [owRestDays, setOwRestDays] = useState<number>(63)
  const [suiteWeightView, setSuiteWeightView] = useState<'sma200_event_combo' | 'single_event_overwrite' | 'event_ledger' | 'sma200_buf' | 'sma200_raw'>('sma200_event_combo')

  // Single-asset strategy sandbox params
  const [ruleSignal, setRuleSignal] = useState<string>('trend_pct')
  const [sizingMode, setSizingMode] = useState<'step' | 'linear'>('step')
  const [lowPct, setLowPct] = useState<number>(0.25)
  const [highPct, setHighPct] = useState<number>(0.80)
  const [weightLow, setWeightLow] = useState<number>(1.0)
  const [weightMid, setWeightMid] = useState<number>(0.8)
  const [weightHigh, setWeightHigh] = useState<number>(0.4)
  const [rebalanceFreq, setRebalanceFreq] = useState<'M' | 'W' | 'D'>('M')
  const [costBps, setCostBps] = useState<number>(5)

  const [data, setData] = useState<PlaygroundAnalyzeResponse | null>(null)
  const [loading, setLoading] = useState<boolean>(false)
  const [err, setErr] = useState<string | null>(null)

  const quickTickers = useMemo(() => {
    const merged = [...universeTickers, ...DEFAULT_QUICK_TICKERS]
    return Array.from(new Set(merged.map((t) => t.toUpperCase()))).slice(0, 18)
  }, [universeTickers])

  const runAnalysis = useCallback(
    async (overrideTicker?: string) => {
      const sym = (overrideTicker ?? ticker).trim().toUpperCase()
      if (!sym) return
      setLoading(true)
      setErr(null)
      try {
        const res = await fetchPlaygroundAnalysis({
          ticker: sym,
          years,
          trend_years: trendYears,
          trend_mode: trendMode,
          band_method: bandMethod,
          band_k: bandK,
          vol_window_days: volWindowDays,
          percentile_window_years: pctWindowYears,
          price_basis: priceBasis,
          deduct_sbc: deductSbc,
          rule_signal: ruleSignal,
          sizing_mode: sizingMode,
          low_pct: lowPct,
          high_pct: highPct,
          weight_low: weightLow,
          weight_mid: weightMid,
          weight_high: weightHigh,
          rebalance_freq: rebalanceFreq,
          cost_bps: costBps,
          enable_price_in: enablePriceIn,
          enable_falsify: enableFalsify,
          falsify_z: falsifyZ,
          sma_buffer_pct: smaBufferPct,
          suite_max_weight: suiteMaxWeight,
          event_low_pct: 0.2,
          event_high_pct: 0.8,
          overwrite_high_pct: owHighPct,
          overwrite_use_time_exit: owUseTimeExit,
          overwrite_use_mfe_exit: owUseMfeExit,
          overwrite_rest_days: owRestDays,
        })
        setData(res)
      } catch (e: any) {
        setErr(e.message || 'Playground 分析失败')
      } finally {
        setLoading(false)
      }
    },
    [
      ticker,
      years,
      trendYears,
      trendMode,
      bandMethod,
      bandK,
      volWindowDays,
      pctWindowYears,
      priceBasis,
      deductSbc,
      ruleSignal,
      sizingMode,
      lowPct,
      highPct,
      weightLow,
      weightMid,
      weightHigh,
      rebalanceFreq,
      costBps,
      enablePriceIn,
      enableFalsify,
      falsifyZ,
      smaBufferPct,
      suiteMaxWeight,
      owHighPct,
      owUseTimeExit,
      owUseMfeExit,
      owRestDays,
    ]
  )

  // Auto-run whenever ticker or core overlay / strategy-lab params change
  useEffect(() => {
    runAnalysis()
  }, [
    ticker,
    years,
    trendYears,
    trendMode,
    bandMethod,
    bandK,
    volWindowDays,
    pctWindowYears,
    priceBasis,
    deductSbc,
    enablePriceIn,
    enableFalsify,
    falsifyZ,
    smaBufferPct,
    suiteMaxWeight,
    owHighPct,
    owUseTimeExit,
    owUseMfeExit,
    owRestDays,
  ])

  const handleSelectTicker = (sym: string) => {
    const clean = sym.trim().toUpperCase()
    if (!clean) return
    setTickerInput(clean)
    setTicker(clean)
  }

  // Instant client-side Threshold Breach Event Study (30D / 90D / 1Y End Return + Max Gain + Max Drawdown)
  const eventStudy = useMemo(() => {
    if (!data) return null
    const s = data.series
    const dates = s.dates
    const adjPx = s.adj_price && s.adj_price.length === dates.length ? s.adj_price : s.price
    const metricMap: Record<'trend_pct' | 'pe_pct' | 'pfcf_pct', (number | null)[]> = {
      trend_pct: s.trend_pct,
      pe_pct: s.pe_pct,
      pfcf_pct: s.pfcf_pct,
    }
    // Auto-fallback metric if unavailable on this ticker
    const activeMetric: 'trend_pct' | 'pe_pct' | 'pfcf_pct' =
      metricMap[evMetric]?.some((v) => v !== null)
        ? evMetric
        : s.trend_pct.some((v) => v !== null)
        ? 'trend_pct'
        : s.pe_pct.some((v) => v !== null)
        ? 'pe_pct'
        : 'pfcf_pct'
    const pctArr = metricMap[activeMetric] || []
    const n = dates.length
    const isBelow = evDirection === 'below'
    const cond = pctArr.map((v) => (v !== null ? (isBelow ? v <= evThreshold : v >= evThreshold) : false))

    const trigIdx: number[] = []
    let lastTrig = -1000000
    for (let i = 0; i < n; i++) {
      if (!cond[i]) continue
      if (evDedup === 'all_days') {
        trigIdx.push(i)
      } else {
        const isFreshCross = i === 0 || !cond[i - 1]
        if (isFreshCross && i - lastTrig >= evCooldown) {
          trigIdx.push(i)
          lastTrig = i
        }
      }
    }

    const horizonDefs = [
      { key: '30D' as const, label: '之后 30 天 (21交易日)', short: '30天', days: 21 },
      { key: '90D' as const, label: '之后 90 天 (63交易日)', short: '90天', days: 63 },
      { key: '1Y' as const, label: '之后 1 年 (252交易日)', short: '1年', days: 252 },
    ]

    const perEnd: Record<'30D' | '90D' | '1Y', number[]> = { '30D': [], '90D': [], '1Y': [] }
    const perMax: Record<'30D' | '90D' | '1Y', number[]> = { '30D': [], '90D': [], '1Y': [] }
    const perMin: Record<'30D' | '90D' | '1Y', number[]> = { '30D': [], '90D': [], '1Y': [] }
    const events: {
      date: string
      plotPrice: number | null
      adjPrice: number
      pct: number
      end_30D: number | null
      max_30D: number | null
      min_30D: number | null
      end_90D: number | null
      max_90D: number | null
      min_90D: number | null
      end_1Y: number | null
      max_1Y: number | null
      min_1Y: number | null
    }[] = []

    for (const idx of trigIdx) {
      const p0 = adjPx[idx]
      const pct0 = pctArr[idx]
      if (p0 === null || p0 <= 0 || pct0 === null) continue
      const ev: any = {
        date: dates[idx],
        plotPrice: s.price[idx],
        adjPrice: p0,
        pct: pct0,
        end_30D: null,
        max_30D: null,
        min_30D: null,
        end_90D: null,
        max_90D: null,
        min_90D: null,
        end_1Y: null,
        max_1Y: null,
        min_1Y: null,
      }
      for (const h of horizonDefs) {
        if (idx + h.days < n) {
          const pEnd = adjPx[idx + h.days]
          if (pEnd !== null && pEnd > 0) {
            let pMax = -Infinity
            let pMin = Infinity
            for (let j = idx + 1; j <= idx + h.days; j++) {
              const pj = adjPx[j]
              if (pj !== null && pj > 0) {
                if (pj > pMax) pMax = pj
                if (pj < pMin) pMin = pj
              }
            }
            if (pMax > 0 && pMin < Infinity) {
              const rEnd = pEnd / p0 - 1
              const rMax = pMax / p0 - 1
              const rMin = pMin / p0 - 1
              perEnd[h.key].push(rEnd)
              perMax[h.key].push(rMax)
              perMin[h.key].push(rMin)
              ev[`end_${h.key}`] = rEnd
              ev[`max_${h.key}`] = rMax
              ev[`min_${h.key}`] = rMin
            }
          }
        }
      }
      events.push(ev)
    }

    const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null)
    const med = (arr: number[]) => {
      if (!arr.length) return null
      const srt = [...arr].sort((a, b) => a - b)
      const mid = Math.floor(srt.length / 2)
      return srt.length % 2 ? srt[mid] : 0.5 * (srt[mid - 1] + srt[mid])
    }

    const horizons = horizonDefs.map((h) => {
      const ends = perEnd[h.key]
      const maxs = perMax[h.key]
      const mins = perMin[h.key]

      // Unconditional window baseline across ALL valid trading days in the display window
      const bEnds: number[] = []
      const bMaxs: number[] = []
      if (n > h.days) {
        for (let j = 0; j < n - h.days; j++) {
          const pj0 = adjPx[j]
          const pjEnd = adjPx[j + h.days]
          if (pj0 === null || pj0 <= 0 || pjEnd === null || pjEnd <= 0) continue
          bEnds.push(pjEnd / pj0 - 1)
          let pMax = -Infinity
          for (let m = j + 1; m <= j + h.days; m++) {
            const pm = adjPx[m]
            if (pm !== null && pm > pMax) pMax = pm
          }
          if (pMax > 0) bMaxs.push(pMax / pj0 - 1)
        }
      }

      const expAnn = 252 / h.days
      const ann = (r: number | null) => (r !== null && r > -0.99 ? Math.pow(1 + r, expAnn) - 1 : null)

      const avgReturn = avg(ends)
      const avgMaxGain = avg(maxs)
      const benchAvgReturn = avg(bEnds)
      const benchAvgMaxGain = avg(bMaxs)

      const annReturn = ann(avgReturn)
      const benchAnnReturn = ann(benchAvgReturn)
      const annMaxGain = ann(avgMaxGain)
      const benchAnnMaxGain = ann(benchAvgMaxGain)

      const excessAnnReturn =
        annReturn !== null && benchAnnReturn !== null ? annReturn - benchAnnReturn : null
      const annRatioVsBench =
        annReturn !== null && benchAnnReturn !== null && Math.abs(benchAnnReturn) >= 0.01
          ? annReturn / benchAnnReturn
          : null
      const maxGainRatioVsBench =
        annMaxGain !== null && benchAnnMaxGain !== null && Math.abs(benchAnnMaxGain) >= 0.01
          ? annMaxGain / benchAnnMaxGain
          : null

      return {
        ...h,
        n: ends.length,
        avgReturn,
        medianReturn: med(ends),
        winRate: ends.length ? ends.filter((v) => v > 0).length / ends.length : null,
        annReturn,
        benchAvgReturn,
        benchAnnReturn,
        excessAnnReturn,
        annRatioVsBench,
        avgMaxGain,
        medianMaxGain: med(maxs),
        bestMaxGain: maxs.length ? Math.max(...maxs) : null,
        annMaxGain,
        benchAnnMaxGain,
        maxGainRatioVsBench,
        avgMaxLoss: avg(mins),
        worstMaxLoss: mins.length ? Math.min(...mins) : null,
      }
    })

    return {
      activeMetric,
      totalTriggers: events.length,
      horizons,
      events,
    }
  }, [data, evMetric, evDirection, evThreshold, evDedup, evCooldown])

  const eventBarTraces = useMemo(() => {
    if (!eventStudy || eventStudy.totalTriggers === 0) return []
    const xs = eventStudy.horizons.map((h) => h.short)
    if (evChartMode === 'ann') {
      return [
        {
          type: 'bar',
          name: '事件到期年化 (%)',
          x: xs,
          y: eventStudy.horizons.map((h) => (h.annReturn !== null ? Number((h.annReturn * 100).toFixed(1)) : 0)),
          marker: { color: '#7C3AED', opacity: 0.92 },
          hovertemplate: '%{x} 触发到期年化: <b>%{y:+.1f}%</b><extra></extra>',
        },
        {
          type: 'bar',
          name: '窗口平均年化基准 (%)',
          x: xs,
          y: eventStudy.horizons.map((h) =>
            h.benchAnnReturn !== null ? Number((h.benchAnnReturn * 100).toFixed(1)) : 0
          ),
          marker: { color: '#94A3B8', opacity: 0.78 },
          hovertemplate: '%{x} 窗口无条件均年化: <b>%{y:+.1f}%</b><extra></extra>',
        },
        {
          type: 'bar',
          name: '事件最高收益年化 (MFE %)',
          x: xs,
          y: eventStudy.horizons.map((h) =>
            h.annMaxGain !== null ? Number((h.annMaxGain * 100).toFixed(1)) : 0
          ),
          marker: { color: '#059669', opacity: 0.85 },
          hovertemplate: '%{x} 期间最高收益年化: <b>%{y:+.1f}%</b><extra></extra>',
        },
      ]
    }
    return [
      {
        type: 'bar',
        name: '到期平均收益 (%)',
        x: xs,
        y: eventStudy.horizons.map((h) => (h.avgReturn !== null ? Number((h.avgReturn * 100).toFixed(2)) : 0)),
        marker: { color: '#1D4ED8', opacity: 0.9 },
        hovertemplate: '%{x} 到期均收益: <b>%{y:+.2f}%</b><extra></extra>',
      },
      {
        type: 'bar',
        name: '期间最高收益均值 (MFE %)',
        x: xs,
        y: eventStudy.horizons.map((h) => (h.avgMaxGain !== null ? Number((h.avgMaxGain * 100).toFixed(2)) : 0)),
        marker: { color: '#059669', opacity: 0.9 },
        hovertemplate: '%{x} 期间最高收益均值: <b>%{y:+.2f}%</b><extra></extra>',
      },
      {
        type: 'bar',
        name: '期间最大浮亏均值 (MAE %)',
        x: xs,
        y: eventStudy.horizons.map((h) => (h.avgMaxLoss !== null ? Number((h.avgMaxLoss * 100).toFixed(2)) : 0)),
        marker: { color: '#E11D48', opacity: 0.78 },
        hovertemplate: '%{x} 期间最大浮亏均值: <b>%{y:+.2f}%</b><extra></extra>',
      },
    ]
  }, [eventStudy, evChartMode])

  // Build main chart traces (supports both "Same-Chart Dual Axis" AND "Stacked Synced 2-Panel")
  const mainChartSpec = useMemo(() => {
    if (!data) return { traces: [] as any[], layout: {} as Record<string, any> }
    const s = data.series
    const dates = s.dates
    const isStacked = chartLayout === 'stacked'
    const pctAxis = isStacked ? 'y2' : 'y2'
    const traces: any[] = []

    // 1) Outer Volatility Band (±kσ shaded channel)
    if (showOuterBand && s.upper_k.some((v) => v !== null)) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `波动率上檐 (+${data.params.band_k}σ)`,
        x: dates,
        y: s.upper_k,
        yaxis: 'y',
        line: { color: 'rgba(190, 18, 60, 0.55)', width: 1.2, dash: 'dash' },
        hovertemplate: `上檐(+${data.params.band_k}σ): $%{y:.2f}<extra></extra>`,
      })
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: `波动率下檐 (-${data.params.band_k}σ)`,
        x: dates,
        y: s.lower_k,
        yaxis: 'y',
        fill: 'tonexty',
        fillcolor: 'rgba(148, 163, 184, 0.11)',
        line: { color: 'rgba(4, 120, 87, 0.55)', width: 1.2, dash: 'dash' },
        hovertemplate: `下檐(-${data.params.band_k}σ): $%{y:.2f}<extra></extra>`,
      })
    }

    // 2) Inner ±1σ Volatility Rail
    if (showInnerBand && s.upper_1.some((v) => v !== null)) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: '+1σ 内轨',
        x: dates,
        y: s.upper_1,
        yaxis: 'y',
        line: { color: 'rgba(190, 18, 60, 0.32)', width: 1.0, dash: 'dot' },
        hovertemplate: '+1σ: $%{y:.2f}<extra></extra>',
      })
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: '-1σ 内轨',
        x: dates,
        y: s.lower_1,
        yaxis: 'y',
        line: { color: 'rgba(4, 120, 87, 0.32)', width: 1.0, dash: 'dot' },
        hovertemplate: '-1σ: $%{y:.2f}<extra></extra>',
      })
    }

    // 2.5) Extreme ±3σ Volatility Rails (shown when toggle on & distinct from ±kσ)
    if (showBand3 && s.upper_3 && s.upper_3.some((v) => v !== null) && Math.abs(data.params.band_k - 3.0) > 0.05) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: '+3σ 极端上檐',
        x: dates,
        y: s.upper_3,
        yaxis: 'y',
        line: { color: 'rgba(159, 18, 57, 0.55)', width: 1.1, dash: 'dot' },
        hovertemplate: '+3σ 极端上檐: $%{y:.2f}<extra></extra>',
      })
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: '-3σ 极端下檐',
        x: dates,
        y: s.lower_3,
        yaxis: 'y',
        line: { color: 'rgba(6, 95, 70, 0.55)', width: 1.1, dash: 'dot' },
        hovertemplate: '-3σ 极端下檐: $%{y:.2f}<extra></extra>',
      })
    }

    // 3) N-Year Trendline
    if (showTrend && s.trend_price.some((v) => v !== null)) {
      const trendLbl =
        data.params.band_method === 'bollinger'
          ? '200日均线中枢'
          : data.params.trend_mode === 'static'
          ? `${data.params.years}年固定对数趋势线`
          : `${data.params.trend_years}年因果趋势线`
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: trendLbl,
        x: dates,
        y: s.trend_price,
        yaxis: 'y',
        line: { color: '#D97706', width: 2.0, dash: 'dashdot' },
        hovertemplate: `${trendLbl}: $%{y:.2f}<extra></extra>`,
      })
    }

    // 4) Optional Moving Averages
    if (showSma200 && s.sma200.some((v) => v !== null)) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: 'SMA200',
        x: dates,
        y: s.sma200,
        yaxis: 'y',
        line: { color: '#64748B', width: 1.4 },
        hovertemplate: 'SMA200: $%{y:.2f}<extra></extra>',
      })
    }
    if (showSma50 && s.sma50.some((v) => v !== null)) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: 'SMA50',
        x: dates,
        y: s.sma50,
        yaxis: 'y',
        line: { color: '#0284C7', width: 1.2, dash: 'dot' },
        hovertemplate: 'SMA50: $%{y:.2f}<extra></extra>',
      })
    }

    // 5) Main Asset Price Line
    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: `${data.ticker} ${data.params.price_basis === 'total_return' ? '含息复权价' : '收盘价'} ($)`,
      x: dates,
      y: s.price,
      yaxis: 'y',
      line: { color: '#0F172A', width: 2.4 },
      hovertemplate: `${data.ticker} 股价: <b>$%{y:.2f}</b><extra></extra>`,
    })

    // 6) Optional Strategy Buy/Trim Trade Markers on Price Line
    if (showTradeMarkers && data.backtest?.available && data.backtest.trade_markers?.length) {
      const pxByDate = new Map<string, number>()
      dates.forEach((d, idx) => {
        if (s.price[idx] !== null) pxByDate.set(d, s.price[idx] as number)
      })
      const ups = data.backtest.trade_markers.filter((m) => m.action === 'UP' && pxByDate.has(m.date))
      const downs = data.backtest.trade_markers.filter((m) => m.action === 'DOWN' && pxByDate.has(m.date))
      if (ups.length) {
        traces.push({
          type: 'scatter',
          mode: 'markers',
          name: '策略加仓信号 (▲)',
          x: ups.map((u) => u.date),
          y: ups.map((u) => pxByDate.get(u.date)),
          customdata: ups.map((u) => [Math.round(u.from_w * 100), Math.round(u.to_w * 100), Math.round(u.signal_pct * 100)]),
          yaxis: 'y',
          marker: { symbol: 'triangle-up', size: 9, color: '#047857', line: { color: '#FFFFFF', width: 1 } },
          hovertemplate: '加仓: %{customdata[0]}% → %{customdata[1]}% (分位 P%{customdata[2]})<extra></extra>',
        })
      }
      if (downs.length) {
        traces.push({
          type: 'scatter',
          mode: 'markers',
          name: '策略减仓信号 (▼)',
          x: downs.map((d) => d.date),
          y: downs.map((d) => pxByDate.get(d.date)),
          customdata: downs.map((d) => [Math.round(d.from_w * 100), Math.round(d.to_w * 100), Math.round(d.signal_pct * 100)]),
          yaxis: 'y',
          marker: { symbol: 'triangle-down', size: 9, color: '#BE123C', line: { color: '#FFFFFF', width: 1 } },
          hovertemplate: '减仓: %{customdata[0]}% → %{customdata[1]}% (分位 P%{customdata[2]})<extra></extra>',
        })
      }
    }

    // 6.5) Optional Threshold Event Breach Markers on Price Line (★)
    if (showEventMarkers && eventStudy && eventStudy.events.length > 0) {
      const evPts = eventStudy.events.filter((e) => e.plotPrice !== null).slice(-120)
      if (evPts.length) {
        const isBelow = evDirection === 'below'
        traces.push({
          type: 'scatter',
          mode: 'markers',
          name: `阈值事件触发 (${isBelow ? '≤' : '≥'}P${Math.round(evThreshold * 100)})`,
          x: evPts.map((e) => e.date),
          y: evPts.map((e) => e.plotPrice),
          customdata: evPts.map((e) => [
            Math.round(e.pct * 100),
            e.max_90D !== null ? `${e.max_90D >= 0 ? '+' : ''}${(e.max_90D * 100).toFixed(1)}%` : '—',
            e.max_1Y !== null ? `${e.max_1Y >= 0 ? '+' : ''}${(e.max_1Y * 100).toFixed(1)}%` : '—',
          ]),
          yaxis: 'y',
          marker: {
            symbol: 'star',
            size: 10,
            color: isBelow ? '#059669' : '#BE123C',
            line: { color: '#FFFFFF', width: 1 },
          },
          hovertemplate: '触发分位 P%{customdata[0]}<br>90天最高: %{customdata[1]} · 1年最高: %{customdata[2]}<extra></extra>',
        })
      }
    }

    // 7) Percentile Overlays on Right Y-Axis (or Bottom Sub-Panel in Stacked Mode): 0%–100%
    let hasPctOverlay = false

    if (showTrendPct && s.trend_pct.some((v) => v !== null)) {
      hasPctOverlay = true
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: '趋势内百分位 (%)',
        x: dates,
        y: s.trend_pct.map((v) => (v !== null ? Number((v * 100).toFixed(1)) : null)),
        customdata: s.z_score.map((z) => (z !== null ? `${z >= 0 ? '+' : ''}${z.toFixed(2)}σ` : '—')),
        yaxis: pctAxis,
        line: { color: '#EA580C', width: 1.5, dash: isStacked ? 'solid' : 'dot' },
        opacity: isStacked ? 0.95 : 0.78,
        hovertemplate: '趋势内百分位: <b>P%{y:.0f}</b> (%{customdata})<extra></extra>',
      })
    }

    if (showPePct && data.has_pe && s.pe_pct.some((v) => v !== null)) {
      hasPctOverlay = true
      const isBond = data.valuation_mode === 'bond'
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: isBond ? '国债收益率历史百分位 (%)' : 'P/E 历史百分位 (%)',
        x: dates,
        y: s.pe_pct.map((v) => (v !== null ? Number((v * 100).toFixed(1)) : null)),
        customdata: isBond
          ? s.bond_yield.map((y) => (y !== null ? `${(y * 100).toFixed(2)}%` : '—'))
          : s.pe.map((v) => (v !== null ? `${v.toFixed(1)}x` : '—')),
        yaxis: pctAxis,
        line: { color: '#7C3AED', width: 1.9 },
        opacity: isStacked ? 0.95 : 0.85,
        hovertemplate: isBond
          ? '基准利率分位: <b>P%{y:.0f}</b> (%{customdata})<extra></extra>'
          : 'P/E 百分位: <b>P%{y:.0f}</b> (%{customdata})<extra></extra>',
      })
    }

    if (showPfcfPct && data.has_pfcf && s.pfcf_pct.some((v) => v !== null)) {
      hasPctOverlay = true
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: data.valuation_mode === 'etf' ? '穿透 P/FCF 历史百分位 (%)' : 'P/FCF 历史百分位 (%)',
        x: dates,
        y: s.pfcf_pct.map((v) => (v !== null ? Number((v * 100).toFixed(1)) : null)),
        customdata: s.pfcf.map((v) => (v !== null ? `${v.toFixed(1)}x` : '—')),
        yaxis: pctAxis,
        line: { color: '#059669', width: 1.9 },
        opacity: isStacked ? 0.95 : 0.85,
        hovertemplate: 'P/FCF 百分位: <b>P%{y:.0f}</b> (%{customdata})<extra></extra>',
      })
    }

    if (showCashConv && data.lookthrough && s.cash_conversion.some((v) => v !== null)) {
      hasPctOverlay = true
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: 'ETF 穿透现金转化率 FCF/NI (%)',
        x: dates,
        y: s.cash_conversion.map((v) => (v !== null ? Number((v * 100).toFixed(1)) : null)),
        yaxis: pctAxis,
        line: { color: '#0D9488', width: 1.6, dash: 'dash' },
        hovertemplate: '现金转化率 FCF/NI: <b>%{y:.1f}%</b><extra></extra>',
      })
    }

    // Subtle 20% / 80% percentile reference lines
    const shapes: any[] = []
    if (hasPctOverlay) {
      shapes.push(
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          yref: 'y2',
          y0: 80,
          y1: 80,
          line: { color: 'rgba(190, 18, 60, 0.28)', width: 1, dash: 'dot' },
        },
        {
          type: 'line',
          xref: 'paper',
          x0: 0,
          x1: 1,
          yref: 'y2',
          y0: 20,
          y1: 20,
          line: { color: 'rgba(4, 120, 87, 0.28)', width: 1, dash: 'dot' },
        }
      )
    }

    const layout: Record<string, any> = isStacked
      ? {
          hovermode: 'x unified',
          xaxis: { gridcolor: '#F1F5F9', automargin: true },
          yaxis: {
            title: `${data.ticker} 股价 ($${logScale ? ' · Log' : ''})`,
            type: logScale ? 'log' : 'linear',
            domain: hasPctOverlay ? [0.38, 1.0] : [0, 1],
            gridcolor: '#F1F5F9',
            automargin: true,
          },
          ...(hasPctOverlay
            ? {
                yaxis2: {
                  title: '历史百分位 (%)',
                  domain: [0.0, 0.32],
                  range: [0, showCashConv ? 125 : 102],
                  ticksuffix: '%',
                  gridcolor: '#F1F5F9',
                  automargin: true,
                },
              }
            : {}),
          shapes,
          legend: { orientation: 'h', x: 0, y: 1.08, yanchor: 'bottom', font: { size: 11 } },
          margin: { t: 48, r: 24, b: 36, l: 56 },
        }
      : {
          hovermode: 'x unified',
          xaxis: { gridcolor: '#F1F5F9', automargin: true },
          yaxis: {
            title: `${data.ticker} 股价 ($${logScale ? ' · Log' : ''})`,
            type: logScale ? 'log' : 'linear',
            gridcolor: '#F1F5F9',
            automargin: true,
          },
          ...(hasPctOverlay
            ? {
                yaxis2: {
                  title: '历史百分位 (0–100%)',
                  overlaying: 'y',
                  side: 'right',
                  range: [0, showCashConv ? 125 : 102],
                  ticksuffix: '%',
                  showgrid: false,
                  automargin: true,
                },
              }
            : {}),
          shapes,
          legend: { orientation: 'h', x: 0, y: 1.08, yanchor: 'bottom', font: { size: 11 } },
          margin: { t: 48, r: 58, b: 36, l: 56 },
        }

    return { traces, layout }
  }, [
    data,
    chartLayout,
    logScale,
    showTrend,
    showOuterBand,
    showInnerBand,
    showBand3,
    showSma200,
    showSma50,
    showTrendPct,
    showPePct,
    showPfcfPct,
    showCashConv,
    showTradeMarkers,
    showEventMarkers,
    eventStudy,
    evDirection,
    evThreshold,
  ])

  const btNavTraces = useMemo(() => {
    const c = data?.backtest?.curves
    if (!c) return []
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: 'Playground 规则策略',
        x: c.dates,
        y: c.strategy,
        line: { color: '#7C3AED', width: 2.3 },
        hovertemplate: '策略净值: %{y:.3f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `${data?.ticker} 100% 买入持有`,
        x: c.dates,
        y: c.buy_hold,
        line: { color: '#94A3B8', width: 1.8, dash: 'dash' },
        hovertemplate: '买入持有: %{y:.3f}<extra></extra>',
      },
    ]
  }, [data])

  const btWeightTraces = useMemo(() => {
    const c = data?.backtest?.curves
    if (!c) return []
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: `${data?.ticker} 动态仓位 (%)`,
        x: c.dates,
        y: c.weights.map((w) => Number((w * 100).toFixed(1))),
        fill: 'tozeroy',
        fillcolor: 'rgba(124, 58, 237, 0.14)',
        line: { color: '#7C3AED', width: 1.8 },
        hovertemplate: '持仓比例: <b>%{y:.0f}%</b><extra></extra>',
      },
    ]
  }, [data])

  const suiteNavTraces = useMemo(() => {
    const c = data?.strategy_suite?.curves
    if (!c) return []
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: '3. 融合 (SMA200+事件账本)',
        x: c.dates,
        y: c.sma200_event_combo,
        line: { color: '#7C3AED', width: 2.5 },
        hovertemplate: '融合策略: %{y:.3f}<extra></extra>',
      },
      ...(c.single_event_overwrite
        ? [
            {
              type: 'scatter',
              mode: 'lines',
              name: '4. 单事件覆盖 (超时/中值退出)',
              x: c.dates,
              y: c.single_event_overwrite,
              line: { color: '#E11D48', width: 2.2 },
              hovertemplate: '单事件覆盖: %{y:.3f}<extra></extra>',
            },
          ]
        : []),
      {
        type: 'scatter',
        mode: 'lines',
        name: '2. 30D/90D/1Y 事件账本',
        x: c.dates,
        y: c.event_ledger,
        line: { color: '#059669', width: 2.0 },
        hovertemplate: '事件账本: %{y:.3f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '1B. SMA200 缓冲带',
        x: c.dates,
        y: c.sma200_buf,
        line: { color: '#0284C7', width: 1.8 },
        hovertemplate: 'SMA200缓冲: %{y:.3f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '1A. SMA200 日频',
        x: c.dates,
        y: c.sma200_raw,
        line: { color: '#D97706', width: 1.3, dash: 'dot' },
        hovertemplate: 'SMA200日频: %{y:.3f}<extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `0. ${data?.ticker} 买入持有`,
        x: c.dates,
        y: c.buy_hold,
        line: { color: '#94A3B8', width: 1.7, dash: 'dash' },
        hovertemplate: '买入持有: %{y:.3f}<extra></extra>',
      },
    ]
  }, [data])

  const suiteWeightTraces = useMemo(() => {
    const c = data?.strategy_suite?.curves
    if (!c) return []
    const mapKey: Record<typeof suiteWeightView, { arr: number[]; color: string; fill: string; label: string }> = {
      sma200_event_combo: { arr: c.w_sma200_event_combo, color: '#7C3AED', fill: 'rgba(124,58,237,0.14)', label: '融合策略仓位' },
      single_event_overwrite: { arr: c.w_single_event_overwrite || c.w_sma200_event_combo, color: '#E11D48', fill: 'rgba(225,29,72,0.14)', label: '单事件覆盖仓位' },
      event_ledger: { arr: c.w_event_ledger, color: '#059669', fill: 'rgba(5,150,105,0.14)', label: '事件账本仓位' },
      sma200_buf: { arr: c.w_sma200_buf, color: '#0284C7', fill: 'rgba(2,132,199,0.14)', label: 'SMA200 缓冲仓位' },
      sma200_raw: { arr: c.w_sma200_raw, color: '#D97706', fill: 'rgba(217,119,6,0.14)', label: 'SMA200 日频仓位' },
    }
    const sel = mapKey[suiteWeightView]
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: sel.label,
        x: c.dates,
        y: sel.arr.map((w) => Number((w * 100).toFixed(1))),
        fill: 'tozeroy',
        fillcolor: sel.fill,
        line: { color: sel.color, width: 1.8 },
        hovertemplate: `${sel.label}: <b>%{y:.0f}%</b><extra></extra>`,
      },
    ]
  }, [data, suiteWeightView])

  const attrKeys = useMemo(() => {
    const map = data?.percentile_attribution || {}
    return (['trend_pct', 'pe_pct', 'pfcf_pct'] as const).filter((k) => !!map[k])
  }, [data])

  const activeAttrKey = useMemo(() => {
    if (attrKeys.includes(attrMetric)) return attrMetric
    return attrKeys[0] ?? 'trend_pct'
  }, [attrKeys, attrMetric])

  const activeAttr = data?.percentile_attribution?.[activeAttrKey] ?? null

  const attrBarTraces = useMemo(() => {
    if (!activeAttr) return []
    const xs = activeAttr.bands.map((b) => b.band)
    const contribPct = activeAttr.bands.map((b) => Number((b.cum_contrib * 100).toFixed(2)))
    const colors = contribPct.map((v, idx) =>
      activeAttr.bands[idx].is_current
        ? v >= 0
          ? '#7C3AED'
          : '#9F1239'
        : v >= 0
        ? '#059669'
        : '#E11D48'
    )
    return [
      {
        type: 'bar',
        name: '区间累计贡献涨跌幅 (%)',
        x: xs,
        y: contribPct,
        marker: { color: colors, opacity: 0.88 },
        text: contribPct.map((v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`),
        textposition: 'outside',
        hovertemplate: '%{x}<br>累计贡献涨跌幅: <b>%{y:+.2f}%</b><extra></extra>',
      },
    ]
  }, [activeAttr])

  const snap = data?.snapshot

  return (
    <div className="space-y-4">
      {/* Header & Ticker Selection Bar */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 text-[11px] font-semibold">
                <FlaskConical className="w-3.5 h-3.5" />
                独立实验室
              </span>
              <h2 className="text-base font-semibold text-ink">
                单标的策略 Playground（估值百分位 · 趋势波动通道 · 择时沙盒）
              </h2>
            </div>
            <p className="text-xs text-muted mt-1">
              与左侧「1→6 多资产组合流程」完全独立，不影响已保存策略；直接复用底层 SEC 滚动 TTM 财报与 ETF 前十大重仓穿透现金流引擎。
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault()
              handleSelectTicker(tickerInput)
            }}
            className="flex items-center gap-1.5 w-full sm:w-auto"
          >
            <div className="relative flex-1 sm:flex-none min-w-0">
              <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={tickerInput}
                onChange={(e) => setTickerInput(e.target.value.toUpperCase())}
                placeholder="输入代码如 QQQ / NVDA"
                className="w-full sm:w-40 pl-8 pr-2.5 py-1.5 text-xs font-semibold num rounded-md border border-slate-300 bg-surface focus:outline-none focus:border-violet-600"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-violet-700 text-white text-xs font-medium hover:bg-violet-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              加载标的
            </button>
          </form>
        </div>

        {/* Quick-Pick Ticker Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-muted mr-1">快捷标的：</span>
          {quickTickers.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => handleSelectTicker(sym)}
              className={`px-2 py-0.5 rounded text-[11px] num font-medium transition border ${
                ticker === sym
                  ? 'bg-violet-700 text-white border-violet-700'
                  : 'bg-canvas text-slate-700 border-slate-200 hover:border-violet-400 hover:text-violet-700'
              }`}
            >
              {sym}
            </button>
          ))}
        </div>

        {/* Overlay Model Parameter Controls */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-2.5 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="text-muted">显示周期：</span>
            <div className="flex items-center gap-0.5 bg-canvas border border-slate-200 rounded p-0.5">
              {[3, 5, 10, 15].map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => setYears(y)}
                  className={`px-2 py-0.5 rounded text-[11px] num ${
                    years === y ? 'bg-ink text-white font-medium' : 'text-muted hover:text-ink'
                  }`}
                >
                  {y}Y
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-muted">趋势线窗口：</span>
            <select
              value={trendYears}
              onChange={(e) => setTrendYears(Number(e.target.value))}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs num"
            >
              <option value={3}>3 年趋势线</option>
              <option value={5}>5 年趋势线 (默认)</option>
              <option value={7}>7 年趋势线</option>
              <option value={10}>10 年趋势线</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-muted">趋势算法：</span>
            <select
              value={trendMode}
              onChange={(e) => setTrendMode(e.target.value as 'rolling' | 'static')}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
              title="滚动因果模式在每个历史交易日仅用当时过去 N 年价格拟合趋势线（零未来函数）；全周期固定回归画出整段经典直线对数通道。"
            >
              <option value="rolling">滚动因果 N 年 (零穿越)</option>
              <option value="static">全周期固定对数通道 (直线)</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
            <span className="text-muted shrink-0">波动率上下檐：</span>
            <select
              value={bandMethod}
              onChange={(e) => setBandMethod(e.target.value as any)}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            >
              <option value="trend_residual">趋势残差标准差 ±kσ</option>
              <option value="ewma_vol">EWMA 动态波动率通道</option>
              <option value="bollinger">200日均线布林通道</option>
            </select>
            <select
              value={bandK}
              onChange={(e) => setBandK(Number(e.target.value))}
              className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
            >
              <option value={1.0}>±1.0σ</option>
              <option value={1.5}>±1.5σ</option>
              <option value={2.0}>±2.0σ</option>
              <option value={2.5}>±2.5σ</option>
              <option value={3.0}>±3.0σ</option>
            </select>
            <select
              value={volWindowDays}
              onChange={(e) => setVolWindowDays(Number(e.target.value))}
              className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
              title="选择计算波动率上下檐的交易日窗口；默认在趋势残差模式下等于趋势线窗口（如5年=1260日），EWMA默认60日，布林默认200日。"
            >
              <option value={0}>
                {bandMethod === 'trend_residual'
                  ? `波动窗: 默认(${trendMode === 'rolling' ? `${trendYears * 252}日` : '全周期'})`
                  : bandMethod === 'ewma_vol'
                  ? '波动窗: 默认(60日)'
                  : '波动窗: 默认(200日)'}
              </option>
              <option value={20}>波动窗: 20日</option>
              <option value={60}>波动窗: 60日</option>
              <option value={120}>波动窗: 120日</option>
              <option value={200}>波动窗: 200日</option>
              <option value={252}>波动窗: 252日 (1年)</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-muted">估值分位窗：</span>
            <select
              value={pctWindowYears}
              onChange={(e) => setPctWindowYears(Number(e.target.value))}
              className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
            >
              <option value={3}>近 3 年滚动分位</option>
              <option value={5}>近 5 年滚动分位</option>
              <option value={10}>近 10 年滚动分位</option>
              <option value={15}>近 15 年滚动分位</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-muted">价格口径：</span>
            <select
              value={priceBasis}
              onChange={(e) => setPriceBasis(e.target.value as any)}
              className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            >
              <option value="total_return">含息总回报复权</option>
              <option value="price_only">除息纯股价</option>
            </select>
          </div>

          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deductSbc}
              onChange={(e) => setDeductSbc(e.target.checked)}
              className="rounded border-slate-300 text-violet-700"
            />
            <span>FCF 扣 SBC</span>
          </label>
        </div>
      </section>

      {err && (
        <div className="bg-rose-50 border border-rose-200 text-down rounded-lg px-4 py-2.5 text-xs">
          {err}
        </div>
      )}

      {/* KPI Snapshot Strip */}
      {snap && data && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {/* Card 1: Price & Trend */}
          <div className="bg-surface border border-slate-200 rounded-lg p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>{data.ticker} 最新价</span>
              <span className="num">{snap.as_of}</span>
            </div>
            <div className="text-lg font-bold num text-ink">{fmtPrice(snap.price)}</div>
            <div className="text-[11px] num text-muted flex flex-wrap gap-x-2">
              <span>趋势拟合 {fmtPrice(snap.trend_price)}</span>
              {snap.slope_ann !== null && (
                <span className={snap.slope_ann >= 0 ? 'text-up' : 'text-down'}>
                  斜率 {fmtPct(snap.slope_ann, 1, true)}/年
                </span>
              )}
            </div>
          </div>

          {/* Card 2: In-Trend Percentile & Vol Rails */}
          <div className="bg-surface border border-slate-200 rounded-lg p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>趋势内百分位</span>
              <span className="num font-medium text-ink">
                {snap.z_score !== null ? `${snap.z_score >= 0 ? '+' : ''}${snap.z_score.toFixed(2)}σ` : '—'}
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span
                className={`text-lg font-bold num ${
                  (snap.trend_pct ?? 0.5) >= 0.8
                    ? 'text-down'
                    : (snap.trend_pct ?? 0.5) <= 0.2
                    ? 'text-up'
                    : 'text-orange-600'
                }`}
              >
                {snap.trend_pct !== null ? `P${Math.round(snap.trend_pct * 100)}` : '—'}
              </span>
              {snap.trend_deviation !== null && (
                <span className="text-[11px] num text-muted">
                  偏离 {fmtPct(snap.trend_deviation, 1, true)}
                </span>
              )}
            </div>
            <div className="text-[11px] num text-muted">
              下檐 {fmtPrice(snap.lower_k)} · 上檐 {fmtPrice(snap.upper_k)}
            </div>
          </div>

          {/* Card 3: P/E Historical Percentile */}
          <div className="bg-surface border border-slate-200 rounded-lg p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>{data.valuation_mode === 'bond' ? '基准国债利率' : 'P/E 历史百分位'}</span>
              <span className="num">{pctWindowYears}Y 滚动</span>
            </div>
            {data.valuation_mode === 'bond' ? (
              <>
                <div className="text-lg font-bold num text-violet-700">
                  {snap.bond_yield !== null ? fmtPct(snap.bond_yield, 2) : '—'}
                  {snap.pe_pct !== null && (
                    <span className="ml-1.5 text-xs font-semibold">P{Math.round(snap.pe_pct * 100)}</span>
                  )}
                </div>
                <div className="text-[11px] text-muted truncate">{data.pe_label}</div>
              </>
            ) : snap.pe !== null ? (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-lg font-bold num text-violet-700">
                    {snap.pe_pct !== null ? `P${Math.round(snap.pe_pct * 100)}` : '—'}
                  </span>
                  <span className="text-sm font-semibold num text-ink">{fmtNum(snap.pe, 1)}x</span>
                </div>
                <div className="text-[11px] num text-muted">
                  区间中位 {fmtNum(snap.pe_median, 1)}x · 分红 {fmtPct(snap.dividend_yield, 2)}
                </div>
              </>
            ) : (
              <div className="text-sm text-muted pt-1">无 P/E 数据（商品类）</div>
            )}
          </div>

          {/* Card 4: P/FCF Historical Percentile */}
          <div className="bg-surface border border-slate-200 rounded-lg p-3 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-muted">
              <span>{data.valuation_mode === 'etf' ? '穿透 P/FCF 分位' : 'P/FCF 历史百分位'}</span>
              {data.lookthrough?.current_cr != null && (
                <span
                  className={`num font-medium ${
                    data.lookthrough.current_cr < 0.7 ? 'text-down' : 'text-up'
                  }`}
                >
                  转化率 {fmtPct(data.lookthrough.current_cr, 0)}
                </span>
              )}
            </div>
            {snap.pfcf !== null ? (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-lg font-bold num text-emerald-700">
                    {snap.pfcf_pct !== null ? `P${Math.round(snap.pfcf_pct * 100)}` : '—'}
                  </span>
                  <span className="text-sm font-semibold num text-ink">{fmtNum(snap.pfcf, 1)}x</span>
                </div>
                <div className="text-[11px] num text-muted truncate">
                  区间中位 {fmtNum(snap.pfcf_median, 1)}x
                  {data.lookthrough ? ` · 覆盖${Math.round(data.lookthrough.coverage_weight * 100)}%` : ''}
                </div>
              </>
            ) : (
              <div className="text-xs text-muted pt-1.5">该资产无独立 P/FCF 序列</div>
            )}
          </div>

          {/* Card 5: Regime & Sandbox Action */}
          <div className="bg-surface border border-slate-200 rounded-lg p-3 space-y-1 col-span-2 lg:col-span-1">
            <div className="text-[11px] text-muted">位置诊断 & 沙盒建议仓位</div>
            <div className="text-xs font-semibold text-ink leading-snug">{snap.regime_summary}</div>
            {data.backtest?.available && (
              <div className="text-[11px] num text-violet-700 font-medium pt-0.5">
                当前规则仓位：{fmtPct(data.backtest.current_target_weight ?? 0, 0)}
                {data.backtest.current_signal_pct != null &&
                  ` (信号 P${Math.round(data.backtest.current_signal_pct * 100)})`}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Interactive Overlay Chart */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-violet-700" />
            <h3 className="text-sm font-semibold text-ink">
              {data ? `${data.ticker} (${data.name}) 股价 · 趋势波动通道 · 估值历史百分位叠加图` : '单标的叠加主图'}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="flex items-center gap-0.5 bg-canvas border border-slate-200 rounded p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setChartLayout('overlay')}
                className={`px-2 py-0.5 rounded ${
                  chartLayout === 'overlay' ? 'bg-violet-700 text-white font-medium' : 'text-muted hover:text-ink'
                }`}
              >
                同图双轴
              </button>
              <button
                type="button"
                onClick={() => setChartLayout('stacked')}
                className={`px-2 py-0.5 rounded ${
                  chartLayout === 'stacked' ? 'bg-violet-700 text-white font-medium' : 'text-muted hover:text-ink'
                }`}
              >
                上下联动双面板
              </button>
            </div>

            <div className="flex items-center gap-0.5 bg-canvas border border-slate-200 rounded p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setLogScale(true)}
                className={`px-2 py-0.5 rounded ${
                  logScale ? 'bg-ink text-white font-medium' : 'text-muted hover:text-ink'
                }`}
              >
                Log 对数轴
              </button>
              <button
                type="button"
                onClick={() => setLogScale(false)}
                className={`px-2 py-0.5 rounded ${
                  !logScale ? 'bg-ink text-white font-medium' : 'text-muted hover:text-ink'
                }`}
              >
                线性轴
              </button>
            </div>
          </div>
        </div>

        {/* Instant Client-Side Overlay Pill Switches */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1 text-muted mr-1">
            <Layers className="w-3 h-3" />
            自定义图层：
          </span>
          {[
            { active: showTrend, toggle: () => setShowTrend((v) => !v), label: `${trendYears}年趋势线`, color: 'border-amber-300 bg-amber-50 text-amber-800' },
            { active: showOuterBand, toggle: () => setShowOuterBand((v) => !v), label: `波动率上下檐 (±${bandK}σ)`, color: 'border-slate-300 bg-slate-100 text-ink' },
            { active: showBand3, toggle: () => setShowBand3((v) => !v), label: '±3σ 极端轨', color: 'border-rose-300 bg-rose-50 text-rose-800' },
            { active: showInnerBand, toggle: () => setShowInnerBand((v) => !v), label: '±1σ 内轨', color: 'border-slate-300 bg-slate-100 text-slate-700' },
            { active: showSma200, toggle: () => setShowSma200((v) => !v), label: 'SMA200', color: 'border-slate-300 bg-slate-100 text-slate-700' },
            { active: showSma50, toggle: () => setShowSma50((v) => !v), label: 'SMA50', color: 'border-sky-300 bg-sky-50 text-sky-800' },
            { active: showTrendPct, toggle: () => setShowTrendPct((v) => !v), label: '趋势内百分位 (%)', color: 'border-orange-300 bg-orange-50 text-orange-800' },
            ...(data?.has_pe
              ? [
                  {
                    active: showPePct,
                    toggle: () => setShowPePct((v) => !v),
                    label: data.valuation_mode === 'bond' ? '基准利率百分位 (%)' : 'P/E 历史百分位 (%)',
                    color: 'border-violet-300 bg-violet-50 text-violet-800',
                  },
                ]
              : []),
            ...(data?.has_pfcf
              ? [
                  {
                    active: showPfcfPct,
                    toggle: () => setShowPfcfPct((v) => !v),
                    label: data.valuation_mode === 'etf' ? '穿透 P/FCF 百分位 (%)' : 'P/FCF 历史百分位 (%)',
                    color: 'border-emerald-300 bg-emerald-50 text-emerald-800',
                  },
                ]
              : []),
            ...(data?.lookthrough
              ? [
                  {
                    active: showCashConv,
                    toggle: () => setShowCashConv((v) => !v),
                    label: 'ETF 现金转化率 FCF/NI',
                    color: 'border-teal-300 bg-teal-50 text-teal-800',
                  },
                ]
              : []),
            ...(data?.backtest?.available
              ? [
                  {
                    active: showTradeMarkers,
                    toggle: () => setShowTradeMarkers((v) => !v),
                    label: '策略加减仓点 (▲/▼)',
                    color: 'border-violet-300 bg-violet-50 text-violet-800',
                  },
                ]
              : []),
            {
              active: showEventMarkers,
              toggle: () => setShowEventMarkers((v) => !v),
              label: `阈值触发点 (${evDirection === 'below' ? '≤' : '≥'}P${Math.round(evThreshold * 100)})`,
              color: evDirection === 'below' ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-rose-300 bg-rose-50 text-rose-800',
            },
          ].map((pill) => (
            <button
              key={pill.label}
              type="button"
              onClick={pill.toggle}
              className={`px-2 py-0.5 rounded border font-medium transition ${
                pill.active ? pill.color : 'border-slate-200 bg-surface text-slate-400 hover:text-slate-600'
              }`}
            >
              {pill.active ? '✓ ' : '+ '}
              {pill.label}
            </button>
          ))}
        </div>

        {loading && !data ? (
          <div className="py-20 text-center text-xs text-muted">正在加载 {ticker} 历史行情、趋势通道与估值百分位...</div>
        ) : (
          <PlotlyChart
            data={mainChartSpec.traces}
            layout={mainChartSpec.layout}
            height={chartLayout === 'stacked' ? 560 : 470}
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted pt-1 border-t border-slate-100">
          <span>
            波动率口径：<strong className="text-ink">{data?.params.vol_description || '趋势残差标准差'}</strong> · 估值百分位按近{' '}
            <strong className="text-ink num">{pctWindowYears} 年</strong>严格因果滚动窗口计算（虚线为 P20 / P80）。
          </span>
          {data?.lookthrough && (
            <span className="num">
              ETF 穿透：{data.lookthrough.base_etf} Top{data.lookthrough.holdings_count} (覆盖{' '}
              {fmtPct(data.lookthrough.coverage_weight, 1)})
            </span>
          )}
        </div>
      </section>

      {/* Percentile-Band Return Attribution Card */}
      {activeAttr && data && (
        <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-violet-700" />
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  不同百分位带涨跌幅贡献归因（近 {years} 年 · 严格因果：前一日收盘分位归类次日涨跌）
                </h3>
                <p className="text-[11px] text-muted">
                  「累计贡献涨跌幅」为股价位于该百分位区间期间的几何复利涨跌，5 档连乘严格等于区间总回报；「未来 1Y 平均回报」衡量在该区间买入持有一年的平均收益与胜率。
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-canvas border border-slate-200 rounded p-0.5 text-[11px]">
              {attrKeys.map((k) => {
                const lbl =
                  k === 'trend_pct'
                    ? `趋势内分位 (${trendYears}Y)`
                    : k === 'pe_pct'
                    ? data.valuation_mode === 'bond'
                      ? `利率分位 (${pctWindowYears}Y)`
                      : `P/E 分位 (${pctWindowYears}Y)`
                    : `P/FCF 分位 (${pctWindowYears}Y)`
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setAttrMetric(k)}
                    className={`px-2.5 py-1 rounded font-medium transition ${
                      activeAttrKey === k ? 'bg-violet-700 text-white' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {lbl}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left: Contribution Bar Chart */}
            <div className="lg:col-span-4 border border-slate-200/80 rounded-md p-2.5 bg-canvas/30">
              <div className="text-[11px] font-medium text-ink px-1 mb-1">
                {activeAttr.label} · 各区间累计贡献涨跌幅 (%)
              </div>
              <PlotlyChart
                data={attrBarTraces}
                height={255}
                layout={{
                  yaxis: {
                    title: '累计贡献 (%)',
                    gridcolor: '#F1F5F9',
                    zeroline: true,
                    zerolinecolor: '#94A3B8',
                    automargin: true,
                  },
                  xaxis: { type: 'category', automargin: true },
                  showlegend: false,
                  margin: { t: 20, r: 12, b: 36, l: 48 },
                }}
              />
            </div>

            {/* Right: Attribution Table */}
            <div className="lg:col-span-8 overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-subtle text-muted border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">百分位带</th>
                    <th className="text-right font-medium px-2.5 py-2">天数 (占比)</th>
                    <th className="text-right font-medium px-2.5 py-2">累计贡献涨跌幅</th>
                    <th className="text-right font-medium px-2.5 py-2">占总涨幅比例</th>
                    <th className="text-right font-medium px-2.5 py-2">带内年化收益</th>
                    <th className="text-right font-medium px-2.5 py-2">未来 1Y 均回报</th>
                    <th className="text-right font-medium px-2.5 py-2">1Y 胜率</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 num">
                  {activeAttr.bands.map((b) => (
                    <tr
                      key={b.band}
                      className={b.is_current ? 'bg-violet-50/55 font-medium' : 'hover:bg-slate-50/70'}
                    >
                      <td className="px-3 py-2 font-sans">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold num text-ink">{b.band}</span>
                          <span className="text-[11px] text-muted">{b.tag}</span>
                          {b.is_current && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-700 text-white font-semibold">
                              当前所在
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2.5 py-2 text-right text-slate-700">
                        {b.days}天 <span className="text-[11px] text-muted">({fmtPct(b.time_share, 1)})</span>
                      </td>
                      <td
                        className={`px-2.5 py-2 text-right font-semibold ${
                          b.cum_contrib >= 0 ? 'text-up' : 'text-down'
                        }`}
                      >
                        {fmtPct(b.cum_contrib, 1, true)}
                      </td>
                      <td className="px-2.5 py-2 text-right text-slate-700">
                        {b.return_share !== null ? fmtPct(b.return_share, 1, true) : '—'}
                      </td>
                      <td
                        className={`px-2.5 py-2 text-right ${
                          (b.band_cagr ?? 0) >= 0 ? 'text-up' : 'text-down'
                        }`}
                      >
                        {b.band_cagr !== null ? fmtPct(b.band_cagr, 1, true) : '—'}
                      </td>
                      <td
                        className={`px-2.5 py-2 text-right font-medium ${
                          (b.fwd_1y_avg ?? 0) >= 0 ? 'text-brand' : 'text-down'
                        }`}
                      >
                        {b.fwd_1y_avg !== null ? fmtPct(b.fwd_1y_avg, 1, true) : '—'}
                      </td>
                      <td className="px-2.5 py-2 text-right text-slate-700">
                        {b.fwd_1y_win_rate !== null ? fmtPct(b.fwd_1y_win_rate, 0) : '—'}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-canvas font-semibold border-t border-slate-200">
                    <td className="px-3 py-2 font-sans text-ink">
                      合计（连乘复利校验）
                    </td>
                    <td className="px-2.5 py-2 text-right text-ink">{activeAttr.total_days}天 (100%)</td>
                    <td
                      className={`px-2.5 py-2 text-right ${
                        activeAttr.total_return >= 0 ? 'text-brand' : 'text-down'
                      }`}
                    >
                      {fmtPct(activeAttr.total_return, 1, true)}
                    </td>
                    <td className="px-2.5 py-2 text-right text-ink">100.0%</td>
                    <td className="px-2.5 py-2 text-right text-muted" colSpan={3}>
                      {activeAttr.current_pct !== null
                        ? `当前处于 P${Math.round(activeAttr.current_pct * 100)} 分位（紫色高亮行）`
                        : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Threshold Breach Event Study Card (30D / 90D / 1Y End Return & Max Gain) */}
      {eventStudy && data && (
        <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <Crosshair className="w-4 h-4 text-violet-700" />
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  百分位跌破 / 突破事件研究（之后 30天 · 90天 · 1年 到期收益与「期间最高收益」）
                </h3>
                <p className="text-[11px] text-muted">
                  检验当指标<strong>{evDirection === 'below' ? '跌破' : '突破'}</strong>设定百分位后买入持有 30天 / 90天 / 1年 的到期收益、期间能触及的<strong>最高收益 (MFE)</strong> 与期间最大浮亏 (MAE)，全程按含息总回报计算。
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowEventMarkers((v) => !v)}
              className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition ${
                showEventMarkers
                  ? 'border-violet-600 bg-violet-700 text-white'
                  : 'border-slate-300 bg-surface text-ink hover:border-violet-500'
              }`}
            >
              {showEventMarkers ? '✓ 已在主图标出触发星标' : '★ 在主图标出触发位置'}
            </button>
          </div>

          {/* Interactive Zero-Latency Trigger Controls */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-canvas border border-slate-200/80 rounded-md p-3 text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-muted">监控指标：</span>
              <select
                value={eventStudy.activeMetric}
                onChange={(e) => setEvMetric(e.target.value as any)}
                className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs font-medium"
              >
                <option value="trend_pct">趋势内百分位 ({trendYears}Y)</option>
                {data.has_pe && (
                  <option value="pe_pct">
                    {data.valuation_mode === 'bond' ? `基准利率分位 (${pctWindowYears}Y)` : `P/E 历史百分位 (${pctWindowYears}Y)`}
                  </option>
                )}
                {data.has_pfcf && <option value="pfcf_pct">P/FCF 历史百分位 ({pctWindowYears}Y)</option>}
              </select>
            </div>

            <div className="flex items-center gap-1 bg-surface border border-slate-200 rounded p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setEvDirection('below')
                  if (evThreshold > 0.5) setEvThreshold(0.2)
                }}
                className={`px-2.5 py-1 rounded font-medium ${
                  evDirection === 'below' ? 'bg-up text-white' : 'text-muted hover:text-ink'
                }`}
              >
                跌破 ≤ 阈值 (抄底)
              </button>
              <button
                type="button"
                onClick={() => {
                  setEvDirection('above')
                  if (evThreshold < 0.5) setEvThreshold(0.8)
                }}
                className={`px-2.5 py-1 rounded font-medium ${
                  evDirection === 'above' ? 'bg-down text-white' : 'text-muted hover:text-ink'
                }`}
              >
                超过 ≥ 阈值 (过热)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-muted">阈值：</span>
              <input
                type="range"
                min={5}
                max={95}
                step={5}
                value={Math.round(evThreshold * 100)}
                onChange={(e) => setEvThreshold(Number(e.target.value) / 100)}
                className="w-28 accent-violet-700"
              />
              <span className="num font-bold text-violet-700 w-10">P{Math.round(evThreshold * 100)}</span>
              <div className="hidden sm:flex items-center gap-1">
                {(evDirection === 'below' ? [10, 15, 20, 30, 40] : [60, 70, 80, 85, 90]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setEvThreshold(p / 100)}
                    className={`px-1.5 py-0.5 rounded text-[10px] num border ${
                      Math.round(evThreshold * 100) === p
                        ? 'bg-violet-700 text-white border-violet-700'
                        : 'bg-surface text-muted border-slate-200 hover:text-ink'
                    }`}
                  >
                    P{p}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 max-w-full">
              <span className="text-muted shrink-0">统计口径：</span>
              <select
                value={evDedup}
                onChange={(e) => setEvDedup(e.target.value as 'cross' | 'all_days')}
                className="rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
                title="独立事件模式仅统计首次跌破/突破并设冷却期去重，防止同一轮熊市/牛市被重复计入几十次；全部满足日统计所有满足条件的交易日。"
              >
                <option value="cross">独立触发事件 (推荐 · 去重)</option>
                <option value="all_days">全部满足条件的交易日</option>
              </select>
              {evDedup === 'cross' && (
                <select
                  value={evCooldown}
                  onChange={(e) => setEvCooldown(Number(e.target.value))}
                  className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
                >
                  <option value={10}>10日冷却</option>
                  <option value={20}>20日冷却</option>
                  <option value={60}>60日冷却</option>
                </select>
              )}
            </div>
          </div>

          {eventStudy.totalTriggers === 0 ? (
            <div className="bg-amber-50/70 border border-amber-200 text-amber-900 rounded-md px-3.5 py-2.5 text-xs">
              近 {years} 年内未触发过「{evDirection === 'below' ? '跌破 ≤' : '超过 ≥'} P{Math.round(evThreshold * 100)}」事件。可放宽阈值，或把顶部「估值分位窗」调短至 3 年 / 5 年，或改选「趋势内百分位」。
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Left: Grouped Bar Chart (Annualized vs Benchmark OR Raw Period Return) */}
                <div className="lg:col-span-4 border border-slate-200/80 rounded-md p-2.5 bg-canvas/30">
                  <div className="flex items-center justify-between gap-1 px-1 mb-1">
                    <span className="text-[11px] font-medium text-ink">
                      {evChartMode === 'ann' ? '年化收益 vs 窗口均值' : '原始区间收益结构'}（{eventStudy.totalTriggers} 次）
                    </span>
                    <div className="flex items-center gap-0.5 bg-surface border border-slate-200 rounded p-0.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => setEvChartMode('ann')}
                        className={`px-1.5 py-0.5 rounded ${
                          evChartMode === 'ann' ? 'bg-violet-700 text-white font-medium' : 'text-muted'
                        }`}
                      >
                        年化对比
                      </button>
                      <button
                        type="button"
                        onClick={() => setEvChartMode('raw')}
                        className={`px-1.5 py-0.5 rounded ${
                          evChartMode === 'raw' ? 'bg-violet-700 text-white font-medium' : 'text-muted'
                        }`}
                      >
                        原始收益
                      </button>
                    </div>
                  </div>
                  <PlotlyChart
                    data={eventBarTraces}
                    height={235}
                    layout={{
                      barmode: 'group',
                      yaxis: {
                        title: evChartMode === 'ann' ? '年化收益率 (%)' : '区间收益率 (%)',
                        gridcolor: '#F1F5F9',
                        zeroline: true,
                        zerolinecolor: '#94A3B8',
                        automargin: true,
                      },
                      xaxis: { type: 'category', automargin: true },
                      legend: { orientation: 'h', x: 0, y: -0.24, yanchor: 'top', font: { size: 10 } },
                      margin: { t: 10, r: 10, b: 64, l: 48 },
                    }}
                  />
                </div>

                {/* Right: 30D / 90D / 1Y Summary Table with Annualized + Ratio vs Window Average */}
                <div className="lg:col-span-8 overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-xs">
                    <thead className="bg-subtle text-muted border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">持有窗口 (样本)</th>
                        <th className="text-right font-medium px-2 py-2">到期均收益</th>
                        <th className="text-right font-medium px-2 py-2 text-brand bg-blue-50/40">到期年化</th>
                        <th className="text-right font-medium px-2 py-2 bg-violet-50/50 text-violet-800">
                          比窗口均年化
                        </th>
                        <th className="text-right font-medium px-2 py-2 text-up bg-emerald-50/40">期间最高收益</th>
                        <th className="text-right font-medium px-2 py-2 text-up bg-emerald-50/40">
                          最高收益年化 (倍数)
                        </th>
                        <th className="text-right font-medium px-2 py-2 text-down">期间均浮亏</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 num">
                      {eventStudy.horizons.map((h) => (
                        <tr key={h.key} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-sans">
                            <div className="font-semibold text-ink">{h.label}</div>
                            <div className="text-[10px] text-muted num">
                              有效 {h.n} 次 · 胜率 {h.winRate !== null ? fmtPct(h.winRate, 0) : '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <div className={`font-semibold ${(h.avgReturn ?? 0) >= 0 ? 'text-ink' : 'text-down'}`}>
                              {h.avgReturn !== null ? fmtPct(h.avgReturn, 2, true) : '—'}
                            </div>
                            <div className="text-[10px] text-muted">
                              中位 {h.medianReturn !== null ? fmtPct(h.medianReturn, 1, true) : '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right bg-blue-50/25">
                            <div className={`font-bold ${(h.annReturn ?? 0) >= 0 ? 'text-brand' : 'text-down'}`}>
                              {h.annReturn !== null ? fmtPct(h.annReturn, 1, true) : '—'}
                            </div>
                            <div className="text-[10px] text-muted">
                              窗均 {h.benchAnnReturn !== null ? fmtPct(h.benchAnnReturn, 1, true) : '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right bg-violet-50/35">
                            <div
                              className={`font-bold ${
                                h.annRatioVsBench !== null
                                  ? h.annRatioVsBench >= 1.0
                                    ? 'text-up'
                                    : 'text-down'
                                  : (h.excessAnnReturn ?? 0) >= 0
                                  ? 'text-up'
                                  : 'text-down'
                              }`}
                            >
                              {h.annRatioVsBench !== null ? `${h.annRatioVsBench.toFixed(2)}×` : '—'}
                            </div>
                            <div
                              className={`text-[10px] ${
                                (h.excessAnnReturn ?? 0) >= 0 ? 'text-up' : 'text-down'
                              }`}
                            >
                              超额 {h.excessAnnReturn !== null ? fmtPct(h.excessAnnReturn, 1, true) : '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right bg-emerald-50/25">
                            <div className="font-semibold text-up">
                              {h.avgMaxGain !== null ? fmtPct(h.avgMaxGain, 2, true) : '—'}
                            </div>
                            <div className="text-[10px] text-muted">
                              中位 {h.medianMaxGain !== null ? fmtPct(h.medianMaxGain, 1, true) : '—'} · 极值{' '}
                              {h.bestMaxGain !== null ? fmtPct(h.bestMaxGain, 0, true) : '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right bg-emerald-50/25">
                            <div className="font-bold text-up">
                              {h.annMaxGain !== null ? fmtPct(h.annMaxGain, 1, true) : '—'}
                            </div>
                            <div className="text-[10px] text-muted">
                              {h.maxGainRatioVsBench !== null
                                ? `${h.maxGainRatioVsBench.toFixed(2)}× 窗均(${fmtPct(h.benchAnnMaxGain, 0, true)})`
                                : '—'}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <div className="font-medium text-down">
                              {h.avgMaxLoss !== null ? fmtPct(h.avgMaxLoss, 2, true) : '—'}
                            </div>
                            <div className="text-[10px] text-muted">
                              最深 {h.worstMaxLoss !== null ? fmtPct(h.worstMaxLoss, 1, true) : '—'}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Individual Trigger Event Log (Most Recent 25 Events) */}
              <details className="border border-slate-200/90 rounded-md bg-canvas/40">
                <summary className="px-3 py-2 text-xs font-medium text-ink cursor-pointer select-none flex items-center justify-between">
                  <span>
                    展开逐次历史触发明细（共 {eventStudy.totalTriggers} 次，展示最近{' '}
                    {Math.min(eventStudy.totalTriggers, 25)} 次）
                  </span>
                  <span className="text-[11px] text-muted">点击查看每次具体日期与 30D / 90D / 1Y 实测收益</span>
                </summary>
                <div className="overflow-x-auto border-t border-slate-200 max-h-64 overflow-y-auto">
                  <table className="w-full text-[11px]">
                    <thead className="bg-subtle text-muted sticky top-0 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-2.5 py-1.5">触发日期</th>
                        <th className="text-right font-medium px-2 py-1.5">触发价</th>
                        <th className="text-right font-medium px-2 py-1.5">当时分位</th>
                        <th className="text-right font-medium px-2 py-1.5">30天到期</th>
                        <th className="text-right font-medium px-2 py-1.5 text-up">30天最高</th>
                        <th className="text-right font-medium px-2 py-1.5">90天到期</th>
                        <th className="text-right font-medium px-2 py-1.5 text-up">90天最高</th>
                        <th className="text-right font-medium px-2 py-1.5">1年到期</th>
                        <th className="text-right font-medium px-2 py-1.5 text-up">1年最高</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 num bg-surface">
                      {[...eventStudy.events]
                        .reverse()
                        .slice(0, 25)
                        .map((ev) => (
                          <tr key={ev.date} className="hover:bg-slate-50">
                            <td className="px-2.5 py-1.5 font-medium text-ink">{ev.date}</td>
                            <td className="px-2 py-1.5 text-right text-slate-700">{fmtPrice(ev.plotPrice ?? ev.adjPrice)}</td>
                            <td className="px-2 py-1.5 text-right text-violet-700 font-medium">P{Math.round(ev.pct * 100)}</td>
                            <td className={`px-2 py-1.5 text-right ${(ev.end_30D ?? 0) >= 0 ? 'text-brand' : 'text-down'}`}>
                              {ev.end_30D !== null ? fmtPct(ev.end_30D, 1, true) : '进行中'}
                            </td>
                            <td className="px-2 py-1.5 text-right text-up font-medium">
                              {ev.max_30D !== null ? fmtPct(ev.max_30D, 1, true) : '—'}
                            </td>
                            <td className={`px-2 py-1.5 text-right ${(ev.end_90D ?? 0) >= 0 ? 'text-brand' : 'text-down'}`}>
                              {ev.end_90D !== null ? fmtPct(ev.end_90D, 1, true) : '进行中'}
                            </td>
                            <td className="px-2 py-1.5 text-right text-up font-medium">
                              {ev.max_90D !== null ? fmtPct(ev.max_90D, 1, true) : '—'}
                            </td>
                            <td className={`px-2 py-1.5 text-right ${(ev.end_1Y ?? 0) >= 0 ? 'text-brand' : 'text-down'}`}>
                              {ev.end_1Y !== null ? fmtPct(ev.end_1Y, 1, true) : '进行中'}
                            </td>
                            <td className="px-2 py-1.5 text-right text-up font-medium">
                              {ev.max_1Y !== null ? fmtPct(ev.max_1Y, 1, true) : '—'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          )}
        </section>
      )}

      {/* Multi-Strategy Lab: SMA200 vs 30D/90D/1Y Active Event Ledger (Price-In & Falsification) vs Combo */}
      {data?.strategy_suite?.available && data.strategy_suite.rows && (
        <section className="bg-surface border border-violet-200/90 rounded-lg p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-violet-700" />
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  多策略对比实验：SMA200 均线 · 30D/90D/1Y 活跃事件账本（含已兑现/已证伪）· 融合策略
                </h3>
                <p className="text-[11px] text-muted">
                  严格因果无穿越：事件账本在每次 <code>≤P20</code> 抄底 / <code>≥P80</code> 过热触发时同时开立 30天、90天、1年 三张信号单；若提前涨破目标则<strong>「已兑现 (Price-In) 永久结单」</strong>，若走坏导致剩余天数需 &gt;{falsifyZ}σ 才能回归则<strong>「已证伪 (Falsified) 永久作废」</strong>，闲置现金按 FRED 3M 国债计息。
                </p>
              </div>
            </div>
          </div>

          {/* Ablation & Strategy Controls */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-canvas border border-slate-200/80 rounded-md p-3 text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-ink">
              <input
                type="checkbox"
                checked={enablePriceIn}
                onChange={(e) => setEnablePriceIn(e.target.checked)}
                className="rounded border-slate-300 text-violet-700"
              />
              <span>启用「已兑现 (Price-In)」结单</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none font-medium text-ink">
              <input
                type="checkbox"
                checked={enableFalsify}
                onChange={(e) => setEnableFalsify(e.target.checked)}
                className="rounded border-slate-300 text-violet-700"
              />
              <span>启用「已证伪 (Falsified)」作废</span>
            </label>
            {enableFalsify && (
              <div className="flex items-center gap-1">
                <span className="text-muted">证伪阈值：</span>
                <select
                  value={falsifyZ}
                  onChange={(e) => setFalsifyZ(Number(e.target.value))}
                  className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
                >
                  <option value={1.8}>&gt; 1.8σ (敏感)</option>
                  <option value={2.2}>&gt; 2.2σ (默认)</option>
                  <option value={2.8}>&gt; 2.8σ (宽松)</option>
                </select>
              </div>
            )}
            <div className="flex items-center gap-1">
              <span className="text-muted">SMA200 缓冲：</span>
              <select
                value={smaBufferPct}
                onChange={(e) => setSmaBufferPct(Number(e.target.value))}
                className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
              >
                <option value={0.0}>0% (纯均线)</option>
                <option value={0.01}>±1.0% (推荐)</option>
                <option value={0.02}>±2.0%</option>
              </select>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-muted">策略仓位上限：</span>
              <select
                value={suiteMaxWeight}
                onChange={(e) => setSuiteMaxWeight(Number(e.target.value))}
                className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
              >
                <option value={1.0}>100% (无杠杆)</option>
                <option value={1.3}>130% (微杠杆 · 补足均仓)</option>
                <option value={1.4}>140% (激进均仓)</option>
              </select>
            </div>
            <div className="w-full h-px bg-slate-200/70 my-0.5" />
            <span className="font-semibold text-rose-700">策略4 · 单事件覆盖：</span>
            <div className="flex items-center gap-1">
              <span className="text-muted">过热阈值：</span>
              <select
                value={owHighPct}
                onChange={(e) => setOwHighPct(Number(e.target.value))}
                className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
              >
                <option value={0.80}>≥ P80</option>
                <option value={0.85}>≥ P85 (推荐)</option>
                <option value={0.90}>≥ P90</option>
              </select>
            </div>
            <label className="inline-flex items-center gap-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={owUseTimeExit}
                onChange={(e) => setOwUseTimeExit(e.target.checked)}
                className="rounded border-slate-300 text-rose-600"
              />
              <span>达超额窗口时长退出</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={owUseMfeExit}
                onChange={(e) => setOwUseMfeExit(e.target.checked)}
                className="rounded border-slate-300 text-rose-600"
              />
              <span>达最高收益中值退出</span>
            </label>
            <div className="flex items-center gap-1">
              <span className="text-muted">退出后恢复：</span>
              <select
                value={owRestDays}
                onChange={(e) => setOwRestDays(Number(e.target.value))}
                className="rounded border border-slate-300 bg-surface px-1.5 py-1 text-xs num"
              >
                <option value={0}>纯后事件覆盖 (不自动买回)</option>
                <option value={42}>冷静 42 交易日恢复常持</option>
                <option value={63}>冷静 63 交易日恢复常持</option>
              </select>
            </div>
          </div>

          {/* 5-Strategy Comparison Leaderboard */}
          {(() => {
            const rows = data.strategy_suite!.rows!
            const bestSharpe = Math.max(...rows.map((r) => r.sharpe))
            const bestCalmar = Math.max(...rows.map((r) => r.calmar))
            return (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-xs">
                  <thead className="bg-subtle text-muted border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">策略方案 ({years}Y · 扣 {costBps}bps)</th>
                      <th className="text-right font-medium px-2 py-2">年化 CAGR</th>
                      <th className="text-right font-medium px-2 py-2">年化波动</th>
                      <th className="text-right font-medium px-2 py-2">Sharpe</th>
                      <th className="text-right font-medium px-2 py-2">最大回撤</th>
                      <th className="text-right font-medium px-2 py-2">Calmar</th>
                      <th className="text-right font-medium px-2 py-2">平均仓位</th>
                      <th className="text-right font-medium px-2 py-2 text-violet-700">今日目标仓</th>
                      <th className="text-right font-medium px-2 py-2">年换手 (次)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 num">
                    {rows.map((r) => {
                      const isCombo = r.key === 'sma200_event_combo'
                      return (
                        <tr
                          key={r.key}
                          className={isCombo ? 'bg-violet-50/50 font-semibold' : 'hover:bg-slate-50/70'}
                        >
                          <td className="px-3 py-2 font-sans text-ink">{r.label}</td>
                          <td className={`px-2 py-2 text-right font-semibold ${r.cagr >= 0 ? 'text-brand' : 'text-down'}`}>
                            {fmtPct(r.cagr, 2, true)}
                          </td>
                          <td className="px-2 py-2 text-right text-slate-700">{fmtPct(r.ann_vol, 1)}</td>
                          <td
                            className={`px-2 py-2 text-right font-semibold ${
                              Math.abs(r.sharpe - bestSharpe) < 0.005 ? 'text-up' : 'text-ink'
                            }`}
                          >
                            {fmtNum(r.sharpe, 2)}
                          </td>
                          <td className="px-2 py-2 text-right text-down">{fmtPct(r.max_drawdown, 1)}</td>
                          <td
                            className={`px-2 py-2 text-right font-semibold ${
                              Math.abs(r.calmar - bestCalmar) < 0.005 ? 'text-violet-700' : 'text-slate-700'
                            }`}
                          >
                            {fmtNum(r.calmar, 2)}
                          </td>
                          <td className="px-2 py-2 text-right text-slate-700">{fmtPct(r.avg_exposure, 1)}</td>
                          <td className="px-2 py-2 text-right font-bold text-violet-700">
                            {fmtPct(r.current_target_weight, 0)}
                          </td>
                          <td className="px-2 py-2 text-right text-muted">
                            {fmtPct(r.annual_turnover, 0)} ({r.trades})
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )
          })()}

          {/* Equity Curves & Dynamic Position Weight Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2 border border-slate-200/80 rounded-md p-2.5 bg-canvas/30">
              <div className="text-[11px] font-medium text-ink px-1 mb-1">
                多策略净值曲线对比（起点 = 1.0 · {logScale ? 'Log 对数轴' : '线性轴'}）
              </div>
              <PlotlyChart
                data={suiteNavTraces}
                height={275}
                layout={{
                  hovermode: 'x unified',
                  yaxis: { title: '净值', type: logScale ? 'log' : 'linear', gridcolor: '#F1F5F9', automargin: true },
                  xaxis: { gridcolor: '#F1F5F9', automargin: true },
                  legend: { orientation: 'h', x: 0, y: 1.08, yanchor: 'bottom', font: { size: 10 } },
                  margin: { t: 36, r: 16, b: 32, l: 48 },
                }}
              />
            </div>

            <div className="border border-slate-200/80 rounded-md p-2.5 bg-canvas/30">
              <div className="flex items-center justify-between gap-1 px-1 mb-1">
                <span className="text-[11px] font-medium text-ink">历史动态仓位 (%)</span>
                <select
                  value={suiteWeightView}
                  onChange={(e) => setSuiteWeightView(e.target.value as any)}
                  className="rounded border border-slate-200 bg-surface px-1.5 py-0.5 text-[10px]"
                >
                  <option value="sma200_event_combo">3. 融合策略</option>
                  <option value="single_event_overwrite">4. 单事件覆盖</option>
                  <option value="event_ledger">2. 事件账本</option>
                  <option value="sma200_buf">1B. SMA200缓冲</option>
                  <option value="sma200_raw">1A. SMA200日频</option>
                </select>
              </div>
              <PlotlyChart
                data={suiteWeightTraces}
                height={275}
                layout={{
                  hovermode: 'x unified',
                  yaxis: {
                    title: '仓位 (%)',
                    range: [0, Math.max(suiteMaxWeight, 1.0) * 108],
                    ticksuffix: '%',
                    gridcolor: '#F1F5F9',
                    automargin: true,
                  },
                  xaxis: { gridcolor: '#F1F5F9', automargin: true },
                  showlegend: false,
                  margin: { t: 18, r: 12, b: 32, l: 46 },
                }}
              />
            </div>
          </div>

          {/* Live Event Ticket Ledger: Open + Recently Priced-In / Falsified Tickets */}
          {data.strategy_suite.ledger && (
            <div className="border border-slate-200 rounded-md bg-canvas/40 p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-ink">
                  实时活跃事件账本（30D · 90D · 1Y 信号单生命周期追踪）
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] num">
                  <span className="px-2 py-0.5 rounded bg-violet-50 border border-violet-200 text-violet-700 font-semibold">
                    当前活跃: {data.strategy_suite.ledger.stats.currently_open} 张
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-up">
                    已兑现 Price-In: {data.strategy_suite.ledger.stats.realized}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800">
                    已证伪 Falsified: {data.strategy_suite.ledger.stats.falsified}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-subtle border border-slate-200 text-muted">
                    自然到期: {data.strategy_suite.ledger.stats.expired}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-surface border border-slate-200 text-ink font-medium">
                    今日净剩余优势 Edge: {fmtPct(data.strategy_suite.ledger.active_edge_today, 2, true)}
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded bg-surface max-h-60 overflow-y-auto">
                <table className="w-full text-[11px]">
                  <thead className="bg-subtle text-muted sticky top-0 border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-2.5 py-1.5">状态</th>
                      <th className="text-left font-medium px-2 py-1.5">信号类型</th>
                      <th className="text-center font-medium px-2 py-1.5">周期</th>
                      <th className="text-left font-medium px-2 py-1.5">开单日 (价)</th>
                      <th className="text-right font-medium px-2 py-1.5">校准目标</th>
                      <th className="text-right font-medium px-2 py-1.5">实测已走</th>
                      <th className="text-right font-medium px-2 py-1.5">剩余天数</th>
                      <th className="text-left font-medium px-2.5 py-1.5">状态判定说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 num">
                    {[
                      ...data.strategy_suite.ledger.open_tickets,
                      ...data.strategy_suite.ledger.recent_closed.slice(0, 12),
                    ].map((tk, idx) => {
                      const badge =
                        tk.status === 'OPEN'
                          ? 'bg-violet-100 text-violet-800 border-violet-200'
                          : tk.status === 'REALIZED'
                          ? 'bg-emerald-50 text-up border-emerald-200'
                          : tk.status === 'FALSIFIED'
                          ? 'bg-rose-50 text-down border-rose-200'
                          : 'bg-subtle text-muted border-slate-200'
                      const stText =
                        tk.status === 'OPEN'
                          ? '活跃中'
                          : tk.status === 'REALIZED'
                          ? '已兑现'
                          : tk.status === 'FALSIFIED'
                          ? '已证伪'
                          : '已到期'
                      return (
                        <tr key={`${tk.open_date}-${tk.horizon}-${tk.side}-${idx}`} className="hover:bg-slate-50">
                          <td className="px-2.5 py-1.5 font-sans">
                            <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${badge}`}>
                              {stText}
                            </span>
                          </td>
                          <td className={`px-2 py-1.5 font-sans font-medium ${tk.side === 'BULL' ? 'text-up' : 'text-down'}`}>
                            {tk.side === 'BULL' ? '跌破 ≤P20 抄底' : '超过 ≥P80 过热'}
                          </td>
                          <td className="px-2 py-1.5 text-center font-semibold text-ink">{tk.horizon}</td>
                          <td className="px-2 py-1.5 text-slate-700">
                            {tk.open_date} ({fmtPrice(tk.open_price)})
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-700">
                            {fmtPct(tk.target_return, 1, true)}
                          </td>
                          <td className={`px-2 py-1.5 text-right font-semibold ${tk.realized >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(tk.realized, 1, true)}
                          </td>
                          <td className="px-2 py-1.5 text-right text-muted">
                            {tk.status === 'OPEN' ? `${tk.remaining_days}天` : tk.close_date || '—'}
                          </td>
                          <td className="px-2.5 py-1.5 font-sans text-slate-600">{tk.reason}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Independent Single-Asset Timing / Sizing Strategy Sandbox */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-violet-700" />
            <div>
              <h3 className="text-sm font-semibold text-ink">
                单标的仓位择时沙盒（基于上述百分位信号 · t 日收盘信号 → t+1 执行 · 闲置现金吃 FRED 3M 国债利息）
              </h3>
              <p className="text-[11px] text-muted">
                用下方规则测试「低位加仓 / 高位减仓」在 {ticker} 上能否相对 100% 买入持有改善夏普与回撤（支持最高 1.5x 杠杆，超额杠杆按 FRED 3M + 40bps 计息）。
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => runAnalysis()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-violet-700 text-white text-xs font-medium hover:bg-violet-800 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            运行单标的沙盒回测
          </button>
        </div>

        {/* Rule Controls */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs bg-canvas border border-slate-200/80 rounded-md p-3">
          <div className="col-span-2">
            <label className="block text-[11px] text-muted mb-1">驱动信号源</label>
            <select
              value={ruleSignal}
              onChange={(e) => setRuleSignal(e.target.value)}
              className="w-full rounded border border-slate-300 bg-surface px-2 py-1 text-xs"
            >
              {RULE_SIGNAL_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] text-muted mb-1">调仓方式 & 频率</label>
            <div className="flex gap-1">
              <select
                value={sizingMode}
                onChange={(e) => setSizingMode(e.target.value as 'step' | 'linear')}
                className="w-1/2 rounded border border-slate-300 bg-surface px-1 py-1 text-[11px]"
              >
                <option value="step">三档阶梯</option>
                <option value="linear">线性平滑</option>
              </select>
              <select
                value={rebalanceFreq}
                onChange={(e) => setRebalanceFreq(e.target.value as 'M' | 'W' | 'D')}
                className="w-1/2 rounded border border-slate-300 bg-surface px-1 py-1 text-[11px]"
              >
                <option value="M">月度</option>
                <option value="W">周度</option>
                <option value="D">日度</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-up mb-1 num">
              低位线 ≤ P{Math.round(lowPct * 100)} → 仓位
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={5}
                max={60}
                step={5}
                value={Math.round(lowPct * 100)}
                onChange={(e) => setLowPct(Number(e.target.value) / 100)}
                className="w-1/2 rounded border border-slate-300 bg-surface px-1.5 py-1 text-right num"
              />
              <input
                type="number"
                min={0}
                max={150}
                step={10}
                value={Math.round(weightLow * 100)}
                onChange={(e) => setWeightLow(Number(e.target.value) / 100)}
                className="w-1/2 rounded border border-emerald-300 bg-emerald-50/40 px-1.5 py-1 text-right num font-semibold text-up"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-muted mb-1 num">中性区间基础仓位 (%)</label>
            <input
              type="number"
              min={0}
              max={150}
              step={10}
              disabled={sizingMode === 'linear'}
              value={Math.round(weightMid * 100)}
              onChange={(e) => setWeightMid(Number(e.target.value) / 100)}
              className="w-full rounded border border-slate-300 bg-surface px-2 py-1 text-right num disabled:opacity-45"
            />
          </div>

          <div>
            <label className="block text-[11px] text-down mb-1 num">
              高位线 ≥ P{Math.round(highPct * 100)} → 仓位
            </label>
            <div className="flex items-center gap-1">
              <input
                type="number"
                min={40}
                max={95}
                step={5}
                value={Math.round(highPct * 100)}
                onChange={(e) => setHighPct(Number(e.target.value) / 100)}
                className="w-1/2 rounded border border-slate-300 bg-surface px-1.5 py-1 text-right num"
              />
              <input
                type="number"
                min={0}
                max={150}
                step={10}
                value={Math.round(weightHigh * 100)}
                onChange={(e) => setWeightHigh(Number(e.target.value) / 100)}
                className="w-1/2 rounded border border-rose-300 bg-rose-50/40 px-1.5 py-1 text-right num font-semibold text-down"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-muted mb-1 num">单边费率 (bps)</label>
            <input
              type="number"
              min={0}
              max={50}
              step={1}
              value={costBps}
              onChange={(e) => setCostBps(Number(e.target.value))}
              className="w-full rounded border border-slate-300 bg-surface px-2 py-1 text-right num"
            />
          </div>
        </div>

        {/* Backtest Comparison Results */}
        {data?.backtest?.available && data.backtest.metrics ? (
          <div className="space-y-3">
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-xs">
                <thead className="bg-subtle text-muted border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">方案对比 ({years}Y)</th>
                    <th className="text-right font-medium px-3 py-2">累计总回报</th>
                    <th className="text-right font-medium px-3 py-2">年化 CAGR</th>
                    <th className="text-right font-medium px-3 py-2">年化波动率</th>
                    <th className="text-right font-medium px-3 py-2">Sharpe (超额)</th>
                    <th className="text-right font-medium px-3 py-2">最大回撤</th>
                    <th className="text-right font-medium px-3 py-2">Calmar</th>
                    <th className="text-right font-medium px-3 py-2">平均仓位</th>
                    <th className="text-right font-medium px-3 py-2">年化换手</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 num">
                  <tr className="bg-violet-50/40 font-semibold">
                    <td className="px-3 py-2 font-sans text-violet-800">
                      Playground 规则策略 ({data.backtest.trade_count} 次调仓)
                    </td>
                    <td className="px-3 py-2 text-right">{fmtPct(data.backtest.metrics.strategy.total_return, 1, true)}</td>
                    <td className="px-3 py-2 text-right text-violet-700">{fmtPct(data.backtest.metrics.strategy.cagr, 2, true)}</td>
                    <td className="px-3 py-2 text-right">{fmtPct(data.backtest.metrics.strategy.ann_vol, 2)}</td>
                    <td className="px-3 py-2 text-right text-violet-700">{fmtNum(data.backtest.metrics.strategy.sharpe, 2)}</td>
                    <td className="px-3 py-2 text-right text-down">{fmtPct(data.backtest.metrics.strategy.max_drawdown, 2)}</td>
                    <td className="px-3 py-2 text-right">{fmtNum(data.backtest.metrics.strategy.calmar, 2)}</td>
                    <td className="px-3 py-2 text-right">{fmtPct(data.backtest.metrics.strategy.avg_exposure, 1)}</td>
                    <td className="px-3 py-2 text-right">{fmtPct(data.backtest.metrics.strategy.annual_turnover, 1)}</td>
                  </tr>
                  <tr>
                    <td className="px-3 py-2 font-sans text-slate-700">{data.ticker} 100% 买入持有 (含息)</td>
                    <td className="px-3 py-2 text-right">{fmtPct(data.backtest.metrics.buy_hold.total_return, 1, true)}</td>
                    <td className="px-3 py-2 text-right">{fmtPct(data.backtest.metrics.buy_hold.cagr, 2, true)}</td>
                    <td className="px-3 py-2 text-right">{fmtPct(data.backtest.metrics.buy_hold.ann_vol, 2)}</td>
                    <td className="px-3 py-2 text-right">{fmtNum(data.backtest.metrics.buy_hold.sharpe, 2)}</td>
                    <td className="px-3 py-2 text-right text-down">{fmtPct(data.backtest.metrics.buy_hold.max_drawdown, 2)}</td>
                    <td className="px-3 py-2 text-right">{fmtNum(data.backtest.metrics.buy_hold.calmar, 2)}</td>
                    <td className="px-3 py-2 text-right">100.0%</td>
                    <td className="px-3 py-2 text-right">0.0%</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="lg:col-span-2 border border-slate-200/80 rounded-md p-2.5 bg-canvas/30">
                <div className="text-[11px] font-medium text-ink px-1 mb-1">
                  净值曲线对比（起点 = 1.0 · 规则策略 vs {data.ticker} 买入持有）
                </div>
                <PlotlyChart
                  data={btNavTraces}
                  height={250}
                  layout={{
                    hovermode: 'x unified',
                    yaxis: { title: '净值', type: logScale ? 'log' : 'linear', gridcolor: '#F1F5F9', automargin: true },
                    xaxis: { gridcolor: '#F1F5F9', automargin: true },
                    legend: { orientation: 'h', x: 0, y: 1.06, yanchor: 'bottom', font: { size: 10 } },
                    margin: { t: 28, r: 16, b: 32, l: 48 },
                  }}
                />
              </div>
              <div className="border border-slate-200/80 rounded-md p-2.5 bg-canvas/30">
                <div className="text-[11px] font-medium text-ink px-1 mb-1">
                  历史动态仓位演变 (%)
                </div>
                <PlotlyChart
                  data={btWeightTraces}
                  height={250}
                  layout={{
                    hovermode: 'x unified',
                    yaxis: { title: '仓位 (%)', range: [0, Math.max(weightLow, weightMid, weightHigh, 1.0) * 105], ticksuffix: '%', gridcolor: '#F1F5F9', automargin: true },
                    xaxis: { gridcolor: '#F1F5F9', automargin: true },
                    showlegend: false,
                    margin: { t: 28, r: 16, b: 32, l: 48 },
                  }}
                />
              </div>
            </div>
          </div>
        ) : (
          data?.backtest?.reason && (
            <div className="text-xs text-muted bg-subtle rounded px-3 py-2">{data.backtest.reason}</div>
          )
        )}
      </section>
    </div>
  )
}
