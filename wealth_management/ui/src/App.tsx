import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  BarChart3,
  Briefcase,
  Compass,
  CopyPlus,
  ExternalLink,
  FlaskConical,
  KeyRound,
  Landmark,
  Layers,
  LineChart,
  Menu,
  Save,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react'
import {
  activateStrategy,
  deleteStrategy,
  fetchCatalog,
  fetchExpectedReturns,
  fetchHealth,
  fetchMuAccuracyAudit,
  fetchOptimize,
  fetchRiskModel,
  fetchStrategies,
  fetchUniverseOverview,
  fmtPct,
  runBacktest,
  saveStrategy,
} from './api'
import { BacktestView } from './components/BacktestView'
import { ExecutionView } from './components/ExecutionView'
import { ExpectedReturnsView } from './components/ExpectedReturnsView'
import { OptimizerView } from './components/OptimizerView'
import { PlaygroundView } from './components/PlaygroundView'
import { RiskModelView } from './components/RiskModelView'
import { TaxPlanningView } from './components/TaxPlanningView'
import { UniverseView } from './components/UniverseView'
import type {
  BacktestResponse,
  CatalogResponse,
  ExpectedReturnsResponse,
  MuAccuracyAuditResponse,
  OptimizeResponse,
  RiskModelResponse,
  SourceWeights,
  StrategyConfig,
  StrategyItem,
  UniverseOverviewResponse,
  ValuationMetric,
} from './types'

type SuiteId = 'wealth' | 'retirement' | 'tax'
type RetirementSubView = 'planner' | 'passport' | 'atlas'
type TabId = 'universe' | 'risk' | 'mu' | 'solver' | 'backtest' | 'execution' | 'playground'

const DEFAULT_TICKERS = [
  'QQQ', 'QLD', 'GLD', 'XLG',
  'SCHD', 'EPD', 'MO', 'MPLX', 'MAIN', 'ARCC', 'CSWC', 'QQQI',
  'SGOV', 'TLT',
]

const NAV_ITEMS: { id: TabId; num: string; label: string; shortLabel: string; sub: string; icon: React.FC<any> }[] = [
  { id: 'universe', num: '1', label: '标的池 & 历史协方差', shortLabel: '标的池', sub: '过滤 · 手动 ≤20 标的', icon: Layers },
  { id: 'risk', num: '2', label: '波动率与协方差去噪', shortLabel: '风险去噪', sub: 'GARCH · Ledoit-Wolf · RMT', icon: Activity },
  { id: 'mu', num: '3', label: '预期收益 μ 引擎', shortLabel: 'μ 引擎', sub: '反推 · 估值 · 3.1准度审计', icon: BarChart3 },
  { id: 'solver', num: '4', label: '凯利 / 无杠杆求解器', shortLabel: '求解器', sub: '有效前沿 · 权重与风险贡献', icon: Compass },
  { id: 'backtest', num: '5', label: '同策略历史回测', shortLabel: '历史回测', sub: '1→5 严格同源 · 无穿越', icon: LineChart },
  { id: 'execution', num: '6', label: '一键实盘执行', shortLabel: '实盘执行', sub: 'IBKR · Alpaca · 模拟盘', icon: Send },
]

