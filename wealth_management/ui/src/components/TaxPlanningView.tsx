import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  FileSpreadsheet,
  HeartPulse,
  Landmark,
  PiggyBank,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react'
import { PlotlyChart } from './PlotlyChart'
import { RocRothLadderView } from './RocRothLadderView'
import type { PlacementMode } from '../data/rocRothLadderEngine'
import {
  allocatePortfolioByAccountBudgets,
  ASSET_TAX_CATALOG,
  buildHoldingFromTicker,
  buildPortfolioFromWeights,
  computeFullUsTaxPlan,
  evaluateAcaForMagi,
  HOUSEHOLD_PRESETS,
  normalizeHoldingBuckets,
  RETIREMENT_V9_PLUS25_WEIGHTS,
  STATE_ORDER,
  US_STATE_PROFILES,
  type HoldingItem,
  type HouseholdPreset,
  type UsStateId,
} from '../data/usTaxAcaEngine'

interface SyncedRetirementPayload {
  source: string
  schemeName: string
  totalCapitalUsd: number
  annualExpenseUsd: number
  weights: Record<string, number>
  updatedAt: number
}

interface TaxPlanningViewProps {
  /** Live weights from Pillar 1 (财富增厚) Solver if available */
  wealthSolverWeights?: Record<string, number> | null
  wealthStrategyName?: string
  /** Triggered when user clicks 「一键拷贝到税收规划」 inside Pillar 2 (退休永续) */
  incomingRetirementSync?: { payload: SyncedRetirementPayload; nonce: number } | null
}

