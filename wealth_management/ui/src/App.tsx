import React, { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  BarChart3,
  Compass,
  KeyRound,
  Layers,
  LineChart,
  Send,
  X,
} from 'lucide-react'
import {
  fetchCatalog,
  fetchExpectedReturns,
  fetchHealth,
  fetchOptimize,
  fetchRiskModel,
  fetchUniverseOverview,
  fmtPct,
  runBacktest,
} from './api'
import { BacktestView } from './components/BacktestView'
import { ExecutionView } from './components/ExecutionView'
import { ExpectedReturnsView } from './components/ExpectedReturnsView'
import { OptimizerView } from './components/OptimizerView'
import { RiskModelView } from './components/RiskModelView'
import { UniverseView } from './components/UniverseView'
import type {
  BacktestResponse,
  CatalogResponse,
  ExpectedReturnsResponse,
  OptimizeResponse,
  RiskModelResponse,
  SourceWeights,
  UniverseOverviewResponse,
} from './types'

type TabId = 'universe' | 'risk' | 'mu' | 'solver' | 'backtest' | 'execution'

const DEFAULT_TICKERS = [
  'QQQ', 'QLD', 'GLD', 'XLG',
  'SCHD', 'EPD', 'MO', 'MPLX', 'MAIN', 'ARCC', 'HTGC', 'QQQI',
  'SGOV', 'TLT',
]