export default function App() {
  const [suite, setSuite] = useState<SuiteId>(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search).get('suite')
      if (p === 'retirement') return 'retirement'
      if (p === 'tax') return 'tax'
    }
    return 'wealth'
  })
  const [retirementSubView, setRetirementSubView] = useState<RetirementSubView>(() => {
    if (typeof window !== 'undefined') {
      const v = new URLSearchParams(window.location.search).get('view')
      if (v === 'passport') return 'passport'
      if (v === 'atlas') return 'atlas'
    }
    return 'planner'
  })
  const [retirementMounted, setRetirementMounted] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      const v = sp.get('view')
      return sp.get('suite') === 'retirement' && v !== 'passport' && v !== 'atlas'
    }
    return false
  })
  const [passportMounted, setPassportMounted] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      return sp.get('suite') === 'retirement' && sp.get('view') === 'passport'
    }
    return false
  })
  const [atlasMounted, setAtlasMounted] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search)
      return sp.get('suite') === 'retirement' && sp.get('view') === 'atlas'
    }
    return false
  })
  const [taxMounted, setTaxMounted] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return new URLSearchParams(window.location.search).get('suite') === 'tax'
    }
    return false
  })
  const [incomingTaxSync, setIncomingTaxSync] = useState<{ payload: any; nonce: number } | null>(null)

  const switchSuite = useCallback((next: SuiteId, nextRetView?: RetirementSubView) => {
    setSuite(next)
    const effectiveView = nextRetView ?? retirementSubView
    if (next === 'retirement') {
      if (nextRetView) setRetirementSubView(nextRetView)
      if (effectiveView === 'passport') setPassportMounted(true)
      else if (effectiveView === 'atlas') setAtlasMounted(true)
      else setRetirementMounted(true)
    }
    if (next === 'tax') setTaxMounted(true)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      if (next === 'retirement') {
        url.searchParams.set('suite', 'retirement')
        if (effectiveView === 'passport' || effectiveView === 'atlas') url.searchParams.set('view', effectiveView)
        else url.searchParams.delete('view')
      } else if (next === 'tax') {
        url.searchParams.set('suite', 'tax')
        url.searchParams.delete('view')
      } else {
        url.searchParams.delete('suite')
        url.searchParams.delete('view')
      }
      window.history.replaceState({}, '', url.toString())
    }
  }, [retirementSubView])

  // One-click handoff from embedded 「退休永续」 directly into 「税收规划」
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'ARK_GOTO_TAX_WITH_PORTFOLIO' && ev.data?.payload) {
        try {
          window.localStorage.setItem('ark_retirement_portfolio_v1', JSON.stringify(ev.data.payload))
        } catch {}
        setIncomingTaxSync({ payload: ev.data.payload, nonce: Date.now() })
        setTaxMounted(true)
        setSuite('tax')
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href)
          url.searchParams.set('suite', 'tax')
          url.searchParams.delete('view')
          window.history.replaceState({}, '', url.toString())
        }
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [])

  const [activeTab, setActiveTab] = useState<TabId>('universe')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null)
  const [rfRate, setRfRate] = useState<number>(0.045)
  const [globalError, setGlobalError] = useState<string | null>(null)
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const [showKeyModal, setShowKeyModal] = useState(false)

  // Strategy Manager State (Single Active Strategy drives Tabs 1 -> 5!)
  const [strategies, setStrategies] = useState<StrategyItem[]>([])
  const [activeStrategyId, setActiveStrategyId] = useState<string>('strat_unified_core')
  const [showSaveAsModal, setShowSaveAsModal] = useState(false)
  const [newStratName, setNewStratName] = useState('')
  const [newStratDesc, setNewStratDesc] = useState('')

  // Unified Single-Strategy Config (Tabs 1 -> 5)
  const [tickers, setTickers] = useState<string[]>(DEFAULT_TICKERS)
  const [lookbackYears, setLookbackYears] = useState<number>(5)

  // Risk Model State (Module 2)
  const [volModel, setVolModel] = useState<string>('blend_conservative')
  const [covModel, setCovModel] = useState<string>('weighted_blend_lw')
  const [wShort, setWShort] = useState<number>(0.35)
  const [wLong, setWLong] = useState<number>(0.55)
  const [wCrisis, setWCrisis] = useState<number>(0.10)

  // Expected Return State (Module 3 - default 100% causal 4.1 so Tabs 1->5 are 100% aligned)
  const [sourceWeights, setSourceWeights] = useState<SourceWeights>({
    ols_trend: 0.0,
    reverse_implied: 1.0,
    fcf_valuation: 0.0,
    analyst_consensus: 0.0,
    llm_news: 0.0,
    subjective: 0.0,
  })
  const [aggregationMode, setAggregationMode] = useState<'weighted_avg' | 'black_litterman'>('weighted_avg')
  const [priorMode, setPriorMode] = useState<'risk_parity' | 'market_cap'>('risk_parity')
  const [deductSbc, setDeductSbc] = useState<boolean>(true)
  const [valuationMetric, setValuationMetric] = useState<ValuationMetric>('blend')
  const [useLive42Snapshot, setUseLive42Snapshot] = useState<boolean>(false)
  const [subjectiveTargets, setSubjectiveTargets] = useState<Record<string, string>>({})
  const [muSubTab, setMuSubTab] = useState<'engine' | 'audit'>('engine')
  const [muAuditYears, setMuAuditYears] = useState<number>(10)
  const [muExcludeLeveraged, setMuExcludeLeveraged] = useState<boolean>(true)

  // Optional custom API keys (stored only in browser session memory)
  const [geminiKey, setGeminiKey] = useState<string>('')
  const [openaiKey, setOpenaiKey] = useState<string>('')
  const [finnhubKey, setFinnhubKey] = useState<string>('')

  // Optimizer & Constraint Guardrails State (Module 4)
  const [solverMode, setSolverMode] = useState<string>('unlevered')
  const [unleveredGamma, setUnleveredGamma] = useState<number>(2.0)
  const [maxWeight, setMaxWeight] = useState<number>(0.35)
  const [maxSingleStockWeight, setMaxSingleStockWeight] = useState<number>(0.15)
  const [maxSectorWeight, setMaxSectorWeight] = useState<number>(0.45)
  const [minAssets, setMinAssets] = useState<number>(5)
  const [minSectors, setMinSectors] = useState<number>(4)
  const [minActiveWeight, setMinActiveWeight] = useState<number>(0.02)
  const [allowCash, setAllowCash] = useState<boolean>(false)
  const [allowShort, setAllowShort] = useState<boolean>(false)
  const [maxLeverage, setMaxLeverage] = useState<number>(2.0)

  // Backtest Execution Parameters (Module 5 - strictly inherits Modules 1->4)
  const [btYears, setBtYears] = useState<number>(10)
  const [rebalanceFreq, setRebalanceFreq] = useState<string>('Q')
  const [costBps, setCostBps] = useState<number>(5)
  const [bandThreshold, setBandThreshold] = useState<number>(0.04)
  const [enableCrashGuard, setEnableCrashGuard] = useState<boolean>(false)
  const [crashGuardVolCap, setCrashGuardVolCap] = useState<number>(0.20)

  // Loaded Data States
  const [overview, setOverview] = useState<UniverseOverviewResponse | null>(null)
  const [riskData, setRiskData] = useState<RiskModelResponse | null>(null)
  const [erData, setErData] = useState<ExpectedReturnsResponse | null>(null)
  const [muAuditData, setMuAuditData] = useState<MuAccuracyAuditResponse | null>(null)
  const [optData, setOptData] = useState<OptimizeResponse | null>(null)
  const [btData, setBtData] = useState<BacktestResponse | null>(null)

  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({})
  const setLoading = (k: string, v: boolean) => setLoadingMap((m) => ({ ...m, [k]: v }))

  const flashToast = (msg: string) => {
    setToastMsg(msg)
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 2600)
  }

  const currentConfig: StrategyConfig = useMemo(
    () => ({
      tickers,
      lookback_years: lookbackYears,
      vol_model: volModel,
      cov_model: covModel,
      w_short: wShort,
      w_long: wLong,
      w_crisis: wCrisis,
      source_weights: sourceWeights,
      aggregation_mode: aggregationMode,
      prior_mode: priorMode,
      deduct_sbc: deductSbc,
      valuation_metric: valuationMetric,
      use_live_42_snapshot: useLive42Snapshot,
      subjective_targets: subjectiveTargets,
      solver_mode: solverMode,
      unlevered_gamma: unleveredGamma,
      max_weight: maxWeight,
      max_single_stock_weight: maxSingleStockWeight,
      max_sector_weight: maxSectorWeight,
      min_assets: minAssets,
      min_sectors: minSectors,
      min_active_weight: minActiveWeight,
      allow_cash: allowCash,
      allow_short: allowShort,
      max_leverage: maxLeverage,
      bt_years: btYears,
      rebalance_freq: rebalanceFreq,
      cost_bps: costBps,
      band_threshold: bandThreshold,
      enable_crash_guard: enableCrashGuard,
      crash_guard_vol_cap: crashGuardVolCap,
    }),
    [
      tickers,
      lookbackYears,
      volModel,
      covModel,
      wShort,
      wLong,
      wCrisis,
      sourceWeights,
      aggregationMode,
      priorMode,
      deductSbc,
      valuationMetric,
      useLive42Snapshot,
      subjectiveTargets,
      solverMode,
      unleveredGamma,
      maxWeight,
      maxSingleStockWeight,
      maxSectorWeight,
      minAssets,
      minSectors,
      minActiveWeight,
      allowCash,
      allowShort,
      maxLeverage,
      btYears,
      rebalanceFreq,
      costBps,
      bandThreshold,
      enableCrashGuard,
      crashGuardVolCap,
    ]
  )

  const activeStrategy = useMemo(
    () => strategies.find((s) => s.id === activeStrategyId) ?? strategies[0] ?? null,
    [strategies, activeStrategyId]
  )

  const isDirty = useMemo(() => {
    if (!activeStrategy) return false
    const a = {
      ...activeStrategy.config,
      valuation_metric: activeStrategy.config.valuation_metric ?? 'blend',
      risk_aversion: undefined,
    }
    const b = { ...currentConfig, risk_aversion: undefined }
    return JSON.stringify(a) !== JSON.stringify(b)
  }, [activeStrategy, currentConfig])

  const applyStrategyConfig = useCallback((cfg: StrategyConfig) => {
    setTickers(cfg.tickers?.length ? cfg.tickers : DEFAULT_TICKERS)
    setLookbackYears(cfg.lookback_years ?? 5)
    setVolModel(cfg.vol_model ?? 'blend_conservative')
    setCovModel(cfg.cov_model ?? 'weighted_blend_lw')
    setWShort(cfg.w_short ?? 0.35)
    setWLong(cfg.w_long ?? 0.55)
    setWCrisis(cfg.w_crisis ?? 0.10)
    setSourceWeights({
      ols_trend: cfg.source_weights?.ols_trend ?? 0.0,
      reverse_implied: cfg.source_weights?.reverse_implied ?? 1.0,
      fcf_valuation: cfg.source_weights?.fcf_valuation ?? 0.0,
      analyst_consensus: cfg.source_weights?.analyst_consensus ?? 0.0,
      llm_news: cfg.source_weights?.llm_news ?? 0.0,
      subjective: cfg.source_weights?.subjective ?? 0.0,
    })
    setAggregationMode(cfg.aggregation_mode ?? 'weighted_avg')
    setPriorMode(cfg.prior_mode ?? 'risk_parity')
    setDeductSbc(cfg.deduct_sbc ?? true)
    setValuationMetric(cfg.valuation_metric ?? 'blend')
    setUseLive42Snapshot(cfg.use_live_42_snapshot ?? false)
    setSubjectiveTargets(cfg.subjective_targets ?? {})
    setSolverMode(cfg.solver_mode ?? 'unlevered')
    setUnleveredGamma(cfg.unlevered_gamma ?? 2.0)
    setMaxWeight(cfg.max_weight ?? 0.35)
    setMaxSingleStockWeight(cfg.max_single_stock_weight ?? 0.15)
    setMaxSectorWeight(cfg.max_sector_weight ?? 0.45)
    setMinAssets(cfg.min_assets ?? 5)
    setMinSectors(cfg.min_sectors ?? 4)
    setMinActiveWeight(cfg.min_active_weight ?? 0.02)
    setAllowCash(cfg.allow_cash ?? false)
    setAllowShort(cfg.allow_short ?? false)
    setMaxLeverage(cfg.max_leverage ?? 2.0)
    setBtYears(cfg.bt_years ?? 10)
    setRebalanceFreq(cfg.rebalance_freq ?? 'Q')
    setCostBps(cfg.cost_bps ?? 5)
    setBandThreshold(cfg.band_threshold ?? 0.04)
    setEnableCrashGuard(cfg.enable_crash_guard ?? false)
    setCrashGuardVolCap(cfg.crash_guard_vol_cap ?? 0.20)
    // Clear cached views so switched strategy re-runs cleanly
    setRiskData(null)
    setErData(null)
    setMuAuditData(null)
    setOptData(null)
    setBtData(null)
  }, [])

  const parsedSubjective = useCallback(() => {
    const out: Record<string, number | null> = {}
    for (const [k, raw] of Object.entries(subjectiveTargets)) {
      const n = parseFloat(raw)
      out[k] = Number.isFinite(n) && n > 0 ? n : null
    }
    return out
  }, [subjectiveTargets])

  // Initial bootstrap: catalog, health, and saved Strategy Store
  useEffect(() => {
    fetchCatalog().then(setCatalog).catch((e) => setGlobalError(e.message))
    fetchHealth()
      .then((h) => setRfRate(h.risk_free_rate))
      .catch(() => {})
    fetchStrategies()
      .then((store) => {
        setStrategies(store.strategies)
        const target = store.strategies.find((s) => s.id === store.active_id) ?? store.strategies[0]
        if (target) {
          setActiveStrategyId(target.id)
          applyStrategyConfig(target.config)
        }
      })
      .catch(() => {})
  }, [applyStrategyConfig])

  const handleSwitchStrategy = async (id: string) => {
    const found = strategies.find((s) => s.id === id)
    if (!found) return
    setActiveStrategyId(id)
    applyStrategyConfig(found.config)
    try {
      await activateStrategy(id)
      flashToast(`已切换至策略：${found.name}`)
    } catch (e: any) {
      setGlobalError(e.message)
    }
  }

  const handleSaveCurrentStrategy = async () => {
    if (!activeStrategy) return
    try {
      const res = await saveStrategy({
        id: activeStrategy.id,
        name: activeStrategy.name,
        description: activeStrategy.description,
        config: currentConfig,
      })
      setStrategies(res.store.strategies)
      flashToast(`已保存策略修改：${res.strategy.name}`)
    } catch (e: any) {
      setGlobalError(e.message)
    }
  }

  const handleSaveAsNewStrategy = async () => {
    const clean = newStratName.trim()
    if (!clean) return
    try {
      const res = await saveStrategy({
        name: clean,
        description: newStratDesc.trim() || '自定义 1→5 统一策略',
        config: currentConfig,
      })
      setStrategies(res.store.strategies)
      setActiveStrategyId(res.strategy.id)
      setShowSaveAsModal(false)
      setNewStratName('')
      setNewStratDesc('')
      flashToast(`已新建策略：${res.strategy.name}`)
    } catch (e: any) {
      setGlobalError(e.message)
    }
  }

  const handleDeleteCurrentStrategy = async () => {
    if (!activeStrategy || strategies.length <= 1) return
    try {
      const store = await deleteStrategy(activeStrategy.id)
      setStrategies(store.strategies)
      const next = store.strategies.find((s) => s.id === store.active_id) ?? store.strategies[0]
      if (next) {
        setActiveStrategyId(next.id)
        applyStrategyConfig(next.config)
      }
      flashToast('已删除策略')
    } catch (e: any) {
      setGlobalError(e.message)
    }
  }

  const loadOverview = useCallback(async () => {
    setLoading('universe', true)
    setGlobalError(null)
    try {
      const res = await fetchUniverseOverview(tickers, lookbackYears)
      setOverview(res)
      setRfRate(res.risk_free_rate)
    } catch (e: any) {
      setGlobalError(e.message)
    } finally {
      setLoading('universe', false)
    }
  }, [tickers, lookbackYears])

  const loadRisk = useCallback(async () => {
    setLoading('risk', true)
    setGlobalError(null)
    try {
      const res = await fetchRiskModel({
        tickers,
        lookback_years: lookbackYears,
        vol_model: volModel,
        cov_model: covModel,
        w_short: wShort,
        w_long: wLong,
        w_crisis: wCrisis,
      })
      setRiskData(res)
    } catch (e: any) {
      setGlobalError(e.message)
    } finally {
      setLoading('risk', false)
    }
  }, [tickers, lookbackYears, volModel, covModel, wShort, wLong, wCrisis])

  const loadExpectedReturns = useCallback(
    async (runLlm = false, forceRefreshLlm = false) => {
      setLoading(runLlm ? 'llm' : 'mu', true)
      setGlobalError(null)
      try {
        const res = await fetchExpectedReturns({
          tickers,
          lookback_years: lookbackYears,
          vol_model: volModel,
          cov_model: covModel,
          w_short: wShort,
          w_long: wLong,
          w_crisis: wCrisis,
          source_weights: sourceWeights,
          aggregation_mode: aggregationMode,
          prior_mode: priorMode,
          deduct_sbc: deductSbc,
          valuation_metric: valuationMetric,
          use_live_42_snapshot: useLive42Snapshot,
          subjective_targets: parsedSubjective(),
          run_llm: runLlm,
          force_refresh_llm: forceRefreshLlm,
          gemini_api_key: geminiKey || null,
          openai_api_key: openaiKey || null,
          finnhub_api_key: finnhubKey || null,
        })
        setErData(res)
      } catch (e: any) {
        setGlobalError(e.message)
      } finally {
        setLoading(runLlm ? 'llm' : 'mu', false)
      }
    },
    [
      tickers,
      lookbackYears,
      volModel,
      covModel,
      wShort,
      wLong,
      wCrisis,
      sourceWeights,
      aggregationMode,
      priorMode,
      deductSbc,
      valuationMetric,
      useLive42Snapshot,
      parsedSubjective,
      geminiKey,
      openaiKey,
      finnhubKey,
    ]
  )

  const loadMuAudit = useCallback(async () => {
    setLoading('mu_audit', true)
    setGlobalError(null)
    try {
      const res = await fetchMuAccuracyAudit({
        tickers,
        audit_years: muAuditYears,
        lookback_years: lookbackYears,
        vol_model: volModel,
        cov_model: covModel,
        w_short: wShort,
        w_long: wLong,
        w_crisis: wCrisis,
        source_weights: sourceWeights,
        prior_mode: priorMode,
        deduct_sbc: deductSbc,
        valuation_metric: valuationMetric,
        exclude_leveraged: muExcludeLeveraged,
      })
      setMuAuditData(res)
    } catch (e: any) {
      setGlobalError(e.message)
    } finally {
      setLoading('mu_audit', false)
    }
  }, [
    tickers,
    muAuditYears,
    lookbackYears,
    volModel,
    covModel,
    wShort,
    wLong,
    wCrisis,
    sourceWeights,
    priorMode,
    deductSbc,
    valuationMetric,
    muExcludeLeveraged,
  ])

  const loadOptimize = useCallback(async () => {
    setLoading('solver', true)
    setGlobalError(null)
    try {
      const muOverride =
        erData && erData.tickers.length === tickers.length && erData.tickers.every((t) => tickers.includes(t))
          ? Object.fromEntries(erData.rows.map((r) => [r.ticker, r.mu_combined]))
          : null

      const res = await fetchOptimize({
        tickers,
        lookback_years: lookbackYears,
        vol_model: volModel,
        cov_model: covModel,
        w_short: wShort,
        w_long: wLong,
        w_crisis: wCrisis,
        source_weights: sourceWeights,
        aggregation_mode: aggregationMode,
        prior_mode: priorMode,
        deduct_sbc: deductSbc,
        valuation_metric: valuationMetric,
        use_live_42_snapshot: useLive42Snapshot,
        subjective_targets: parsedSubjective(),
        solver_mode: solverMode,
        unlevered_gamma: unleveredGamma,
        max_weight: maxWeight,
        max_single_stock_weight: maxSingleStockWeight < 0.999 ? maxSingleStockWeight : null,
        max_sector_weight: maxSectorWeight < 0.999 ? maxSectorWeight : null,
        min_assets: minAssets,
        min_sectors: minSectors,
        min_active_weight: minActiveWeight,
        allow_cash: allowCash,
        allow_short: allowShort,
        max_leverage: maxLeverage,
        mu_override: muOverride,
      })
      setOptData(res)
    } catch (e: any) {
      setGlobalError(e.message)
    } finally {
      setLoading('solver', false)
    }
  }, [
    tickers,
    lookbackYears,
    volModel,
    covModel,
    wShort,
    wLong,
    wCrisis,
    sourceWeights,
    aggregationMode,
    priorMode,
    deductSbc,
    valuationMetric,
    useLive42Snapshot,
    parsedSubjective,
    solverMode,
    unleveredGamma,
    maxWeight,
    maxSingleStockWeight,
    maxSectorWeight,
    minAssets,
    minSectors,
    minActiveWeight,
    allowCash,
    allowShort,
    maxLeverage,
    erData,
  ])

  const loadBacktest = useCallback(async () => {
    setLoading('backtest', true)
    setGlobalError(null)
    try {
      const res = await runBacktest({
        tickers,
        years: btYears,
        lookback_years: lookbackYears,
        estimation_window: Math.min(Math.max(lookbackYears, 1), 5) * 252,
        rebalance_freq: rebalanceFreq,
        vol_model: volModel,
        cov_model: covModel,
        w_short: wShort,
        w_long: wLong,
        w_crisis: wCrisis,
        source_weights: sourceWeights,
        prior_mode: priorMode,
        deduct_sbc: deductSbc,
        valuation_metric: valuationMetric,
        use_live_42_snapshot: useLive42Snapshot,
        solver_mode: solverMode,
        unlevered_gamma: unleveredGamma,
        max_weight: maxWeight,
        max_single_stock_weight: maxSingleStockWeight < 0.999 ? maxSingleStockWeight : null,
        max_sector_weight: maxSectorWeight < 0.999 ? maxSectorWeight : null,
        min_assets: minAssets,
        min_sectors: minSectors,
        min_active_weight: minActiveWeight,
        allow_cash: allowCash,
        allow_short: allowShort,
        max_leverage: maxLeverage,
        cost_bps: costBps,
        band_threshold: bandThreshold,
        enable_crash_guard: enableCrashGuard,
        crash_guard_vol_cap: crashGuardVolCap,
      })
      setBtData(res)
    } catch (e: any) {
      setGlobalError(e.message)
    } finally {
      setLoading('backtest', false)
    }
  }, [
    tickers,
    btYears,
    lookbackYears,
    rebalanceFreq,
    volModel,
    covModel,
    wShort,
    wLong,
    wCrisis,
    sourceWeights,
    priorMode,
    deductSbc,
    valuationMetric,
    useLive42Snapshot,
    solverMode,
    unleveredGamma,
    maxWeight,
    maxSingleStockWeight,
    maxSectorWeight,
    minAssets,
    minSectors,
    minActiveWeight,
    allowCash,
    allowShort,
    maxLeverage,
    costBps,
    bandThreshold,
    enableCrashGuard,
    crashGuardVolCap,
  ])

  // Auto-load Overview when tickers or lookback changes
  useEffect(() => {
    loadOverview()
    setRiskData(null)
    setErData(null)
    setMuAuditData(null)
    setOptData(null)
    setBtData(null)
  }, [tickers, lookbackYears])

  // Invalidate downstream Step 4 & Step 5 whenever Step 2 or Step 3 parameters change
  useEffect(() => {
    setErData(null)
    setMuAuditData(null)
    setOptData(null)
    setBtData(null)
  }, [volModel, covModel, wShort, wLong, wCrisis, sourceWeights, aggregationMode, priorMode, deductSbc, valuationMetric, useLive42Snapshot])

  // Auto-refresh Tab 3 immediately when user switches discrete C valuation metric (P/FCF <-> P/E <-> Blend)
  const prevValMetricRef = useRef<ValuationMetric>(valuationMetric)
  useEffect(() => {
    if (prevValMetricRef.current === valuationMetric) return
    prevValMetricRef.current = valuationMetric
    if (activeTab === 'mu') {
      if (muSubTab === 'engine' && !loadingMap.mu) loadExpectedReturns(false, false)
      if (muSubTab === 'audit' && !loadingMap.mu_audit) loadMuAudit()
    }
  }, [valuationMetric, activeTab, muSubTab])

  // Lazy-load each module on first visit to that tab (also ensure optData loads alongside backtest for side-by-side verification)
  useEffect(() => {
    if (activeTab === 'risk' && !riskData && !loadingMap.risk) loadRisk()
    if (activeTab === 'mu') {
      if (muSubTab === 'engine' && !erData && !loadingMap.mu) loadExpectedReturns(false, false)
      if (muSubTab === 'audit' && !muAuditData && !loadingMap.mu_audit) loadMuAudit()
    }
    if (activeTab === 'solver' && !optData && !loadingMap.solver) loadOptimize()
    if (activeTab === 'backtest') {
      if (!btData && !loadingMap.backtest) loadBacktest()
      if (!optData && !loadingMap.solver) loadOptimize()
    }
    if (activeTab === 'execution' && !optData && !loadingMap.solver) loadOptimize()
  }, [activeTab, muSubTab])

  // Re-run 3.1 audit automatically if audit years / leveraged toggle changes while viewing 3.1
  useEffect(() => {
    if (activeTab === 'mu' && muSubTab === 'audit' && !loadingMap.mu_audit) {
      loadMuAudit()
    } else {
      setMuAuditData(null)
    }
  }, [muAuditYears, muExcludeLeveraged])

  // Keep Tab 4 and Tab 5 synchronized when solver/cash/constraints change
  useEffect(() => {
    if (activeTab === 'backtest') {
      if (btData && !loadingMap.backtest) loadBacktest()
      if (optData && !loadingMap.solver) loadOptimize()
    } else if (activeTab === 'solver') {
      if (optData) loadOptimize()
      setBtData(null)
    } else {
      setOptData(null)
      setBtData(null)
    }
  }, [
    solverMode,
    unleveredGamma,
    maxWeight,
    maxSingleStockWeight,
    maxSectorWeight,
    minAssets,
    minSectors,
    minActiveWeight,
    allowCash,
    allowShort,
    maxLeverage,
  ])

  const wealthSolverWeights = useMemo(() => {
    if (!optData?.allocations?.length) return null
    const map: Record<string, number> = {}
    for (const a of optData.allocations) {
      if (a.weight > 0.002) map[a.ticker] = a.weight
    }
    return Object.keys(map).length > 0 ? map : null
  }, [optData])

  const selectWealthTab = (tab: TabId) => {
    setActiveTab(tab)
    setMobileNavOpen(false)
  }

  const sidebarContent = (
    <>
      <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-bold tracking-tight text-ink">财富增厚 · Wealth Growth</div>
          <div className="text-xs text-muted mt-0.5">积累期 · 多源投研与组合管理</div>
        </div>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden p-1.5 rounded-md text-slate-500 hover:bg-slate-100 hover:text-ink"
          aria-label="关闭导航抽屉"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Strategy Manager Card (1->5 Single Unified Strategy Switcher) */}
      <div className="p-3 border-b border-slate-200 bg-canvas/60 space-y-2 text-xs">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <Briefcase className="w-3.5 h-3.5 text-brand" />
            策略管理 (1→5同源)
          </span>
          {isDirty && (
            <span className="text-[10px] font-medium text-kelly">● 未保存</span>
          )}
        </div>
        <select
          value={activeStrategyId}
          onChange={(e) => handleSwitchStrategy(e.target.value)}
          className="w-full rounded border border-slate-300 bg-surface px-2 py-1.5 text-xs font-medium text-ink truncate"
        >
          {strategies.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={handleSaveCurrentStrategy}
            disabled={!activeStrategy || !isDirty}
            className="inline-flex items-center justify-center gap-1 px-1.5 py-1.5 rounded border border-slate-200 bg-surface text-[11px] text-ink hover:border-brand hover:text-brand disabled:opacity-40"
            title="保存当前 1→5 修改到该策略"
          >
            <Save className="w-3 h-3" />
            保存
          </button>
          <button
            type="button"
            onClick={() => {
              setNewStratName(activeStrategy ? `${activeStrategy.name} (副本)` : '新策略')
              setNewStratDesc('')
              setShowSaveAsModal(true)
              setMobileNavOpen(false)
            }}
            className="inline-flex items-center justify-center gap-1 px-1.5 py-1.5 rounded border border-slate-200 bg-surface text-[11px] text-ink hover:border-brand hover:text-brand"
            title="将当前 1→5 参数另存为新策略"
          >
            <CopyPlus className="w-3 h-3" />
            另存
          </button>
          <button
            type="button"
            onClick={handleDeleteCurrentStrategy}
            disabled={strategies.length <= 1}
            className="inline-flex items-center justify-center gap-1 px-1.5 py-1.5 rounded border border-slate-200 bg-surface text-[11px] text-muted hover:border-down hover:text-down disabled:opacity-35"
            title="删除当前策略"
          >
            <Trash2 className="w-3 h-3" />
            删除
          </button>
        </div>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon
          const active = activeTab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectWealthTab(item.id)}
              className={`w-full text-left px-3 py-2.5 rounded-md transition flex items-start gap-2.5 ${
                active
                  ? 'bg-blue-50 text-brand border border-blue-200/80'
                  : 'text-slate-700 hover:bg-subtle border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-brand' : 'text-slate-400'}`} />
              <div className="min-w-0">
                <div className="text-xs font-semibold truncate">
                  {item.num}. {item.label}
                </div>
                <div className="text-[11px] text-muted truncate mt-0.5">{item.sub}</div>
              </div>
            </button>
          )
        })}

        <div className="pt-3 mt-3 border-t border-slate-200/90">
          <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted">
            独立研究沙盒
          </div>
          <button
            type="button"
            onClick={() => selectWealthTab('playground')}
            className={`w-full text-left px-3 py-2.5 rounded-md transition flex items-start gap-2.5 ${
              activeTab === 'playground'
                ? 'bg-violet-50 text-violet-700 border border-violet-200/90'
                : 'text-slate-700 hover:bg-violet-50/40 border border-transparent'
            }`}
          >
            <FlaskConical
              className={`w-4 h-4 mt-0.5 shrink-0 ${
                activeTab === 'playground' ? 'text-violet-700' : 'text-violet-400'
              }`}
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">Playground 单标的研究</div>
              <div className="text-[11px] text-muted truncate mt-0.5">
                PE/PFCF 分位 · 趋势通道 · 沙盒
              </div>
            </div>
          </button>
        </div>
      </nav>

      <div className="p-3 border-t border-slate-200 space-y-2 text-xs">
        <div className="px-2.5 py-2 rounded bg-canvas border border-slate-200/80 space-y-1">
          <div className="flex justify-between text-[11px]">
            <span className="text-muted">当前标的池</span>
            <span className="num font-semibold text-ink">{tickers.length} / 20</span>
          </div>
          <div className="flex justify-between text-[11px]">
            <span className="text-muted">FRED 无风险利率</span>
            <span className="num font-semibold text-up">{fmtPct(rfRate)}</span>
          </div>
          <div className="flex justify-between text-[11px]">
            <span className="text-muted">仓位约束</span>
            <span className="font-medium text-brand">
              {solverMode === 'unlevered' ? (allowCash ? '允许现金' : '强制满仓') : solverMode}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowKeyModal(true)
            setMobileNavOpen(false)
          }}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-surface text-muted hover:text-ink hover:bg-subtle transition"
        >
          <KeyRound className="w-3.5 h-3.5" />
          数据源 & LLM 凭证设置
        </button>
      </div>
    </>
  )

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      {/* Unified Full-Lifecycle Top Suite Navigation Bar: 复利方舟 (财富增厚 × 退休永续 × 税收规划) */}
      <div className="shrink-0 sticky top-0 z-30 bg-slate-900 text-white border-b border-slate-800 px-3 sm:px-5 py-2 md:py-0 md:h-12 flex flex-wrap md:flex-nowrap items-center justify-between gap-2 md:gap-3 shadow-sm">
        <div className="order-1 flex items-center gap-2 min-w-0">
          {suite === 'wealth' && (
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-md bg-slate-800 border border-slate-700 text-slate-200 hover:text-white shrink-0"
              aria-label="打开策略与模块菜单"
            >
              <Menu className="w-4 h-4" />
            </button>
          )}
          <div className="w-7 h-7 rounded-md bg-gradient-to-br from-teal-500 to-blue-600 flex items-center justify-center shadow-sm shrink-0">
            <Layers className="w-4 h-4 text-white" />
          </div>
          <div className="leading-tight truncate">
            <span className="text-sm font-bold tracking-tight text-white">复利方舟</span>
            <span className="hidden lg:inline text-[11px] text-slate-400 ml-2">
              Compounding Ark · 全周期个人量化财富平台
            </span>
          </div>
        </div>

        <div className="order-3 md:order-2 w-full md:w-auto grid grid-cols-3 md:flex items-center gap-1 bg-slate-800/90 p-1 rounded-lg border border-slate-700/80">
          <button
            type="button"
            onClick={() => {
              switchSuite('wealth')
              setMobileNavOpen(false)
            }}
            className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 md:px-3 py-1.5 md:py-1 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
              suite === 'wealth'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5 shrink-0" />
            <span>财富增厚</span>
            <span className={`hidden lg:inline text-[10px] font-normal ${suite === 'wealth' ? 'text-blue-100' : 'text-slate-400'}`}>
              积累期
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              switchSuite('retirement')
              setMobileNavOpen(false)
            }}
            className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 md:px-3 py-1.5 md:py-1 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
              suite === 'retirement'
                ? 'bg-teal-600 text-white shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>退休永续</span>
            <span className={`hidden lg:inline text-[10px] font-normal ${suite === 'retirement' ? 'text-teal-100' : 'text-slate-400'}`}>
              提款期
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              switchSuite('tax')
              setMobileNavOpen(false)
            }}
            className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 px-2 md:px-3 py-1.5 md:py-1 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
              suite === 'tax'
                ? 'bg-amber-600 text-white shadow-sm'
                : 'text-slate-300 hover:text-white hover:bg-slate-700/70'
            }`}
          >
            <Landmark className="w-3.5 h-3.5 shrink-0" />
            <span>税收规划</span>
            <span className={`hidden lg:inline text-[10px] font-normal ${suite === 'tax' ? 'text-amber-100' : 'text-slate-400'}`}>
              美国税&医保
            </span>
          </button>
        </div>

        <div className="order-2 md:order-3 hidden xl:flex items-center gap-2 text-[11px] text-slate-400 shrink-0">
          {suite === 'wealth' ? (
            <span>估值引擎 · 协方差去噪 · 凯利求解 · 实盘执行</span>
          ) : suite === 'retirement' ? (
            retirementSubView === 'passport' ? (
              <span>全球 41 城退休护照 · 30 秒生成朋友圈海报</span>
            ) : (
              <span>最小本金双轨寻优 · 分红优先双桶 · 超额纯 CAGR</span>
            )
          ) : (
            <span>美国联邦+10州税 · 401k/Roth分账 · ACA 400% 断崖雷达</span>
          )}
        </div>
      </div>

      {/* Pillar 3: 税收规划 · US Tax & ACA Cliff Planner */}
      {taxMounted && (
        <div className={suite === 'tax' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          <TaxPlanningView
            wealthSolverWeights={wealthSolverWeights}
            wealthStrategyName={activeStrategy?.name}
            incomingRetirementSync={incomingTaxSync}
          />
        </div>
      )}

      {/* Pillar 2: 退休永续 · Retirement Forever (专业双桶测算 + 退休护照全球41城互动版) */}
      {(retirementMounted || passportMounted || suite === 'retirement') && (
        <div className={suite === 'retirement' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
          {/* Sub-mode switcher inside 退休永续 */}
          <div className="bg-surface border-b border-slate-200 px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200/80 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => switchSuite('retirement', 'planner')}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
                  retirementSubView === 'planner'
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-ink hover:bg-white/70'
                }`}
              >
                <span>📊 专业双桶测算</span>
                <span className={`hidden md:inline text-[10px] font-normal ${retirementSubView === 'planner' ? 'text-teal-100' : 'text-slate-400'}`}>
                  27年历史回测 · 最小本金
                </span>
              </button>
              <button
                type="button"
                onClick={() => switchSuite('retirement', 'passport')}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
                  retirementSubView === 'passport'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-ink hover:bg-white/70'
                }`}
              >
                <span>🛂 退休护照</span>
                <span className={`hidden md:inline text-[10px] font-normal ${retirementSubView === 'passport' ? 'text-rose-100' : 'text-slate-400'}`}>
                  全球41城互动 · 分享海报
                </span>
              </button>
              <button
                type="button"
                onClick={() => switchSuite('retirement', 'atlas')}
                className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-all whitespace-nowrap ${
                  retirementSubView === 'atlas'
                    ? 'bg-amber-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-ink hover:bg-white/70'
                }`}
              >
                <span>🗺️ 等退休金额图</span>
                <span className={`hidden md:inline text-[10px] font-normal ${retirementSubView === 'atlas' ? 'text-amber-100' : 'text-slate-400'}`}>
                  输金额看全球生活Style
                </span>
              </button>
            </div>

            <a
              href={
                retirementSubView === 'passport'
                  ? '/mobile/'
                  : retirementSubView === 'atlas'
                    ? '/mobile/atlas'
                    : '/retirement/'
              }
              target="_blank"
              rel="noopener noreferrer"
              className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium text-muted hover:text-ink px-2 py-1 rounded border border-slate-200 bg-canvas hover:bg-subtle transition-colors"
            >
              <span>新窗口全屏打开</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {/* Sub-view 1: Professional Two-Bucket Retirement Planner */}
          {retirementMounted && (
            <div className={retirementSubView === 'planner' ? 'flex-1 flex flex-col min-w-0' : 'hidden'}>
              <iframe
                src="/retirement/?embedded=1"
                title="退休永续 · 专业双桶测算"
                className="w-full flex-1 border-0 bg-[#FAF9F6] min-h-[calc(100dvh-8.8rem)] md:min-h-[calc(100dvh-6.2rem)]"
              />
            </div>
          )}

          {/* Sub-view 2: Retirement Passport (Global 41-City Interactive Experience) */}
          {passportMounted && (
            <div
              className={
                retirementSubView === 'passport'
                  ? 'flex-1 flex flex-col items-center justify-center bg-[#090D16] md:py-5 md:px-4 min-h-[calc(100dvh-8.8rem)] md:min-h-[calc(100dvh-6.2rem)]'
                  : 'hidden'
              }
            >
              <div className="w-full flex-1 md:flex-none md:w-[430px] md:h-[min(860px,calc(100dvh-8.2rem))] md:rounded-[28px] md:border-[6px] md:border-slate-700/80 md:shadow-2xl overflow-hidden bg-[#090D16] flex flex-col">
                <iframe
                  src="/mobile/"
                  title="退休护照 · 全球41城互动"
                  className="w-full flex-1 border-0 bg-[#090D16] min-h-[calc(100dvh-8.8rem)] md:min-h-0"
                />
              </div>
            </div>
          )}

          {/* Sub-view 3: Iso-Capital Retirement Atlas (Input capital -> global lifestyle styles) */}
          {atlasMounted && (
            <div
              className={
                retirementSubView === 'atlas'
                  ? 'flex-1 flex flex-col items-center justify-center bg-[#050B14] md:py-5 md:px-4 min-h-[calc(100dvh-8.8rem)] md:min-h-[calc(100dvh-6.2rem)]'
                  : 'hidden'
              }
            >
              <div className="w-full flex-1 md:flex-none md:w-[440px] md:h-[min(860px,calc(100dvh-8.2rem))] md:rounded-[28px] md:border-[6px] md:border-slate-700/80 md:shadow-2xl overflow-hidden bg-[#08111E] flex flex-col">
                <iframe
                  src="/mobile/atlas"
                  title="等退休金额图 · 全球城市生活Style"
                  className="w-full flex-1 border-0 bg-[#08111E] min-h-[calc(100dvh-8.8rem)] md:min-h-0"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Pillar 1: 财富增厚 · Wealth Growth */}
      <div className={suite === 'wealth' ? 'flex-1 flex min-w-0' : 'hidden'}>
      {/* Desktop Left Navigation Rail */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-surface border-r border-slate-200 flex-col sticky top-12 h-[calc(100vh-3rem)]">
        {sidebarContent}
      </aside>

      {/* Mobile / Tablet Slide-Over Navigation & Strategy Drawer */}
      {mobileNavOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 w-[min(19rem,86vw)] max-w-full bg-surface border-r border-slate-200 flex flex-col h-full shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* Mobile & Tablet Horizontal Module Pill Strip */}
        <div className="lg:hidden bg-surface border-b border-slate-200 px-3 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectWealthTab(item.id)}
                className={`shrink-0 px-2.5 py-1.5 rounded-full text-xs font-semibold transition border whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {item.num}. {item.shortLabel}
              </button>
            )
          })}
          <button
            type="button"
            onClick={() => selectWealthTab('playground')}
            className={`shrink-0 px-2.5 py-1.5 rounded-full text-xs font-semibold transition border whitespace-nowrap ${
              activeTab === 'playground'
                ? 'bg-violet-600 text-white border-violet-600 shadow-sm'
                : 'bg-violet-50/70 text-violet-700 border-violet-200 hover:bg-violet-100/70'
            }`}
          >
            🧪 Playground
          </button>
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-semibold bg-white text-slate-700 border border-slate-300 hover:border-brand whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3 h-3" />
            策略
          </button>
        </div>

        {/* Top Context Header */}
        <header className="lg:sticky lg:top-12 z-10 bg-surface/95 backdrop-blur border-b border-slate-200 px-3 sm:px-6 py-2 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          {activeTab === 'playground' ? (
            <>
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs text-muted min-w-0">
                <span className="px-2 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 font-semibold shrink-0">
                  独立 Playground 沙盒
                </span>
                <span className="line-clamp-2 sm:line-clamp-none">单标的估值百分位 + 趋势波动通道 + 择时实验（完全独立，不修改 1→6 组合策略）</span>
              </div>
              <div className="text-xs text-muted num shrink-0">FRED 无风险利率: {fmtPct(rfRate)}</div>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-xs text-muted overflow-x-auto no-scrollbar max-w-full min-w-0">
                {activeStrategy && (
                  <span className="px-2 py-0.5 rounded bg-blue-50 text-brand border border-blue-200 font-semibold shrink-0">
                    {activeStrategy.name}
                  </span>
                )}
                <span className="num text-slate-700 truncate max-w-[220px] sm:max-w-[440px]">{tickers.join(' · ')}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs text-muted num">
                <span>窗口: {lookbackYears}Y</span>
                <span>风险: {covModel}</span>
                {optData && (
                  <span className="px-2 py-0.5 rounded bg-amber-50 text-kelly border border-amber-200 font-semibold">
                    组合复利 g = {fmtPct(optData.summary.log_growth_g)}
                  </span>
                )}
              </div>
            </>
          )}
        </header>

        <div className="p-3 sm:p-5 lg:p-6 max-w-[1440px] w-full mx-auto space-y-4">
          {toastMsg && (
            <div className="px-4 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-up flex items-center justify-between">
              <span>{toastMsg}</span>
              <button type="button" onClick={() => setToastMsg(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {globalError && (
            <div className="px-4 py-2.5 rounded-lg border border-rose-200 bg-rose-50 text-xs text-down flex items-center justify-between">
              <span>{globalError}</span>
              <button type="button" onClick={() => setGlobalError(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {activeTab === 'universe' && (
            <UniverseView
              catalog={catalog}
              tickers={tickers}
              setTickers={setTickers}
              lookbackYears={lookbackYears}
              setLookbackYears={setLookbackYears}
              overview={overview}
              loading={!!loadingMap.universe}
              onRefresh={loadOverview}
            />
          )}

          {activeTab === 'risk' && (
            <RiskModelView
              volModel={volModel}
              setVolModel={setVolModel}
              covModel={covModel}
              setCovModel={setCovModel}
              wShort={wShort}
              setWShort={setWShort}
              wLong={wLong}
              setWLong={setWLong}
              wCrisis={wCrisis}
              setWCrisis={setWCrisis}
              riskData={riskData}
              loading={!!loadingMap.risk}
              onRun={loadRisk}
            />
          )}

          {activeTab === 'mu' && (
            <ExpectedReturnsView
              erData={erData}
              muSubTab={muSubTab}
              setMuSubTab={setMuSubTab}
              muAuditData={muAuditData}
              muAuditYears={muAuditYears}
              setMuAuditYears={setMuAuditYears}
              muExcludeLeveraged={muExcludeLeveraged}
              setMuExcludeLeveraged={setMuExcludeLeveraged}
              muAuditLoading={!!loadingMap.mu_audit}
              onRunMuAudit={loadMuAudit}
              sourceWeights={sourceWeights}
              setSourceWeights={setSourceWeights}
              aggregationMode={aggregationMode}
              setAggregationMode={setAggregationMode}
              priorMode={priorMode}
              setPriorMode={setPriorMode}
              deductSbc={deductSbc}
              setDeductSbc={setDeductSbc}
              valuationMetric={valuationMetric}
              setValuationMetric={setValuationMetric}
              useLive42Snapshot={useLive42Snapshot}
              setUseLive42Snapshot={setUseLive42Snapshot}
              subjectiveTargets={subjectiveTargets}
              setSubjectiveTargets={setSubjectiveTargets}
              loading={!!loadingMap.mu}
              llmRunning={!!loadingMap.llm}
              onRecalculate={() => loadExpectedReturns(false, false)}
              onRunLLM={(force) => loadExpectedReturns(true, force)}
              onGoOptimize={() => {
                setOptData(null)
                setActiveTab('solver')
              }}
            />
          )}

          {activeTab === 'solver' && (
            <OptimizerView
              solverMode={solverMode}
              setSolverMode={setSolverMode}
              unleveredGamma={unleveredGamma}
              setUnleveredGamma={setUnleveredGamma}
              maxWeight={maxWeight}
              setMaxWeight={setMaxWeight}
              maxSingleStockWeight={maxSingleStockWeight}
              setMaxSingleStockWeight={setMaxSingleStockWeight}
              maxSectorWeight={maxSectorWeight}
              setMaxSectorWeight={setMaxSectorWeight}
              minAssets={minAssets}
              setMinAssets={setMinAssets}
              minSectors={minSectors}
              setMinSectors={setMinSectors}
              minActiveWeight={minActiveWeight}
              setMinActiveWeight={setMinActiveWeight}
              allowCash={allowCash}
              setAllowCash={setAllowCash}
              allowShort={allowShort}
              setAllowShort={setAllowShort}
              maxLeverage={maxLeverage}
              setMaxLeverage={setMaxLeverage}
              optData={optData}
              loading={!!loadingMap.solver}
              onRun={loadOptimize}
            />
          )}

          {activeTab === 'backtest' && (
            <BacktestView
              strategyName={activeStrategy?.name ?? '当前策略'}
              btYears={btYears}
              setBtYears={setBtYears}
              rebalanceFreq={rebalanceFreq}
              setRebalanceFreq={setRebalanceFreq}
              costBps={costBps}
              setCostBps={setCostBps}
              bandThreshold={bandThreshold}
              setBandThreshold={setBandThreshold}
              enableCrashGuard={enableCrashGuard}
              setEnableCrashGuard={setEnableCrashGuard}
              crashGuardVolCap={crashGuardVolCap}
              setCrashGuardVolCap={setCrashGuardVolCap}
              allowCash={allowCash}
              setAllowCash={setAllowCash}
              sourceWeights={sourceWeights}
              priorMode={priorMode}
              useLive42Snapshot={useLive42Snapshot}
              solverMode={solverMode}
              volModel={volModel}
              covModel={covModel}
              lookbackYears={lookbackYears}
              optData={optData}
              constraintSummary={`${solverMode === 'unlevered' ? (allowCash ? '允许留现金' : '强制满仓(0%现金)') + ' · ' : ''}个股≤${maxSingleStockWeight >= 0.999 ? '不限' : Math.round(maxSingleStockWeight * 100) + '%'} · 同行业≤${maxSectorWeight >= 0.999 ? '不限' : Math.round(maxSectorWeight * 100) + '%'} · ≥${minAssets}标的 · ≥${minSectors}行业`}
              btData={btData}
              loading={!!loadingMap.backtest}
              onRun={loadBacktest}
            />
          )}

          {activeTab === 'execution' && (
            <ExecutionView
              optData={optData}
              onEnsureOptimized={() => {
                loadOptimize()
                setActiveTab('solver')
              }}
            />
          )}

          {activeTab === 'playground' && <PlaygroundView universeTickers={tickers} />}
        </div>
      </main>

      {/* Save As New Strategy Modal */}
      {showSaveAsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-surface border border-slate-200 rounded-lg max-w-md w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">另存为新策略</h3>
              <button type="button" onClick={() => setShowSaveAsModal(false)}>
                <X className="w-4 h-4 text-muted" />
              </button>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              将当前第 1→5 页的完整参数（标的池、风险模型、μ 权重、求解器与约束、回测规则）打包保存为独立策略，随时一键切换。
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-muted mb-1">策略名称 *</label>
                <input
                  type="text"
                  value={newStratName}
                  onChange={(e) => setNewStratName(e.target.value)}
                  placeholder="例如：满仓科技红利均衡"
                  className="w-full rounded border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div>
                <label className="block text-muted mb-1">策略说明（可选）</label>
                <input
                  type="text"
                  value={newStratDesc}
                  onChange={(e) => setNewStratDesc(e.target.value)}
                  placeholder="记录核心思路或适用行情"
                  className="w-full rounded border border-slate-300 px-3 py-1.5"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSaveAsModal(false)}
                className="px-3 py-1.5 text-xs rounded border border-slate-200 text-muted hover:text-ink"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleSaveAsNewStrategy}
                disabled={!newStratName.trim()}
                className="px-4 py-1.5 text-xs font-medium rounded bg-brand text-white hover:bg-blue-800 disabled:opacity-40"
              >
                保存策略
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Optional API Key Modal */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4">
          <div className="bg-surface border border-slate-200 rounded-lg max-w-md w-full max-h-[90dvh] overflow-y-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink">外部 API 凭证覆盖（可选）</h3>
              <button type="button" onClick={() => setShowKeyModal(false)}>
                <X className="w-4 h-4 text-muted" />
              </button>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              系统默认已接入本地 <code className="num">.env</code> 中的 Gemini API Key、免费 yfinance、FRED 官方利率与 SEC EDGAR 财报接口。如需临时切换其他 Key，可在此填入（仅保存在当前会话内存）。
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-muted mb-1">Gemini API Key (留空使用本地 .env)</label>
                <input
                  type="password"
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder="AIza..."
                  className="w-full num rounded border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div>
                <label className="block text-muted mb-1">OpenAI API Key (备选 LLM)</label>
                <input
                  type="password"
                  value={openaiKey}
                  onChange={(e) => setOpenaiKey(e.target.value)}
                  placeholder="sk-..."
                  className="w-full num rounded border border-slate-300 px-3 py-1.5"
                />
              </div>
              <div>
                <label className="block text-muted mb-1">Finnhub API Key (可选补充新闻源)</label>
                <input
                  type="password"
                  value={finnhubKey}
                  onChange={(e) => setFinnhubKey(e.target.value)}
                  placeholder="可选"
                  className="w-full num rounded border border-slate-300 px-3 py-1.5"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                className="px-4 py-1.5 text-xs font-medium rounded bg-ink text-white hover:bg-slate-800"
              >
                保存并关闭
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  )
}