function fmtUsd(v: number, compact = false): string {
  const sign = v < 0 ? '-' : ''
  const abs = Math.abs(v)
  if (compact) {
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
    if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`
  }
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`
}

function fmtPct(v: number, digits = 1): string {
  return `${(v * 100).toFixed(digits)}%`
}

const DEFAULT_CAPITAL_USD = 3_050_000
const DEFAULT_NET_LIVING_USD = 149_436
const DEFAULT_401K_USD = 600_000
const DEFAULT_ROTH_USD = 300_000

export const TaxPlanningView: React.FC<TaxPlanningViewProps> = ({
  wealthSolverWeights,
  wealthStrategyName,
  incomingRetirementSync,
}) => {
  // Core client inputs (keep it effortless: State, Household, Living Expense, Total Capital, 401k, Roth -> rest is Taxable!)
  const [stateId, setStateId] = useState<UsStateId>('WA')
  const [householdPreset, setHouseholdPreset] = useState<HouseholdPreset>('3_family')
  const [targetNetLivingUsd, setTargetNetLivingUsd] = useState<number>(DEFAULT_NET_LIVING_USD)
  const [budget401kUsd, setBudget401kUsd] = useState<number>(DEFAULT_401K_USD)
  const [budgetRothUsd, setBudgetRothUsd] = useState<number>(DEFAULT_ROTH_USD)
  // Auto-optimal tax-location mode ON by default: system automatically fills 401k with high-ordinary yield & Roth with top growth!
  const [autoLocationMode, setAutoLocationMode] = useState<boolean>(true)

  const [holdings, setHoldings] = useState<HoldingItem[]>(() =>
    allocatePortfolioByAccountBudgets(
      buildPortfolioFromWeights(RETIREMENT_V9_PLUS25_WEIGHTS, DEFAULT_CAPITAL_USD, false),
      DEFAULT_401K_USD,
      DEFAULT_ROTH_USD
    )
  )

  const [syncNotice, setSyncNotice] = useState<string>(
    '默认对齐「西雅图小康 +25% 额外成长仓」（$149,436/年 · $3.05M），已按您的 401(k) 与 Roth 余额自动给出最优税位摆放'
  )

  const [syncedRetirement, setSyncedRetirement] = useState<SyncedRetirementPayload | null>(() => {
    try {
      const raw = window.localStorage.getItem('ark_retirement_portfolio_v1')
      return raw ? (JSON.parse(raw) as SyncedRetirementPayload) : null
    } catch {
      return null
    }
  })

  // Secondary / Advanced assumptions (all tucked neatly into collapsible panels!)
  const [sellGainRatio, setSellGainRatio] = useState<number>(0.45)
  const [adultAge, setAdultAge] = useState<number>(40)
  const [useHsaDeduction, setUseHsaDeduction] = useState<boolean>(false)
  const [extraSellWhatIfUsd, setExtraSellWhatIfUsd] = useState<number>(0)
  const [trad401kDrawUsd, setTrad401kDrawUsd] = useState<number>(0)
  const [trad401kIsConversion, setTrad401kIsConversion] = useState<boolean>(false)
  const [rothDrawUsd, setRothDrawUsd] = useState<number>(0)
  const [addTickerChoice, setAddTickerChoice] = useState<string>('SPY')
  const [expandedSplitTickers, setExpandedSplitTickers] = useState<Record<string, boolean>>({})

  // Progressive disclosure toggles (collapsed by default so main page stays calm & crisp!)
  const [showStateCompare, setShowStateCompare] = useState<boolean>(false)
  const [showFamilyCompare, setShowFamilyCompare] = useState<boolean>(false)
  const [showAdvancedEditor, setShowAdvancedEditor] = useState<boolean>(false)
  const [rightChartTab, setRightChartTab] = useState<'aca' | 'waterfall'>('aca')
  const [stateChartMetric, setStateChartMetric] = useState<'overall' | 'power' | 'cost'>('overall')
  const [taxSubTab, setTaxSubTab] = useState<'annual' | 'ladder'>(() => {
    try {
      return new URLSearchParams(window.location.search).get('taxMode') === 'ladder'
        ? 'ladder'
        : 'annual'
    } catch {
      return 'annual'
    }
  })

  const handleSwitchTaxSubTab = (next: 'annual' | 'ladder') => {
    setTaxSubTab(next)
    try {
      const url = new URL(window.location.href)
      if (next === 'ladder') url.searchParams.set('taxMode', 'ladder')
      else url.searchParams.delete('taxMode')
      window.history.replaceState({}, '', url.toString())
    } catch {}
  }

  const handleApplyLadderToSingleYear = (payload: {
    incomeBaseUsd: number
    placementMode: PlacementMode
    alloc: {
      epdUsd: number
      mplxUsd: number
      arccUsd: number
      obdcUsd: number
      qqqiUsd: number
      schdUsd: number
      xluUsd: number
    }
    initial401kUsd: number
    initialRothUsd: number
  }) => {
    const { placementMode, alloc, initial401kUsd, initialRothUsd } = payload
    const bdcShell = placementMode === 'all_taxable' ? 'taxable' : 'trad401k'
    const qqqiShell = placementMode === 'bdc_qqqi_in_ret' ? 'trad401k' : 'taxable'
    const nextHoldings: HoldingItem[] = [
      buildHoldingFromTicker('EPD', alloc.epdUsd, 'taxable'),
      buildHoldingFromTicker('MPLX', alloc.mplxUsd, 'taxable'),
      buildHoldingFromTicker('ARCC', alloc.arccUsd, bdcShell),
      buildHoldingFromTicker('OBDC', alloc.obdcUsd, bdcShell),
      buildHoldingFromTicker('QQQI', alloc.qqqiUsd, qqqiShell),
      buildHoldingFromTicker('SCHD', alloc.schdUsd, 'taxable'),
      buildHoldingFromTicker('XLU', alloc.xluUsd, 'taxable'),
    ].filter((h) => h.amountUsd > 0)

    // Add remaining 401k & Roth growth shell + $1.2M Taxable Attack Bucket (BRK-B + QQQ) so total matches the 2-bucket model
    const used401k = nextHoldings.reduce((s, h) => s + h.trad401kUsd, 0)
    const rem401k = Math.max(0, initial401kUsd - used401k)
    const attackQqqTaxable = 700_000
    const attackBrkTaxable = 500_000
    nextHoldings.push(
      normalizeHoldingBuckets(
        buildHoldingFromTicker('QQQ', attackQqqTaxable + rem401k + initialRothUsd, 'taxable'),
        attackQqqTaxable,
        rem401k,
        initialRothUsd
      ),
      buildHoldingFromTicker('BRK-B', attackBrkTaxable, 'taxable')
    )

    setAutoLocationMode(false)
    setHoldings(nextHoldings)
    setBudget401kUsd(nextHoldings.reduce((s, h) => s + h.trad401kUsd, 0))
    setBudgetRothUsd(nextHoldings.reduce((s, h) => s + h.rothUsd, 0))
    setTargetNetLivingUsd(105_000)
    setSellGainRatio(0.2)
    setExtraSellWhatIfUsd(0)
    setTrad401kDrawUsd(0)
    setRothDrawUsd(0)
    setSyncNotice(
      `✅ 已从「21 年 ROC+Roth 梯子」导入四板块生息底座（${fmtUsd(payload.incomeBaseUsd, true)}）+ 进攻桶，并按当前摆放模式锁好普通/退休分账`
    )
    handleSwitchTaxSubTab('annual')
  }

  // Apply incoming 1-click transfer from Pillar 2 (退休永续)
  const applyRetirementPayload = (latest: SyncedRetirementPayload) => {
    if (!latest || Object.keys(latest.weights || {}).length === 0) return
    const cap = Math.max(200_000, Math.round(latest.totalCapitalUsd))
    const safe401k = Math.min(budget401kUsd, cap)
    const safeRoth = Math.min(budgetRothUsd, Math.max(0, cap - safe401k))
    setBudget401kUsd(safe401k)
    setBudgetRothUsd(safeRoth)
    const rawHoldings = buildPortfolioFromWeights(latest.weights, cap, false)
    setHoldings(allocatePortfolioByAccountBudgets(rawHoldings, safe401k, safeRoth))
    setAutoLocationMode(true)
    if (latest.annualExpenseUsd >= 30_000 && latest.annualExpenseUsd <= 500_000) {
      setTargetNetLivingUsd(Math.round(latest.annualExpenseUsd / 2000) * 2000)
    }
    setExtraSellWhatIfUsd(0)
    setTrad401kDrawUsd(0)
    setRothDrawUsd(0)
    setSyncNotice(
      `✅ 已一键同步「退休永续」方案：${latest.schemeName}（总本金 ${fmtUsd(cap, true)} · 年生活费 ${fmtUsd(latest.annualExpenseUsd)}），并按当前 401(k)/Roth 额度自动优化摆放`
    )
  }

  useEffect(() => {
    if (incomingRetirementSync?.payload) {
      setSyncedRetirement(incomingRetirementSync.payload)
      applyRetirementPayload(incomingRetirementSync.payload)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingRetirementSync?.nonce])

  // Also keep background sync listener updated
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.data?.type === 'ARK_RETIREMENT_PORTFOLIO_SYNC' && ev.data?.payload) {
        setSyncedRetirement(ev.data.payload as SyncedRetirementPayload)
      }
    }
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === 'ark_retirement_portfolio_v1' && ev.newValue) {
        try {
          setSyncedRetirement(JSON.parse(ev.newValue) as SyncedRetirementPayload)
        } catch {}
      }
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('message', onMessage)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  const totalCapitalUsd = useMemo(
    () => holdings.reduce((acc, h) => acc + Math.max(0, h.amountUsd), 0),
    [holdings]
  )

  // Updating Total Capital -> scales portfolio & re-applies optimal 401(k)/Roth placement automatically
  const handleScaleTotalCapital = (nextTotal: number) => {
    const cleanNext = Math.max(200_000, Math.round(nextTotal / 25_000) * 25_000)
    const next401k = Math.min(budget401kUsd, cleanNext)
    const nextRoth = Math.min(budgetRothUsd, Math.max(0, cleanNext - next401k))
    setBudget401kUsd(next401k)
    setBudgetRothUsd(nextRoth)

    if (totalCapitalUsd <= 0) {
      const base = buildPortfolioFromWeights(RETIREMENT_V9_PLUS25_WEIGHTS, cleanNext, false)
      setHoldings(allocatePortfolioByAccountBudgets(base, next401k, nextRoth))
      return
    }
    const factor = cleanNext / totalCapitalUsd
    setHoldings((prev) => {
      const scaled = prev.map((h) => {
        const nextAmt = Math.round((h.amountUsd * factor) / 1000) * 1000
        if (autoLocationMode) {
          return normalizeHoldingBuckets(h, nextAmt, 0, 0)
        }
        const nextTax = Math.round((h.taxableUsd * factor) / 1000) * 1000
        const nextK = Math.round((h.trad401kUsd * factor) / 1000) * 1000
        const nextR = Math.round((h.rothUsd * factor) / 1000) * 1000
        return normalizeHoldingBuckets(h, nextTax, nextK, nextR)
      })
      return autoLocationMode ? allocatePortfolioByAccountBudgets(scaled, next401k, nextRoth) : scaled
    })
  }

  // Client edits 401(k) balance -> automatically re-optimizes which tickers go inside 401(k)/Roth/Taxable!
  const handleChange401kBudget = (rawVal: number) => {
    const next401k = Math.max(0, Math.min(totalCapitalUsd, Math.round(rawVal / 5_000) * 5_000))
    const nextRoth = Math.min(budgetRothUsd, Math.max(0, totalCapitalUsd - next401k))
    setBudget401kUsd(next401k)
    setBudgetRothUsd(nextRoth)
    setAutoLocationMode(true)
    setHoldings((prev) => allocatePortfolioByAccountBudgets(prev, next401k, nextRoth))
    setTrad401kDrawUsd((v) => Math.min(v, next401k))
    setRothDrawUsd((v) => Math.min(v, nextRoth))
  }

  // Client edits Roth balance -> automatically re-optimizes which tickers go inside 401(k)/Roth/Taxable!
  const handleChangeRothBudget = (rawVal: number) => {
    const nextRoth = Math.max(0, Math.min(totalCapitalUsd, Math.round(rawVal / 5_000) * 5_000))
    const next401k = Math.min(budget401kUsd, Math.max(0, totalCapitalUsd - nextRoth))
    setBudgetRothUsd(nextRoth)
    setBudget401kUsd(next401k)
    setAutoLocationMode(true)
    setHoldings((prev) => allocatePortfolioByAccountBudgets(prev, next401k, nextRoth))
    setTrad401kDrawUsd((v) => Math.min(v, next401k))
    setRothDrawUsd((v) => Math.min(v, nextRoth))
  }

  const handleRestoreOptimalPlacement = () => {
    setAutoLocationMode(true)
    setHoldings((prev) => allocatePortfolioByAccountBudgets(prev, budget401kUsd, budgetRothUsd))
  }

  // Manual per-holding overrides (inside collapsed Advanced drawer)
  const handleHoldingAmount = (ticker: string, nextAmount: number) => {
    const cleanNext = Math.max(0, Math.round(nextAmount / 5000) * 5000)
    setHoldings((prev) => {
      const updated = prev.map((h) => {
        if (h.ticker !== ticker) return h
        if (h.amountUsd <= 0) return normalizeHoldingBuckets(h, cleanNext, 0, 0)
        const kR = h.trad401kUsd / h.amountUsd
        const rR = h.rothUsd / h.amountUsd
        const nK = Math.min(cleanNext, Math.round((cleanNext * kR) / 1000) * 1000)
        const nR = Math.min(cleanNext - nK, Math.round((cleanNext * rR) / 1000) * 1000)
        return normalizeHoldingBuckets(h, Math.max(0, cleanNext - nK - nR), nK, nR)
      })
      if (autoLocationMode) {
        const newTotal = updated.reduce((s, x) => s + x.amountUsd, 0)
        const c401 = Math.min(budget401kUsd, newTotal)
        const cRoth = Math.min(budgetRothUsd, Math.max(0, newTotal - c401))
        return allocatePortfolioByAccountBudgets(updated, c401, cRoth)
      }
      return updated
    })
  }

  const handleSetHoldingShellAll = (ticker: string, target: 'taxable' | 'trad401k' | 'roth') => {
    setAutoLocationMode(false)
    setHoldings((prev) =>
      prev.map((h) => {
        if (h.ticker !== ticker) return h
        const total = Math.max(0, h.amountUsd)
        if (target === 'taxable') return normalizeHoldingBuckets(h, total, 0, 0)
        if (target === 'trad401k') return normalizeHoldingBuckets(h, 0, total, 0)
        return normalizeHoldingBuckets(h, 0, 0, total)
      })
    )
  }

  const handleHolding401kAmount = (ticker: string, next401kRaw: number) => {
    setAutoLocationMode(false)
    setHoldings((prev) =>
      prev.map((h) => {
        if (h.ticker !== ticker) return h
        const total = Math.max(0, h.amountUsd)
        const next401k = Math.max(0, Math.min(total, Math.round(next401kRaw / 1000) * 1000))
        const nextRoth = Math.min(h.rothUsd, Math.max(0, total - next401k))
        return normalizeHoldingBuckets(h, Math.max(0, total - next401k - nextRoth), next401k, nextRoth)
      })
    )
  }

  const handleHoldingRothAmount = (ticker: string, nextRothRaw: number) => {
    setAutoLocationMode(false)
    setHoldings((prev) =>
      prev.map((h) => {
        if (h.ticker !== ticker) return h
        const total = Math.max(0, h.amountUsd)
        const nextRoth = Math.max(0, Math.min(total, Math.round(nextRothRaw / 1000) * 1000))
        const next401k = Math.min(h.trad401kUsd, Math.max(0, total - nextRoth))
        return normalizeHoldingBuckets(h, Math.max(0, total - nextRoth - next401k), next401k, nextRoth)
      })
    )
  }

  const handleRemoveHolding = (ticker: string) => {
    setHoldings((prev) => (prev.length <= 1 ? prev : prev.filter((h) => h.ticker !== ticker)))
  }

  const handleAddHolding = () => {
    if (holdings.some((h) => h.ticker === addTickerChoice)) return
    setHoldings((prev) => {
      const next = [...prev, buildHoldingFromTicker(addTickerChoice, 200_000, 'taxable')]
      return autoLocationMode ? allocatePortfolioByAccountBudgets(next, budget401kUsd, budgetRothUsd) : next
    })
  }

  const handleCopyRetirement = () => {
    let latest = syncedRetirement
    try {
      const raw = window.localStorage.getItem('ark_retirement_portfolio_v1')
      if (raw) latest = JSON.parse(raw) as SyncedRetirementPayload
    } catch {}
    if (latest && Object.keys(latest.weights || {}).length > 0) {
      applyRetirementPayload(latest)
    } else {
      const base = buildPortfolioFromWeights(RETIREMENT_V9_PLUS25_WEIGHTS, DEFAULT_CAPITAL_USD, false)
      setHoldings(allocatePortfolioByAccountBudgets(base, budget401kUsd, budgetRothUsd))
      setTargetNetLivingUsd(DEFAULT_NET_LIVING_USD)
      setAutoLocationMode(true)
      setSyncNotice('✅ 已载入「西雅图小康 +25% 额外成长仓」（$3.05M）并自动完成 401(k)/Roth 最优摆放')
    }
  }

  const handleCopyWealthSolver = () => {
    if (wealthSolverWeights && Object.keys(wealthSolverWeights).length > 0) {
      const cap = Math.max(totalCapitalUsd, 2_500_000)
      const base = buildPortfolioFromWeights(wealthSolverWeights, cap, false)
      setHoldings(allocatePortfolioByAccountBudgets(base, Math.min(budget401kUsd, cap), Math.min(budgetRothUsd, cap)))
      setAutoLocationMode(true)
      setSyncNotice(`✅ 已导入「财富增厚」求解仓位（${wealthStrategyName || '当前策略'} · ${fmtUsd(cap, true)}）`)
    } else {
      setSyncNotice('ℹ️ 请先在「财富增厚 → 4. 求解器」生成仓位后再导入')
    }
  }

  // ==================== LIVE TAX + ACA COMPUTATIONS ====================
  const plan = useMemo(
    () =>
      computeFullUsTaxPlan({
        holdings,
        stateId,
        householdPreset,
        targetNetLivingUsd,
        sellGainRatio,
        adultAge,
        useHsaDeduction,
        extraSellOverrideUsd: extraSellWhatIfUsd,
        trad401kDrawUsd,
        trad401kIsConversion,
        rothDrawUsd,
      }),
    [
      holdings,
      stateId,
      householdPreset,
      targetNetLivingUsd,
      sellGainRatio,
      adultAge,
      useHsaDeduction,
      extraSellWhatIfUsd,
      trad401kDrawUsd,
      trad401kIsConversion,
      rothDrawUsd,
    ]
  )

  const couplePlan = useMemo(
    () =>
      computeFullUsTaxPlan({
        holdings,
        stateId,
        householdPreset: '2_couple',
        targetNetLivingUsd,
        sellGainRatio,
        adultAge,
        useHsaDeduction,
        extraSellOverrideUsd: extraSellWhatIfUsd,
        trad401kDrawUsd,
        trad401kIsConversion,
        rothDrawUsd,
      }),
    [
      holdings,
      stateId,
      targetNetLivingUsd,
      sellGainRatio,
      adultAge,
      useHsaDeduction,
      extraSellWhatIfUsd,
      trad401kDrawUsd,
      trad401kIsConversion,
      rothDrawUsd,
    ]
  )

  const family3Plan = useMemo(
    () =>
      computeFullUsTaxPlan({
        holdings,
        stateId,
        householdPreset: '3_family',
        targetNetLivingUsd,
        sellGainRatio,
        adultAge,
        useHsaDeduction,
        extraSellOverrideUsd: extraSellWhatIfUsd,
        trad401kDrawUsd,
        trad401kIsConversion,
        rothDrawUsd,
      }),
    [
      holdings,
      stateId,
      targetNetLivingUsd,
      sellGainRatio,
      adultAge,
      useHsaDeduction,
      extraSellWhatIfUsd,
      trad401kDrawUsd,
      trad401kIsConversion,
      rothDrawUsd,
    ]
  )

  const allStatePlans = useMemo(
    () =>
      STATE_ORDER.map((sid) =>
        computeFullUsTaxPlan({
          holdings,
          stateId: sid,
          householdPreset,
          targetNetLivingUsd,
          sellGainRatio,
          adultAge,
          useHsaDeduction,
          extraSellOverrideUsd: extraSellWhatIfUsd,
          trad401kDrawUsd,
          trad401kIsConversion,
          rothDrawUsd,
        })
      ).sort((a, b) => a.totalTaxPlusHealthUsd - b.totalTaxPlusHealthUsd),
    [
      holdings,
      householdPreset,
      targetNetLivingUsd,
      sellGainRatio,
      adultAge,
      useHsaDeduction,
      extraSellWhatIfUsd,
      trad401kDrawUsd,
      trad401kIsConversion,
      rothDrawUsd,
    ]
  )

  // Accounting Income Statement Totals (Exact Dollar Identity!)
  const stockDividendInflowUsd = plan.ordinaryDivUsd + plan.qualifiedDivUsd + plan.rocDeferredUsd
  const bondInterestInflowUsd = plan.treasuryIntUsd
  const trad401kCashSpentUsd = plan.trad401kIsConversion ? 0 : plan.trad401kDrawUsd
  const totalCashInflowUsd =
    stockDividendInflowUsd +
    bondInterestInflowUsd +
    plan.requiredSellProceedsUsd +
    trad401kCashSpentUsd +
    plan.rothDrawUsd
  const totalMandatoryOutflowUsd = plan.totalTaxUsd + plan.aca.actualOutOfPocketAnnualUsd
  const netDisposableIncomeUsd = totalCashInflowUsd - totalMandatoryOutflowUsd

  // Enriched 10-State Chinese-Retiree Rankings: Real Purchasing Power (60%) + Chinese Food & Community (40%)!
  const allStateRankings = useMemo(() => {
    const raw = allStatePlans.map((sp) => {
      const inflow =
        sp.totalTaxableCashDivUsd +
        sp.requiredSellProceedsUsd +
        (sp.trad401kIsConversion ? 0 : sp.trad401kDrawUsd) +
        sp.rothDrawUsd
      const netDisp = inflow - sp.totalTaxUsd - sp.aca.actualOutOfPocketAnnualUsd
      const powerUsd = Math.round(netDisp / Math.max(sp.stateProfile.colIndex, 0.5))
      return { sp, inflow, netDisp, powerUsd }
    })
    const maxPower = Math.max(...raw.map((r) => r.powerUsd), 1)
    const minPower = Math.min(...raw.map((r) => r.powerUsd), 0)
    const powerSpan = Math.max(maxPower - minPower, 1)

    const scored = raw.map((item) => {
      // Normalized 0..100 score for real purchasing power (40..100 curve) + Chinese dining/community (0..100)
      const powerNorm = 45 + ((item.powerUsd - minPower) / powerSpan) * 55
      const chineseNorm = item.sp.stateProfile.chineseScore * 10
      const overallScore = Math.round(powerNorm * 0.6 + chineseNorm * 0.4)
      return { ...item, powerNorm, chineseNorm, overallScore }
    })

    const sorted = [...scored].sort((a, b) => b.overallScore - a.overallScore)
    return sorted.map((item, idx) => {
      const ch = item.sp.stateProfile.chineseScore
      let grade = 'B级 · 均衡宜居'
      let gradeTone = 'bg-blue-50 text-blue-800 border-blue-200'
      if (item.overallScore >= 88 && ch >= 8.5) {
        grade = 'S级 · 华人退休天花板'
        gradeTone = 'bg-emerald-100 text-emerald-900 border-emerald-300'
      } else if (item.overallScore >= 82 && ch >= 8.0) {
        grade = 'A级 · 钱包中餐双优'
        gradeTone = 'bg-teal-50 text-teal-800 border-teal-200'
      } else if (ch >= 9.5) {
        grade = '美食满分 · 高税高价'
        gradeTone = 'bg-amber-50 text-amber-900 border-amber-200'
      } else if (ch < 7.2) {
        grade = '省钱但中餐偏弱'
        gradeTone = 'bg-slate-100 text-slate-700 border-slate-300'
      } else if (item.overallScore >= 76) {
        grade = 'B+级 · 均衡宜居'
        gradeTone = 'bg-blue-50 text-blue-800 border-blue-200'
      } else {
        grade = 'C级 · 物价税负偏重'
        gradeTone = 'bg-rose-50 text-rose-800 border-rose-200'
      }
      return { ...item, rank: idx + 1, grade, gradeTone }
    })
  }, [allStatePlans])

  const selectedStateRankRow =
    allStateRankings.find((r) => r.sp.stateId === stateId) || allStateRankings[0]
  const topPowerState = allStateRankings[0]
  const lowestPowerState = allStateRankings[allStateRankings.length - 1]
  const topVsSelectedPowerPct =
    selectedStateRankRow && selectedStateRankRow.powerUsd > 0
      ? topPowerState.powerUsd / selectedStateRankRow.powerUsd - 1
      : 0

  const kidPremiumDelta =
    family3Plan.aca.actualOutOfPocketAnnualUsd - couplePlan.aca.actualOutOfPocketAnnualUsd
  const kidTaxDelta = family3Plan.totalTaxUsd - couplePlan.totalTaxUsd
  const kidExtraSellGain =
    family3Plan.aca.extraSellBeforeCliffUsd - couplePlan.aca.extraSellBeforeCliffUsd

  const handleAutoRothToSaveCliff = () => {
    if (plan.rothCapitalUsd <= 0 || plan.aca.magiHeadroomUsd >= 2_000) return
    const needMagiDrop = Math.abs(plan.aca.magiHeadroomUsd) + 2_500
    const extraRothNeeded = Math.ceil(needMagiDrop / Math.max(sellGainRatio, 0.1) / 2_000) * 2_000
    setRothDrawUsd(Math.min(Math.min(plan.rothCapitalUsd, targetNetLivingUsd), rothDrawUsd + extraRothNeeded))
  }

  // Grouped placement lists for the clean 3-account summary card
  const itemsIn401k = useMemo(
    () => plan.holdingRows.filter((r) => r.trad401kUsd > 0).sort((a, b) => b.trad401kUsd - a.trad401kUsd),
    [plan.holdingRows]
  )
  const itemsInRoth = useMemo(
    () => plan.holdingRows.filter((r) => r.rothUsd > 0).sort((a, b) => b.rothUsd - a.rothUsd),
    [plan.holdingRows]
  )
  const itemsInTaxable = useMemo(
    () => plan.holdingRows.filter((r) => r.taxableUsd > 0).sort((a, b) => b.taxableUsd - a.taxableUsd),
    [plan.holdingRows]
  )

  // ==================== CHARTS ====================
  const acaCliffChart = useMemo(() => {
    const cliff = plan.aca.cliff400Usd
    const maxMagi = Math.max(cliff * 1.45, plan.acaMagiUsd * 1.18, 150_000)
    const magis: number[] = []
    for (let m = 10_000; m <= maxMagi; m += 2_000) magis.push(m)
    const specials = [
      plan.aca.medicaid138Usd - 200,
      plan.aca.medicaid138Usd + 200,
      plan.aca.sweetSpot250Usd - 200,
      plan.aca.sweetSpot250Usd + 200,
      cliff - 100,
      cliff + 100,
      plan.acaMagiUsd,
    ].filter((x) => x >= 10_000 && x <= maxMagi)
    const sortedMagi = Array.from(new Set([...magis, ...specials])).sort((a, b) => a - b)

    const oopY: number[] = []
    const stickerY: number[] = []
    const savedY: number[] = []
    for (const m of sortedMagi) {
      const ev = evaluateAcaForMagi({
        magiUsd: m,
        stateId,
        household: plan.household,
        adultAge,
        sellGainRatio,
      })
      oopY.push(ev.actualOutOfPocketAnnualUsd)
      stickerY.push(ev.fullStickerAnnualUsd)
      savedY.push(ev.annualSubsidySavedUsd)
    }

    return {
      traces: [
        {
          type: 'scatter',
          mode: 'lines',
          name: '无补贴基准原价',
          x: sortedMagi.map((m) => m / 1000),
          y: stickerY,
          line: { color: '#94A3B8', width: 1.5, dash: 'dot' },
          hovertemplate: 'MAGI $%{x:.1f}k<br>原价: <b>$%{y:,.0f}/年</b><extra></extra>',
        },
        {
          type: 'scatter',
          mode: 'lines',
          name: '实际家庭自付保费',
          x: sortedMagi.map((m) => m / 1000),
          y: oopY,
          fill: 'tonexty',
          fillcolor: 'rgba(16, 185, 129, 0.16)',
          line: { color: '#BE123C', width: 2.6 },
          customdata: savedY,
          hovertemplate:
            'MAGI <b>$%{x:.1f}k</b><br>实付: <b>$%{y:,.0f}/年</b><br>补贴省: <b>$%{customdata:,.0f}/年</b><extra></extra>',
        },
        {
          type: 'scatter',
          mode: 'markers+text',
          name: '您当前位置',
          x: [plan.acaMagiUsd / 1000],
          y: [plan.aca.actualOutOfPocketAnnualUsd],
          marker: {
            size: 13,
            color:
              plan.aca.status === 'over_cliff'
                ? '#DC2626'
                : plan.aca.status === 'cliff_danger'
                ? '#D97706'
                : '#059669',
            line: { color: '#FFFFFF', width: 2.5 },
          },
          text: [`当前 $${(plan.acaMagiUsd / 1000).toFixed(1)}k`],
          textposition: plan.acaMagiUsd > cliff * 0.88 ? 'top left' : 'top center',
          textfont: { size: 11, color: '#0F172A', family: 'JetBrains Mono, monospace' },
          hovertemplate: `<b>当前方案</b><br>ACA MAGI: <b>${fmtUsd(plan.acaMagiUsd)}</b> (${plan.aca.fplPct.toFixed(0)}% FPL)<br>实付: <b>${fmtUsd(plan.aca.actualOutOfPocketAnnualUsd)}/年</b><br>政府省: <b>${fmtUsd(plan.aca.annualSubsidySavedUsd)}/年</b><extra></extra>`,
        },
      ],
      layout: {
        xaxis: {
          title: { text: '家庭年 ACA MAGI ($k)', font: { size: 11 } },
          ticksuffix: 'k',
          tickprefix: '$',
          gridcolor: '#EEF2F6',
        },
        yaxis: {
          title: { text: '年医保保费 ($)', font: { size: 11 } },
          tickprefix: '$',
          gridcolor: '#EEF2F6',
          rangemode: 'tozero',
          range: [0, Math.max(...stickerY, plan.aca.actualOutOfPocketAnnualUsd, 10_000) * 1.24],
        },
        shapes: [
          {
            type: 'line',
            x0: cliff / 1000,
            x1: cliff / 1000,
            y0: 0,
            y1: 1,
            yref: 'paper',
            line: { color: '#DC2626', width: 2, dash: 'dash' },
          },
          {
            type: 'line',
            x0: plan.aca.sweetSpot250Usd / 1000,
            x1: plan.aca.sweetSpot250Usd / 1000,
            y0: 0,
            y1: 1,
            yref: 'paper',
            line: { color: '#0D9488', width: 1.3, dash: 'dot' },
          },
        ],
        annotations: [
          {
            x: cliff / 1000,
            y: 0.99,
            yref: 'paper',
            text: `400% 断崖 $${(cliff / 1000).toFixed(1)}k`,
            showarrow: false,
            xanchor: 'left',
            xshift: 4,
            font: { size: 10.5, color: '#DC2626', family: 'JetBrains Mono, monospace' },
            bgcolor: 'rgba(254,242,242,0.9)',
          },
          {
            x: plan.aca.sweetSpot250Usd / 1000,
            y: 0.08,
            yref: 'paper',
            text: `250% 甜点 $${(plan.aca.sweetSpot250Usd / 1000).toFixed(0)}k`,
            showarrow: false,
            xanchor: 'right',
            xshift: -4,
            font: { size: 10, color: '#0F766E' },
            bgcolor: 'rgba(240,253,250,0.88)',
          },
        ],
        legend: { orientation: 'h', y: 1.15, x: 0, font: { size: 11 } },
        margin: { t: 40, r: 18, b: 46, l: 62 },
      },
    }
  }, [plan, stateId, adultAge, sellGainRatio])

  const cashflowWaterfallChart = useMemo(() => {
    const items: { label: string; value: number; measure: string }[] = [
      { label: '分红收入', value: stockDividendInflowUsd, measure: 'relative' },
    ]
    if (bondInterestInflowUsd > 0) {
      items.push({ label: '美债利息', value: bondInterestInflowUsd, measure: 'relative' })
    }
    if (trad401kCashSpentUsd > 0) {
      items.push({ label: '401k提取', value: trad401kCashSpentUsd, measure: 'relative' })
    }
    if (plan.rothDrawUsd > 0) {
      items.push({ label: 'Roth免税提取', value: plan.rothDrawUsd, measure: 'relative' })
    }
    if (plan.requiredSellProceedsUsd > 0) {
      items.push({ label: '卖出股票', value: plan.requiredSellProceedsUsd, measure: 'relative' })
    }
    items.push(
      { label: '联邦+州所得税', value: -plan.totalTaxUsd, measure: 'relative' },
      { label: 'ACA医保实付', value: -plan.aca.actualOutOfPocketAnnualUsd, measure: 'relative' },
      { label: '剩余可支配', value: 0, measure: 'total' }
    )
    return {
      traces: [
        {
          type: 'waterfall',
          orientation: 'v',
          measure: items.map((i) => i.measure),
          x: items.map((i) => i.label),
          y: items.map((i) => i.value),
          text: items.map((i, idx) =>
            idx === items.length - 1
              ? fmtUsd(netDisposableIncomeUsd, true)
              : `${i.value >= 0 ? '+' : ''}${fmtUsd(i.value, true)}`
          ),
          textposition: 'outside',
          textfont: { size: 10.5, family: 'JetBrains Mono, monospace', color: '#0F172A' },
          connector: { line: { color: '#CBD5E1', width: 1 } },
          increasing: { marker: { color: '#059669' } },
          decreasing: { marker: { color: '#DC2626' } },
          totals: { marker: { color: '#1D4ED8' } },
          hovertemplate: '%{x}: <b>$%{y:,.0f}</b><extra></extra>',
        },
      ],
      layout: {
        yaxis: { tickprefix: '$', gridcolor: '#EEF2F6', rangemode: 'tozero' },
        xaxis: { tickangle: -18, tickfont: { size: 10.5 } },
        margin: { t: 28, r: 16, b: 56, l: 62 },
      },
    }
  }, [stockDividendInflowUsd, bondInterestInflowUsd, trad401kCashSpentUsd, plan, netDisposableIncomeUsd])

  // Scatter / Quadrant Chart: X = Real Purchasing Power ($k), Y = Chinese Food & Community Score (0-10)
  const stateOverallChart = useMemo(() => {
    return {
      traces: [
        {
          type: 'scatter',
          mode: 'markers+text',
          name: '全美 10 城华人退休四象限',
          x: allStateRankings.map((r) => Math.round(r.powerUsd / 1000)),
          y: allStateRankings.map((r) => r.sp.stateProfile.chineseScore),
          text: allStateRankings.map((r) =>
            r.sp.stateId === stateId
              ? `★ ${r.sp.stateProfile.shortLabel} (${r.overallScore}分)`
              : `${r.sp.stateProfile.shortLabel}`
          ),
          textposition: allStateRankings.map((r) =>
            r.sp.stateId === 'NV'
              ? 'bottom center'
              : r.sp.stateId === 'GA'
              ? 'top left'
              : r.sp.stateId === 'TX'
              ? 'top left'
              : 'top center'
          ),
          textfont: { size: 10.5, family: 'Inter, -apple-system, sans-serif', color: '#0F172A' },
          marker: {
            size: allStateRankings.map((r) => (r.sp.stateId === stateId ? 17 : 13)),
            color: allStateRankings.map((r) =>
              r.sp.stateId === stateId
                ? '#1D4ED8'
                : r.overallScore >= 85
                ? '#059669'
                : r.sp.stateProfile.chineseScore >= 9.5
                ? '#D97706'
                : r.sp.stateProfile.chineseScore < 7.2
                ? '#64748B'
                : '#0D9488'
            ),
            line: { color: '#FFFFFF', width: 2 },
          },
          customdata: allStateRankings.map((r) => [
            r.overallScore,
            r.netDisp,
            r.sp.stateProfile.chineseTag,
            r.grade,
          ]),
          hovertemplate:
            '<b>%{text}</b><br>华人退休综合分: <b>%{customdata[0]}/100</b> (%{customdata[3]})<br>等效购买力: <b>$%{x}k/年</b>（税保后 $%{customdata[1]:,.0f}）<br>中餐&华人社区: <b>%{y:.1f}/10</b>（%{customdata[2]}）<extra></extra>',
        },
      ],
      layout: {
        xaxis: {
          title: { text: '税保后等效购买力（千美元 $k · 越靠右钱越经花）', font: { size: 11 } },
          tickprefix: '$',
          ticksuffix: 'k',
          gridcolor: '#EEF2F6',
        },
        yaxis: {
          title: { text: '🍜 中餐 & 华人社区评分（越高吃住越爽）', font: { size: 11 } },
          range: [5.5, 10.8],
          gridcolor: '#EEF2F6',
        },
        shapes: [
          {
            type: 'line',
            xref: 'paper',
            x0: 0,
            x1: 1,
            y0: 8.0,
            y1: 8.0,
            line: { color: '#10B981', width: 1.2, dash: 'dot' },
          },
        ],
        annotations: [
          {
            xref: 'paper',
            yref: 'paper',
            x: 0.99,
            y: 0.98,
            xanchor: 'right',
            text: '🏆 右上角 = 钱包经花 + 中餐社区顶流',
            showarrow: false,
            font: { size: 10.5, color: '#047857' },
            bgcolor: 'rgba(236,253,245,0.9)',
          },
        ],
        showlegend: false,
        margin: { t: 20, r: 22, b: 48, l: 56 },
      },
    }
  }, [allStateRankings, stateId])

  const statePowerChart = useMemo(() => {
    const byPower = [...allStateRankings].sort((a, b) => b.powerUsd - a.powerUsd)
    const labels = byPower.map((r) =>
      r.sp.stateId === stateId ? `★ ${r.sp.stateProfile.shortLabel}` : r.sp.stateProfile.shortLabel
    )
    return {
      traces: [
        {
          type: 'bar',
          name: '等效购买力（折合全美均价）',
          x: labels,
          y: byPower.map((r) => r.powerUsd),
          marker: {
            color: byPower.map((r) =>
              r.sp.stateId === stateId
                ? '#1D4ED8'
                : r.sp.stateProfile.chineseScore >= 8.2
                ? '#059669'
                : r.sp.stateProfile.chineseScore >= 7.5
                ? '#0D9488'
                : '#64748B'
            ),
          },
          text: byPower.map((r) => `$${(r.powerUsd / 1000).toFixed(0)}k`),
          textposition: 'outside',
          textfont: { size: 10.5, family: 'JetBrains Mono, monospace', color: '#0F172A' },
          customdata: byPower.map((r) => [
            r.netDisp,
            r.sp.stateProfile.colIndex,
            r.sp.stateProfile.chineseScore,
          ]),
          hovertemplate:
            '<b>%{x}</b><br>税保后可支配: <b>$%{customdata[0]:,.0f}/年</b><br>物价指数: <b>%{customdata[1]:.2f}x</b><br>等效购买力: <b>$%{y:,.0f}/年</b><br>中餐社区: <b>%{customdata[2]:.1f}/10</b><extra></extra>',
        },
      ],
      layout: {
        yaxis: {
          title: { text: '税保后等效购买力 ($/年)', font: { size: 11 } },
          tickprefix: '$',
          gridcolor: '#EEF2F6',
          range: [0, Math.max(...byPower.map((r) => r.powerUsd), 100_000) * 1.18],
        },
        xaxis: { tickangle: -18, tickfont: { size: 10.5 } },
        showlegend: false,
        margin: { t: 24, r: 16, b: 56, l: 64 },
      },
    }
  }, [allStateRankings, stateId])

  const stateComparisonChart = useMemo(() => {
    const labels = allStatePlans.map((p) =>
      p.stateId === stateId ? `★ ${p.stateProfile.shortLabel}` : p.stateProfile.shortLabel
    )
    return {
      traces: [
        {
          type: 'bar',
          name: '联邦净税',
          x: labels,
          y: allStatePlans.map((p) => p.netFederalTaxUsd),
          marker: { color: '#2563EB' },
          hovertemplate: '%{x}<br>联邦净税: <b>$%{y:,.0f}/年</b><extra></extra>',
        },
        {
          type: 'bar',
          name: '州/市税',
          x: labels,
          y: allStatePlans.map((p) => p.stateLocalTaxUsd),
          marker: { color: '#DC2626' },
          hovertemplate: '%{x}<br>州/市税: <b>$%{y:,.0f}/年</b><extra></extra>',
        },
        {
          type: 'bar',
          name: 'ACA医保实付',
          x: labels,
          y: allStatePlans.map((p) => p.aca.actualOutOfPocketAnnualUsd),
          marker: { color: '#7C3AED' },
          hovertemplate: '%{x}<br>医保实付: <b>$%{y:,.0f}/年</b><extra></extra>',
        },
      ],
      layout: {
        barmode: 'stack',
        yaxis: { title: { text: '税 + 医保总支出 ($)', font: { size: 11 } }, tickprefix: '$', gridcolor: '#EEF2F6' },
        xaxis: { tickangle: -18, tickfont: { size: 10.5 } },
        legend: { orientation: 'h', y: 1.14, x: 0, font: { size: 11 } },
        margin: { t: 40, r: 16, b: 56, l: 62 },
      },
    }
  }, [allStatePlans, stateId])

  const availableToAdd = useMemo(
    () => Object.keys(ASSET_TAX_CATALOG).filter((tk) => !holdings.some((h) => h.ticker === tk)),
    [holdings]
  )

  const maxPerHoldingSlider = Math.max(1_500_000, Math.round((totalCapitalUsd * 0.65) / 100_000) * 100_000)

  const acaBadgeStyle =
    plan.aca.status === 'over_cliff'
      ? 'bg-rose-100 text-rose-800 border-rose-200'
      : plan.aca.status === 'cliff_danger'
      ? 'bg-amber-100 text-amber-900 border-amber-200'
      : 'bg-emerald-100 text-emerald-800 border-emerald-200'

  return (
    <div className="flex-1 bg-canvas text-ink min-w-0">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 py-4 sm:py-5 space-y-4">
        {/* ==================== 0. TOP MODE SWITCHER (Annual Ledger vs 21-Year ROC+Roth Ladder) ==================== */}
        <div className="rounded-xl bg-surface border border-slate-200/90 px-3 sm:px-4 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2.5 min-w-0">
          <div className="flex flex-wrap w-full sm:w-auto rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs font-bold">
            <button
              type="button"
              onClick={() => handleSwitchTaxSubTab('annual')}
              className={`flex-1 sm:flex-none justify-center px-2.5 sm:px-3 py-1.5 rounded-md transition-all inline-flex items-center gap-1.5 ${
                taxSubTab === 'annual'
                  ? 'bg-white text-ink shadow-sm'
                  : 'text-slate-600 hover:text-ink'
              }`}
            >
              <Landmark className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>单年损益表</span>
              <span className="hidden sm:inline">&amp; 10州横评</span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTaxSubTab('ladder')}
              className={`flex-1 sm:flex-none justify-center px-2.5 sm:px-3 py-1.5 rounded-md transition-all inline-flex items-center gap-1.5 ${
                taxSubTab === 'ladder'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-emerald-800 hover:bg-emerald-50/70'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>21年薅医保模拟</span>
              <span className="hidden sm:inline">(ROC+Roth梯子)</span>
            </button>
          </div>

          {/* Always-handy State & Household selector when inside 21-Year Ladder tab */}
          {taxSubTab === 'ladder' && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={stateId}
                onChange={(e) => setStateId(e.target.value as UsStateId)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink"
              >
                {STATE_ORDER.map((sid) => (
                  <option key={sid} value={sid}>
                    {US_STATE_PROFILES[sid].shortLabel}
                  </option>
                ))}
              </select>
              <select
                value={householdPreset}
                onChange={(e) => setHouseholdPreset(e.target.value as HouseholdPreset)}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink"
              >
                {(['1_single', '2_couple', '3_family', '4_family'] as HouseholdPreset[]).map((hp) => {
                  const cfg = HOUSEHOLD_PRESETS[hp]
                  return (
                    <option key={hp} value={hp}>
                      {cfg.shortLabel} · 悬崖 ${(cfg.fpl2027 * 4 / 1000).toFixed(0)}k
                    </option>
                  )
                })}
              </select>
            </div>
          )}
        </div>

        {taxSubTab === 'ladder' ? (
          <RocRothLadderView
            stateId={stateId}
            householdPreset={householdPreset}
            onApplyToSingleYear={handleApplyLadderToSingleYear}
          />
        ) : (
          <>
        {/* ==================== 1. ULTRA-COMPACT TOP INPUT BAR (Dropdowns + Accounts) ==================== */}
        <section className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm space-y-3.5">
          {/* Row 1: Title + 2 Sleek Dropdowns + Import */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-ink">
                <Landmark className="w-4 h-4 text-amber-600 shrink-0" />
                美国退休税收与医保损益表
              </span>
              <span className="text-[11px] text-muted hidden sm:inline">2026/2027 IRS + ACA 400% 悬崖实算</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleCopyRetirement}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold transition-colors"
              >
                <ClipboardCopy className="w-3.5 h-3.5 shrink-0" />
                <span>导入「退休永续」仓位</span>
              </button>
              {wealthSolverWeights && (
                <button
                  type="button"
                  onClick={handleCopyWealthSolver}
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold transition-colors"
                >
                  <span>导入财富求解仓</span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Compact 4-Column Inputs (State Dropdown · Household Dropdown · Living Expense · Total Capital) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
            {/* State Dropdown */}
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-600">居住州</label>
              <select
                value={stateId}
                onChange={(e) => setStateId(e.target.value as UsStateId)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-ink"
              >
                {STATE_ORDER.map((sid) => {
                  const sp = US_STATE_PROFILES[sid]
                  const tag =
                    sid === 'WA' || sid === 'TX' || sid === 'NV' || sid === 'FL'
                      ? '0%州税'
                      : sid === 'CA'
                      ? '≤13.3%'
                      : sid === 'NY_NYC'
                      ? '州+市税'
                      : sid === 'HI'
                      ? '≤11%'
                      : sid === 'AZ'
                      ? '2.5%'
                      : sid === 'IL'
                      ? '4.95% · 401k免'
                      : '5.19%'
                  return (
                    <option key={sid} value={sid}>
                      {sp.name}（{tag}）
                    </option>
                  )
                })}
              </select>
            </div>

            {/* Household Dropdown */}
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-600">家庭人口</label>
              <select
                value={householdPreset}
                onChange={(e) => setHouseholdPreset(e.target.value as HouseholdPreset)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold text-ink"
              >
                {(['1_single', '2_couple', '3_family', '4_family'] as HouseholdPreset[]).map((hp) => {
                  const cfg = HOUSEHOLD_PRESETS[hp]
                  return (
                    <option key={hp} value={hp}>
                      {cfg.label} · 医保悬崖 ${(cfg.fpl2027 * 4 / 1000).toFixed(0)}k
                    </option>
                  )
                })}
              </select>
            </div>

            {/* Target Annual Living Spend */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-600">年目标生活费</span>
                <span className="num font-bold text-brand">
                  {fmtUsd(targetNetLivingUsd)}
                  <span className="text-[10px] text-muted font-normal ml-1">
                    ({fmtUsd(targetNetLivingUsd / 12)}/月)
                  </span>
                </span>
              </div>
              <input
                type="range"
                min={40_000}
                max={400_000}
                step={2_000}
                value={targetNetLivingUsd}
                onChange={(e) => setTargetNetLivingUsd(Number(e.target.value))}
                className="w-full accent-blue-600 mt-1"
              />
            </div>

            {/* Master Total Capital */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-600">投资总本金</span>
                <span className="num font-bold text-ink">{fmtUsd(totalCapitalUsd, true)}</span>
              </div>
              <input
                type="range"
                min={500_000}
                max={10_000_000}
                step={50_000}
                value={Math.min(10_000_000, Math.max(500_000, totalCapitalUsd))}
                onChange={(e) => handleScaleTotalCapital(Number(e.target.value))}
                className="w-full accent-slate-800 mt-1"
              />
            </div>
          </div>

          {/* Row 3: Client Only Inputs 401(k) & Roth -> Remainder Automatically Taxable + Optimal Allocation Shown */}
          <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-ink flex items-center gap-1.5">
                <PiggyBank className="w-4 h-4 text-amber-600 shrink-0" />
                填入您的 401(k) 与 Roth 余额（剩余自动归普通账户 · 系统实时给出最优摆放）
              </div>
              {!autoLocationMode && (
                <button
                  type="button"
                  onClick={handleRestoreOptimalPlacement}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-[11px] font-semibold hover:bg-amber-200"
                >
                  <RotateCcw className="w-3 h-3" />
                  恢复系统最优摆放
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* 401(k) Card */}
              <div className="rounded-lg bg-white border border-orange-200/90 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-orange-900">🟧 传统 401(k) / IRA</span>
                  <div className="relative">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-orange-700">$</span>
                    <input
                      type="number"
                      min={0}
                      max={totalCapitalUsd}
                      step={25_000}
                      value={plan.trad401kCapitalUsd}
                      onChange={(e) => handleChange401kBudget(Number(e.target.value) || 0)}
                      className="w-28 pl-5 pr-2 py-0.5 rounded border border-orange-300 bg-orange-50/40 text-right text-xs font-bold num text-orange-950"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={totalCapitalUsd}
                  step={25_000}
                  value={plan.trad401kCapitalUsd}
                  onChange={(e) => handleChange401kBudget(Number(e.target.value))}
                  className="w-full accent-orange-500"
                />
                <div className="text-[10.5px] text-slate-600 leading-relaxed">
                  {itemsIn401k.length > 0 ? (
                    <>
                      <span className="text-orange-800 font-semibold">建议放入：</span>
                      <span className="num">
                        {itemsIn401k.map((r) => `${r.ticker} ${fmtUsd(r.trad401kUsd, true)}`).join(' · ')}
                      </span>
                      <div className="text-orange-700 num mt-0.5">
                        ✓ 账内挡税普通息 {fmtUsd(plan.trad401kCashDivUsd)}/年（不计 MAGI）
                      </div>
                    </>
                  ) : (
                    <span className="text-muted">当前 $0；建议优先放入 BDC / 美债等高普通税率资产（QQQI 与油气 MLP 建议留普通账户）</span>
                  )}
                </div>
              </div>

              {/* Roth Card */}
              <div className="rounded-lg bg-white border border-violet-200/90 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-violet-900">🟣 Roth IRA / 401(k)</span>
                  <div className="relative">
                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-violet-700">$</span>
                    <input
                      type="number"
                      min={0}
                      max={totalCapitalUsd}
                      step={25_000}
                      value={plan.rothCapitalUsd}
                      onChange={(e) => handleChangeRothBudget(Number(e.target.value) || 0)}
                      className="w-28 pl-5 pr-2 py-0.5 rounded border border-violet-300 bg-violet-50/40 text-right text-xs font-bold num text-violet-950"
                    />
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={totalCapitalUsd}
                  step={25_000}
                  value={plan.rothCapitalUsd}
                  onChange={(e) => handleChangeRothBudget(Number(e.target.value))}
                  className="w-full accent-violet-600"
                />
                <div className="text-[10.5px] text-slate-600 leading-relaxed">
                  {itemsInRoth.length > 0 ? (
                    <>
                      <span className="text-violet-800 font-semibold">建议放入：</span>
                      <span className="num">
                        {itemsInRoth.map((r) => `${r.ticker} ${fmtUsd(r.rothUsd, true)}`).join(' · ')}
                      </span>
                      <div className="text-violet-700 num mt-0.5">
                        ✓ 永久 0 税 0 MAGI 复利（取用补生活费不推高医保线）
                      </div>
                    </>
                  ) : (
                    <span className="text-muted">当前 $0；建议优先放入 QQQ / QLD / BRK-B 等高复利成长股</span>
                  )}
                </div>
              </div>

              {/* Ordinary Taxable Card (Auto Remainder!) */}
              <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">🟦 普通应税账户（自动余额）</span>
                  <span className="text-sm font-bold num text-slate-900">
                    {fmtUsd(plan.taxableCapitalUsd, true)}
                  </span>
                </div>
                <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-200 my-1.5">
                  <div
                    className="bg-slate-600 h-full"
                    style={{ width: `${(plan.taxableCapitalUsd / Math.max(plan.totalCapitalUsd, 1)) * 100}%` }}
                  />
                  <div
                    className="bg-orange-500 h-full"
                    style={{ width: `${(plan.trad401kCapitalUsd / Math.max(plan.totalCapitalUsd, 1)) * 100}%` }}
                  />
                  <div
                    className="bg-violet-600 h-full"
                    style={{ width: `${(plan.rothCapitalUsd / Math.max(plan.totalCapitalUsd, 1)) * 100}%` }}
                  />
                </div>
                <div className="text-[10.5px] text-slate-600 leading-relaxed">
                  <span className="font-semibold text-slate-800">
                    占总盘 {fmtPct(plan.taxableCapitalUsd / Math.max(plan.totalCapitalUsd, 1), 0)}：
                  </span>
                  <span className="num">
                    {itemsInTaxable
                      .slice(0, 5)
                      .map((r) => `${r.ticker} ${fmtUsd(r.taxableUsd, true)}`)
                      .join(' · ')}
                    {itemsInTaxable.length > 5 ? ` 等 ${itemsInTaxable.length} 只` : ''}
                  </span>
                </div>
              </div>
            </div>

            <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-1">
              <span>{syncNotice}</span>
              <span className="text-slate-400">{plan.stateProfile.taxRuleSummary}</span>
            </div>

            {/* Always-Visible Complete Target Holdings Grid (Every Ticker, Dollar Amount, Weight & Account Shell!) */}
            <div className="pt-2.5 border-t border-slate-200/80 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-ink">
                  📋 当前目标持仓明细（共 {plan.holdingRows.length} 只标的 · 合计{' '}
                  <span className="num text-brand">{fmtUsd(plan.totalCapitalUsd)}</span>）
                </span>
                <button
                  type="button"
                  onClick={() => setShowAdvancedEditor((v) => !v)}
                  className="text-[11px] font-semibold text-brand hover:underline"
                >
                  {showAdvancedEditor ? '收起个股滑块' : '手动微调仓位/分账 →'}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {plan.holdingRows.map((row) => {
                  const shellBadge =
                    row.shell === 'trad401k'
                      ? { label: '🟧 401k', cls: 'bg-orange-100 text-orange-900' }
                      : row.shell === 'roth'
                      ? { label: '🟣 Roth', cls: 'bg-violet-100 text-violet-900' }
                      : row.shell === 'mixed'
                      ? {
                          label: `分账`,
                          cls: 'bg-sky-100 text-sky-900',
                        }
                      : { label: '🟦 普通', cls: 'bg-slate-100 text-slate-700' }
                  return (
                    <div
                      key={`hold-${row.ticker}`}
                      className="rounded-lg bg-white border border-slate-200/90 px-2.5 py-2 space-y-1 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: row.color }}
                          />
                          <span className="text-xs font-bold text-ink truncate">{row.ticker}</span>
                        </div>
                        <span className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold shrink-0 ${shellBadge.cls}`}>
                          {shellBadge.label}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-1 num">
                        <span className="text-xs font-bold text-ink">{fmtUsd(row.amountUsd, true)}</span>
                        <span className="text-[10.5px] text-muted">{fmtPct(row.weightPct, 1)}</span>
                      </div>
                      {row.shell === 'mixed' ? (
                        <div className="space-y-1 pt-0.5">
                          <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-slate-200">
                            {row.taxableUsd > 0 && (
                              <div
                                className="bg-slate-600 h-full"
                                style={{ width: `${(row.taxableUsd / Math.max(row.amountUsd, 1)) * 100}%` }}
                              />
                            )}
                            {row.trad401kUsd > 0 && (
                              <div
                                className="bg-orange-500 h-full"
                                style={{ width: `${(row.trad401kUsd / Math.max(row.amountUsd, 1)) * 100}%` }}
                              />
                            )}
                            {row.rothUsd > 0 && (
                              <div
                                className="bg-violet-600 h-full"
                                style={{ width: `${(row.rothUsd / Math.max(row.amountUsd, 1)) * 100}%` }}
                              />
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1 text-[10px] num leading-tight">
                            {row.trad401kUsd > 0 && (
                              <span className="px-1 py-0.5 rounded bg-orange-50 text-orange-800 font-semibold">
                                401k {fmtUsd(row.trad401kUsd, true)}
                              </span>
                            )}
                            {row.rothUsd > 0 && (
                              <span className="px-1 py-0.5 rounded bg-violet-50 text-violet-800 font-semibold">
                                Roth {fmtUsd(row.rothUsd, true)}
                              </span>
                            )}
                            {row.taxableUsd > 0 && (
                              <span className="px-1 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                                普通 {fmtUsd(row.taxableUsd, true)}
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="text-[10px] text-muted truncate num">
                          {row.short} · {row.annualCashDivUsd > 0 ? `息 ${fmtUsd(row.annualCashDivUsd, true)}` : '零分红'}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </section>

        {/* ==================== 2. CORE TWO-COLUMN: ACCOUNTING STATEMENT + ACA CLIFF RADAR ==================== */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT (7 cols): Personal Retirement Annual Accounting Statement (损益表) */}
          <section className="lg:col-span-7 min-w-0 rounded-xl bg-surface border border-slate-200/90 shadow-sm overflow-hidden">
            <div className="px-4 py-3 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-amber-300 shrink-0" />
                <div>
                  <h2 className="text-sm font-bold tracking-tight">
                    个人退休年度现金流与税负损益表（{plan.stateProfile.shortLabel} · {plan.household.shortLabel}）
                  </h2>
                </div>
              </div>
              <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border num ${acaBadgeStyle}`}>
                {plan.aca.fplPct.toFixed(0)}% FPL · {plan.aca.statusLabel}
              </span>
            </div>

            <div className="p-3.5 sm:p-4 space-y-4">
              {/* Accounting Table */}
              <div className="overflow-x-auto">
                <table className="w-full min-w-[330px] text-xs border-collapse">
                  <thead>
                    <tr className="border-b-2 border-slate-200 text-[11px] text-muted">
                      <th className="py-1.5 text-left font-semibold">会计科目 / 项目明细</th>
                      <th className="py-1.5 px-2 text-right font-semibold">年度金额</th>
                      <th className="py-1.5 text-right font-semibold">折合每月</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {/* SECTION A: CASH INFLOWS */}
                    <tr className="bg-emerald-50/55">
                      <td className="py-2 pl-2 font-bold text-emerald-950" colSpan={3}>
                        一、年度现金流入（收入 & 变现来源）
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 pl-3 sm:pl-4 text-slate-700">
                        <div className="font-medium text-ink">1. 分红收入（普通账户股票/ETF）</div>
                        <div className="text-[10.5px] text-muted num">
                          普通分红 {fmtUsd(plan.ordinaryDivUsd)} · 合格股息 {fmtUsd(plan.qualifiedDivUsd)}
                          {plan.rocDeferredUsd > 0 ? ` · ROC递延 ${fmtUsd(plan.rocDeferredUsd)}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right num font-semibold text-emerald-700">
                        +{fmtUsd(stockDividendInflowUsd)}
                      </td>
                      <td className="py-2 text-right num text-muted">
                        {fmtUsd(stockDividendInflowUsd / 12)}
                      </td>
                    </tr>

                    <tr>
                      <td className="py-2 pl-3 sm:pl-4 text-slate-700">
                        <div className="font-medium text-ink">2. 美债利息收入（SGOV / 国债）</div>
                        <div className="text-[10.5px] text-muted">全美 50 州免征州所得税</div>
                      </td>
                      <td className="py-2 px-2 text-right num font-semibold text-sky-700">
                        +{fmtUsd(bondInterestInflowUsd)}
                      </td>
                      <td className="py-2 text-right num text-muted">
                        {fmtUsd(bondInterestInflowUsd / 12)}
                      </td>
                    </tr>

                    <tr>
                      <td className="py-2 pl-3 sm:pl-4 text-slate-700">
                        <div className="font-medium text-ink">3. 卖出普通账户股票套现（补足生活费）</div>
                        <div className="text-[10.5px] text-muted num">
                          卖回本金 {fmtUsd(plan.sellBasisReturnUsd)}（0税0MAGI）+ 实现利得{' '}
                          {fmtUsd(plan.sellRealizedGainUsd)}（{Math.round(sellGainRatio * 100)}%浮盈）
                        </div>
                        {plan.taxableSellExceedsBalance && (
                          <div className="text-[10.5px] text-rose-700 font-semibold mt-0.5">
                            ⚠️ 普通账户余额不足，请调低 401k/Roth 或在底部展开「提款调节」动用 Roth！
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right num font-semibold text-blue-700">
                        +{fmtUsd(plan.requiredSellProceedsUsd)}
                      </td>
                      <td className="py-2 text-right num text-muted">
                        {fmtUsd(plan.requiredSellProceedsUsd / 12)}
                      </td>
                    </tr>

                    {(trad401kCashSpentUsd > 0 || plan.rothDrawUsd > 0) && (
                      <tr>
                        <td className="py-2 pl-3 sm:pl-4 text-slate-700">
                          <div className="font-medium text-ink">4. 退休账户提取补生活费</div>
                          <div className="text-[10.5px] text-muted num">
                            {trad401kCashSpentUsd > 0 && `传统 401k ${fmtUsd(trad401kCashSpentUsd)}（计普通税）`}
                            {trad401kCashSpentUsd > 0 && plan.rothDrawUsd > 0 && ' · '}
                            {plan.rothDrawUsd > 0 && `Roth ${fmtUsd(plan.rothDrawUsd)}（0税0MAGI）`}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right num font-semibold text-violet-700">
                          +{fmtUsd(trad401kCashSpentUsd + plan.rothDrawUsd)}
                        </td>
                        <td className="py-2 text-right num text-muted">
                          {fmtUsd((trad401kCashSpentUsd + plan.rothDrawUsd) / 12)}
                        </td>
                      </tr>
                    )}

                    <tr className="bg-slate-50 font-bold border-t border-slate-200">
                      <td className="py-2 pl-2 text-ink">
                        现金流入总计（Total Inflow）
                        {plan.shelteredCashDivUsd > 0 && (
                          <span className="block sm:inline sm:ml-2 text-[10.5px] font-normal text-violet-700 num">
                            另含 401k/Roth 账内免税滚存息 +{fmtUsd(plan.shelteredCashDivUsd)}/年
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2 text-right num text-sm text-ink">
                        {fmtUsd(totalCashInflowUsd)}
                      </td>
                      <td className="py-2 text-right num text-slate-700">
                        {fmtUsd(totalCashInflowUsd / 12)}
                      </td>
                    </tr>

                    {/* SECTION B: MANDATORY OUTFLOWS (TAXES + ACA HEALTHCARE) */}
                    <tr className="bg-rose-50/55">
                      <td className="py-2 pl-2 font-bold text-rose-950" colSpan={3}>
                        二、年度刚性支出（所得税 & 医保）
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2 pl-3 sm:pl-4 text-slate-700">
                        <div className="font-medium text-ink">1. 联邦净所得税（AGI {fmtUsd(plan.agiUsd, true)}）</div>
                        <div className="text-[10.5px] text-muted num">
                          普通税 {fmtUsd(plan.federalOrdTaxUsd)} · 利得/股息税{' '}
                          {fmtUsd(plan.federalPrefTaxUsd + plan.federalCollectibleTaxUsd)}
                          {plan.niitTaxUsd > 0 ? ` · NIIT ${fmtUsd(plan.niitTaxUsd)}` : ''}
                          {plan.childTaxCreditUsd > 0 ? ` · 娃抵 -${fmtUsd(plan.childTaxCreditUsd)}` : ''}
                        </div>
                      </td>
                      <td
                        className={`py-2 px-2 text-right num font-semibold ${
                          plan.netFederalTaxUsd === 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {plan.netFederalTaxUsd === 0 ? '$0' : `-${fmtUsd(plan.netFederalTaxUsd)}`}
                      </td>
                      <td className="py-2 text-right num text-muted">
                        {plan.netFederalTaxUsd === 0 ? '$0' : `-${fmtUsd(plan.netFederalTaxUsd / 12)}`}
                      </td>
                    </tr>

                    <tr>
                      <td className="py-2 pl-3 sm:pl-4 text-slate-700">
                        <div className="font-medium text-ink">2. 州 / 市所得税（{plan.stateProfile.shortLabel}）</div>
                        <div className="text-[10.5px] text-muted">
                          {plan.stateLocalTaxUsd === 0 ? '免州所得税 / 未触及起征线' : plan.stateProfile.name}
                        </div>
                      </td>
                      <td
                        className={`py-2 px-2 text-right num font-semibold ${
                          plan.stateLocalTaxUsd === 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {plan.stateLocalTaxUsd === 0 ? '$0' : `-${fmtUsd(plan.stateLocalTaxUsd)}`}
                      </td>
                      <td className="py-2 text-right num text-muted">
                        {plan.stateLocalTaxUsd === 0 ? '$0' : `-${fmtUsd(plan.stateLocalTaxUsd / 12)}`}
                      </td>
                    </tr>

                    <tr>
                      <td className="py-2 pl-3 sm:pl-4 text-slate-700">
                        <div className="font-medium text-ink">
                          3. 奥巴马医保（ACA）实付保费
                          {plan.aca.annualSubsidySavedUsd > 0 && (
                            <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold num">
                              政府补贴省 {fmtUsd(plan.aca.annualSubsidySavedUsd)}/年
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-muted num">
                          原价 {fmtUsd(plan.aca.fullStickerAnnualUsd)}/年 · {plan.aca.csrTierLabel}
                          {plan.household.children > 0 ? ` · ${plan.aca.kidsCoverageNote}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right num font-semibold text-violet-700">
                        -{fmtUsd(plan.aca.actualOutOfPocketAnnualUsd)}
                      </td>
                      <td className="py-2 text-right num text-muted">
                        -{fmtUsd(plan.aca.actualOutOfPocketAnnualUsd / 12)}
                      </td>
                    </tr>

                    <tr className="bg-slate-50 font-bold border-t border-slate-200">
                      <td className="py-2 pl-2 text-rose-900">
                        税费 + 医保扣项合计
                        <span className="ml-2 text-[10.5px] font-normal text-muted num">
                          （综合摩擦率 {fmtPct(totalMandatoryOutflowUsd / Math.max(totalCashInflowUsd, 1), 1)}）
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right num text-sm text-rose-700">
                        -{fmtUsd(totalMandatoryOutflowUsd)}
                      </td>
                      <td className="py-2 text-right num text-rose-700">
                        -{fmtUsd(totalMandatoryOutflowUsd / 12)}
                      </td>
                    </tr>

                    {/* SECTION C: NET DISPOSABLE INCOME */}
                    <tr className="bg-slate-900 text-white font-bold">
                      <td className="py-3 pl-3 rounded-bl-lg">
                        <div className="text-xs sm:text-sm">三、扣完所得税 & 医保后 · 剩余可支配收入</div>
                        <div className="text-[10.5px] text-slate-300 font-normal num mt-0.5">
                          税后现金 {fmtUsd(totalCashInflowUsd - plan.totalTaxUsd)} − 医保 {fmtUsd(plan.aca.actualOutOfPocketAnnualUsd)}
                          {plan.divSurplusAfterLivingUsd > 0 && extraSellWhatIfUsd === 0
                            ? `（分红超额结余 +${fmtUsd(plan.divSurplusAfterLivingUsd)}）`
                            : ''}
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right num text-base sm:text-lg text-emerald-300 whitespace-nowrap">
                        {fmtUsd(netDisposableIncomeUsd)}
                      </td>
                      <td className="py-3 pr-2 text-right num text-xs sm:text-sm text-amber-300 rounded-br-lg whitespace-nowrap">
                        {fmtUsd(netDisposableIncomeUsd / 12)}/月
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Compact ACA Cliff Verdict Banner right under Income Statement */}
              <div
                className={`rounded-lg border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                  plan.aca.magiHeadroomUsd >= 0
                    ? 'bg-emerald-50/80 border-emerald-200 text-emerald-950'
                    : 'bg-rose-50/80 border-rose-200 text-rose-950'
                }`}
              >
                <div className="flex items-start gap-2 min-w-0">
                  {plan.aca.magiHeadroomUsd >= 0 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <div className="num leading-relaxed">
                    {plan.aca.magiHeadroomUsd >= 0 ? (
                      <>
                        <strong>医保补贴安全：</strong>距 400% 断崖线（{fmtUsd(plan.aca.cliff400Usd)}）还有{' '}
                        <strong>{fmtUsd(plan.aca.magiHeadroomUsd)}</strong> MAGI 余量 → 最多还能额外多卖{' '}
                        <strong className="underline">{fmtUsd(plan.aca.extraSellBeforeCliffUsd)}</strong> 股票！
                      </>
                    ) : (
                      <>
                        <strong>已跌出 400% 断崖：</strong>超线 <strong>{fmtUsd(-plan.aca.magiHeadroomUsd)}</strong>{' '}
                        MAGI（痛失 {fmtUsd(plan.aca.cliffPenaltyAt400Usd)}/年补贴），需少卖{' '}
                        <strong className="underline">{fmtUsd(-plan.aca.extraSellBeforeCliffUsd)}</strong> 股票或用 Roth 补生活费。
                      </>
                    )}
                  </div>
                </div>
                {plan.aca.magiHeadroomUsd < 2_000 && plan.rothCapitalUsd > 0 && (
                  <button
                    type="button"
                    onClick={handleAutoRothToSaveCliff}
                    className="px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-semibold shrink-0"
                  >
                    🛡️ 一键用 Roth 补差救回补贴
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* RIGHT (5 cols): Visual Radar (ACA Cliff Curve / Cashflow Waterfall Switcher) + Extra Sell Stress Test */}
          <section className="lg:col-span-5 min-w-0 rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setRightChartTab('aca')}
                  className={`px-2.5 py-1 rounded-md transition-colors inline-flex items-center gap-1 ${
                    rightChartTab === 'aca' ? 'bg-white text-rose-700 shadow-sm' : 'text-slate-600 hover:text-ink'
                  }`}
                >
                  <HeartPulse className="w-3.5 h-3.5" />
                  <span>ACA 断崖雷达</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRightChartTab('waterfall')}
                  className={`px-2.5 py-1 rounded-md transition-colors inline-flex items-center gap-1 ${
                    rightChartTab === 'waterfall' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-ink'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>现金流瀑布图</span>
                </button>
              </div>
              <span className="text-[11px] text-muted num">
                MAGI {fmtUsd(plan.acaMagiUsd, true)} / 崖 {fmtUsd(plan.aca.cliff400Usd, true)}
              </span>
            </div>

            {rightChartTab === 'aca' ? (
              <PlotlyChart data={acaCliffChart.traces} layout={acaCliffChart.layout} height={305} />
            ) : (
              <PlotlyChart data={cashflowWaterfallChart.traces} layout={cashflowWaterfallChart.layout} height={305} />
            )}

            {/* Compact Extra-Sale Cliff Stress Test */}
            <div className="rounded-lg bg-amber-50/75 border border-amber-200/90 p-3 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                <span className="font-bold text-amber-950">🧪 额外多卖股票测试（买车/旅游）</span>
                <div className="flex items-center gap-2 num">
                  <strong className="text-amber-800">+{fmtUsd(extraSellWhatIfUsd)}</strong>
                  {extraSellWhatIfUsd > 0 && (
                    <button
                      type="button"
                      onClick={() => setExtraSellWhatIfUsd(0)}
                      className="text-[11px] underline text-amber-700"
                    >
                      归零
                    </button>
                  )}
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={250_000}
                step={5_000}
                value={extraSellWhatIfUsd}
                onChange={(e) => setExtraSellWhatIfUsd(Number(e.target.value))}
                className="w-full accent-amber-600"
              />
              <div className="flex justify-between text-[10.5px] text-amber-900/80 num">
                <span>滑过即看何时触发 400% 断崖</span>
                <span>原价保费 {fmtUsd(plan.aca.fullStickerAnnualUsd)}/年</span>
              </div>
            </div>
          </section>
        </div>

        {/* ==================== 3. COLLAPSIBLE SECONDARY PANELS (Hidden by default for clean focus!) ==================== */}
        <div className="space-y-3">
          {/* Collapsible 1: All 10 US States Purchasing Power & Tax+ACA Comparison */}
          <section className="rounded-xl bg-surface border border-slate-200/90 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowStateCompare((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 transition-colors"
            >
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs min-w-0">
                <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                  <Building2 className="w-4 h-4 text-blue-600 shrink-0" />
                  全美 10 大热门州/市横评（税保后购买力 × 🍜 中餐与华人社区）
                </span>
                <span className="text-muted num text-[11px]">
                  当前 {plan.stateProfile.shortLabel} 综合第 {selectedStateRankRow.rank}/10（{selectedStateRankRow.overallScore}分 · 等效{' '}
                  <strong className="text-ink">{fmtUsd(selectedStateRankRow.powerUsd, true)}</strong> · 中餐 {plan.stateProfile.chineseScore.toFixed(1)}/10）· 榜首{' '}
                  {topPowerState.sp.stateProfile.shortLabel}（{topPowerState.overallScore}分 · 等效{' '}
                  <strong className="text-emerald-700">{fmtUsd(topPowerState.powerUsd, true)}</strong> · 中餐 {topPowerState.sp.stateProfile.chineseScore.toFixed(1)}）
                </span>
              </div>
              {showStateCompare ? (
                <ChevronUp className="w-4 h-4 text-muted shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-muted shrink-0" />
              )}
            </button>

            {showStateCompare && (
              <div className="px-3.5 sm:px-5 pb-4 pt-2.5 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex flex-wrap rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setStateChartMetric('overall')}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        stateChartMetric === 'overall'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-ink'
                      }`}
                    >
                      🏆 购买力 × 中餐社区四象限
                    </button>
                    <button
                      type="button"
                      onClick={() => setStateChartMetric('power')}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        stateChartMetric === 'power'
                          ? 'bg-teal-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-ink'
                      }`}
                    >
                      💎 纯购买力排名
                    </button>
                    <button
                      type="button"
                      onClick={() => setStateChartMetric('cost')}
                      className={`px-2.5 py-1 rounded-md transition-colors ${
                        stateChartMetric === 'cost'
                          ? 'bg-blue-600 text-white shadow-sm'
                          : 'text-slate-600 hover:text-ink'
                      }`}
                    >
                      💸 税费 + 医保支出
                    </button>
                  </div>
                  <span className="text-[11px] text-muted">
                    综合分 = 60% 税保后等效购买力 + 40% 中餐与华人社区（大华99/正宗中餐/中文医疗）
                  </span>
                </div>

                {stateChartMetric === 'overall' ? (
                  <PlotlyChart data={stateOverallChart.traces} layout={stateOverallChart.layout} height={310} />
                ) : stateChartMetric === 'power' ? (
                  <PlotlyChart data={statePowerChart.traces} layout={statePowerChart.layout} height={295} />
                ) : (
                  <PlotlyChart data={stateComparisonChart.traces} layout={stateComparisonChart.layout} height={295} />
                )}

                <div className="sm:hidden text-[10.5px] text-muted">← 左右滑动查看完整 10 城购买力 + 中餐社区明细 →</div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-muted text-left">
                        <th className="py-2 pr-2 font-semibold">综合排名 · 州 / 代表城市</th>
                        <th className="py-2 px-2 font-semibold text-right">税+医保</th>
                        <th className="py-2 px-2 font-semibold text-right">税保后剩余</th>
                        <th className="py-2 px-2 font-semibold text-right">等效购买力 (COL)</th>
                        <th className="py-2 px-2 font-semibold text-left">🍜 中餐 & 华人社区</th>
                        <th className="py-2 pl-2 font-semibold text-right">华人综合评价</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 num">
                      {allStateRankings.map((r) => {
                        const sp = r.sp
                        const isSel = sp.stateId === stateId
                        const diffPct =
                          selectedStateRankRow.powerUsd > 0
                            ? r.powerUsd / selectedStateRankRow.powerUsd - 1
                            : 0
                        return (
                          <tr
                            key={sp.stateId}
                            onClick={() => setStateId(sp.stateId)}
                            className={`cursor-pointer transition-colors ${
                              isSel ? 'bg-blue-50/80 font-semibold' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2 pr-2 font-sans">
                              <span className="inline-block w-5 text-[11px] font-bold num text-muted">
                                #{r.rank}
                              </span>
                              <span className="font-semibold text-ink">
                                {isSel ? '★ ' : ''}
                                {sp.stateProfile.name}
                              </span>
                            </td>
                            <td
                              className="py-2 px-2 text-right text-rose-700"
                              title={`联邦税 ${fmtUsd(sp.netFederalTaxUsd)} + 州税 ${fmtUsd(sp.stateLocalTaxUsd)} + 医保 ${fmtUsd(sp.aca.actualOutOfPocketAnnualUsd)}`}
                            >
                              -{fmtUsd(sp.totalTaxPlusHealthUsd)}
                            </td>
                            <td className="py-2 px-2 text-right font-semibold text-ink">
                              {fmtUsd(r.netDisp)}
                            </td>
                            <td className="py-2 px-2 text-right">
                              <span className="font-bold text-emerald-800">{fmtUsd(r.powerUsd)}</span>
                              <span className="text-[10px] text-muted ml-1">
                                ({sp.stateProfile.colIndex.toFixed(2)}x)
                              </span>
                              {!isSel && (
                                <span
                                  className={`block text-[10px] font-semibold ${
                                    diffPct >= 0 ? 'text-emerald-700' : 'text-rose-600'
                                  }`}
                                >
                                  较当前 {diffPct >= 0 ? '+' : ''}
                                  {Math.round(diffPct * 100)}%
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2 font-sans" title={sp.stateProfile.chineseNote}>
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`num font-bold text-[11px] ${
                                    sp.stateProfile.chineseScore >= 9
                                      ? 'text-emerald-700'
                                      : sp.stateProfile.chineseScore >= 8
                                      ? 'text-teal-700'
                                      : sp.stateProfile.chineseScore >= 7
                                      ? 'text-amber-700'
                                      : 'text-rose-600'
                                  }`}
                                >
                                  {sp.stateProfile.chineseScore.toFixed(1)}/10
                                </span>
                                <span className="text-[11px] text-ink font-medium">
                                  {sp.stateProfile.chineseTag}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 pl-2 text-right font-sans">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${r.gradeTone}`}
                              >
                                {r.overallScore}分 · {r.grade}
                              </span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          {/* Collapsible 2: 2-Person vs 3-Person Family Comparator */}
          <section className="rounded-xl bg-surface border border-slate-200/90 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowFamilyCompare((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 transition-colors"
            >
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs min-w-0">
                <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                  <Users className="w-4 h-4 text-teal-600 shrink-0" />
                  二人之家 vs 三口之家实时对照（加 1 个娃对税与医保的影响）
                </span>
                <span className="text-muted num text-[11px]">
                  保费变化 {kidPremiumDelta <= 0 ? `省 ${fmtUsd(-kidPremiumDelta)}/年` : `+${fmtUsd(kidPremiumDelta)}/年`} · 所得税 {kidTaxDelta <= 0 ? fmtUsd(kidTaxDelta) : `+${fmtUsd(kidTaxDelta)}`} · 断崖卖股空间 +{fmtUsd(Math.max(0, kidExtraSellGain))}
                </span>
              </div>
              {showFamilyCompare ? (
                <ChevronUp className="w-4 h-4 text-muted shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-muted shrink-0" />
              )}
            </button>

            {showFamilyCompare && (
              <div className="px-3.5 sm:px-5 pb-4 pt-2 border-t border-slate-100 space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {[
                    { title: '👫 夫妻二人之家 (2人 · MFJ)', p: couplePlan, key: '2_couple' as HouseholdPreset },
                    { title: '👨‍👩‍👦 夫妻 + 1娃 三口之家 (3人 · MFJ)', p: family3Plan, key: '3_family' as HouseholdPreset },
                  ].map(({ title, p, key }) => {
                    const selected = householdPreset === key
                    return (
                      <div
                        key={key}
                        onClick={() => setHouseholdPreset(key)}
                        className={`cursor-pointer rounded-xl border p-3.5 space-y-2.5 transition-all ${
                          selected
                            ? 'bg-teal-50/40 border-teal-500 ring-1 ring-teal-500/30'
                            : 'bg-slate-50/60 border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="text-sm font-bold text-ink">{title}</span>
                          <span
                            className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full num ${
                              p.aca.status === 'over_cliff'
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {p.aca.fplPct.toFixed(0)}% FPL
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs num">
                          <div className="rounded-lg bg-white border border-slate-200/80 p-2">
                            <div className="text-[10px] text-muted">400% 悬崖线</div>
                            <div className="font-bold text-ink mt-0.5">{fmtUsd(p.aca.cliff400Usd)}</div>
                          </div>
                          <div className="rounded-lg bg-white border border-slate-200/80 p-2">
                            <div className="text-[10px] text-muted">年缴所得税</div>
                            <div className="font-bold text-rose-700 mt-0.5">{fmtUsd(p.totalTaxUsd)}</div>
                          </div>
                          <div className="rounded-lg bg-white border border-slate-200/80 p-2">
                            <div className="text-[10px] text-muted">医保实付 / 年省</div>
                            <div className="font-bold text-ink mt-0.5">
                              {fmtUsd(p.aca.actualOutOfPocketAnnualUsd)}{' '}
                              <span className="text-emerald-700 text-[10.5px]">
                                (省{fmtUsd(p.aca.annualSubsidySavedUsd, true)})
                              </span>
                            </div>
                          </div>
                          <div className="rounded-lg bg-white border border-slate-200/80 p-2">
                            <div className="text-[10px] text-muted">
                              {p.aca.magiHeadroomUsd >= 0 ? '还能多卖多少股' : '超崖需少卖'}
                            </div>
                            <div
                              className={`font-bold mt-0.5 ${
                                p.aca.magiHeadroomUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {p.aca.magiHeadroomUsd >= 0
                                ? `+${fmtUsd(p.aca.extraSellBeforeCliffUsd)}`
                                : fmtUsd(p.aca.extraSellBeforeCliffUsd)}
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="rounded-lg bg-slate-900 text-white px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs num">
                  <span className="font-semibold text-amber-300">💡 同组合「二人 → 三口之家」净变化：</span>
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1">
                      {kidPremiumDelta <= 0 ? (
                        <ArrowDownRight className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <ArrowUpRight className="w-3.5 h-3.5 text-rose-400" />
                      )}
                      保费：
                      <strong className={kidPremiumDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {kidPremiumDelta <= 0 ? `省 ${fmtUsd(-kidPremiumDelta)}/年` : `+${fmtUsd(kidPremiumDelta)}/年`}
                      </strong>
                    </span>
                    <span>
                      税负：
                      <strong className={kidTaxDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                        {kidTaxDelta <= 0 ? `${fmtUsd(kidTaxDelta)}/年` : `+${fmtUsd(kidTaxDelta)}/年`}
                      </strong>
                    </span>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Collapsible 3: Advanced Parameters + 401k/Roth Draw + Individual Ticker Overrides */}
          <section className="rounded-xl bg-surface border border-slate-200/90 shadow-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvancedEditor((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 transition-colors"
            >
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs min-w-0">
                <span className="inline-flex items-center gap-1.5 font-bold text-ink">
                  <Sliders className="w-4 h-4 text-slate-700 shrink-0" />
                  高级设置 & 手动微调持仓（{holdings.length} 只标的 · 401k/Roth 当年提款 · 浮盈比例 · 年龄 · HSA）
                </span>
                <span className="text-muted num text-[11px]">
                  浮盈 {Math.round(sellGainRatio * 100)}% · {adultAge}岁 · HSA {useHsaDeduction ? '已启' : '未启'}
                  {plan.trad401kDrawUsd > 0 ? ` · 401k动用 ${fmtUsd(plan.trad401kDrawUsd, true)}` : ''}
                  {plan.rothDrawUsd > 0 ? ` · Roth提取 ${fmtUsd(plan.rothDrawUsd, true)}` : ''}
                </span>
              </div>
              {showAdvancedEditor ? (
                <ChevronUp className="w-4 h-4 text-muted shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-muted shrink-0" />
              )}
            </button>

            {showAdvancedEditor && (
              <div className="px-3.5 sm:px-5 pb-5 pt-3 border-t border-slate-100 space-y-4">
                {/* Advanced Tax & Age & HSA & Draw Sliders */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="font-semibold text-slate-700">卖股浮盈比例</span>
                      <span className="num font-bold text-amber-700">{Math.round(sellGainRatio * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={0.85}
                      step={0.05}
                      value={sellGainRatio}
                      onChange={(e) => setSellGainRatio(Number(e.target.value))}
                      className="w-full accent-amber-600"
                    />
                    <div className="text-[10.5px] text-muted">SpecID 卖高成本批次可低至 20–30%，默认 45%</div>
                  </div>

                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="font-semibold text-slate-700">大人年龄（决定医保基准原价）</span>
                      <span className="num font-bold text-ink">{adultAge} 岁</span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={64}
                      step={1}
                      value={adultAge}
                      onChange={(e) => setAdultAge(Number(e.target.value))}
                      className="w-full accent-teal-600"
                    />
                    <div className="text-[10.5px] text-muted">年龄越大保费原价越贵，落在补贴区内省钱也越多</div>
                  </div>

                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-ink">启用 HSA 税前抵扣</div>
                      <div className="text-[10.5px] text-muted mt-0.5">
                        直接 1:1 降 ACA MAGI（{plan.household.size >= 2 ? '-$8,750/年' : '-$4,400/年'}）
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUseHsaDeduction((v) => !v)}
                      className={`px-3 py-1.5 rounded-full text-xs font-bold shrink-0 ${
                        useHsaDeduction ? 'bg-emerald-600 text-white' : 'bg-white border border-slate-300 text-slate-600'
                      }`}
                    >
                      {useHsaDeduction ? '已启用' : '未启用'}
                    </button>
                  </div>

                  {/* 401(k) Annual Draw / Conversion */}
                  <div className="rounded-lg bg-orange-50/45 border border-orange-200 p-3 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="font-semibold text-orange-950">🟧 今年动用传统 401(k)</span>
                      <span className="num font-bold text-orange-800">{fmtUsd(plan.trad401kDrawUsd)}/年</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.min(plan.trad401kCapitalUsd, 200_000)}
                      step={2_000}
                      disabled={plan.trad401kCapitalUsd <= 0}
                      value={Math.min(plan.trad401kCapitalUsd, trad401kDrawUsd)}
                      onChange={(e) => setTrad401kDrawUsd(Number(e.target.value))}
                      className="w-full accent-orange-500"
                    />
                    <div className="flex items-center justify-between gap-1 text-[10.5px]">
                      <div className="inline-flex rounded border border-orange-200 bg-white p-0.5">
                        <button
                          type="button"
                          onClick={() => setTrad401kIsConversion(false)}
                          className={`px-1.5 py-0.5 rounded ${!trad401kIsConversion ? 'bg-orange-600 text-white' : 'text-slate-600'}`}
                        >
                          提取花销
                        </button>
                        <button
                          type="button"
                          onClick={() => setTrad401kIsConversion(true)}
                          className={`px-1.5 py-0.5 rounded ${trad401kIsConversion ? 'bg-orange-600 text-white' : 'text-slate-600'}`}
                        >
                          转Roth阶梯
                        </button>
                      </div>
                      <span className="text-orange-900/75">计普通税 · 免NIIT</span>
                    </div>
                  </div>

                  {/* Roth Annual Tax-Free Draw */}
                  <div className="rounded-lg bg-violet-50/45 border border-violet-200 p-3 space-y-1.5">
                    <div className="flex justify-between">
                      <span className="font-semibold text-violet-950">🟣 今年 Roth 免税取出</span>
                      <span className="num font-bold text-violet-800">{fmtUsd(plan.rothDrawUsd)}/年</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.min(plan.rothCapitalUsd, targetNetLivingUsd)}
                      step={2_000}
                      disabled={plan.rothCapitalUsd <= 0}
                      value={Math.min(plan.rothCapitalUsd, rothDrawUsd)}
                      onChange={(e) => setRothDrawUsd(Number(e.target.value))}
                      className="w-full accent-violet-600"
                    />
                    <div className="text-[10.5px] text-violet-900/80">0% 税 · $0 MAGI，防医保断崖王牌</div>
                  </div>
                </div>

                {/* Individual Holding Fine-Tuning Grid */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-ink">
                      每只标的独立仓位与 401(k) / Roth 手动微调
                    </span>
                    <div className="flex items-center gap-2">
                      {!autoLocationMode && (
                        <button
                          type="button"
                          onClick={handleRestoreOptimalPlacement}
                          className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded hover:bg-amber-100"
                        >
                          恢复系统最优摆放
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {holdings.map((h) => {
                      const row = plan.holdingRows.find((r) => r.ticker === h.ticker)
                      const weightPct = totalCapitalUsd > 0 ? h.amountUsd / totalCapitalUsd : 0
                      const isSplitOpen = !!expandedSplitTickers[h.ticker]
                      return (
                        <div
                          key={h.ticker}
                          className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: h.color }}
                              />
                              <span className="text-xs font-bold text-ink">{h.ticker}</span>
                              <span className="text-[11px] text-muted truncate">{h.short}</span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <div className="inline-flex rounded border border-slate-200 bg-slate-50 p-0.5 text-[10px] font-semibold">
                                <button
                                  type="button"
                                  onClick={() => handleSetHoldingShellAll(h.ticker, 'taxable')}
                                  className={`px-1.5 py-0.5 rounded ${h.shell === 'taxable' ? 'bg-slate-800 text-white' : 'text-slate-600'}`}
                                >
                                  普通
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSetHoldingShellAll(h.ticker, 'trad401k')}
                                  className={`px-1.5 py-0.5 rounded ${h.shell === 'trad401k' ? 'bg-orange-600 text-white' : 'text-orange-700'}`}
                                >
                                  401k
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSetHoldingShellAll(h.ticker, 'roth')}
                                  className={`px-1.5 py-0.5 rounded ${h.shell === 'roth' ? 'bg-violet-600 text-white' : 'text-violet-700'}`}
                                >
                                  Roth
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedSplitTickers((p) => ({ ...p, [h.ticker]: !p[h.ticker] }))
                                  }
                                  className={`px-1.5 py-0.5 rounded ${
                                    isSplitOpen || h.shell === 'mixed' ? 'bg-sky-600 text-white' : 'text-sky-700'
                                  }`}
                                >
                                  分账
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoveHolding(h.ticker)}
                                className="text-slate-400 hover:text-rose-600 p-0.5"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <input
                              type="range"
                              min={0}
                              max={maxPerHoldingSlider}
                              step={5_000}
                              value={Math.min(maxPerHoldingSlider, h.amountUsd)}
                              onChange={(e) => handleHoldingAmount(h.ticker, Number(e.target.value))}
                              className="flex-1 min-w-0 accent-blue-600"
                            />
                            <div className="text-right num shrink-0 w-20">
                              <div className="text-xs font-bold text-ink">{fmtUsd(h.amountUsd, true)}</div>
                              <div className="text-[10px] text-muted">{fmtPct(weightPct, 1)}</div>
                            </div>
                          </div>

                          {isSplitOpen && h.amountUsd > 0 && (
                            <div className="pt-1.5 border-t border-slate-100 space-y-1.5 text-[11px]">
                              <div>
                                <div className="flex justify-between text-orange-800">
                                  <span>🟧 401(k)</span>
                                  <span className="num font-bold">{fmtUsd(h.trad401kUsd)}</span>
                                </div>
                                <input
                                  type="range"
                                  min={0}
                                  max={h.amountUsd}
                                  step={5_000}
                                  value={h.trad401kUsd}
                                  onChange={(e) => handleHolding401kAmount(h.ticker, Number(e.target.value))}
                                  className="w-full accent-orange-500"
                                />
                              </div>
                              <div>
                                <div className="flex justify-between text-violet-800">
                                  <span>🟣 Roth</span>
                                  <span className="num font-bold">{fmtUsd(h.rothUsd)}</span>
                                </div>
                                <input
                                  type="range"
                                  min={0}
                                  max={h.amountUsd}
                                  step={5_000}
                                  value={h.rothUsd}
                                  onChange={(e) => handleHoldingRothAmount(h.ticker, Number(e.target.value))}
                                  className="w-full accent-violet-600"
                                />
                              </div>
                              <div className="text-[10px] text-slate-500 num">
                                🟦 剩余留普通账户：{fmtUsd(h.taxableUsd)}
                              </div>
                            </div>
                          )}

                          <div className="flex flex-wrap justify-between text-[10.5px] num text-slate-600">
                            <span>
                              {h.taxableUsd > 0 && `普${fmtUsd(h.taxableUsd, true)} `}
                              {h.trad401kUsd > 0 && <strong className="text-orange-700">401k:{fmtUsd(h.trad401kUsd, true)} </strong>}
                              {h.rothUsd > 0 && <strong className="text-violet-700">Roth:{fmtUsd(h.rothUsd, true)}</strong>}
                            </span>
                            {row && row.suggestedSellUsd > 0 ? (
                              <span className="text-amber-700 font-semibold">
                                年卖 {fmtUsd(row.suggestedSellUsd, true)}
                              </span>
                            ) : (
                              <span className="text-slate-400">息 {fmtUsd(row?.annualCashDivUsd || 0, true)}</span>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {availableToAdd.length > 0 && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2">
                      <select
                        value={addTickerChoice}
                        onChange={(e) => setAddTickerChoice(e.target.value)}
                        className="w-full sm:flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-ink"
                      >
                        {availableToAdd.map((tk) => (
                          <option key={tk} value={tk}>
                            {tk} · {ASSET_TAX_CATALOG[tk].name} ({ASSET_TAX_CATALOG[tk].taxTag})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAddHolding}
                        className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        添加标的
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
          </>
        )}
      </div>
    </div>
  )
}