const NAV_ITEMS: { id: TabId; num: string; label: string; sub: string; icon: React.FC<any> }[] = [
  { id: 'universe', num: '1', label: '标的池 & 历史协方差', sub: '过滤 · 手动 ≤20 标的', icon: Layers },
  { id: 'risk', num: '2', label: '波动率与协方差去噪', sub: 'GARCH · Ledoit-Wolf · RMT', icon: Activity },
  { id: 'mu', num: '3', label: '五源预期收益 μ', sub: '反推 · FCF · 机构 · LLM · 主观', icon: BarChart3 },
  { id: 'solver', num: '4', label: '凯利 / 无杠杆求解器', sub: '有效前沿 · 权重与风险贡献', icon: Compass },
  { id: 'backtest', num: '5', label: '无穿越历史回测', sub: 'Walk-Forward · 防未来函数', icon: LineChart },
  { id: 'execution', num: '6', label: '一键实盘执行', sub: 'IBKR · Alpaca · 模拟盘', icon: Send },
]

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('universe')
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null)
  const [rfRate, setRfRate] = useState<number>(0.045)
  const [globalError, setGlobalError] = useState<string | null>(null)
  const [showKeyModal, setShowKeyModal] = useState(false)

  // Shared Pipeline State
  const [tickers, setTickers] = useState<string[]>(DEFAULT_TICKERS)
  const [lookbackYears, setLookbackYears] = useState<number>(5)

  // Risk Model State (Module 3)
  const [volModel, setVolModel] = useState<string>('blend_conservative')
  const [covModel, setCovModel] = useState<string>('weighted_blend_lw')
  const [wShort, setWShort] = useState<number>(0.35)
  const [wLong, setWLong] = useState<number>(0.55)
  const [wCrisis, setWCrisis] = useState<number>(0.10)

  // Expected Return State (Module 4)
  const [sourceWeights, setSourceWeights] = useState<SourceWeights>({
    reverse_implied: 0.30,
    fcf_valuation: 0.25,
    analyst_consensus: 0.20,
    llm_news: 0.15,
    subjective: 0.10,
  })
  const [aggregationMode, setAggregationMode] = useState<'weighted_avg' | 'black_litterman'>('weighted_avg')
  const [priorMode, setPriorMode] = useState<'risk_parity' | 'market_cap'>('risk_parity')
  const [deductSbc, setDeductSbc] = useState<boolean>(true)
  const [subjectiveTargets, setSubjectiveTargets] = useState<Record<string, string>>({})

  // Optional custom API keys (stored only in browser session memory)
  const [geminiKey, setGeminiKey] = useState<string>('')
  const [openaiKey, setOpenaiKey] = useState<string>('')
  const [finnhubKey, setFinnhubKey] = useState<string>('')

  // Optimizer & Constraint Guardrails State (Module 2)
  const [solverMode, setSolverMode] = useState<string>('unlevered')
  const [unleveredGamma, setUnleveredGamma] = useState<number>(2.0)
  const [maxWeight, setMaxWeight] = useState<number>(0.35)
  const [maxSingleStockWeight, setMaxSingleStockWeight] = useState<number>(0.15)
  const [maxSectorWeight, setMaxSectorWeight] = useState<number>(0.45)
  const [minAssets, setMinAssets] = useState<number>(5)
  const [minSectors, setMinSectors] = useState<number>(4)
  const [minActiveWeight, setMinActiveWeight] = useState<number>(0.02)
  const [allowCash, setAllowCash] = useState<boolean>(true)
  const [allowShort, setAllowShort] = useState<boolean>(false)
  const [maxLeverage, setMaxLeverage] = useState<number>(2.0)

  // Backtest State (Module 5)
  const [btYears, setBtYears] = useState<number>(5)
  const [rebalanceFreq, setRebalanceFreq] = useState<string>('Q')
  const [pitMuMode, setPitMuMode] = useState<string>('reverse_implied_pit')
  const [costBps, setCostBps] = useState<number>(5)
  const [bandThreshold, setBandThreshold] = useState<number>(0.04)
  const [enableCrashGuard, setEnableCrashGuard] = useState<boolean>(false)
  const [crashGuardVolCap, setCrashGuardVolCap] = useState<number>(0.20)

  // Loaded Data States
  const [overview, setOverview] = useState<UniverseOverviewResponse | null>(null)
  const [riskData, setRiskData] = useState<RiskModelResponse | null>(null)
  const [erData, setErData] = useState<ExpectedReturnsResponse | null>(null)
  const [optData, setOptData] = useState<OptimizeResponse | null>(null)
  const [btData, setBtData] = useState<BacktestResponse | null>(null)

  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({})
  const setLoading = (k: string, v: boolean) => setLoadingMap((m) => ({ ...m, [k]: v }))

  const parsedSubjective = useCallback(() => {
    const out: Record<string, number | null> = {}
    for (const [k, raw] of Object.entries(subjectiveTargets)) {
      const n = parseFloat(raw)
      out[k] = Number.isFinite(n) && n > 0 ? n : null
    }
    return out
  }, [subjectiveTargets])

  // Initial bootstrap: catalog & health
  useEffect(() => {
    fetchCatalog().then(setCatalog).catch((e) => setGlobalError(e.message))
    fetchHealth()
      .then((h) => setRfRate(h.risk_free_rate))
      .catch(() => {})
  }, [])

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
      parsedSubjective,
      geminiKey,
      openaiKey,
      finnhubKey,
    ]
  )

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
        rebalance_freq: rebalanceFreq,
        vol_model: volModel,
        cov_model: covModel,
        w_short: wShort,
        w_long: wLong,
        w_crisis: wCrisis,
        pit_mu_mode: pitMuMode,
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
    rebalanceFreq,
    volModel,
    covModel,
    wShort,
    wLong,
    wCrisis,
    pitMuMode,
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
    // Clear stale downstream results tied to old universe
    setRiskData(null)
    setErData(null)
    setOptData(null)
    setBtData(null)
  }, [tickers, lookbackYears])

  // Lazy-load each module on first visit to that tab
  useEffect(() => {
    if (activeTab === 'risk' && !riskData && !loadingMap.risk) loadRisk()
    if (activeTab === 'mu' && !erData && !loadingMap.mu) loadExpectedReturns(false, false)
    if (activeTab === 'solver' && !optData && !loadingMap.solver) loadOptimize()
    if (activeTab === 'backtest' && !btData && !loadingMap.backtest) loadBacktest()
    if (activeTab === 'execution' && !optData && !loadingMap.solver) loadOptimize()
  }, [activeTab])

  // Instant re-solve when user switches solver mode or constraints while on solver tab
  useEffect(() => {
    if (activeTab === 'solver' && optData) {
      loadOptimize()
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

  return (
    <div className="min-h-screen flex bg-canvas text-ink">
      {/* Left Navigation Rail */}
      <aside className="w-60 shrink-0 bg-surface border-r border-slate-200 flex flex-col sticky top-0 h-screen">
        <div className="px-5 py-4 border-b border-slate-200">
          <div className="text-sm font-bold tracking-tight text-ink">Quant Research</div>
          <div className="text-xs text-muted mt-0.5">轨道 1 · 量化财富管理工作台</div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            const active = activeTab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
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
              <span className="text-muted">当前求解模式</span>
              <span className="font-medium text-brand">{solverMode}</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowKeyModal(true)}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-200 bg-surface text-muted hover:text-ink hover:bg-subtle transition"
          >
            <KeyRound className="w-3.5 h-3.5" />
            数据源 & LLM 凭证设置
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 flex flex-col">
        {/* Top Context Header */}
        <header className="sticky top-0 z-10 bg-surface/95 backdrop-blur border-b border-slate-200 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-muted overflow-x-auto">
            <span className="font-medium text-ink shrink-0">Active Universe:</span>
            <span className="num text-slate-700 truncate max-w-[520px]">{tickers.join(' · ')}</span>
          </div>
          <div className="flex items-center gap-3 text-xs text-muted num">
            <span>回看: {lookbackYears}Y</span>
            <span>风险: {covModel}</span>
            {optData && (
              <span className="px-2 py-0.5 rounded bg-amber-50 text-kelly border border-amber-200 font-semibold">
                组合复利 g = {fmtPct(optData.summary.log_growth_g)}
              </span>
            )}
          </div>
        </header>

        <div className="p-6 max-w-[1440px] w-full mx-auto space-y-4">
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
              sourceWeights={sourceWeights}
              setSourceWeights={setSourceWeights}
              aggregationMode={aggregationMode}
              setAggregationMode={setAggregationMode}
              priorMode={priorMode}
              setPriorMode={setPriorMode}
              deductSbc={deductSbc}
              setDeductSbc={setDeductSbc}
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
              btYears={btYears}
              setBtYears={setBtYears}
              rebalanceFreq={rebalanceFreq}
              setRebalanceFreq={setRebalanceFreq}
              pitMuMode={pitMuMode}
              setPitMuMode={setPitMuMode}
              costBps={costBps}
              setCostBps={setCostBps}
              bandThreshold={bandThreshold}
              setBandThreshold={setBandThreshold}
              enableCrashGuard={enableCrashGuard}
              setEnableCrashGuard={setEnableCrashGuard}
              crashGuardVolCap={crashGuardVolCap}
              setCrashGuardVolCap={setCrashGuardVolCap}
              solverMode={solverMode}
              volModel={volModel}
              covModel={covModel}
              constraintSummary={`个股≤${maxSingleStockWeight >= 0.999 ? '不限' : Math.round(maxSingleStockWeight * 100) + '%'} · 同行业≤${maxSectorWeight >= 0.999 ? '不限' : Math.round(maxSectorWeight * 100) + '%'} · ≥${minAssets}标的 · ≥${minSectors}行业`}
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
        </div>
      </main>

      {/* Optional API Key Modal */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-surface border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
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
  )
}
