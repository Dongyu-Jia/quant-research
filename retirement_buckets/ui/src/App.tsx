import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Layers,
  Play,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
} from 'lucide-react'
import {
  analyzeSchemes,
  evaluateCustomBucket,
  evaluateSurplusCagr,
  fmtPct,
  fmtUsd,
  fmtUsdM,
  runAutoOptimizer,
} from './api'
import { HelpTip } from './components/HelpTip'
import { PlotlyChart } from './components/PlotlyChart'
import type { AnalyzeResponse, SchemeResult, SurplusResult } from './types'

const ALL_TICKERS = [
  { id: 'QQQ', label: 'QQQ · 纳斯达克100科技指数 ETF', short: '纳指' },
  { id: 'QLD', label: 'QLD · 2倍杠杆纳斯达克100 ETF', short: '2x纳指' },
  { id: 'XLG', label: 'XLG · 标普500前50核心巨头 ETF', short: '标普50巨头' },
  { id: 'BRK-B', label: 'BRK-B · 伯克希尔多元控股（保险/铁路/能源/现金）', short: '伯克希尔' },
  { id: 'MLPX', label: 'MLPX · 北美中游能源管道 ETF（约30家龙头，1099税表）', short: '管道ETF' },
  { id: 'GLD', label: 'GLD · 现货黄金 ETF', short: '黄金' },
  { id: 'XLE', label: 'XLE · 美国石油能源 ETF', short: '石油' },
  {
    id: 'BDC_TOP',
    label: 'BDC_TOP · 5大蓝筹BDC（半等权半市值：ARCC 33% · MAIN 20% · OBDC 19% · HTGC 15% · CSWC 13%）',
    short: '5大BDC',
  },
  { id: 'QQQI', label: 'QQQI · 纳指高息期权增强 ETF', short: '期权息' },
  { id: 'SCHD', label: 'SCHD · 美国高质量红利股 ETF', short: '红利' },
  { id: 'XLP', label: 'XLP · 美国必需消费品 ETF', short: '必需消费' },
  { id: 'XLU', label: 'XLU · 美国公用事业与电力 ETF（高息水电与AI电网）', short: '公用电力' },
  { id: 'SGOV', label: 'SGOV · 0-3个月美国超短国债（类现金）', short: '短债现金' },
  { id: 'SPY', label: 'SPY · 标普500大盘 ETF', short: '标普500' },
  { id: 'IEF', label: 'IEF · 7-10年美国中期国债 ETF', short: '中期美债' },
  { id: 'TLT', label: 'TLT · 20年以上美国长期国债 ETF', short: '长期美债' },
]

const DISASTER_PRESETS = [
  { val: 1.0, label: '💎 躺平硬扛（10折 · 照常花）', short: '躺平硬扛(10折)' },
  { val: 0.8, label: '✈️ 少出国旅游（8折 · 轻度省钱）', short: '少出游(8折)' },
  { val: 0.6, label: '🏠 居家省钱（6折 · 默认）', short: '居家省钱(6折)' },
  { val: 0.4, label: '🍜 挂壁过冬（4折 · 节衣缩食）', short: '挂壁过冬(4折)' },
  { val: 0.2, label: '🌴 东南亚旅居（2折 · 地理套利）', short: '东南亚旅居(2折)' },
  { val: 0.0, label: '🚗 灾年去开 Uber（0折 · 零提款）', short: '灾年开Uber(0折)' },
]

function describeDisasterCut(cut: number): string {
  if (cut >= 0.995) return '💎 躺平硬扛 (10折)'
  if (cut <= 0.005) return '🚗 灾年去开 Uber (0折·零提款)'
  if (cut <= 0.25) return `🌴 旅居套利 (${Math.round(cut * 10)}折)`
  if (cut <= 0.45) return `🍜 挂壁过冬 (${Math.round(cut * 10)}折)`
  if (cut <= 0.65) return `🏠 居家省钱 (${Math.round(cut * 10)}折)`
  return `✈️ 少出国旅游 (${Math.round(cut * 10)}折)`
}

const TICKER_SHORT_MAP: Record<string, string> = Object.fromEntries(
  ALL_TICKERS.map((t) => [t.id, t.short])
)
const TICKER_LABEL_MAP: Record<string, string> = Object.fromEntries(
  ALL_TICKERS.map((t) => [t.id, t.label])
)

// Default curated 13-asset universe (includes QLD, XLG, XLU & SGOV; excludes longer-duration bonds IEF/TLT)
const DEFAULT_CURATED_UNIVERSE = [
  'QQQ',
  'QLD',
  'XLG',
  'BRK-B',
  'MLPX',
  'GLD',
  'XLE',
  'BDC_TOP',
  'QQQI',
  'SCHD',
  'XLP',
  'XLU',
  'SGOV',
]
const PURE_ETF_UNIVERSE = ['QQQ', 'QLD', 'XLG', 'SPY', 'MLPX', 'GLD', 'XLE', 'BDC_TOP', 'QQQI', 'SCHD', 'XLP', 'XLU', 'SGOV']
const ALL_UNIVERSE = ALL_TICKERS.map((t) => t.id)

export default function App() {
  const isEmbedded = useMemo(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('embedded') === '1',
    []
  )

  // Core retirement target parameters (default aligned with 「退休护照 · 西雅图小康」: $149,436/yr = $12,453/mo, 6折熊市, >=50%分红, >=60%盘中底线, <=25%单只)
  const [incomeBasis, setIncomeBasis] = useState<'household' | 'personal' | 'custom'>('custom')
  const [incomeMult, setIncomeMult] = useState<number>(2.0)
  const [customAnnual, setCustomAnnual] = useState<number>(149436)
  const [inflationMode, setInflationMode] = useState<'max_rent_pce' | 'rent_only' | 'pce_only' | 'cpi_u'>('max_rent_pce')
  const [disasterCut, setDisasterCut] = useState<number>(0.6)
  const [minRealPrincipal, setMinRealPrincipal] = useState<number>(1.0)
  const [minPathFloor, setMinPathFloor] = useState<number>(0.6)
  const [minDivCoverage, setMinDivCoverage] = useState<number>(0.5)
  const [cohortScope, setCohortScope] = useState<'all_2000_2017' | 'only_2000'>('all_2000_2017')

  // Curated Universe & Single-Asset Cap
  const [selectedTickers, setSelectedTickers] = useState<string[]>(DEFAULT_CURATED_UNIVERSE)
  const [optMaxSingle, setOptMaxSingle] = useState<number>(0.25)
  const selectedTickersRef = useRef<string[]>(selectedTickers)
  const optMaxSingleRef = useRef<number>(optMaxSingle)
  selectedTickersRef.current = selectedTickers
  optMaxSingleRef.current = optMaxSingle

  // Progressive-disclosure toggles (keep infrequent settings & dense tables collapsed by default!)
  const [showAdvancedConfig, setShowAdvancedConfig] = useState<boolean>(false)
  const [showLedgerTable, setShowLedgerTable] = useState<boolean>(false)
  const [showBottomTools, setShowBottomTools] = useState<boolean>(false)
  const [activeBottomTab, setActiveBottomTab] = useState<'custom' | 'inflation' | 'audit'>('custom')

  // Data state (Dual-Track: Robust Recommended FIRST as default vs Historical Minimax Reference)
  const [baseData, setBaseData] = useState<AnalyzeResponse | null>(null)
  const [histScheme, setHistScheme] = useState<SchemeResult | null>(null)
  const [robustScheme, setRobustScheme] = useState<SchemeResult | null>(null)
  const [activeTrack, setActiveTrack] = useState<'robust' | 'historical' | 'custom'>('robust')
  const [activeScheme, setActiveScheme] = useState<SchemeResult | null>(null)
  const [optComparison, setOptComparison] = useState<SchemeResult['mode_comparison'] | null>(null)
  const [initLoading, setInitLoading] = useState<boolean>(true)
  const [optLoading, setOptLoading] = useState<boolean>(false)
  const [customLoading, setCustomLoading] = useState<boolean>(false)
  const [err, setErr] = useState<string | null>(null)

  // Surplus Capital -> Pure-CAGR Growth Sleeve (default +25% extra capital aligned with 「退休护照 · 西雅图小康」!)
  const [surplusPresetMult, setSurplusPresetMult] = useState<number | null>(1.25)
  const [actualCapitalUsd, setActualCapitalUsd] = useState<number | null>(null)
  const [surplusUncapped, setSurplusUncapped] = useState<boolean>(false)
  const [surplusData, setSurplusData] = useState<SurplusResult | null>(null)
  const [surplusLoading, setSurplusLoading] = useState<boolean>(false)

  // Keep actualCapitalUsd automatically synced when a preset multiple (+25% / +50% / 2x) is active
  useEffect(() => {
    const minCap = activeScheme?.min_capital_usd
    if (!minCap || surplusPresetMult === null) return
    if (surplusPresetMult <= 1.001) {
      setActualCapitalUsd(null)
    } else {
      setActualCapitalUsd(Math.round(minCap * surplusPresetMult))
    }
  }, [activeScheme?.min_capital_usd, surplusPresetMult])

  // Manual Two-Bucket Customizer state (synced from active scheme)
  const [customMode, setCustomMode] = useState<'two_bucket' | 'annual_rebal'>('two_bucket')
  const [customB1Share, setCustomB1Share] = useState<number>(0.3)
  const [customRefillYrs, setCustomRefillYrs] = useState<number>(4.0)
  const [customB1, setCustomB1] = useState<Record<string, number>>({ QQQ: 50, 'BRK-B': 50 })
  const [customB2, setCustomB2] = useState<Record<string, number>>({
    MLPX: 30,
    BDC_TOP: 25,
    GLD: 25,
    SCHD: 20,
  })

  const basePayload = useMemo(
    () => ({
      income_basis: incomeBasis,
      income_multiplier: incomeMult,
      custom_annual_expense: customAnnual,
      inflation_mode: inflationMode,
      disaster_cut: disasterCut,
      min_real_principal: minRealPrincipal,
      min_path_floor: minPathFloor,
      min_div_coverage: minDivCoverage,
      cohort_scope: cohortScope,
    }),
    [
      incomeBasis,
      incomeMult,
      customAnnual,
      inflationMode,
      disasterCut,
      minRealPrincipal,
      minPathFloor,
      minDivCoverage,
      cohortScope,
    ]
  )

  const syncSchemeToCustom = useCallback((sc: SchemeResult) => {
    setCustomMode(sc.mode)
    setCustomB1Share(sc.b1_init_share)
    setCustomRefillYrs(sc.refill_target_yrs || 5.0)
    const toPct = (obj: Record<string, number>) => {
      const out: Record<string, number> = {}
      Object.entries(obj).forEach(([k, v]) => {
        out[k] = Math.round(v * 100)
      })
      return out
    }
    setCustomB1(toPct(sc.b1_weights))
    setCustomB2(toPct(sc.b2_weights))
  }, [])

  // Load baselines + both optimized tracks (debounced + AbortController so sliding never swamps the server!)
  const isFirstLoadRef = useRef(true)
  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const delayMs = isFirstLoadRef.current ? 0 : 320
    isFirstLoadRef.current = false

    const timer = window.setTimeout(async () => {
      setInitLoading(true)
      setErr(null)
      try {
        const [metaRes, optRes] = await Promise.all([
          analyzeSchemes({ ...basePayload, baselines_only: true }, controller.signal),
          runAutoOptimizer(
            {
              ...basePayload,
              allowed_tickers: selectedTickersRef.current,
              mode: 'auto',
              max_single_weight: optMaxSingleRef.current,
            },
            controller.signal
          ),
        ])
        if (cancelled) return
        setBaseData(metaRes)
        const hSc = optRes.scheme?.feasible ? optRes.scheme : null
        const rSc = optRes.robust_scheme?.feasible ? optRes.robust_scheme : null
        setHistScheme(hSc)
        setRobustScheme(rSc)
        if (rSc || hSc) {
          const chosen = rSc || hSc!
          setActiveTrack(rSc ? 'robust' : 'historical')
          setActiveScheme(chosen)
          setOptComparison(rSc ? null : chosen.mode_comparison || null)
          syncSchemeToCustom(chosen)
        } else {
          setErr('当前约束下未找到可行解，请点开「高级规则与资产池」适当放宽分红比例、盘中底线或勾选更多高息/避险标的。')
        }
      } catch (e: any) {
        if (!cancelled && e?.name !== 'AbortError') {
          setErr(e.message || '初始化测算失败')
        }
      } finally {
        if (!cancelled) setInitLoading(false)
      }
    }, delayMs)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [basePayload, syncSchemeToCustom])

  const selectTrack = (track: 'robust' | 'historical') => {
    const target = track === 'robust' ? robustScheme : histScheme
    if (!target) return
    setActiveTrack(track)
    setActiveScheme(target)
    setOptComparison(track === 'historical' ? target.mode_comparison || null : null)
    syncSchemeToCustom(target)
  }

  const toggleUniverseTicker = (tk: string) => {
    setSelectedTickers((prev) => {
      if (prev.includes(tk)) {
        return prev.length <= 2 ? prev : prev.filter((x) => x !== tk)
      }
      return [...prev, tk]
    })
  }

  const handleRunOptimizer = async () => {
    if (selectedTickers.length < 2) {
      setErr('请至少在资产池中保留 2 个标的。')
      return
    }
    setOptLoading(true)
    setErr(null)
    try {
      const [optRes, metaRes] = await Promise.all([
        runAutoOptimizer({
          ...basePayload,
          allowed_tickers: selectedTickers,
          mode: 'auto',
          max_single_weight: optMaxSingle,
        }),
        baseData ? Promise.resolve(baseData) : analyzeSchemes({ ...basePayload, baselines_only: true }),
      ])
      if (!baseData) setBaseData(metaRes)
      const hSc = optRes.scheme?.feasible ? optRes.scheme : null
      const rSc = optRes.robust_scheme?.feasible ? optRes.robust_scheme : null
      setHistScheme(hSc)
      setRobustScheme(rSc)
      if (!hSc && !rSc) {
        setErr('当前约束下未找到可行解，请适当放宽单只上限、分红比例或勾选更多高息/避险标的。')
      } else {
        const keepHist = activeTrack === 'historical' && hSc
        const chosen = keepHist ? hSc! : rSc || hSc!
        setActiveTrack(keepHist ? 'historical' : rSc ? 'robust' : 'historical')
        setActiveScheme(chosen)
        setOptComparison(chosen.mode_comparison || null)
        syncSchemeToCustom(chosen)
      }
    } catch (e: any) {
      setErr(e.message || '自动寻优失败')
    } finally {
      setOptLoading(false)
    }
  }

  const handleRunCustom = async () => {
    setCustomLoading(true)
    setErr(null)
    try {
      const res = await evaluateCustomBucket({
        ...basePayload,
        name: '我的自定义方案',
        mode: customMode,
        b1_init_share: customB1Share,
        refill_target_yrs: customRefillYrs,
        b1_weights: customB1,
        b2_weights: customB2,
      })
      setActiveTrack('custom')
      setActiveScheme(res.scheme)
      setOptComparison(null)
    } catch (e: any) {
      setErr(e.message || '自定义方案测算失败')
    } finally {
      setCustomLoading(false)
    }
  }

  // Reactive Surplus Pure-CAGR calculation whenever actualCapitalUsd > activeScheme.min_capital_usd
  useEffect(() => {
    const minCap = activeScheme?.min_capital_usd
    if (!activeScheme || !baseData || !minCap || !activeScheme.min_multiple) {
      setSurplusData(null)
      return
    }
    if (actualCapitalUsd === null || actualCapitalUsd <= minCap + 500) {
      setSurplusData(null)
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setSurplusLoading(true)
      setErr(null)
      try {
        const res = await evaluateSurplusCagr(
          {
            ...basePayload,
            base_min_multiple: activeScheme.min_multiple,
            base_mode: activeScheme.mode,
            base_b1_init_share: activeScheme.b1_init_share,
            base_refill_target_yrs: activeScheme.refill_target_yrs || 5.0,
            base_b1_weights: activeScheme.b1_weights,
            base_b2_weights: activeScheme.b2_weights,
            actual_capital_usd: actualCapitalUsd,
            allowed_tickers: selectedTickers,
            surplus_max_single: surplusUncapped ? 1.0 : optMaxSingle,
          },
          controller.signal
        )
        if (!cancelled) setSurplusData(res.surplus)
      } catch (e: any) {
        if (!cancelled && e?.name !== 'AbortError') {
          setErr(e.message || '多余资金复利路径测算失败')
        }
      } finally {
        if (!cancelled) setSurplusLoading(false)
      }
    }, 350)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [activeScheme, baseData, basePayload, actualCapitalUsd, selectedTickers, optMaxSingle, surplusUncapped])

  // Build canonical portfolio sync payload for 「税收规划」
  const buildRetirementSyncPayload = useCallback(() => {
    if (!activeScheme || !baseData || !activeScheme.min_capital_usd) return null
    const baseCap = activeScheme.min_capital_usd
    const b1Share = activeScheme.b1_init_share
    const b2Share = Math.max(0, 1 - b1Share)
    const usdByTicker: Record<string, number> = {}
    for (const [tk, w] of Object.entries(activeScheme.b1_weights || {})) {
      usdByTicker[tk] = (usdByTicker[tk] || 0) + baseCap * b1Share * w
    }
    for (const [tk, w] of Object.entries(activeScheme.b2_weights || {})) {
      usdByTicker[tk] = (usdByTicker[tk] || 0) + baseCap * b2Share * w
    }
    let totalCap = baseCap
    if (surplusData && surplusData.surplus_usd > 500 && surplusData.surplus_weights) {
      totalCap += surplusData.surplus_usd
      for (const [tk, w] of Object.entries(surplusData.surplus_weights)) {
        usdByTicker[tk] = (usdByTicker[tk] || 0) + surplusData.surplus_usd * w
      }
    }
    const weights: Record<string, number> = {}
    for (const [tk, u] of Object.entries(usdByTicker)) {
      if (u > 100 && totalCap > 0) weights[tk] = u / totalCap
    }
    return {
      source: '退休永续 · 实时方案',
      schemeName: activeScheme.short_name || activeScheme.name,
      totalCapitalUsd: Math.round(totalCap),
      annualExpenseUsd: Math.round(baseData.expense.annual_expense_usd),
      weights,
      updatedAt: Date.now(),
    }
  }, [activeScheme, baseData, surplusData])

  // Broadcast live active retirement portfolio to parent suite (税收规划 1-click import)
  useEffect(() => {
    const payload = buildRetirementSyncPayload()
    if (!payload) return
    try {
      window.localStorage.setItem('ark_retirement_portfolio_v1', JSON.stringify(payload))
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'ARK_RETIREMENT_PORTFOLIO_SYNC', payload }, '*')
      }
    } catch {
      // ignore storage restrictions
    }
  }, [buildRetirementSyncPayload])

  const handleSendToTaxPlanner = () => {
    const payload = buildRetirementSyncPayload()
    if (!payload) return
    try {
      window.localStorage.setItem('ark_retirement_portfolio_v1', JSON.stringify(payload))
    } catch {}
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'ARK_GOTO_TAX_WITH_PORTFOLIO', payload }, '*')
    } else {
      window.open('/?suite=tax', '_blank', 'noopener,noreferrer')
    }
  }

  const base6040 = useMemo(() => baseData?.schemes.find((s) => s.id === 'baseline_6040') || null, [baseData])
  const baseSpy = useMemo(() => baseData?.schemes.find((s) => s.id === 'baseline_spy') || null, [baseData])
  const baseQqq = useMemo(() => baseData?.schemes.find((s) => s.id === 'baseline_qqq') || null, [baseData])
  const hasSurplus = Boolean(surplusData && surplusData.surplus_usd > 500)

  // Chart 1: 2000–2026 Real Purchasing Power Trajectory
  const trajectoryChart = useMemo(() => {
    if (!activeScheme?.cohort_2000?.series || !baseData || !activeScheme.min_multiple) return null
    const e0 = baseData.expense.annual_expense_usd
    const useSurp = Boolean(surplusData && surplusData.surplus_usd > 500 && surplusData.series?.dates?.length)
    const s = useSurp ? surplusData!.series : activeScheme.cohort_2000.series
    const initUsdM = useSurp ? surplusData!.total_capital_usd / 1e6 : (activeScheme.min_multiple * e0) / 1e6
    const totM = s.total_real_mult.map((m) => Number(((m * e0) / 1e6).toFixed(3)))
    const b1M = s.b1_real_mult.map((m) => Number(((m * e0) / 1e6).toFixed(3)))
    const b2M = s.b2_real_mult.map((m) => Number(((m * e0) / 1e6).toFixed(3)))
    const b3M = useSurp ? surplusData!.series.b3_real_mult.map((m) => Number(((m * e0) / 1e6).toFixed(3))) : null

    const baseFloorM = (activeScheme.min_multiple * e0) / 1e6
    const shapes: any[] = [
      {
        type: 'line',
        x0: s.dates[0],
        x1: s.dates[s.dates.length - 1],
        y0: initUsdM,
        y1: initUsdM,
        line: { color: '#BE123C', width: 1.4, dash: 'dash' },
      },
    ]
    if (minPathFloor > 0.001) {
      shapes.push({
        type: 'line',
        x0: s.dates[0],
        x1: s.dates[s.dates.length - 1],
        y0: baseFloorM * minPathFloor,
        y1: baseFloorM * minPathFloor,
        line: { color: '#EA580C', width: 1.3, dash: 'dot' },
      })
    }
    let dStart: string | null = null
    for (let i = 0; i < s.dates.length; i++) {
      if (s.disaster_flag[i] === 1 && !dStart) dStart = s.dates[i]
      else if (s.disaster_flag[i] === 0 && dStart) {
        shapes.push({
          type: 'rect',
          xref: 'x',
          yref: 'paper',
          x0: dStart,
          x1: s.dates[i],
          y0: 0,
          y1: 1,
          fillcolor: 'rgba(190, 18, 60, 0.07)',
          line: { width: 0 },
          layer: 'below',
        })
        dStart = null
      }
    }
    if (dStart) {
      shapes.push({
        type: 'rect',
        xref: 'x',
        yref: 'paper',
        x0: dStart,
        x1: s.dates[s.dates.length - 1],
        y0: 0,
        y1: 1,
        fillcolor: 'rgba(190, 18, 60, 0.07)',
        line: { width: 0 },
        layer: 'below',
      })
    }

    const traces: any[] = [
      {
        type: 'scatter',
        mode: 'lines',
        name: '稳健现金流桶',
        x: s.dates,
        y: b2M,
        stackgroup: 'buckets',
        fillcolor: 'rgba(180, 83, 9, 0.20)',
        line: { color: '#B45309', width: 1.2 },
        hovertemplate: '稳健现金流桶: <b>$%{y:.2f}M</b><extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '长期成长桶',
        x: s.dates,
        y: b1M,
        stackgroup: 'buckets',
        fillcolor: 'rgba(15, 118, 110, 0.16)',
        line: { color: '#0F766E', width: 1.4 },
        hovertemplate: '长期成长桶: <b>$%{y:.2f}M</b><extra></extra>',
      },
    ]
    if (b3M) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: '多余资金纯复利桶',
        x: s.dates,
        y: b3M,
        stackgroup: 'buckets',
        fillcolor: 'rgba(79, 70, 229, 0.18)',
        line: { color: '#4F46E5', width: 1.4 },
        hovertemplate: '多余资金纯复利桶: <b>$%{y:.2f}M</b><extra></extra>',
      })
    }
    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: '总真实购买力',
      x: s.dates,
      y: totM,
      line: { color: '#1C1917', width: 2.2 },
      hovertemplate: '总真实资产: <b>$%{y:.2f}M</b><extra></extra>',
    })

    return { traces, shapes, initUsdM }
  }, [activeScheme, baseData, surplusData, minPathFloor])

  // Chart 2: All 2000–2022 Start Cohorts Bar Chart
  const cohortChartTraces = useMemo(() => {
    if (surplusData && surplusData.surplus_usd > 500 && surplusData.cohorts?.length) {
      const cs = surplusData.cohorts
      return [
        {
          type: 'bar',
          name: '期末真实本金倍数',
          x: cs.map((c) => `${c.start_year}`),
          y: cs.map((c) => Number(c.blended_final_real_ratio.toFixed(2))),
          marker: {
            color: cs.map((c) =>
              !c.survived
                ? '#BE123C'
                : c.blended_final_real_ratio >= minRealPrincipal
                ? c.in_constraint_scope
                  ? '#4F46E5'
                  : '#64748B'
                : '#D97706'
            ),
          },
          text: cs.map((c) => (c.survived ? `${c.blended_final_real_ratio.toFixed(1)}x` : '破产')),
          textposition: 'outside',
          customdata: cs.map((c) => Number((c.blended_end_real_usd / 1e6).toFixed(2))),
          hovertemplate:
            '<b>%{x} 年退休</b><br>期末剩初始本金的 <b>%{y:.2f} 倍</b><br>期末总真实资产: <b>$%{customdata:.2f}M</b><extra></extra>',
        },
      ]
    }
    if (!activeScheme?.cohorts?.length) return []
    const cs = activeScheme.cohorts
    return [
      {
        type: 'bar',
        name: '期末真实本金倍数',
        x: cs.map((c) => `${c.start_year}`),
        y: cs.map((c) => Number(c.final_real_ratio.toFixed(2))),
        marker: {
          color: cs.map((c) =>
            !c.survived
              ? '#BE123C'
              : c.final_real_ratio >= minRealPrincipal
              ? c.in_constraint_scope
                ? '#0F766E'
                : '#64748B'
              : '#D97706'
          ),
        },
        text: cs.map((c) => (c.survived ? `${c.final_real_ratio.toFixed(1)}x` : '破产')),
        textposition: 'outside',
        hovertemplate: '<b>%{x} 年退休</b><br>截至2026剩初始本金的 <b>%{y:.2f} 倍</b><extra></extra>',
      },
    ]
  }, [activeScheme, minRealPrincipal, surplusData])

  // Chart 2B: Anti-Endpoint-Bias Test — Ending in Different Years (from 15 years ago: 2011..2026)
  // Eliminates 2026 bull-market peak overfit by checking year-end real remaining capital in 2011, 2015, 2018, 2022, etc.
  const endYearChart = useMemo(() => {
    if (!activeScheme?.cohort_2000?.series || !baseData || !activeScheme.min_multiple) return null
    const useSurp = Boolean(surplusData && surplusData.surplus_usd > 500 && surplusData.series?.dates?.length)
    const s = useSurp ? surplusData!.series : activeScheme.cohort_2000.series
    const e0 = baseData.expense.annual_expense_usd
    const initMult = useSurp
      ? surplusData!.total_capital_usd / Math.max(e0, 1)
      : activeScheme.min_multiple
    if (!initMult || initMult <= 0) return null

    // Extract last available month (Dec) of every calendar year
    const byYear: Record<number, { realMult: number; date: string }> = {}
    for (let i = 0; i < s.dates.length; i++) {
      const yr = Number(s.dates[i].slice(0, 4))
      if (!Number.isNaN(yr)) {
        byYear[yr] = { realMult: s.total_real_mult[i], date: s.dates[i] }
      }
    }
    const allYears = Object.keys(byYear)
      .map(Number)
      .sort((a, b) => a - b)
    if (!allYears.length) return null
    const lastYear = allYears[allYears.length - 1]
    const startEndYear = Math.max(allYears[0] + 5, lastYear - 15) // 15 years ago (2011) -> 2026
    const rows = allYears
      .filter((yr) => yr >= startEndYear)
      .map((yr) => {
        const ratio = byYear[yr].realMult / initMult
        const usdM = (byYear[yr].realMult * e0) / 1e6
        return { year: yr, ratio, usdM, yearsElapsed: yr - 2000 + 1 }
      })
    if (!rows.length) return null

    const worstRow = rows.reduce((a, b) => (b.ratio < a.ratio ? b : a), rows[0])
    const bear2022 = rows.find((r) => r.year === 2022) || null
    const maxY = Math.max(minRealPrincipal * 1.3, ...rows.map((r) => r.ratio)) * 1.2

    const traces: any[] = [
      {
        type: 'bar',
        name: '该年底真实本金倍数',
        x: rows.map((r) => `${r.year}`),
        y: rows.map((r) => Number(r.ratio.toFixed(2))),
        marker: {
          color: rows.map((r) =>
            r.ratio >= minRealPrincipal
              ? useSurp
                ? '#4F46E5'
                : '#0F766E'
              : r.ratio >= 0.85
              ? '#D97706'
              : '#BE123C'
          ),
        },
        text: rows.map((r) => `${r.ratio.toFixed(2)}x`),
        textposition: 'outside',
        customdata: rows.map((r) => [Number(r.usdM.toFixed(2)), r.yearsElapsed]),
        hovertemplate:
          '<b>若在 %{x} 年底结束（已退休 %{customdata[1]} 年）</b><br>当时剩余初始本金的 <b>%{y:.2f} 倍</b><br>折合今日美元: <b>$%{customdata[0]:.2f}M</b><extra></extra>',
      },
    ]
    return { traces, rows, worstRow, bear2022, maxY, startEndYear, lastYear }
  }, [activeScheme, baseData, surplusData, minRealPrincipal])

  // Chart 3: Annual Real Living Expense & Disaster Years
  const annualExpenseChart = useMemo(() => {
    const ledger = activeScheme?.cohort_2000?.annual_ledger
    if (!ledger?.length || !baseData) return null
    const e0k = baseData.expense.annual_expense_usd / 1000.0
    const yrs = ledger.map((r) => `${r.year}`)
    const divK = ledger.map((r) => Number((r.div_paid_real_mult * e0k).toFixed(1)))
    const b2K = ledger.map((r) => Number((r.b2_sold_real_mult * e0k).toFixed(1)))
    const b1K = ledger.map((r) => Number((r.b1_forced_real_mult * e0k).toFixed(1)))
    const totK = ledger.map((r) => Number((r.real_spend_mult * e0k).toFixed(1)))

    const traces: any[] = [
      {
        type: 'bar',
        name: '现金分红直接支付（零卖股）',
        x: yrs,
        y: divK,
        marker: { color: '#0F766E' },
        hovertemplate: '<b>%{x} 年</b><br>分红直接支付: <b>$%{y:.1f}k</b><extra></extra>',
      },
      {
        type: 'bar',
        name: activeScheme?.mode === 'two_bucket' ? '卖稳健桶补齐差额' : '按比例卖份额补齐',
        x: yrs,
        y: b2K,
        marker: { color: ledger.map((r) => (r.disaster_months > 0 ? '#E11D48' : '#D97706')) },
        hovertemplate: '<b>%{x} 年</b><br>卖份额补差: <b>$%{y:.1f}k</b><extra></extra>',
      },
    ]
    if (b1K.some((v) => v > 0.05)) {
      traces.push({
        type: 'bar',
        name: '被迫动用成长桶',
        x: yrs,
        y: b1K,
        marker: { color: '#7F1D1D' },
        hovertemplate: '<b>%{x} 年</b><br>动用成长桶: <b>$%{y:.1f}k</b><extra></extra>',
      })
    }

    const shapes: any[] = [
      {
        type: 'line',
        xref: 'paper',
        x0: 0,
        x1: 1,
        y0: e0k,
        y1: e0k,
        line: { color: '#1C1917', width: 1.2, dash: 'dot' },
      },
    ]
    if (disasterCut < 0.995) {
      shapes.push({
        type: 'line',
        xref: 'paper',
        x0: 0,
        x1: 1,
        y0: e0k * disasterCut,
        y1: e0k * disasterCut,
        line: { color: '#BE123C', width: 1.2, dash: 'dash' },
      })
    }

    const disasterYears = ledger.filter((r) => r.disaster_months > 0)
    const normalYears = ledger.length - disasterYears.length
    const maxY = Math.max(e0k * 1.18, ...totK)
    return { traces, shapes, disasterYears, normalYears, ledger, e0k, maxY }
  }, [activeScheme, baseData, disasterCut])

  // Inflation Comparison Chart (in bottom audit drawer)
  const inflationTraces = useMemo(() => {
    const inf = baseData?.meta?.inflation_summary
    if (!inf) return []
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: `房租与美联储PCE取高 (${inf.max_cum}x)`,
        x: inf.dates,
        y: inf.max_curve,
        line: { color: '#BE123C', width: 2.4 },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `美国房租通胀 (${inf.rent_cum}x)`,
        x: inf.dates,
        y: inf.rent_curve,
        line: { color: '#B45309', width: 1.8 },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `美国 CPI-U (${inf.cpi_cum}x)`,
        x: inf.dates,
        y: inf.cpi_curve,
        line: { color: '#64748B', width: 1.4, dash: 'dot' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `美联储官方 PCE (${inf.pce_cum}x)`,
        x: inf.dates,
        y: inf.pce_curve,
        line: { color: '#0F766E', width: 1.8, dash: 'dash' },
      },
    ]
  }, [baseData])

  const updateBucketWeight = (
    setter: React.Dispatch<React.SetStateAction<Record<string, number>>>,
    ticker: string,
    val: number
  ) => {
    setter((prev) => {
      const next = { ...prev }
      if (val <= 0) delete next[ticker]
      else next[ticker] = val
      return next
    })
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Standalone Header (hidden when embedded inside 复利方舟 top bar) */}
      {!isEmbedded && (
        <header className="bg-surface border-b border-stone-200 sticky top-0 z-20">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-pine text-white flex items-center justify-center shadow-sm">
                <Layers className="w-4 h-4" />
              </div>
              <div>
                <h1 className="text-base font-bold tracking-tight text-ink">退休永续 · 最小退休本金规划</h1>
                <p className="text-[11px] text-muted">
                  算清退休最少需要多少钱，才能一辈子花得安心、抗住通胀和大熊市
                </p>
              </div>
            </div>
            {baseData && (
              <span className="px-2.5 py-1 rounded-full bg-subtle border border-stone-200 text-xs text-muted num">
                2000–2026 真实验证 ({baseData.meta.total_years}年 · 物价涨 {baseData.meta.inflation_summary.max_cum}倍)
              </span>
            )}
          </div>
        </header>
      )}

      <main className="max-w-6xl mx-auto px-3 sm:px-6 py-3.5 sm:py-5 space-y-4 sm:space-y-5">
        {/* STEP 1: Clean, Calm Core Input Bar (Advanced Rules & Asset Pool Collapsed by Default) */}
        <section className="bg-surface border border-stone-200 rounded-xl p-3.5 sm:p-4 shadow-sm space-y-3.5">
          <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
            {/* Core Control 1: Annual Living Expense */}
            <div className="w-full sm:flex-1 sm:min-w-[280px] space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                <span className="font-semibold text-ink">
                  退休后每年想花多少钱
                  <HelpTip
                    align="left"
                    text="按美国联邦储备局（FRED）官方统计的最新美国中位收入为基准：家庭中位收入约 $87,460/年，个人约 $46,960/年。生活费会随每年物价上涨自动调高，保证购买力不缩水。"
                  />
                </span>
                {baseData && (
                  <span className="num font-bold text-pine text-sm">
                    {fmtUsd(baseData.expense.annual_expense_usd)}/年
                    <span className="text-[11px] font-normal text-muted ml-1">
                      ({fmtUsd(baseData.expense.monthly_expense_usd)}/月)
                    </span>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={incomeBasis}
                  onChange={(e) => setIncomeBasis(e.target.value as any)}
                  className="w-full sm:w-auto rounded-lg border border-stone-300 bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink"
                >
                  <option value="custom">西雅图小康 / 自定义年花销</option>
                  <option value="household">美国家庭中位收入倍数</option>
                  <option value="personal">美国个人中位收入倍数</option>
                </select>
                {incomeBasis === 'custom' ? (
                  <div className="flex items-center gap-2 flex-1 min-w-[160px]">
                    <input
                      type="range"
                      min={40000}
                      max={400000}
                      step={2000}
                      value={Math.min(400000, Math.max(40000, customAnnual))}
                      onChange={(e) => setCustomAnnual(Number(e.target.value))}
                      className="flex-1 accent-teal-700"
                    />
                    <div className="relative shrink-0">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-muted text-xs">$</span>
                      <input
                        type="number"
                        min={20000}
                        max={2000000}
                        step={2000}
                        value={customAnnual}
                        onChange={(e) => setCustomAnnual(Number(e.target.value) || 0)}
                        className="w-24 rounded-lg border border-stone-300 bg-canvas pl-5 pr-1.5 py-1 text-xs num font-semibold"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 flex-1 min-w-[140px]">
                    <input
                      type="range"
                      min={1.0}
                      max={5.0}
                      step={0.1}
                      value={incomeMult}
                      onChange={(e) => setIncomeMult(Number(e.target.value))}
                      className="w-full accent-teal-700"
                    />
                    <span className="num text-xs font-bold text-ink w-10 text-right shrink-0">{incomeMult.toFixed(1)}倍</span>
                  </div>
                )}
              </div>
            </div>

            {/* Core Control 2: Vivid Bear-Market Survival Strategy */}
            <div className="w-full sm:w-auto space-y-1.5">
              <div className="text-xs font-semibold text-ink">
                大熊市过冬策略
                <HelpTip text="只有市场真正大跌（近1年真实跌超10%或3年回撤超18%）才触发。选得越能扛（甚至灾年去开 Uber / 做兼职做到 0 提款），退休起步本金就能省下几十万美元；市场企稳立刻恢复全额消费。" />
              </div>
              <select
                value={
                  DISASTER_PRESETS.some((p) => Math.abs(p.val - disasterCut) < 0.01)
                    ? DISASTER_PRESETS.find((p) => Math.abs(p.val - disasterCut) < 0.01)!.val
                    : disasterCut
                }
                onChange={(e) => setDisasterCut(Number(e.target.value))}
                className="w-full sm:w-auto rounded-lg border border-amber-300 bg-amber-50/50 px-2.5 py-1.5 text-xs font-semibold text-amber-900"
              >
                {DISASTER_PRESETS.map((p) => (
                  <option key={p.val} value={p.val}>
                    {p.label}
                  </option>
                ))}
                {!DISASTER_PRESETS.some((p) => Math.abs(p.val - disasterCut) < 0.01) && (
                  <option value={disasterCut}>{describeDisasterCut(disasterCut)}</option>
                )}
              </select>
            </div>

            {/* Core Control 3: Minimum Dividend Funding Share */}
            <div className="w-full sm:w-auto space-y-1.5">
              <div className="text-xs font-semibold text-ink">
                分红覆盖生活费
                <HelpTip text="设定每年平均生活费里，至少有多少比例直接靠股息/利息现金发放（一股不卖）；不够的部分才卖出稳健桶份额补齐。比例越高，心理越踏实，但所需初始本金会略高。" />
              </div>
              <select
                value={minDivCoverage}
                onChange={(e) => setMinDivCoverage(Number(e.target.value))}
                className="w-full sm:w-auto rounded-lg border border-teal-300 bg-teal-50/50 px-2.5 py-1.5 text-xs num font-semibold text-pine"
              >
                <option value={0.5}>至少 50% 分红直付</option>
                <option value={0.6}>至少 60% 分红直付</option>
                <option value={0.7}>至少 70% 分红直付</option>
                <option value={0.4}>至少 40% 分红直付</option>
                <option value={0.3}>至少 30% 分红直付</option>
                <option value={0.0}>不限分红占比</option>
              </select>
            </div>

            {/* Core Actions: Toggle Advanced Drawer + Run CTA */}
            <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowAdvancedConfig((v) => !v)}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  showAdvancedConfig
                    ? 'bg-subtle border-stone-400 text-ink'
                    : 'bg-canvas border-stone-300 text-muted hover:text-ink hover:bg-subtle'
                }`}
              >
                <Sliders className="w-3.5 h-3.5 shrink-0" />
                <span>高级规则 ({selectedTickers.length})</span>
                {showAdvancedConfig ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
              </button>

              <button
                type="button"
                onClick={handleRunOptimizer}
                disabled={optLoading}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-orange-700 text-white text-xs font-semibold hover:bg-orange-800 shadow-sm disabled:opacity-50"
              >
                <Sparkles className={`w-3.5 h-3.5 shrink-0 ${optLoading ? 'animate-spin' : ''}`} />
                {optLoading ? '测算中...' : '测算最优方案'}
              </button>
            </div>
          </div>

          {/* Top Extra-Capital / Surplus Pure-CAGR Control Strip (default +25%, moved to top!) */}
          {activeScheme?.min_capital_usd && (
            <div className="rounded-lg border border-indigo-200/90 bg-indigo-50/40 px-3 sm:px-3.5 py-2.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-indigo-900">
                    本金超过最低门槛？多余资金纯赚复利
                    <HelpTip
                      align="left"
                      text="默认对齐「西雅图小康 +25% 额外投资」：生活费锁定不变，高于最低退休底线的每一块钱自动放进「多余资金纯复利桶」（零提取），专注滚大长期财富。"
                    />
                  </span>
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    {[
                      { label: '刚好够用', mult: 1.0 },
                      { label: '+25% (默认)', mult: 1.25 },
                      { label: '+50%', mult: 1.5 },
                      { label: '2倍底线', mult: 2.0 },
                    ].map((btn) => {
                      const targetUsd = Math.round(activeScheme.min_capital_usd! * btn.mult)
                      const curUsd = Math.round(actualCapitalUsd ?? activeScheme.min_capital_usd!)
                      const isSel =
                        surplusPresetMult !== null
                          ? Math.abs(surplusPresetMult - btn.mult) < 0.01
                          : btn.mult === 1.0
                          ? !hasSurplus
                          : Math.abs(curUsd - targetUsd) < activeScheme.min_capital_usd! * 0.03
                      return (
                        <button
                          key={btn.label}
                          type="button"
                          onClick={() => {
                            setSurplusPresetMult(btn.mult)
                            setActualCapitalUsd(btn.mult === 1.0 ? null : targetUsd)
                          }}
                          className={`px-2 py-0.5 rounded border font-medium transition-colors ${
                            isSel
                              ? 'bg-indigo-700 text-white border-indigo-700'
                              : 'bg-surface text-ink border-indigo-200 hover:bg-indigo-100/60'
                          }`}
                        >
                          {btn.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] text-muted">实际投入</span>
                  <div className="relative">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-muted text-[11px]">$</span>
                    <input
                      type="number"
                      min={Math.round(activeScheme.min_capital_usd)}
                      max={Math.round(activeScheme.min_capital_usd * 5)}
                      step={50000}
                      value={Math.round(
                        Math.max(activeScheme.min_capital_usd, actualCapitalUsd ?? activeScheme.min_capital_usd)
                      )}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        if (!Number.isNaN(v)) {
                          setSurplusPresetMult(null)
                          setActualCapitalUsd(v <= activeScheme.min_capital_usd! ? null : v)
                        }
                      }}
                      className="w-28 rounded-md border border-indigo-300 bg-surface pl-5 pr-2 py-1 text-xs num font-semibold text-ink"
                    />
                  </div>
                  {hasSurplus && (
                    <label className="inline-flex items-center gap-1 cursor-pointer text-[11px] text-indigo-900">
                      <input
                        type="checkbox"
                        checked={surplusUncapped}
                        onChange={(e) => setSurplusUncapped(e.target.checked)}
                        className="rounded text-indigo-700"
                      />
                      <span>桶3不限单只占比</span>
                    </label>
                  )}
                </div>
              </div>
              {surplusLoading && <div className="text-[11px] text-indigo-700">正在测算多余资金复利路径...</div>}
            </div>
          )}

          {/* Quiet 1-line Summary of Active Rules (when Advanced Drawer is collapsed) */}
          {!showAdvancedConfig && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-stone-100 text-[11px] text-muted">
              <div className="flex flex-wrap items-center gap-2 num">
                <span>当前硬规则：</span>
                <span className="px-2 py-0.5 rounded bg-canvas border border-stone-200">
                  {describeDisasterCut(disasterCut)}
                </span>
                <span className="px-2 py-0.5 rounded bg-canvas border border-stone-200">
                  {minPathFloor > 0 ? `盘中本金不低于 ${Math.round(minPathFloor * 100)}%` : '不限盘中回撤'}
                </span>
                <span className="px-2 py-0.5 rounded bg-canvas border border-stone-200">
                  单只资产 ≤ {Math.round(optMaxSingle * 100)}%
                </span>
                <span className="px-2 py-0.5 rounded bg-canvas border border-stone-200">
                  跑赢房租与美联储通胀
                </span>
              </div>
              {baseData && (
                <span className="text-[11px] text-stone-400">
                  点左侧「高级规则与资产池」可修改折扣、底线或增删 ETF
                </span>
              )}
            </div>
          )}

          {/* Collapsible Advanced Configuration & Asset Universe Drawer */}
          {showAdvancedConfig && (
            <div className="pt-3 border-t border-stone-200 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-muted mb-1">
                    物价通胀口径
                    <HelpTip
                      align="left"
                      text="默认每年取「美国房租通胀」和「美联储官方 PCE 通胀」两者较高值（2000–2026 累计涨 2.65 倍），是最保守严格的抗通胀标准。"
                    />
                  </label>
                  <select
                    value={inflationMode}
                    onChange={(e) => setInflationMode(e.target.value as any)}
                    className="w-full rounded-md border border-stone-300 bg-canvas px-2 py-1.5 text-xs"
                  >
                    <option value="max_rent_pce">房租与美联储PCE取高（最严）</option>
                    <option value="rent_only">仅看房租通胀</option>
                    <option value="pce_only">仅看美联储 PCE</option>
                    <option value="cpi_u">美国综合 CPI</option>
                  </select>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] font-medium text-muted mb-1">
                    <span>
                      大熊市过冬微调
                      <HelpTip text="可精细微调 0%（灾年开 Uber 一分不取）到 100%（熊市照常全额花销）。" />
                    </span>
                    <span className="num text-amber font-bold">
                      {disasterCut <= 0.005
                        ? '0折 (开Uber)'
                        : disasterCut >= 0.995
                        ? '10折 (不打折)'
                        : `${Math.round(disasterCut * 10)} 折 (${Math.round(disasterCut * 100)}%)`}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.0}
                    max={1.0}
                    step={0.05}
                    value={disasterCut}
                    onChange={(e) => setDisasterCut(Number(e.target.value))}
                    className="w-full accent-amber-700 mt-1"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted mb-1">
                    盘中本金底线（不含桶3）
                    <HelpTip text="硬性心理底线：在 2000–2017 任意一年退休，整个退休周期的任何一个月，前两桶的真实购买力都绝不能跌破初始本金的这一比例。" />
                  </label>
                  <select
                    value={minPathFloor}
                    onChange={(e) => setMinPathFloor(Number(e.target.value))}
                    className="w-full rounded-md border border-orange-300 bg-orange-50/50 px-2 py-1.5 text-xs num font-semibold text-orange-900"
                  >
                    <option value={0.6}>不低于 60%（默认）</option>
                    <option value={0.7}>不低于 70%</option>
                    <option value={0.75}>不低于 75%</option>
                    <option value={0.8}>不低于 80%</option>
                    <option value={0.0}>不限盘中跌多少</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted mb-1">
                    单只资产最高占比
                    <HelpTip text="限制任何单只 ETF 或股票在保底组合中的最高权重，防止把身家重仓压在单一标的或单一行业上。" />
                  </label>
                  <select
                    value={optMaxSingle}
                    onChange={(e) => setOptMaxSingle(Number(e.target.value))}
                    className="w-full rounded-md border border-stone-300 bg-canvas px-2 py-1.5 text-xs num font-semibold"
                  >
                    <option value={0.2}>单只 ≤ 20%</option>
                    <option value={0.25}>单只 ≤ 25%（默认）</option>
                    <option value={0.3}>单只 ≤ 30%</option>
                    <option value={0.35}>单只 ≤ 35%</option>
                    <option value={0.45}>单只 ≤ 45%</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-muted mb-1">
                    历史考验范围 & 期末保本
                    <HelpTip
                      align="right"
                      text="默认要求在 2000–2017 每一年退休都能活到 2026 年底，且最终剩余真实本金不低于初始购买力（≥ 1.0 倍）。"
                    />
                  </label>
                  <div className="flex gap-1">
                    <select
                      value={cohortScope}
                      onChange={(e) => setCohortScope(e.target.value as any)}
                      className="w-3/5 rounded-md border border-stone-300 bg-canvas px-1.5 py-1.5 text-[11px]"
                    >
                      <option value="all_2000_2017">2000–17 全起点</option>
                      <option value="only_2000">仅 2000 顶点</option>
                    </select>
                    <select
                      value={minRealPrincipal}
                      onChange={(e) => setMinRealPrincipal(Number(e.target.value))}
                      className="w-2/5 rounded-md border border-stone-300 bg-canvas px-1 py-1.5 text-[11px] num"
                    >
                      <option value={1.0}>≥1.0x</option>
                      <option value={1.2}>≥1.2x</option>
                      <option value={0.8}>≥0.8x</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Asset Universe Selection inside Advanced Drawer */}
              <div className="rounded-lg bg-canvas border border-stone-200/90 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    备选资产池（点击标的增删，已选 {selectedTickers.length}/{ALL_TICKERS.length}）
                    <HelpTip
                      align="left"
                      text="已排除单一业务个股；BRK-B 为伯克希尔多元控股，MLPX 为北美中游管道 ETF，BDC_TOP 为市值前三 ∪ 内部管理前三共 5 家蓝筹 BDC（50% 等权 + 50% 市值加权：ARCC 33% · MAIN 20% 内管 · OBDC 19% · HTGC 15% 内管 · CSWC 13% 内管）。修改勾选后点击上方「测算最优方案」生效。"
                    />
                  </span>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSelectedTickers(DEFAULT_CURATED_UNIVERSE)}
                      className="px-2 py-0.5 rounded border border-stone-300 bg-surface hover:bg-subtle font-medium"
                    >
                      默认精选({DEFAULT_CURATED_UNIVERSE.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTickers(PURE_ETF_UNIVERSE)}
                      className="px-2 py-0.5 rounded border border-stone-300 bg-surface hover:bg-subtle font-medium"
                    >
                      纯指数ETF({PURE_ETF_UNIVERSE.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTickers(ALL_UNIVERSE)}
                      className="px-2 py-0.5 rounded border border-stone-300 bg-surface hover:bg-subtle font-medium"
                    >
                      全选含中长债({ALL_UNIVERSE.length})
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {ALL_TICKERS.map((tk) => {
                    const active = selectedTickers.includes(tk.id)
                    return (
                      <button
                        key={`u-${tk.id}`}
                        type="button"
                        title={tk.label}
                        onClick={() => toggleUniverseTicker(tk.id)}
                        className={`px-2 py-1 rounded-md border text-[11px] font-medium transition-colors inline-flex items-center gap-1 ${
                          active
                            ? 'bg-teal-100/85 text-teal-950 border-teal-500/80'
                            : 'bg-surface text-muted border-stone-300/90 hover:border-stone-400 hover:text-ink'
                        }`}
                      >
                        <span className="font-semibold">{tk.id}</span>
                        <span className={active ? 'text-teal-700 text-[10px]' : 'text-stone-400 text-[10px]'}>
                          {tk.short}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        {err && (
          <div className="bg-rose-50 border border-rose-200 text-down rounded-lg px-4 py-2.5 text-xs font-medium">
            {err}
          </div>
        )}

        {initLoading && !activeScheme && !err && (
          <div className="bg-surface border border-stone-200 rounded-xl px-4 py-10 text-center text-xs text-muted">
            正在为您测算「稳健推荐方案」与「历史最少本金方案」...
          </div>
        )}

        {/* STEP 2: Two Clear Side-by-Side Scheme Cards (Robust Recommended FIRST, Historical Optimal SECOND) */}
        {(robustScheme || histScheme) && (
          <section className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Recommended Track: Anti-Overfitting Robust Allocation */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => robustScheme && selectTrack('robust')}
              onKeyDown={(e) => e.key === 'Enter' && robustScheme && selectTrack('robust')}
              className={`rounded-xl border p-4 shadow-sm transition-all cursor-pointer space-y-2 ${
                activeTrack === 'robust'
                  ? 'bg-surface border-pine ring-2 ring-teal-200/80'
                  : 'bg-surface/85 border-stone-200 hover:border-teal-400'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-teal-100 text-teal-900 text-[11px] font-bold">
                      推荐 · 稳健均衡方案
                    </span>
                    <HelpTip
                      align="left"
                      text="专为真实长期持有设计：结合收益收缩、资产协方差矩阵与跨行业上限，不靠单押过去 20 年黑马，跨宏观周期抗过拟合能力更强。"
                    />
                  </div>
                  <div className="text-2xl font-bold num text-ink mt-1.5">
                    {robustScheme ? fmtUsdM(robustScheme.min_capital_usd) : '当前条件无解'}
                    {robustScheme && (
                      <span className="text-xs font-medium text-pine ml-2">
                        ({robustScheme.min_multiple?.toFixed(1)} 倍年花销)
                      </span>
                    )}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 ${
                    activeTrack === 'robust' ? 'bg-pine text-white' : 'bg-subtle text-muted'
                  }`}
                >
                  {activeTrack === 'robust' ? '当前查看' : '切换查看'}
                </span>
              </div>
              {robustScheme?.risk_profile && (
                <div className="text-xs text-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    分散于 <strong className="text-ink">{robustScheme.risk_profile.active_sector_count}</strong> 类资产
                  </span>
                  <span>·</span>
                  <span>
                    波动率 <strong className="num text-ink">{fmtPct(robustScheme.risk_profile.ann_real_vol, 1)}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    分红覆盖{' '}
                    <strong className="num text-pine">
                      {fmtPct(robustScheme.cohort_2000?.avg_div_coverage_pct, 0)}
                    </strong>
                  </span>
                  {histScheme?.min_capital_usd &&
                    robustScheme.min_capital_usd &&
                    robustScheme.min_capital_usd > histScheme.min_capital_usd && (
                      <span className="text-[11px] text-stone-400">
                        （多备 {fmtUsdM(robustScheme.min_capital_usd - histScheme.min_capital_usd)} 换稳健分散）
                      </span>
                    )}
                </div>
              )}
            </div>

            {/* Reference Track: Historical Minimum-Capital Limit */}
            <div
              role="button"
              tabIndex={0}
              onClick={() => histScheme && selectTrack('historical')}
              onKeyDown={(e) => e.key === 'Enter' && histScheme && selectTrack('historical')}
              className={`rounded-xl border p-4 shadow-sm transition-all cursor-pointer space-y-2 ${
                activeTrack === 'historical'
                  ? 'bg-surface border-orange-500 ring-2 ring-orange-200/70'
                  : 'bg-surface/85 border-stone-200 hover:border-stone-400'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-orange-100 text-orange-900 text-[11px] font-bold">
                      参考 · 历史最少本金方案
                    </span>
                    <HelpTip
                      align="left"
                      text="在 2000–2026 历史数据上直接搜索出来的最低本金理论下限，并在「双桶提款」与「年度再平衡」中自动选出更省钱的机制。因紧贴历史走势，可能存在一定过拟合风险。"
                    />
                  </div>
                  <div className="text-2xl font-bold num text-ink mt-1.5">
                    {histScheme ? fmtUsdM(histScheme.min_capital_usd) : '当前条件无解'}
                    {histScheme && (
                      <span className="text-xs font-medium text-orange-700 ml-2">
                        ({histScheme.min_multiple?.toFixed(1)} 倍年花销)
                      </span>
                    )}
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold shrink-0 ${
                    activeTrack === 'historical' ? 'bg-orange-700 text-white' : 'bg-subtle text-muted'
                  }`}
                >
                  {activeTrack === 'historical' ? '当前查看' : '切换查看'}
                </span>
              </div>
              {histScheme?.risk_profile && (
                <div className="text-xs text-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    分散于 <strong className="text-ink">{histScheme.risk_profile.active_sector_count}</strong> 类资产
                  </span>
                  <span>·</span>
                  <span>
                    波动率 <strong className="num text-ink">{fmtPct(histScheme.risk_profile.ann_real_vol, 1)}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    分红覆盖{' '}
                    <strong className="num text-orange-700">
                      {fmtPct(histScheme.cohort_2000?.avg_div_coverage_pct, 0)}
                    </strong>
                  </span>
                </div>
              )}
            </div>
          </section>
        )}

        {/* STEP 3: Four Plain-Language Hero Summary Numbers */}
        {activeScheme && baseData && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <div className="bg-surface border border-stone-200 rounded-xl p-3 sm:p-3.5 shadow-sm min-w-0">
              <div className="flex items-center justify-between gap-1 text-xs text-muted">
                <span>
                  退休最低本金
                  <HelpTip
                    align="left"
                    text={`在 2000–2017 每一年退休都能覆盖生活费、跑赢通胀且守住底线的最低启动资金。若熊市不允许打折消费，则需 ${fmtUsdM(
                      activeScheme.rigid_capital_usd
                    )}。`}
                  />
                </span>
                <Award className="w-4 h-4 text-pine shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-bold num text-pine mt-1">{fmtUsdM(activeScheme.min_capital_usd)}</div>
              <div className="text-[11px] text-muted mt-0.5 num">
                = {activeScheme.min_multiple?.toFixed(1)} 倍年生活费
              </div>
            </div>

            <div className="bg-surface border border-stone-200 rounded-xl p-3 sm:p-3.5 shadow-sm min-w-0">
              <div className="flex items-center justify-between gap-1 text-xs text-muted">
                <span>
                  现金分红覆盖率
                  <HelpTip text="27 年里平均有多少比例的生活费直接来自组合派发的股息/利息现金，不需要卖出一股股票；其余部分从稳健桶补齐。" />
                </span>
                <Coins className="w-4 h-4 text-up shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-bold num text-up mt-1">
                {fmtPct(activeScheme.cohort_2000?.avg_div_coverage_pct, 1)}
              </div>
              <div className="text-[11px] text-muted mt-0.5 num">
                首年提取率 {fmtPct(activeScheme.swr, 2)} (SWR)
              </div>
            </div>

            <div className="bg-surface border border-stone-200 rounded-xl p-3 sm:p-3.5 shadow-sm min-w-0">
              <div className="flex items-center justify-between gap-1 text-xs text-muted">
                <span>
                  最差时守住本金
                  <HelpTip text="扫描 2000–2017 全部 18 个历史退休起点的每一个月，前两桶真实购买力最低跌到初始本金的这一比例（不含多余资金桶3）。" />
                </span>
                <ShieldCheck className="w-4 h-4 text-pine shrink-0" />
              </div>
              <div className="text-xl sm:text-2xl font-bold num text-ink mt-1">
                {fmtPct(activeScheme.worst_min_real_ratio ?? activeScheme.cohort_2000?.min_real_ratio, 1)}
              </div>
              <div className="text-[11px] text-muted mt-0.5">
                27 年生活达标{' '}
                <strong className="num text-ink">{fmtPct(activeScheme.cohort_2000?.avg_spend_pct, 1)}</strong>
              </div>
            </div>

            <div className="bg-surface border border-stone-200 rounded-xl p-3 sm:p-3.5 shadow-sm min-w-0">
              <div className="flex items-center justify-between gap-1 text-xs text-muted">
                <span>
                  对比传统 60/40
                  <HelpTip
                    align="right"
                    text={`在完全相同的通胀、盘中底线与分红覆盖规则下：传统 60/40 ${
                      base6040?.feasible ? `需 ${fmtUsdM(base6040.min_capital_usd)}` : '无法达标'
                    }；100% SPY ${baseSpy?.feasible ? `需 ${fmtUsdM(baseSpy.min_capital_usd)}` : '无法达标'}；100% QQQ ${
                      baseQqq?.feasible ? `需 ${fmtUsdM(baseQqq.min_capital_usd)}` : '无法达标'
                    }。`}
                  />
                </span>
                <TrendingUp className="w-4 h-4 text-amber shrink-0" />
              </div>
              <div className={`text-base sm:text-xl font-bold num mt-1.5 ${base6040?.feasible ? 'text-amber' : 'text-pine'}`}>
                {base6040?.min_capital_usd && activeScheme.min_capital_usd
                  ? `少攒 ${fmtUsdM(base6040.min_capital_usd - activeScheme.min_capital_usd)}`
                  : '传统方案不达标'}
              </div>
              <div className="text-[11px] text-muted mt-0.5">
                {activeScheme.disaster_saved_usd && activeScheme.disaster_saved_usd > 10000
                  ? `熊市弹性另省 ${fmtUsdM(activeScheme.disaster_saved_usd)}`
                  : '60/40 · SPY · QQQ 均未过关'}
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: How to Allocate (Plain Bucket Breakdown + Optional Surplus Pure-CAGR + Visual Charts) */}
        {activeScheme && baseData && (
          <section className="bg-surface border border-stone-200 rounded-xl p-3.5 sm:p-5 shadow-sm space-y-4 sm:space-y-5">
            {/* Section Header + Plain Extraction Rule Tag + Optional Mode Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold text-ink">
                  怎么买？资金分配方案
                  <HelpTip
                    align="left"
                    widthClass="w-72"
                    text={
                      activeScheme.mode === 'two_bucket'
                        ? `本方案采用「分红优先双桶提款」：① 每月优先用所有资产的现金分红发生活费（零卖股）；② 分红不够的差额只卖「稳健现金流桶」补齐；③「长期成长桶」在熊市一股不卖，只在年底创新高附近（回撤≤6%）时切一刀盈利把稳健桶补满至 ${Math.round(
                            activeScheme.refill_target_yrs
                          )} 年生活费。`
                        : '本方案采用「年度再平衡」：每月先用分红发生活费，差额按比例提取，每年年底自动高卖涨多的资产、低买跌多的资产。'
                    }
                  />
                </h2>
                <span className="px-2.5 py-0.5 rounded-full bg-teal-50 border border-teal-200 text-pine text-[11px] font-medium">
                  {activeScheme.mode === 'two_bucket'
                    ? '先花分红 → 不够花稳健桶 → 熊市不卖成长桶'
                    : '先花分红 → 每年底高卖低买再平衡'}
                </span>
              </div>

              {/* Right side: Mode switcher (if historical) + 1-click Copy to Tax Planner CTA */}
              <div className="flex flex-wrap items-center gap-2">
                {optComparison && activeTrack === 'historical' && (
                  <div className="flex items-center gap-1.5 text-[11px] num">
                    <span className="text-muted">提款方式：</span>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScheme(optComparison.two_bucket)
                        syncSchemeToCustom(optComparison.two_bucket)
                      }}
                      className={`px-2 py-0.5 rounded border font-medium ${
                        activeScheme.mode === 'two_bucket'
                          ? 'bg-pine text-white border-pine'
                          : 'bg-canvas text-ink border-stone-300'
                      }`}
                    >
                      双桶 {fmtUsdM(optComparison.two_bucket.min_capital_usd)}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveScheme(optComparison.annual_rebal)
                        syncSchemeToCustom(optComparison.annual_rebal)
                      }}
                      className={`px-2 py-0.5 rounded border font-medium ${
                        activeScheme.mode === 'annual_rebal'
                          ? 'bg-pine text-white border-pine'
                          : 'bg-canvas text-ink border-stone-300'
                      }`}
                    >
                      年再平衡 {fmtUsdM(optComparison.annual_rebal.min_capital_usd)}
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSendToTaxPlanner}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-sm transition-colors whitespace-nowrap"
                  title="把当前测算出的总本金、年生活费与各标的仓位一键拷贝进「税收规划」，自动算美国联邦税、州税、401k/Roth 摆放与奥巴马医保补贴"
                >
                  <span>🏛️</span>
                  <span>一键拷贝到税收规划 →</span>
                </button>
              </div>
            </div>

            {/* Bucket Cards (2 Buckets by default; expands to 3 Buckets when user adds extra capital!) */}
            {activeScheme.min_capital_usd && (
              <div className={`grid grid-cols-1 ${hasSurplus ? 'lg:grid-cols-3' : 'md:grid-cols-2'} gap-3.5 text-xs`}>
                {/* Bucket 1: Long-term Growth */}
                <div className="rounded-lg border border-teal-200/90 bg-teal-50/25 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-pine text-sm">
                        长期成长桶 ({Math.round(activeScheme.b1_init_share * 100)}%)
                      </span>
                      <HelpTip
                        align="left"
                        text="专门配置高复利成长资产。熊市时坚决锁仓一股不卖，只等牛市创新高后切出一小块盈利回补稳健桶。"
                      />
                    </div>
                    <span className="num font-bold text-ink text-sm">
                      {fmtUsd(activeScheme.min_capital_usd * activeScheme.b1_init_share)}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(activeScheme.b1_weights).map(([sym, w]) => (
                      <span
                        key={sym}
                        title={TICKER_LABEL_MAP[sym] || sym}
                        className="px-2.5 py-1 rounded-md bg-surface border border-teal-200 text-ink num text-[11px]"
                      >
                        <strong>{sym}</strong>{' '}
                        <span className="text-muted font-sans">{TICKER_SHORT_MAP[sym] || ''}</span>{' '}
                        <span className="text-pine font-semibold">{Math.round(w * 100)}%</span>{' '}
                        <span className="text-stone-400">
                          ({fmtUsdM(activeScheme.min_capital_usd! * activeScheme.b1_init_share * w)})
                        </span>
                      </span>
                    ))}
                  </div>
                </div>

                {/* Bucket 2: Cashflow & Defense */}
                <div className="rounded-lg border border-amber-200/90 bg-amber-50/25 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-amber text-sm">
                        稳健现金流桶 ({Math.round((1 - activeScheme.b1_init_share) * 100)}%)
                      </span>
                      <HelpTip
                        align="left"
                        text={`专门负责每月发生活费与硬扛熊市：由高股息实业资产、黄金、蓝筹信贷与短债组成，27 年平均靠现金分红直接支付 ${fmtPct(
                          activeScheme.cohort_2000?.avg_div_coverage_pct,
                          1
                        )} 生活费。`}
                      />
                    </div>
                    <span className="num font-bold text-ink text-sm">
                      {fmtUsd(activeScheme.min_capital_usd * (1 - activeScheme.b1_init_share))}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(activeScheme.b2_weights).map(([sym, w]) => (
                      <span
                        key={sym}
                        title={TICKER_LABEL_MAP[sym] || sym}
                        className="px-2.5 py-1 rounded-md bg-surface border border-amber-200 text-ink num text-[11px]"
                      >
                        <strong>{sym}</strong>{' '}
                        <span className="text-muted font-sans">{TICKER_SHORT_MAP[sym] || ''}</span>{' '}
                        <span className="text-amber font-semibold">{Math.round(w * 100)}%</span>{' '}
                        <span className="text-stone-400">
                          ({fmtUsdM(activeScheme.min_capital_usd! * (1 - activeScheme.b1_init_share) * w)})
                        </span>
                      </span>
                    ))}
                  </div>
                  {(activeScheme.b2_weights.BDC_TOP || 0) > 0.005 && (
                    <div className="mt-2 pt-2 border-t border-amber-200/70 space-y-1">
                      <div className="text-[10.5px] font-semibold text-amber-800">
                        🏦 BDC_TOP 5 家实盘持仓明细（市值前三 ∪ 内管前三 · 半等权半市值）：
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { tk: 'ARCC', name: 'Ares', w: 0.33 },
                          { tk: 'MAIN', name: 'Main St (内管)', w: 0.20 },
                          { tk: 'OBDC', name: 'Blue Owl', w: 0.19 },
                          { tk: 'HTGC', name: 'Hercules (内管)', w: 0.15 },
                          { tk: 'CSWC', name: 'Capital SW (内管)', w: 0.13 },
                        ].map((h) => {
                          const bdcUsd =
                            activeScheme.min_capital_usd! *
                            (1 - activeScheme.b1_init_share) *
                            (activeScheme.b2_weights.BDC_TOP || 0)
                          const totalPortW =
                            (1 - activeScheme.b1_init_share) * (activeScheme.b2_weights.BDC_TOP || 0) * h.w
                          return (
                            <span
                              key={`b2-bdc-${h.tk}`}
                              className="px-2 py-0.5 rounded bg-white border border-amber-200/80 text-[10.5px] num text-ink"
                            >
                              <strong>{h.tk}</strong>{' '}
                              <span className="text-muted font-sans">{h.name}</span>{' '}
                              <span className="text-amber-700 font-semibold">{Math.round(h.w * 100)}%</span>{' '}
                              <span className="text-stone-500">
                                (总仓{(totalPortW * 100).toFixed(1)}% · {fmtUsdM(bdcUsd * h.w)})
                              </span>
                            </span>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Bucket 3: Optional Surplus Pure-CAGR Growth Bucket (only rendered when extra capital > 0) */}
                {hasSurplus && surplusData && (
                  <div className="rounded-lg border border-indigo-300/90 bg-indigo-50/40 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-indigo-800 text-sm">多余资金纯复利桶</span>
                        <HelpTip
                          align="right"
                          text={`这部分资金一分钱生活费都不抽，专门用精确数学优化追求最高长期真实复利（2000–2017 平均真实年化 ${fmtPct(
                            surplusData.surplus_avg_real_cagr,
                            1
                          )}），且不受前两桶盘中底线束缚。`}
                        />
                      </div>
                      <span className="num font-bold text-indigo-900 text-sm">{fmtUsd(surplusData.surplus_usd)}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {Object.entries(surplusData.surplus_weights).map(([sym, w]) => (
                        <span
                          key={`b3-${sym}`}
                          title={TICKER_LABEL_MAP[sym] || sym}
                          className="px-2.5 py-1 rounded-md bg-surface border border-indigo-200 text-ink num text-[11px]"
                        >
                          <strong>{sym}</strong>{' '}
                          <span className="text-muted font-sans">{TICKER_SHORT_MAP[sym] || ''}</span>{' '}
                          <span className="text-indigo-700 font-semibold">{Math.round(w * 100)}%</span>{' '}
                          <span className="text-stone-400">({fmtUsdM(surplusData.surplus_usd * w)})</span>
                        </span>
                      ))}
                    </div>
                    {(surplusData.surplus_weights.BDC_TOP || 0) > 0.005 && (
                      <div className="mt-2 pt-2 border-t border-indigo-200/70 space-y-1">
                        <div className="text-[10.5px] font-semibold text-indigo-800">
                          🏦 BDC_TOP 5 家持仓拆解（半等权半市值）：
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            { tk: 'ARCC', w: 0.33 },
                            { tk: 'MAIN', w: 0.20 },
                            { tk: 'OBDC', w: 0.19 },
                            { tk: 'HTGC', w: 0.15 },
                            { tk: 'CSWC', w: 0.13 },
                          ].map((h) => {
                            const bdcUsd = surplusData.surplus_usd * (surplusData.surplus_weights.BDC_TOP || 0)
                            return (
                              <span
                                key={`b3-bdc-${h.tk}`}
                                className="px-2 py-0.5 rounded bg-white border border-indigo-200/80 text-[10.5px] num text-ink"
                              >
                                <strong>{h.tk}</strong>{' '}
                                <span className="text-indigo-700 font-semibold">{Math.round(h.w * 100)}%</span>{' '}
                                <span className="text-stone-500">({fmtUsdM(bdcUsd * h.w)})</span>
                              </span>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Clean 1-line Sector Summary + Quiet Extra-Capital Strip */}
            {activeScheme.min_capital_usd && (
              <div className="space-y-2.5">
                {activeScheme.risk_profile && Object.keys(activeScheme.risk_profile.sector_breakdown).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                    <span className="font-medium text-ink">
                      资产分散概览：
                      <HelpTip
                        align="left"
                        text={`前两桶合计年化真实波动率 ${fmtPct(
                          activeScheme.risk_profile.ann_real_vol,
                          1
                        )}，收缩夏普比率 ${activeScheme.risk_profile.shrunk_sharpe.toFixed(2)}，单只最高占比 ${fmtPct(
                          activeScheme.risk_profile.max_single_weight,
                          0
                        )}。`}
                      />
                    </span>
                    {Object.entries(activeScheme.risk_profile.sector_breakdown).map(([secName, w]) => (
                      <span key={`sec-${secName}`} className="px-2 py-0.5 rounded bg-canvas border border-stone-200 num">
                        {secName} <strong className="text-ink">{fmtPct(w, 0)}</strong>
                      </span>
                    ))}
                  </div>
                )}

                {/* Merged Surplus Summary Strip (controls live at top Step 1!) */}
                {hasSurplus && surplusData && (
                  <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/30 px-3 sm:px-3.5 py-2.5 text-[11px] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-indigo-950 num">
                      <span>
                        27 年期末总真实财富：{fmtUsdM(surplusData.base_2000_end_real_usd)} →{' '}
                        <strong className="text-indigo-700 text-xs">
                          {fmtUsdM(surplusData.blended_2000_end_real_usd)}
                        </strong>
                        （扣除 27 年生活费后综合真实年化 {fmtPct(surplusData.base_2000_real_cagr, 1)} →{' '}
                        <strong>{fmtPct(surplusData.blended_2000_real_cagr, 1)}</strong>）
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-indigo-900">合并下单总仓位：</span>
                      {surplusData.merged_allocation.map((row) => (
                        <span
                          key={`m-${row.ticker}`}
                          className="px-2 py-0.5 rounded bg-surface border border-indigo-200/80 text-ink num"
                          title={`保底组合 ${fmtUsd(row.base_usd)} + 多余复利桶 ${fmtUsd(row.surplus_usd)}`}
                        >
                          <strong>{row.ticker}</strong> {fmtPct(row.total_weight, 1)} ({fmtUsdM(row.total_usd)})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* STEP 5: Visual History Verification (Trajectory + Dual Anti-Overfit Charts: Start-Year & End-Year + Annual Spend) */}
            <div className="space-y-4 pt-1">
              <div className="min-w-0 border border-stone-200/80 rounded-lg p-2.5 sm:p-3 bg-canvas/35">
                <div className="text-xs font-semibold text-ink mb-1 px-1">
                  2000 年最差顶点退休，27 年真实资产变化
                  <HelpTip
                    align="left"
                    text="假设在 2000 年科网泡沫最高点退休，扣除每年通胀与生活费后的今日美元购买力。红虚线 = 初始总本金，橙点线 = 前两桶盘中保护红线，淡红底色 = 大熊市消费打折期。"
                  />
                </div>
                {trajectoryChart ? (
                  <PlotlyChart
                    data={trajectoryChart.traces}
                    height={285}
                    layout={{
                      hovermode: 'x unified',
                      shapes: trajectoryChart.shapes,
                      yaxis: {
                        title: '今日美元购买力 ($M)',
                        tickprefix: '$',
                        ticksuffix: 'M',
                        gridcolor: '#E7E5E4',
                        automargin: true,
                      },
                      xaxis: { gridcolor: '#E7E5E4', automargin: true },
                      legend: { orientation: 'h', x: 0, y: 1.09, yanchor: 'bottom', font: { size: 10 } },
                      margin: { t: 36, r: 14, b: 34, l: 54 },
                    }}
                  />
                ) : (
                  <div className="h-[285px] flex items-center justify-center text-xs text-muted">暂无数据</div>
                )}
              </div>

              {/* Dual Bar Charts: ① Different Start Years (Sequence Risk) vs ② Different End Years from 15Y ago (Anti-2026-Peak Overfit) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="min-w-0 border border-stone-200/80 rounded-lg p-2.5 sm:p-3 bg-canvas/35">
                  <div className="text-xs font-semibold text-ink mb-1 px-1">
                    ① 任意一年开始退休（2000–2022 → 2026），现在还剩几倍本金
                    <HelpTip
                      align="left"
                      text={`考验「起跑时机风险」：在过去 23 个不同年份退休并坚持到 2026 年底，是否都在红线（${minRealPrincipal.toFixed(
                        1
                      )}倍）之上。`}
                    />
                  </div>
                  {cohortChartTraces.length > 0 ? (
                    <PlotlyChart
                      data={cohortChartTraces}
                      height={275}
                      layout={{
                        shapes: [
                          {
                            type: 'line',
                            xref: 'paper',
                            x0: 0,
                            x1: 1,
                            y0: minRealPrincipal,
                            y1: minRealPrincipal,
                            line: { color: '#BE123C', width: 1.4, dash: 'dash' },
                          },
                        ],
                        yaxis: {
                          title: '当前本金 / 初始本金',
                          ticksuffix: 'x',
                          range: [
                            0,
                            Math.max(
                              minRealPrincipal * 1.3,
                              ...(hasSurplus && surplusData
                                ? surplusData.cohorts.map((c) => c.blended_final_real_ratio)
                                : (activeScheme.cohorts || []).map((c) => c.final_real_ratio))
                            ) * 1.2,
                          ],
                          gridcolor: '#E7E5E4',
                          automargin: true,
                        },
                        xaxis: { title: '开始退休年份', tickangle: -45, gridcolor: '#E7E5E4', automargin: true },
                        showlegend: false,
                        margin: { t: 22, r: 14, b: 48, l: 50 },
                      }}
                    />
                  ) : (
                    <div className="h-[275px] flex items-center justify-center text-xs text-muted">暂无数据</div>
                  )}
                </div>

                <div className="min-w-0 border border-stone-200/80 rounded-lg p-2.5 sm:p-3 bg-canvas/35">
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1 px-1">
                    <div className="text-xs font-semibold text-ink">
                      ② 从不同年份结束（2000起跑 → {endYearChart?.startEndYear ?? 2011}–{endYearChart?.lastYear ?? 2026}），当时还剩几倍
                      <HelpTip
                        align="right"
                        text="反高点过拟合检验！2026 年处于股市高位，只看 2026 期末容易偏乐观；本图检查 2000 顶点退休后，如果在过去 15 年里任意一年底（含 2011 欧债、2015 震荡、2018 回调、2022 股债双杀大熊市）结束，真实购买力还剩初始本金的几倍。"
                      />
                    </div>
                    {endYearChart && (
                      <span className="text-[10.5px] num text-muted">
                        最差 {endYearChart.worstRow.year}年{' '}
                        <strong className={endYearChart.worstRow.ratio >= 1 ? 'text-pine' : 'text-amber'}>
                          {endYearChart.worstRow.ratio.toFixed(2)}x
                        </strong>
                        {endYearChart.bear2022 && (
                          <>
                            {' · '}2022熊市{' '}
                            <strong className={endYearChart.bear2022.ratio >= 1 ? 'text-pine' : 'text-amber'}>
                              {endYearChart.bear2022.ratio.toFixed(2)}x
                            </strong>
                          </>
                        )}
                      </span>
                    )}
                  </div>
                  {endYearChart ? (
                    <PlotlyChart
                      data={endYearChart.traces}
                      height={275}
                      layout={{
                        shapes: [
                          {
                            type: 'line',
                            xref: 'paper',
                            x0: 0,
                            x1: 1,
                            y0: minRealPrincipal,
                            y1: minRealPrincipal,
                            line: { color: '#BE123C', width: 1.4, dash: 'dash' },
                          },
                        ],
                        yaxis: {
                          title: '该年底本金 / 初始本金',
                          ticksuffix: 'x',
                          range: [0, endYearChart.maxY],
                          gridcolor: '#E7E5E4',
                          automargin: true,
                        },
                        xaxis: { title: '结束/结算年份（近15年）', tickangle: -45, gridcolor: '#E7E5E4', automargin: true },
                        showlegend: false,
                        margin: { t: 22, r: 14, b: 48, l: 50 },
                      }}
                    />
                  ) : (
                    <div className="h-[275px] flex items-center justify-center text-xs text-muted">暂无数据</div>
                  )}
                </div>
              </div>
            </div>

            {/* Chart 3: Annual Living Expense & Disaster Years (Table Collapsed by Default!) */}
            {annualExpenseChart && (
              <div className="border border-stone-200/80 rounded-lg p-3.5 bg-canvas/35 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-ink">
                      2000–2026 每年实际花多少钱（一眼看清哪年是灾年）
                      <HelpTip
                        align="left"
                        text="青绿色代表完全靠现金分红发出的生活费；琥珀色为正常年卖稳健桶补差；玫红色柱代表当年触发了熊市灾年折扣（降低非必需花销保护本金）。"
                      />
                    </span>
                    <span className="px-2 py-0.5 rounded bg-teal-50 border border-teal-200 text-pine text-[11px] font-medium num">
                      {annualExpenseChart.normalYears} 年全额花钱
                    </span>
                    <span className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-down text-[11px] font-medium num">
                      {annualExpenseChart.disasterYears.length} 年熊市打折
                      {annualExpenseChart.disasterYears.length > 0 && (
                        <>
                          （
                          {annualExpenseChart.disasterYears
                            .map((r) => `${r.year}${r.disaster_months < 12 ? `·${r.disaster_months}月` : ''}`)
                            .join('、')}
                          ）
                        </>
                      )}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowLedgerTable((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-stone-300 bg-surface text-[11px] text-ink hover:bg-subtle font-medium"
                  >
                    <span>{showLedgerTable ? '收起逐年金额表' : '查看 27 年逐年金额表'}</span>
                    {showLedgerTable ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>

                <PlotlyChart
                  data={annualExpenseChart.traces}
                  height={210}
                  layout={{
                    barmode: 'stack',
                    shapes: annualExpenseChart.shapes,
                    yaxis: {
                      title: '当年实际生活费 ($k)',
                      tickprefix: '$',
                      ticksuffix: 'k',
                      range: [0, annualExpenseChart.maxY],
                      gridcolor: '#E7E5E4',
                      automargin: true,
                    },
                    xaxis: { tickangle: -45, gridcolor: '#E7E5E4', automargin: true },
                    legend: { orientation: 'h', x: 0, y: 1.14, yanchor: 'bottom', font: { size: 10 } },
                    margin: { t: 32, r: 14, b: 40, l: 56 },
                  }}
                />

                {showLedgerTable && (
                  <>
                    <div className="sm:hidden text-[10.5px] text-muted">← 左右滑动查看 27 年完整账本 →</div>
                    <div className="max-h-72 overflow-auto rounded-md border border-stone-200 bg-surface">
                      <table className="w-full min-w-[680px] text-[11px] border-collapse">
                      <thead className="sticky top-0 bg-subtle text-muted border-b border-stone-200 z-10">
                        <tr>
                          <th className="py-1.5 px-2.5 text-left font-semibold">年份</th>
                          <th className="py-1.5 px-2 text-left font-semibold">消费状态</th>
                          <th className="py-1.5 px-2 text-right font-semibold">实际生活费 (今日美元)</th>
                          <th className="py-1.5 px-2 text-right font-semibold">通胀后名义支出</th>
                          <th className="py-1.5 px-2 text-right font-semibold">分红直接付</th>
                          <th className="py-1.5 px-2 text-right font-semibold">卖份额补差</th>
                          <th className="py-1.5 px-2 text-right font-semibold">牛市补稳健桶</th>
                          <th className="py-1.5 px-2.5 text-right font-semibold">年末剩余真实资产</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100 num">
                        {annualExpenseChart.ledger.map((row) => {
                          const e0 = baseData.expense.annual_expense_usd
                          const isDis = row.disaster_months > 0
                          return (
                            <tr
                              key={`yr-${row.year}`}
                              className={isDis ? 'bg-rose-50/70 hover:bg-rose-50' : 'hover:bg-subtle/40'}
                            >
                              <td className="py-1.5 px-2.5 font-semibold text-ink">{row.year}</td>
                              <td className="py-1.5 px-2">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    row.status === '灾年'
                                      ? 'bg-rose-100 text-down'
                                      : row.status === '部分灾年'
                                      ? 'bg-amber-100 text-amber-900'
                                      : 'bg-teal-50 text-pine'
                                  }`}
                                >
                                  {row.status === '正常'
                                    ? '正常全额'
                                    : `${row.status} (${row.disaster_months}/${row.months}月)`}
                                </span>
                              </td>
                              <td className={`py-1.5 px-2 text-right font-semibold ${isDis ? 'text-down' : 'text-ink'}`}>
                                {fmtUsd(row.real_spend_mult * e0)}{' '}
                                <span className="text-[10px] font-normal text-muted">({fmtPct(row.spend_pct, 0)})</span>
                              </td>
                              <td className="py-1.5 px-2 text-right text-muted">
                                {fmtUsd(row.nom_spend_mult * e0)}{' '}
                                <span className="text-[10px] text-stone-400">({row.inf_cum.toFixed(2)}x)</span>
                              </td>
                              <td className="py-1.5 px-2 text-right text-pine font-medium">
                                {fmtUsd(row.div_paid_real_mult * e0)}
                              </td>
                              <td className="py-1.5 px-2 text-right text-amber font-medium">
                                {fmtUsd(row.b2_sold_real_mult * e0)}
                              </td>
                              <td className="py-1.5 px-2 text-right text-teal-800">
                                {row.refill_to_b2_real_mult > 0.001
                                  ? `+${fmtUsd(row.refill_to_b2_real_mult * e0)}`
                                  : '—'}
                              </td>
                              <td className="py-1.5 px-2.5 text-right font-semibold text-ink">
                                {fmtUsdM(row.end_tot_real_mult * e0)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* STEP 6: Collapsible Advanced Tools (Manual Customizer · Inflation Audit · Data Provenance) */}
        <section className="bg-surface border border-stone-200 rounded-xl shadow-sm overflow-hidden">
          <button
            type="button"
            onClick={() => setShowBottomTools((v) => !v)}
            className="w-full px-3.5 sm:px-4 py-3 flex items-center justify-between gap-2 text-left text-xs font-semibold text-ink hover:bg-subtle/50 transition-colors"
          >
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
              <Sliders className="w-4 h-4 text-pine shrink-0" />
              <span>进阶工具与数据校验</span>
              <span className="font-normal text-muted text-[11px]">
                （手动微调两桶比例 · 房租 vs 美联储通胀对比 · 历史数据与合成精度核验）
              </span>
            </span>
            {showBottomTools ? (
              <ChevronUp className="w-4 h-4 text-muted shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-muted shrink-0" />
            )}
          </button>

          {showBottomTools && (
            <div className="border-t border-stone-200">
              <div className="flex flex-wrap border-b border-stone-200 bg-subtle/50 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveBottomTab('custom')}
                  className={`px-4 py-2.5 inline-flex items-center gap-1.5 border-b-2 transition-colors ${
                    activeBottomTab === 'custom'
                      ? 'border-pine text-pine bg-surface'
                      : 'border-transparent text-muted hover:text-ink'
                  }`}
                >
                  <Sliders className="w-3.5 h-3.5" />
                  手动微调配置
                </button>
                <button
                  type="button"
                  onClick={() => setActiveBottomTab('inflation')}
                  className={`px-4 py-2.5 inline-flex items-center gap-1.5 border-b-2 transition-colors ${
                    activeBottomTab === 'inflation'
                      ? 'border-pine text-pine bg-surface'
                      : 'border-transparent text-muted hover:text-ink'
                  }`}
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  通胀怎么算
                </button>
                <button
                  type="button"
                  onClick={() => setActiveBottomTab('audit')}
                  className={`px-4 py-2.5 inline-flex items-center gap-1.5 border-b-2 transition-colors ${
                    activeBottomTab === 'audit'
                      ? 'border-pine text-pine bg-surface'
                      : 'border-transparent text-muted hover:text-ink'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  历史数据与合成校验
                </button>
              </div>

              <div className="p-4">
                {activeBottomTab === 'custom' && (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-ink">自由调整各标的占比（桶内自动按比例归一化）</span>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <select
                          value={customMode}
                          onChange={(e) => setCustomMode(e.target.value as any)}
                          className="rounded border border-stone-300 bg-surface px-2 py-1 text-xs"
                        >
                          <option value="two_bucket">双桶提款（熊市不卖成长桶）</option>
                          <option value="annual_rebal">年度静态再平衡</option>
                        </select>
                        <span className="text-muted num">
                          成长桶占比: <strong>{Math.round(customB1Share * 100)}%</strong>
                        </span>
                        <input
                          type="range"
                          min={0.15}
                          max={0.85}
                          step={0.05}
                          value={customB1Share}
                          onChange={(e) => setCustomB1Share(Number(e.target.value))}
                          className="w-24 accent-teal-700"
                        />
                        {customMode === 'two_bucket' && (
                          <select
                            value={customRefillYrs}
                            onChange={(e) => setCustomRefillYrs(Number(e.target.value))}
                            className="rounded border border-stone-300 bg-surface px-1.5 py-1 text-xs num"
                          >
                            <option value={3}>补满3年缓冲</option>
                            <option value={4}>补满4年缓冲</option>
                            <option value={5}>补满5年缓冲</option>
                            <option value={6}>补满6年缓冲</option>
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={handleRunCustom}
                          disabled={customLoading}
                          className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-md bg-pine text-white font-medium hover:bg-teal-800 disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" />
                          {customLoading ? '测算中...' : '测算自定义方案'}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="rounded-lg border border-teal-200 bg-canvas/40 p-3 space-y-2">
                        <div className="text-[11px] font-bold text-pine flex justify-between">
                          <span>长期成长桶 (%)</span>
                          <span className="num">合计 {Object.values(customB1).reduce((a, b) => a + b, 0)}%</span>
                        </div>
                        <div className="grid grid-cols-2 xl:grid-cols-3 gap-1.5">
                          {ALL_TICKERS.map((tk) => (
                            <div
                              key={`b1-${tk.id}`}
                              className="flex items-center justify-between gap-1 bg-surface border border-stone-200/80 px-1.5 py-1 rounded"
                            >
                              <span className="text-[10.5px] font-medium whitespace-nowrap" title={tk.label}>
                                {tk.id}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={5}
                                value={customB1[tk.id] ?? 0}
                                onChange={(e) => updateBucketWeight(setCustomB1, tk.id, Number(e.target.value))}
                                className="w-11 rounded border border-stone-300 bg-canvas px-1 py-0.5 text-right num text-[11px]"
                              />
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="rounded-lg border border-amber-200 bg-canvas/40 p-3 space-y-2">
                        <div className="text-[11px] font-bold text-amber flex justify-between">
                          <span>稳健现金流桶 (%)</span>
                          <span className="num">合计 {Object.values(customB2).reduce((a, b) => a + b, 0)}%</span>
                        </div>
                        <div className="grid grid-cols-2 xl:grid-cols-3 gap-1.5">
                          {ALL_TICKERS.map((tk) => (
                            <div
                              key={`b2-${tk.id}`}
                              className="flex items-center justify-between gap-1 bg-surface border border-stone-200/80 px-1.5 py-1 rounded"
                            >
                              <span className="text-[10.5px] font-medium whitespace-nowrap" title={tk.label}>
                                {tk.id}
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={5}
                                value={customB2[tk.id] ?? 0}
                                onChange={(e) => updateBucketWeight(setCustomB2, tk.id, Number(e.target.value))}
                                className="w-11 rounded border border-stone-300 bg-canvas px-1 py-0.5 text-right num text-[11px]"
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeBottomTab === 'inflation' && baseData && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                      <div className="rounded-lg bg-rose-50 border border-rose-200 p-3">
                        <div className="text-[11px] text-down font-semibold">房租与美联储PCE取高</div>
                        <div className="text-lg font-bold num text-down mt-0.5">
                          {baseData.meta.inflation_summary.max_cum}x (
                          {fmtPct(baseData.meta.inflation_summary.max_cagr, 2)}/年)
                        </div>
                      </div>
                      <div className="rounded-lg bg-amber-50 border border-amber-200 p-3">
                        <div className="text-[11px] text-amber font-semibold">美国房租通胀</div>
                        <div className="text-lg font-bold num text-amber mt-0.5">
                          {baseData.meta.inflation_summary.rent_cum}x (
                          {fmtPct(baseData.meta.inflation_summary.rent_cagr, 2)}/年)
                        </div>
                      </div>
                      <div className="rounded-lg bg-teal-50 border border-teal-200 p-3">
                        <div className="text-[11px] text-pine font-semibold">美联储官方 PCE</div>
                        <div className="text-lg font-bold num text-pine mt-0.5">
                          {baseData.meta.inflation_summary.pce_cum}x (
                          {fmtPct(baseData.meta.inflation_summary.pce_cagr, 2)}/年)
                        </div>
                      </div>
                      <div className="rounded-lg bg-subtle border border-stone-200 p-3">
                        <div className="text-[11px] text-muted font-semibold">美国综合 CPI</div>
                        <div className="text-lg font-bold num text-ink mt-0.5">
                          {baseData.meta.inflation_summary.cpi_cum}x (
                          {fmtPct(baseData.meta.inflation_summary.cpi_cagr, 2)}/年)
                        </div>
                      </div>
                    </div>
                    <PlotlyChart
                      data={inflationTraces}
                      height={280}
                      layout={{
                        hovermode: 'x unified',
                        yaxis: { title: '物价累计倍数 (1999年底 = 1.0)', ticksuffix: 'x', gridcolor: '#E7E5E4' },
                        xaxis: { gridcolor: '#E7E5E4' },
                        legend: { orientation: 'h', x: 0, y: 1.09, yanchor: 'bottom', font: { size: 11 } },
                        margin: { t: 36, r: 16, b: 34, l: 54 },
                      }}
                    />
                  </div>
                )}

                {activeBottomTab === 'audit' && baseData && (
                  <div className="space-y-4">
                    <div>
                      <h3 className="text-xs font-bold text-ink mb-2">晚上市标的合成回溯校验（重叠实盘期对比）</h3>
                      <div className="overflow-x-auto border border-stone-200 rounded-lg">
                        <table className="w-full min-w-[620px] text-xs">
                          <thead className="bg-subtle text-muted border-b border-stone-200">
                            <tr>
                              <th className="text-left px-3 py-2">标的</th>
                              <th className="text-left px-2 py-2">实盘起算</th>
                              <th className="text-right px-2 py-2">相关系数</th>
                              <th className="text-right px-2 py-2">实盘年化</th>
                              <th className="text-right px-2 py-2">合成年化</th>
                              <th className="text-right px-2 py-2">偏差</th>
                              <th className="text-left px-3 py-2">合成方式</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-100 num">
                            {baseData.meta.proxy_audit.map((pa) => (
                              <tr key={pa.asset} className="hover:bg-canvas">
                                <td className="px-3 py-1.5 font-bold text-ink font-sans">{pa.asset}</td>
                                <td className="px-2 py-1.5 text-muted">{pa.real_inception}</td>
                                <td className="px-2 py-1.5 text-right font-semibold text-pine">
                                  {pa.corr.toFixed(4)}
                                </td>
                                <td className="px-2 py-1.5 text-right">{fmtPct(pa.real_cagr, 2, true)}</td>
                                <td className="px-2 py-1.5 text-right">{fmtPct(pa.syn_cagr, 2, true)}</td>
                                <td
                                  className={`px-2 py-1.5 text-right font-semibold ${
                                    Math.abs(pa.cagr_diff) <= 0.01 ? 'text-up' : 'text-amber'
                                  }`}
                                >
                                  {fmtPct(pa.cagr_diff, 2, true)}
                                </td>
                                <td className="px-3 py-1.5 font-sans text-[11px] text-muted">{pa.method}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div>
                      <h3 className="text-xs font-bold text-ink mb-2">
                        全部 {baseData.meta.asset_stats.length} 只备选资产 27 年表现（2000–2026）
                      </h3>
                      <div className="overflow-x-auto border border-stone-200 rounded-lg">
                        <table className="w-full min-w-[520px] text-xs">
                          <thead className="bg-subtle text-muted border-b border-stone-200">
                            <tr>
                              <th className="text-left px-3 py-2">标的</th>
                              <th className="text-left px-2 py-2">名称</th>
                              <th className="text-right px-2 py-2">名义年化</th>
                              <th className="text-right px-2 py-2">扣通胀真实年化</th>
                              <th className="text-right px-2 py-2">年化波动</th>
                              <th className="text-right px-2 py-2">最大回撤</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-100 num">
                            {baseData.meta.asset_stats.map((a) => (
                              <tr key={a.ticker} className="hover:bg-canvas">
                                <td className="px-3 py-1.5 font-bold text-ink font-sans">{a.ticker}</td>
                                <td className="px-2 py-1.5 font-sans text-ink">{a.name}</td>
                                <td className="px-2 py-1.5 text-right font-semibold">
                                  {fmtPct(a.nominal_cagr, 2, true)}
                                </td>
                                <td
                                  className={`px-2 py-1.5 text-right font-bold ${
                                    a.real_cagr_vs_max >= 0.03
                                      ? 'text-up'
                                      : a.real_cagr_vs_max >= 0
                                      ? 'text-amber'
                                      : 'text-down'
                                  }`}
                                >
                                  {fmtPct(a.real_cagr_vs_max, 2, true)}
                                </td>
                                <td className="px-2 py-1.5 text-right text-muted">{fmtPct(a.ann_vol, 1)}</td>
                                <td className="px-2 py-1.5 text-right text-down">{fmtPct(a.max_drawdown, 1)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  )
}
