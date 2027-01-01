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
  HeartPulse,
  Info,
  Landmark,
  PiggyBank,
  Plus,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react'
import { PlotlyChart } from './PlotlyChart'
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
  RETIREMENT_V9_WEIGHTS,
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

const DEFAULT_CAPITAL_USD = 2_600_000
const DEFAULT_NET_LIVING_USD = 152_000

export const TaxPlanningView: React.FC<TaxPlanningViewProps> = ({
  wealthSolverWeights,
  wealthStrategyName,
}) => {
  // Portfolio holdings (each independently slidable, plus master total capital slider)
  const [holdings, setHoldings] = useState<HoldingItem[]>(() =>
    buildPortfolioFromWeights(RETIREMENT_V9_WEIGHTS, DEFAULT_CAPITAL_USD, false)
  )
  const [importBanner, setImportBanner] = useState<string>(
    '默认载入「退休永续 · v9 推荐仓位」（$2.60M），可随时一键拷贝实时仓位或单独拖动每只标的滑块'
  )
  const [syncedRetirement, setSyncedRetirement] = useState<SyncedRetirementPayload | null>(() => {
    try {
      const raw = window.localStorage.getItem('ark_retirement_portfolio_v1')
      return raw ? (JSON.parse(raw) as SyncedRetirementPayload) : null
    } catch {
      return null
    }
  })

  // Listen to live portfolio broadcasts from embedded 退休永续 iframe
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
        } catch {
          // ignore
        }
      }
    }
    window.addEventListener('message', onMessage)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('message', onMessage)
      window.removeEventListener('storage', onStorage)
    }
  }, [])

  // Planning assumptions
  const [stateId, setStateId] = useState<UsStateId>('WA')
  const [householdPreset, setHouseholdPreset] = useState<HouseholdPreset>('3_family')
  const [targetNetLivingUsd, setTargetNetLivingUsd] = useState<number>(DEFAULT_NET_LIVING_USD)
  const [sellGainRatio, setSellGainRatio] = useState<number>(0.45) // 45% steady-state gain ratio; lower to ~25% for SpecID high-cost lots
  const [adultAge, setAdultAge] = useState<number>(40)
  const [useHsaDeduction, setUseHsaDeduction] = useState<boolean>(false)
  const [extraSellWhatIfUsd, setExtraSellWhatIfUsd] = useState<number>(0)
  const [addTickerChoice, setAddTickerChoice] = useState<string>('SPY')

  // 401(k) & Roth Account Allocation & Annual Draw Controls
  const [budget401kUsd, setBudget401kUsd] = useState<number>(600_000)
  const [budgetRothUsd, setBudgetRothUsd] = useState<number>(300_000)
  const [showBudgetHelper, setShowBudgetHelper] = useState<boolean>(false)
  const [expandedSplitTickers, setExpandedSplitTickers] = useState<Record<string, boolean>>({})
  const [trad401kDrawUsd, setTrad401kDrawUsd] = useState<number>(0)
  const [trad401kIsConversion, setTrad401kIsConversion] = useState<boolean>(false)
  const [rothDrawUsd, setRothDrawUsd] = useState<number>(0)

  const totalCapitalUsd = useMemo(
    () => holdings.reduce((acc, h) => acc + Math.max(0, h.amountUsd), 0),
    [holdings]
  )

  // Master Total Capital Slider -> proportionally scales every holding AND its Taxable/401k/Roth split
  const handleScaleTotalCapital = (nextTotal: number) => {
    const cleanNext = Math.max(100_000, Math.round(nextTotal / 25_000) * 25_000)
    if (totalCapitalUsd <= 0) {
      setHoldings(buildPortfolioFromWeights(RETIREMENT_V9_WEIGHTS, cleanNext, false))
      return
    }
    const factor = cleanNext / totalCapitalUsd
    setHoldings((prev) =>
      prev.map((h) => {
        const nextTax = Math.round((h.taxableUsd * factor) / 1000) * 1000
        const next401k = Math.round((h.trad401kUsd * factor) / 1000) * 1000
        const nextRoth = Math.round((h.rothUsd * factor) / 1000) * 1000
        return normalizeHoldingBuckets(h, nextTax, next401k, nextRoth)
      })
    )
  }

  // Per-holding total slider -> preserves existing Taxable / 401k / Roth split ratio!
  const handleHoldingAmount = (ticker: string, nextAmount: number) => {
    const cleanNext = Math.max(0, Math.round(nextAmount / 5000) * 5000)
    setHoldings((prev) =>
      prev.map((h) => {
        if (h.ticker !== ticker) return h
        if (h.amountUsd <= 0) {
          return normalizeHoldingBuckets(h, cleanNext, 0, 0)
        }
        const k401Ratio = h.trad401kUsd / h.amountUsd
        const rothRatio = h.rothUsd / h.amountUsd
        const next401k = Math.min(cleanNext, Math.round((cleanNext * k401Ratio) / 1000) * 1000)
        const nextRoth = Math.min(cleanNext - next401k, Math.round((cleanNext * rothRatio) / 1000) * 1000)
        const nextTax = Math.max(0, cleanNext - next401k - nextRoth)
        return normalizeHoldingBuckets(h, nextTax, next401k, nextRoth)
      })
    )
  }

  // Quick 1-click full placement of a holding into Taxable / 401(k) / Roth
  const handleSetHoldingShellAll = (ticker: string, target: 'taxable' | 'trad401k' | 'roth') => {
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

  // Fine-grained per-holding dollar adjustment for Traditional 401(k)/IRA (keeps total holding constant!)
  const handleHolding401kAmount = (ticker: string, next401kRaw: number) => {
    setHoldings((prev) =>
      prev.map((h) => {
        if (h.ticker !== ticker) return h
        const total = Math.max(0, h.amountUsd)
        const next401k = Math.max(0, Math.min(total, Math.round(next401kRaw / 1000) * 1000))
        // Take from taxable first, then trim Roth only if needed so total stays constant
        const nextRoth = Math.min(h.rothUsd, Math.max(0, total - next401k))
        const nextTax = Math.max(0, total - next401k - nextRoth)
        return normalizeHoldingBuckets(h, nextTax, next401k, nextRoth)
      })
    )
  }

  // Fine-grained per-holding dollar adjustment for Roth IRA/401(k) (keeps total holding constant!)
  const handleHoldingRothAmount = (ticker: string, nextRothRaw: number) => {
    setHoldings((prev) =>
      prev.map((h) => {
        if (h.ticker !== ticker) return h
        const total = Math.max(0, h.amountUsd)
        const nextRoth = Math.max(0, Math.min(total, Math.round(nextRothRaw / 1000) * 1000))
        // Take from taxable first, then trim 401(k) only if needed so total stays constant
        const next401k = Math.min(h.trad401kUsd, Math.max(0, total - nextRoth))
        const nextTax = Math.max(0, total - nextRoth - next401k)
        return normalizeHoldingBuckets(h, nextTax, next401k, nextRoth)
      })
    )
  }

  const toggleSplitEditor = (ticker: string) => {
    setExpandedSplitTickers((prev) => ({ ...prev, [ticker]: !prev[ticker] }))
  }

  // Auto-fill 401(k) and Roth budgets in optimal IRS tax-location order!
  const handleApplyAccountBudgets = (k401Budget = budget401kUsd, rothBudget = budgetRothUsd) => {
    setHoldings((prev) => allocatePortfolioByAccountBudgets(prev, k401Budget, rothBudget))
    setTrad401kDrawUsd((v) => Math.min(v, k401Budget))
    setRothDrawUsd((v) => Math.min(v, rothBudget))
    setImportBanner(
      `🎯 已按美国最优税位自动装入：传统 401(k) ${fmtUsd(k401Budget, true)}（优先塞满 BDC/QQQI/SGOV 等高普通税率息票）+ Roth ${fmtUsd(rothBudget, true)}（优先塞入高成长/余下高息），其余留普通应税账户！下方每只标的仍可单独滑块微调`
    )
  }

  const handleRemoveHolding = (ticker: string) => {
    setHoldings((prev) => (prev.length <= 1 ? prev : prev.filter((h) => h.ticker !== ticker)))
  }

  const handleAddHolding = () => {
    if (holdings.some((h) => h.ticker === addTickerChoice)) return
    setHoldings((prev) => [...prev, buildHoldingFromTicker(addTickerChoice, 200_000, 'taxable')])
  }

  // One-click portfolio import handlers
  const handleCopyRetirement = () => {
    let latest = syncedRetirement
    try {
      const raw = window.localStorage.getItem('ark_retirement_portfolio_v1')
      if (raw) latest = JSON.parse(raw) as SyncedRetirementPayload
    } catch {
      // ignore
    }
    if (latest && Object.keys(latest.weights || {}).length > 0) {
      setHoldings(buildPortfolioFromWeights(latest.weights, latest.totalCapitalUsd, false))
      if (latest.annualExpenseUsd >= 40_000 && latest.annualExpenseUsd <= 500_000) {
        setTargetNetLivingUsd(Math.round(latest.annualExpenseUsd / 2000) * 2000)
      }
      setExtraSellWhatIfUsd(0)
      setTrad401kDrawUsd(0)
      setRothDrawUsd(0)
      setImportBanner(
        `✅ 已一键拷贝「退休永续」实时方案：${latest.schemeName}（本金 ${fmtUsd(latest.totalCapitalUsd, true)} · 年生活费 ${fmtUsd(latest.annualExpenseUsd)}）`
      )
    } else {
      setHoldings(buildPortfolioFromWeights(RETIREMENT_V9_WEIGHTS, DEFAULT_CAPITAL_USD, false))
      setTargetNetLivingUsd(DEFAULT_NET_LIVING_USD)
      setExtraSellWhatIfUsd(0)
      setTrad401kDrawUsd(0)
      setRothDrawUsd(0)
      setImportBanner('✅ 已一键拷贝「退休永续 · v9 推荐仓位」（10 只核心标的 · $2.60M）')
    }
  }

  const handleCopyRetirementPlus25 = () => {
    const cap = Math.max(totalCapitalUsd, 3_200_000)
    setHoldings(buildPortfolioFromWeights(RETIREMENT_V9_PLUS25_WEIGHTS, cap, false))
    setExtraSellWhatIfUsd(0)
    setTrad401kDrawUsd(0)
    setRothDrawUsd(0)
    setImportBanner(`✅ 已载入「退休永续 +25% 额外成长仓」（含 QLD/QQQ/BDC · ${fmtUsd(cap, true)}）`)
  }

  const handleCopyWealthSolver = () => {
    if (wealthSolverWeights && Object.keys(wealthSolverWeights).length > 0) {
      const cap = Math.max(totalCapitalUsd, 2_500_000)
      setHoldings(buildPortfolioFromWeights(wealthSolverWeights, cap, false))
      setExtraSellWhatIfUsd(0)
      setTrad401kDrawUsd(0)
      setRothDrawUsd(0)
      setImportBanner(
        `✅ 已一键拷贝「财富增厚」求解仓位（${wealthStrategyName || '当前策略'} · ${fmtUsd(cap, true)}）`
      )
    } else {
      setImportBanner('ℹ️ 请先在「财富增厚 → 4. 求解器」生成仓位后再一键导入（当前保持原组合）')
    }
  }

  const handleOptimizeShellsForAca = () => {
    // Classic US Tax-Location: Ordinary high-yield/Treasury -> Traditional 401(k); High-growth -> Roth; Rest -> Taxable
    setHoldings((prev) =>
      prev.map((h) => {
        const amt = Math.max(0, h.amountUsd)
        if (h.ordShare >= 0.3 || h.treasuryShare >= 0.5 || h.yieldPct >= 0.04) {
          return normalizeHoldingBuckets(h, 0, amt, 0)
        }
        if (h.ticker === 'QQQ' || h.ticker === 'QLD' || h.ticker === 'XLG') {
          return normalizeHoldingBuckets(h, 0, 0, amt)
        }
        return normalizeHoldingBuckets(h, amt, 0, 0)
      })
    )
    setSellGainRatio(0.3)
    setUseHsaDeduction(true)
    setTrad401kDrawUsd(0)
    setRothDrawUsd(0)
    setImportBanner(
      '🏥 已一键应用「401k + Roth 黄金税位配置」：高普通息 BDC/QQQI/MLPX/SGOV 放进传统 401(k)，高成长 QQQ/QLD/XLG 放进 Roth，普通账户卖高成本批次（30%浮盈）+ HSA 抵扣'
    )
  }

  const handleAllTaxable = () => {
    setHoldings((prev) => prev.map((h) => normalizeHoldingBuckets(h, h.amountUsd, 0, 0)))
    setSellGainRatio(0.45)
    setUseHsaDeduction(false)
    setTrad401kDrawUsd(0)
    setRothDrawUsd(0)
    setImportBanner('🏦 已重置为「100% 普通应税券商账户」（45% 稳态浮盈比 · 无 401k/Roth · 无 HSA 抵扣）')
  }

  // Primary live calculation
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

  // Always compute 2-person vs 3-person side-by-side comparison for the exact same portfolio & state!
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

  // All 10 US States live comparison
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

  // 1-click helper: calculate exact tax-free Roth draw needed to drop ACA MAGI safely below 400% cliff!
  const handleAutoRothToSaveCliff = () => {
    if (plan.rothCapitalUsd <= 0) return
    if (plan.aca.magiHeadroomUsd >= 2_000) return
    const needMagiDrop = Math.abs(plan.aca.magiHeadroomUsd) + 2_500
    const extraRothNeeded = Math.ceil(needMagiDrop / Math.max(sellGainRatio, 0.1) / 2_000) * 2_000
    const maxDraw = Math.min(plan.rothCapitalUsd, targetNetLivingUsd)
    const nextRoth = Math.min(maxDraw, rothDrawUsd + extraRothNeeded)
    setRothDrawUsd(nextRoth)
  }

  // ==================== CHART 1: ACA CLIFF CURVE (MAGI -> Out-of-Pocket Premium & Subsidy) ====================
  const acaCliffChart = useMemo(() => {
    const cliff = plan.aca.cliff400Usd
    const maxMagi = Math.max(cliff * 1.48, plan.acaMagiUsd * 1.18, 155_000)
    // Dense sampling around the 138%, 250%, and 400% cliff so vertical step renders razor-sharp!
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

    const traces: any[] = [
      {
        type: 'scatter',
        mode: 'lines',
        name: '无补贴基准原价 (SLCSP)',
        x: sortedMagi.map((m) => m / 1000),
        y: stickerY,
        line: { color: '#94A3B8', width: 1.5, dash: 'dot' },
        hovertemplate: 'MAGI $%{x:.1f}k<br>原价: <b>$%{y:,.0f}/年</b><extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '实际家庭自付保费（含娃）',
        x: sortedMagi.map((m) => m / 1000),
        y: oopY,
        fill: 'tonexty',
        fillcolor: 'rgba(16, 185, 129, 0.16)',
        line: { color: '#BE123C', width: 2.8 },
        customdata: savedY,
        hovertemplate:
          'MAGI <b>$%{x:.1f}k</b><br>实付保费: <b>$%{y:,.0f}/年</b><br>政府补贴省: <b>$%{customdata:,.0f}/年</b><extra></extra>',
      },
      {
        type: 'scatter',
        mode: 'markers+text',
        name: '您当前组合位置',
        x: [plan.acaMagiUsd / 1000],
        y: [plan.aca.actualOutOfPocketAnnualUsd],
        marker: {
          size: 14,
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
        hovertemplate: `<b>当前组合</b><br>ACA MAGI: <b>${fmtUsd(plan.acaMagiUsd)}</b> (${plan.aca.fplPct.toFixed(0)}% FPL)<br>实付保费: <b>${fmtUsd(plan.aca.actualOutOfPocketAnnualUsd)}/年</b><br>补贴净省: <b>${fmtUsd(plan.aca.annualSubsidySavedUsd)}/年</b><extra></extra>`,
      },
    ]

    const shapes: any[] = [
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
      {
        type: 'line',
        x0: plan.aca.medicaid138Usd / 1000,
        x1: plan.aca.medicaid138Usd / 1000,
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: '#6366F1', width: 1.2, dash: 'dot' },
      },
    ]

    const annotations: any[] = [
      {
        x: cliff / 1000,
        y: 0.99,
        yref: 'paper',
        text: `400% 断崖线 $${(cliff / 1000).toFixed(1)}k`,
        showarrow: false,
        xanchor: 'left',
        xshift: 5,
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
    ]

    return {
      traces,
      layout: {
        xaxis: {
          title: { text: '家庭年 ACA MAGI（千美元 $k）', font: { size: 11 } },
          ticksuffix: 'k',
          tickprefix: '$',
          gridcolor: '#EEF2F6',
        },
        yaxis: {
          title: { text: '全年医保保费 ($)', font: { size: 11 } },
          tickprefix: '$',
          gridcolor: '#EEF2F6',
          rangemode: 'tozero',
          range: [0, Math.max(...stickerY, plan.aca.actualOutOfPocketAnnualUsd, 10_000) * 1.24],
        },
        shapes,
        annotations,
        legend: { orientation: 'h', y: 1.15, x: 0, font: { size: 11 } },
        margin: { t: 40, r: 22, b: 46, l: 64 },
      },
    }
  }, [plan, stateId, adultAge, sellGainRatio])

  // ==================== CHART 2: 10-STATE STACKED BAR COMPARISON ====================
  const stateComparisonChart = useMemo(() => {
    const labels = allStatePlans.map((p) =>
      p.stateId === stateId ? `★ ${p.stateProfile.shortLabel}` : p.stateProfile.shortLabel
    )
    const traces = [
      {
        type: 'bar',
        name: '联邦税 (含NIIT/扣儿童抵免)',
        x: labels,
        y: allStatePlans.map((p) => p.netFederalTaxUsd),
        marker: { color: '#2563EB' },
        hovertemplate: '%{x}<br>联邦净税: <b>$%{y:,.0f}/年</b><extra></extra>',
      },
      {
        type: 'bar',
        name: '州税 / 市税',
        x: labels,
        y: allStatePlans.map((p) => p.stateLocalTaxUsd),
        marker: { color: '#DC2626' },
        hovertemplate: '%{x}<br>州/市税: <b>$%{y:,.0f}/年</b><extra></extra>',
      },
      {
        type: 'bar',
        name: 'ACA 医保实付 (扣补贴后)',
        x: labels,
        y: allStatePlans.map((p) => p.aca.actualOutOfPocketAnnualUsd),
        marker: { color: '#7C3AED' },
        hovertemplate: '%{x}<br>医保实付: <b>$%{y:,.0f}/年</b><extra></extra>',
      },
    ]
    return {
      traces,
      layout: {
        barmode: 'stack',
        yaxis: {
          title: { text: '年度总刚性支出：税 + 医保 ($)', font: { size: 11 } },
          tickprefix: '$',
          gridcolor: '#EEF2F6',
        },
        xaxis: { tickangle: -18, tickfont: { size: 11 } },
        legend: { orientation: 'h', y: 1.15, x: 0, font: { size: 11 } },
        margin: { t: 40, r: 16, b: 56, l: 64 },
      },
    }
  }, [allStatePlans, stateId])

  // ==================== CHART 3: CASHFLOW WATERFALL (DIVIDENDS + 401K/ROTH + SHARE SALES -> TAXES -> NET LIVING) ====================
  const cashflowWaterfallChart = useMemo(() => {
    const items: { label: string; value: number; measure: string }[] = [
      { label: '应税分红/利息', value: plan.totalTaxableCashDivUsd, measure: 'relative' },
    ]
    if (plan.trad401kDrawUsd > 0 && !plan.trad401kIsConversion) {
      items.push({ label: '401k提取(应税)', value: plan.trad401kDrawUsd, measure: 'relative' })
    }
    if (plan.rothDrawUsd > 0) {
      items.push({ label: 'Roth免税提取', value: plan.rothDrawUsd, measure: 'relative' })
    }
    items.push(
      { label: '卖股·本金(0税)', value: plan.sellBasisReturnUsd, measure: 'relative' },
      { label: '卖股·实现利得', value: plan.sellRealizedGainUsd, measure: 'relative' },
      { label: '联邦税(净)', value: -plan.netFederalTaxUsd, measure: 'relative' },
      { label: '州/市税', value: -plan.stateLocalTaxUsd, measure: 'relative' },
      { label: '税后可用现金', value: 0, measure: 'total' }
    )
    const netCashTotal =
      plan.totalTaxableCashDivUsd +
      (plan.trad401kIsConversion ? 0 : plan.trad401kDrawUsd) +
      plan.rothDrawUsd +
      plan.requiredSellProceedsUsd -
      plan.totalTaxUsd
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
              ? fmtUsd(netCashTotal, true)
              : `${i.value >= 0 ? '+' : ''}${fmtUsd(i.value, true)}`
          ),
          textposition: 'outside',
          textfont: { size: 11, family: 'JetBrains Mono, monospace', color: '#0F172A' },
          connector: { line: { color: '#CBD5E1', width: 1 } },
          increasing: { marker: { color: '#059669' } },
          decreasing: { marker: { color: '#DC2626' } },
          totals: { marker: { color: '#1D4ED8' } },
          hovertemplate: '%{x}: <b>$%{y:,.0f}</b><extra></extra>',
        },
      ],
      layout: {
        yaxis: {
          tickprefix: '$',
          gridcolor: '#EEF2F6',
          rangemode: 'tozero',
        },
        xaxis: { tickangle: -18, tickfont: { size: 10.5 } },
        margin: { t: 28, r: 16, b: 56, l: 64 },
      },
    }
  }, [plan])

  // ==================== CHART 4: DIVIDEND & INTEREST TAX CHARACTER DONUT ====================
  const incomeMixChart = useMemo(() => {
    const segs = [
      { label: '普通非合格分红 (应税)', val: plan.ordinaryDivUsd, color: '#DC2626' },
      { label: '合格股息 (0/15/20%)', val: plan.qualifiedDivUsd, color: '#059669' },
      { label: '美债息 (免州税)', val: plan.treasuryIntUsd, color: '#0284C7' },
      { label: 'ROC 递延本金返还', val: plan.rocDeferredUsd, color: '#CA8A04' },
      { label: '传统 401(k) 递延免税息', val: plan.trad401kCashDivUsd, color: '#EA580C' },
      { label: 'Roth 永久免税息 (0税0MAGI)', val: plan.rothCashDivUsd, color: '#7C3AED' },
    ].filter((s) => s.val > 0)

    return {
      traces: [
        {
          type: 'pie',
          hole: 0.56,
          labels: segs.map((s) => s.label),
          values: segs.map((s) => s.val),
          marker: { colors: segs.map((s) => s.color) },
          textinfo: 'percent',
          textfont: { size: 11, color: '#FFFFFF' },
          hovertemplate: '%{label}<br><b>$%{value:,.0f}/年</b> (%{percent})<extra></extra>',
        },
      ],
      layout: {
        showlegend: true,
        legend: { orientation: 'h', y: -0.22, x: 0, font: { size: 10.5 } },
        margin: { t: 10, r: 10, b: 72, l: 10 },
        annotations: [
          {
            text: `<b>${fmtUsd(plan.totalTaxableCashDivUsd + plan.shelteredCashDivUsd, true)}</b><br><span style="font-size:10px;color:#64748B">全盘年息</span>`,
            showarrow: false,
            font: { size: 14, color: '#0F172A', family: 'JetBrains Mono, monospace' },
          },
        ],
      },
    }
  }, [plan])

  const availableToAdd = useMemo(
    () => Object.keys(ASSET_TAX_CATALOG).filter((tk) => !holdings.some((h) => h.ticker === tk)),
    [holdings]
  )

  const acaStatusTone =
    plan.aca.status === 'over_cliff'
      ? 'bg-rose-50 border-rose-300 text-rose-900'
      : plan.aca.status === 'cliff_danger'
      ? 'bg-amber-50 border-amber-300 text-amber-900'
      : plan.aca.status === 'medicaid'
      ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
      : 'bg-emerald-50 border-emerald-300 text-emerald-900'

  const maxPerHoldingSlider = Math.max(1_500_000, Math.round((totalCapitalUsd * 0.65) / 100_000) * 100_000)

  // Net delta when adding 1 child (3-person vs 2-person) at same portfolio & spending
  const kidPremiumDelta =
    family3Plan.aca.actualOutOfPocketAnnualUsd - couplePlan.aca.actualOutOfPocketAnnualUsd
  const kidTaxDelta = family3Plan.totalTaxUsd - couplePlan.totalTaxUsd
  const kidExtraSellGain =
    family3Plan.aca.extraSellBeforeCliffUsd - couplePlan.aca.extraSellBeforeCliffUsd

  return (
    <div className="flex-1 bg-canvas text-ink min-w-0">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-3 sm:py-5 space-y-4 sm:space-y-5">
        {/* ==================== HEADER & ONE-CLICK PORTFOLIO COPY BAR ==================== */}
        <section className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-5 shadow-sm space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-900 px-2.5 py-0.5 text-[11px] font-bold">
                  <Landmark className="w-3.5 h-3.5 shrink-0" />
                  US 2026/2027 联邦 + 10大州 + ACA 400% 断崖实算
                </span>
                <span className="text-xs text-muted">仅面向美国税务居民 · 支持 1/2/3/4 口之家</span>
              </div>
              <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-ink mt-1.5">
                美国退休税收与奥巴马医保（ACA）规划工作台
              </h1>
              <p className="text-xs text-muted mt-0.5 leading-relaxed">
                一键导入组合后，总本金与每只标的均可独立滑动调节，实时联算：年度利息/分红、卖股凑生活费缺口、全美各州税负、以及距 ACA 400% 补贴断崖的安全余量。
              </p>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleCopyRetirement}
                className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                <ClipboardCopy className="w-3.5 h-3.5 shrink-0" />
                <span>一键拷贝「退休永续」仓位</span>
              </button>
              <button
                type="button"
                onClick={handleCopyRetirementPlus25}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shadow-sm transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>退休 +25% 额外仓</span>
              </button>
              <button
                type="button"
                onClick={handleCopyWealthSolver}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-sm transition-colors"
                title={
                  wealthSolverWeights
                    ? `导入财富增厚求解器仓位 (${Object.keys(wealthSolverWeights).length} 只标的)`
                    : '请先在财富增厚第4页运行求解器'
                }
              >
                <ClipboardCopy className="w-3.5 h-3.5 shrink-0" />
                <span>拷贝「财富增厚」</span>
              </button>
              <button
                type="button"
                onClick={handleOptimizeShellsForAca}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-semibold transition-colors"
                title="把高息 BDC/QQQI/MLPX/SGOV 切入 IRA/Roth 退休免税壳，普通账户留零/低分红标的 + 高成本批次卖出"
              >
                <HeartPulse className="w-3.5 h-3.5 shrink-0" />
                <span>一键进 ACA 补贴区</span>
              </button>
              <button
                type="button"
                onClick={handleAllTaxable}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-subtle hover:bg-slate-200 text-slate-700 text-xs font-medium transition-colors"
                title="全部切回普通应税券商账户"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>全普通账户</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 text-brand shrink-0" />
            <span>{importBanner}</span>
          </div>
        </section>

        {/* ==================== TOP 4 LIVE KPI CARDS ==================== */}
        <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {/* KPI 1: Dividends & Interest */}
          <div className="rounded-xl bg-surface border border-slate-200/90 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted font-medium">
              <span className="inline-flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                年度利息 + 分红现金流
              </span>
              <span className="num text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                息率 {fmtPct((plan.totalTaxableCashDivUsd + plan.shelteredCashDivUsd) / Math.max(plan.totalCapitalUsd, 1), 2)}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold num text-ink">
                {fmtUsd(plan.totalTaxableCashDivUsd)}
              </span>
              <span className="text-xs text-muted">/年（应税账户）</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 pt-2 border-t border-slate-100 num">
              <div>普通分红: <strong className="text-rose-700">{fmtUsd(plan.ordinaryDivUsd, true)}</strong></div>
              <div>合格股息: <strong className="text-emerald-700">{fmtUsd(plan.qualifiedDivUsd, true)}</strong></div>
              <div>401k 递延息: <strong className="text-orange-700">{fmtUsd(plan.trad401kCashDivUsd, true)}</strong></div>
              <div>Roth 免税息: <strong className="text-violet-700">{fmtUsd(plan.rothCashDivUsd, true)}</strong></div>
            </div>
          </div>

          {/* KPI 2: Required Share Sales */}
          <div className="rounded-xl bg-surface border border-slate-200/90 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted font-medium">
              <span className="inline-flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-blue-600" />
                每年需卖应税股凑生活费
              </span>
              <span className="num text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
                占应税盘 {fmtPct(plan.requiredSellProceedsUsd / Math.max(plan.taxableCapitalUsd, 1), 1)}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold num text-ink">
                {fmtUsd(plan.requiredSellProceedsUsd)}
              </span>
              <span className="text-xs text-muted">/年</span>
            </div>
            <div className="mt-2 text-[11px] text-slate-600 pt-2 border-t border-slate-100 space-y-1 num">
              {plan.taxableSellExceedsBalance ? (
                <div className="text-rose-700 font-semibold">
                  ⚠️ 应税账户余额不足覆盖缺口，请在左侧调高「Roth免税提取」或「401k提取」！
                </div>
              ) : plan.divSurplusAfterLivingUsd > 0 && extraSellWhatIfUsd === 0 ? (
                <div className="text-emerald-700 font-semibold">
                  ✓ 应税分红/取款已完全覆盖花销与税款，结余 +{fmtUsd(plan.divSurplusAfterLivingUsd)}/年！
                </div>
              ) : (
                <>
                  <div className="flex justify-between">
                    <span>卖回自身本金 (0税 0MAGI)</span>
                    <strong className="text-emerald-700">{fmtUsd(plan.sellBasisReturnUsd)}</strong>
                  </div>
                  <div className="flex justify-between">
                    <span>实现应税利得 ({Math.round(sellGainRatio * 100)}%浮盈)</span>
                    <strong className="text-amber-700">{fmtUsd(plan.sellRealizedGainUsd)}</strong>
                  </div>
                  {(plan.rothDrawUsd > 0 || (plan.trad401kDrawUsd > 0 && !plan.trad401kIsConversion)) && (
                    <div className="flex justify-between text-violet-700">
                      <span>已用 401k/Roth 补生活费</span>
                      <strong>
                        {fmtUsd(plan.rothDrawUsd + (plan.trad401kIsConversion ? 0 : plan.trad401kDrawUsd))}
                      </strong>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* KPI 3: Total Income Taxes in Selected State */}
          <div className="rounded-xl bg-surface border border-slate-200/90 p-4 shadow-sm">
            <div className="flex items-center justify-between text-xs text-muted font-medium">
              <span className="inline-flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-rose-600" />
                {plan.stateProfile.shortLabel} · 年缴总所得税
              </span>
              <span className="num text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-full">
                有效税率 {fmtPct(plan.effectiveTaxRateOnSpend, 1)}
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl font-bold num text-rose-700">
                {fmtUsd(plan.totalTaxUsd)}
              </span>
              <span className="text-xs text-muted">/年（AGI {fmtUsd(plan.agiUsd, true)}）</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 pt-2 border-t border-slate-100 num">
              <div>联邦净税: <strong className="text-blue-700">{fmtUsd(plan.netFederalTaxUsd)}</strong></div>
              <div>
                州/市税:{' '}
                <strong className={plan.stateLocalTaxUsd === 0 ? 'text-emerald-700' : 'text-rose-700'}>
                  {plan.stateLocalTaxUsd === 0 ? '$0 免州税' : fmtUsd(plan.stateLocalTaxUsd)}
                </strong>
              </div>
              <div>3.8% NIIT: <strong>{fmtUsd(plan.niitTaxUsd)}</strong></div>
              <div>
                儿童抵免:{' '}
                <strong className="text-emerald-700">
                  {plan.childTaxCreditUsd > 0 ? `-${fmtUsd(plan.childTaxCreditUsd)}` : '$0'}
                </strong>
              </div>
            </div>
          </div>

          {/* KPI 4: ACA Healthcare & Cliff Distance */}
          <div className={`rounded-xl border p-4 shadow-sm ${acaStatusTone}`}>
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="inline-flex items-center gap-1.5">
                {plan.aca.status === 'over_cliff' ? (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                )}
                {plan.aca.statusLabel}
              </span>
              <span className="num text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/75">
                {plan.aca.fplPct.toFixed(0)}% FPL
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <div>
                <span className="text-2xl font-bold num">
                  {plan.aca.annualSubsidySavedUsd > 0
                    ? `省 ${fmtUsd(plan.aca.annualSubsidySavedUsd)}`
                    : '补贴 $0'}
                </span>
                <span className="text-xs opacity-80">/年</span>
              </div>
              <span className="text-xs font-semibold num">
                实付 {fmtUsd(plan.aca.actualOutOfPocketAnnualUsd)}/年
              </span>
            </div>
            <div className="mt-2 text-[11px] pt-2 border-t border-black/10 space-y-0.5 num">
              {plan.aca.magiHeadroomUsd >= 0 ? (
                <div className="font-bold">
                  🛡️ 距断崖余量 {fmtUsd(plan.aca.magiHeadroomUsd)} MAGI → 最多还能多卖{' '}
                  <span className="underline decoration-2">{fmtUsd(plan.aca.extraSellBeforeCliffUsd)}</span> 股票
                </div>
              ) : (
                <div className="font-bold">
                  🚨 已超悬崖 {fmtUsd(-plan.aca.magiHeadroomUsd)} MAGI（需少卖{' '}
                  <span className="underline decoration-2">{fmtUsd(-plan.aca.extraSellBeforeCliffUsd)}</span> 股或转高息进免税壳）
                </div>
              )}
              <div className="opacity-85">
                跨过 {fmtUsd(plan.aca.cliff400Usd)} 线即刻损失 {fmtUsd(plan.aca.cliffPenaltyAt400Usd)}/年补贴
              </div>
            </div>
          </div>
        </section>

        {/* ==================== MAIN TWO-COLUMN WORKBENCH ==================== */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
          {/* LEFT COLUMN (5 cols): Household/State Controls + Master Slider + Per-Ticker Sliders */}
          <div className="lg:col-span-5 min-w-0 space-y-4">
            {/* Panel A: Household, State & Spending Parameters */}
            <div className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h2 className="text-sm font-bold text-ink flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-brand shrink-0" />
                  1. 家庭结构 · 所在州 · 生活费设定
                </h2>
                <span className="text-[11px] text-muted num">2027 ACA 基准</span>
              </div>

              {/* Household Size Segmented Control (Emphasizing 2-person & 3-person!) */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-slate-600">
                  家庭人口（决定标准扣除、LTCG 0% 额度、儿童抵免与 400% ACA 悬崖线）
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(['1_single', '2_couple', '3_family', '4_family'] as HouseholdPreset[]).map((hp) => {
                    const cfg = HOUSEHOLD_PRESETS[hp]
                    const active = householdPreset === hp
                    return (
                      <button
                        key={hp}
                        type="button"
                        onClick={() => setHouseholdPreset(hp)}
                        className={`px-2 py-2 rounded-lg border text-center transition-all ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="text-xs font-bold">{cfg.shortLabel}</div>
                        <div className={`text-[10px] num mt-0.5 ${active ? 'text-amber-300' : 'text-muted'}`}>
                          崖 ${(cfg.fpl2027 * 4 / 1000).toFixed(0)}k
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* State Quick Selector (10 US States) */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-slate-600">
                  选择退休居住州（右侧同步对比全美 10 大州总税负 + 医保）
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  {STATE_ORDER.map((sid) => {
                    const sp = US_STATE_PROFILES[sid]
                    const active = stateId === sid
                    const zeroState = sid === 'WA' || sid === 'TX' || sid === 'NV' || sid === 'FL'
                    return (
                      <button
                        key={sid}
                        type="button"
                        onClick={() => setStateId(sid)}
                        className={`px-1.5 py-1.5 rounded-lg border text-center transition-all ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                        }`}
                      >
                        <div className="text-[11px] font-bold truncate">{sp.shortLabel}</div>
                        <div
                          className={`text-[9.5px] ${
                            active
                              ? 'text-blue-100'
                              : zeroState
                              ? 'text-emerald-700 font-semibold'
                              : 'text-rose-600'
                          }`}
                        >
                          {zeroState ? '0%州税' : sid === 'CA' ? '≤13.3%' : sid === 'NY_NYC' ? '州+市税' : sid === 'HI' ? '≤11%' : sid === 'AZ' ? '2.5%' : sid === 'IL' ? '4.95%' : '5.19%'}
                        </div>
                      </button>
                    )
                  })}
                </div>
                <p className="text-[11px] text-slate-600 bg-blue-50/60 border border-blue-100 rounded-md px-2.5 py-1.5">
                  <strong>{plan.stateProfile.name}：</strong>
                  {plan.stateProfile.taxRuleSummary}
                </p>
              </div>

              {/* Core Sliders: Net Living Expenses, Gain Ratio, Age, HSA */}
              <div className="space-y-3 pt-1 border-t border-slate-100">
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                    <span className="font-semibold text-slate-700">每年目标税后生活费（净到手花销）</span>
                    <span className="num font-bold text-brand text-sm">
                      {fmtUsd(targetNetLivingUsd)}/年{' '}
                      <span className="text-[11px] text-muted font-normal">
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
                    className="w-full mt-1.5 accent-blue-600"
                  />
                  <div className="flex justify-between text-[10px] text-muted num">
                    <span>$40k</span>
                    <span>$100k</span>
                    <span className="hidden sm:inline">$152k (西雅图2×)</span>
                    <span className="sm:hidden">$152k</span>
                    <span>$250k</span>
                    <span>$400k</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between text-xs">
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
                      className="w-full mt-1 accent-amber-600"
                    />
                    <div className="text-[10px] text-muted">
                      SpecID 卖高成本批次可低至 20–30%，默认 45%
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">大人年龄（影响保费原价）</span>
                      <span className="num font-bold text-slate-800">{adultAge} 岁</span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={64}
                      step={1}
                      value={adultAge}
                      onChange={(e) => setAdultAge(Number(e.target.value))}
                      className="w-full mt-1 accent-teal-600"
                    />
                    <div className="text-[10px] text-muted">
                      年龄越大基准保费越贵，补贴省钱也越多
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                  <div>
                    <div className="text-xs font-semibold text-ink">
                      启用 HSA 抵扣（直接 1:1 降 ACA MAGI）
                    </div>
                    <div className="text-[10.5px] text-muted">
                      配合 HDHP 计划，{plan.household.size >= 2 ? '家庭上限 -$8,750/年' : '单身上限 -$4,400/年'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUseHsaDeduction((v) => !v)}
                    className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                      useHsaDeduction
                        ? 'bg-emerald-600 text-white'
                        : 'bg-white border border-slate-300 text-slate-600'
                    }`}
                  >
                    {useHsaDeduction ? '已启用' : '未启用'}
                  </button>
                </div>
              </div>
            </div>

            {/* Panel B: Master Total Capital Slider + 401(k)/Roth Account Buckets + Independent Per-Ticker Sliders */}
            <div className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h2 className="text-sm font-bold text-ink flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-teal-600 shrink-0" />
                  2. 持仓总盘 · 401(k) / Roth 精确摆放
                </h2>
                <button
                  type="button"
                  onClick={() => setShowBudgetHelper((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 transition-colors"
                >
                  <PiggyBank className="w-3.5 h-3.5" />
                  <span>按我的 401k/Roth 额度自动装</span>
                  {showBudgetHelper ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>

              {/* 3-Account Live Summary Dashboard & Stacked Bar */}
              <div className="rounded-lg bg-slate-50 border border-slate-200/90 p-2.5 space-y-2">
                <div className="grid grid-cols-3 gap-1.5 text-center num">
                  <div className="rounded-md bg-white border border-slate-200 px-2 py-1.5">
                    <div className="text-[10px] font-sans text-slate-500">🟦 普通应税</div>
                    <div className="text-xs font-bold text-slate-900 mt-0.5">
                      {fmtUsd(plan.taxableCapitalUsd, true)}
                    </div>
                    <div className="text-[9.5px] text-muted">
                      {fmtPct(plan.taxableCapitalUsd / Math.max(plan.totalCapitalUsd, 1), 0)}
                    </div>
                  </div>
                  <div className="rounded-md bg-orange-50/70 border border-orange-200 px-2 py-1.5">
                    <div className="text-[10px] font-sans text-orange-800">🟧 传统 401k</div>
                    <div className="text-xs font-bold text-orange-900 mt-0.5">
                      {fmtUsd(plan.trad401kCapitalUsd, true)}
                    </div>
                    <div className="text-[9.5px] text-orange-700">
                      {fmtPct(plan.trad401kCapitalUsd / Math.max(plan.totalCapitalUsd, 1), 0)}
                    </div>
                  </div>
                  <div className="rounded-md bg-violet-50/70 border border-violet-200 px-2 py-1.5">
                    <div className="text-[10px] font-sans text-violet-800">🟣 Roth 免税</div>
                    <div className="text-xs font-bold text-violet-900 mt-0.5">
                      {fmtUsd(plan.rothCapitalUsd, true)}
                    </div>
                    <div className="text-[9.5px] text-violet-700">
                      {fmtPct(plan.rothCapitalUsd / Math.max(plan.totalCapitalUsd, 1), 0)}
                    </div>
                  </div>
                </div>
                <div className="h-2 w-full rounded-full overflow-hidden flex bg-slate-200">
                  {plan.taxableCapitalUsd > 0 && (
                    <div
                      className="bg-slate-600 h-full transition-all"
                      style={{ width: `${(plan.taxableCapitalUsd / Math.max(plan.totalCapitalUsd, 1)) * 100}%` }}
                      title={`普通应税账户: ${fmtUsd(plan.taxableCapitalUsd)}`}
                    />
                  )}
                  {plan.trad401kCapitalUsd > 0 && (
                    <div
                      className="bg-orange-500 h-full transition-all"
                      style={{ width: `${(plan.trad401kCapitalUsd / Math.max(plan.totalCapitalUsd, 1)) * 100}%` }}
                      title={`传统 401(k)/IRA: ${fmtUsd(plan.trad401kCapitalUsd)}`}
                    />
                  )}
                  {plan.rothCapitalUsd > 0 && (
                    <div
                      className="bg-violet-600 h-full transition-all"
                      style={{ width: `${(plan.rothCapitalUsd / Math.max(plan.totalCapitalUsd, 1)) * 100}%` }}
                      title={`Roth IRA/401(k): ${fmtUsd(plan.rothCapitalUsd)}`}
                    />
                  )}
                </div>

                {/* Collapsible Smart Budget Auto-Fill Panel */}
                {showBudgetHelper && (
                  <div className="pt-2 border-t border-slate-200 space-y-2.5 text-xs">
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      填入您真实的 <strong>传统 401(k)/IRA</strong> 与 <strong>Roth</strong> 账户余额，系统按 IRS 最优税位顺序自动把高普通息资产（BDC/QQQI/SGOV）塞进 401(k)、高复利成长资产（QLD/QQQ）塞进 Roth；装完后下方每只标的仍可自由微调！
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-orange-900">🟧 传统 401(k)/IRA 额度</span>
                          <span className="num font-bold text-orange-800">{fmtUsd(budget401kUsd, true)}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(1_000_000, totalCapitalUsd)}
                          step={25_000}
                          value={Math.min(Math.max(1_000_000, totalCapitalUsd), budget401kUsd)}
                          onChange={(e) => setBudget401kUsd(Number(e.target.value))}
                          className="w-full accent-orange-500"
                        />
                        <div className="flex flex-wrap gap-1 text-[10px] num">
                          {[0, 300_000, 600_000, 1_000_000].map((v) => (
                            <button
                              key={`b401-${v}`}
                              type="button"
                              onClick={() => setBudget401kUsd(v)}
                              className="px-1.5 py-0.5 rounded border border-orange-200 bg-white hover:bg-orange-50 text-orange-900"
                            >
                              {v === 0 ? '$0' : fmtUsd(v, true)}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-violet-900">🟣 Roth IRA/401k 额度</span>
                          <span className="num font-bold text-violet-800">{fmtUsd(budgetRothUsd, true)}</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(1_000_000, totalCapitalUsd)}
                          step={25_000}
                          value={Math.min(Math.max(1_000_000, totalCapitalUsd), budgetRothUsd)}
                          onChange={(e) => setBudgetRothUsd(Number(e.target.value))}
                          className="w-full accent-violet-600"
                        />
                        <div className="flex flex-wrap gap-1 text-[10px] num">
                          {[0, 150_000, 300_000, 600_000].map((v) => (
                            <button
                              key={`broth-${v}`}
                              type="button"
                              onClick={() => setBudgetRothUsd(v)}
                              className="px-1.5 py-0.5 rounded border border-violet-200 bg-white hover:bg-violet-50 text-violet-900"
                            >
                              {v === 0 ? '$0' : fmtUsd(v, true)}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleApplyAccountBudgets(budget401kUsd, budgetRothUsd)}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                      <span>按上述 401(k) / Roth 额度自动最优装入</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Master Total Capital Slider */}
              <div className="rounded-lg bg-slate-900 text-white p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-xs font-semibold text-slate-200">
                    总体投资本金滑块（按比例等比缩放所有持仓与三账户）
                  </span>
                  <span className="text-lg font-bold num text-amber-300">
                    {fmtUsd(totalCapitalUsd)}
                  </span>
                </div>
                <input
                  type="range"
                  min={500_000}
                  max={10_000_000}
                  step={50_000}
                  value={Math.min(10_000_000, Math.max(500_000, totalCapitalUsd))}
                  onChange={(e) => handleScaleTotalCapital(Number(e.target.value))}
                  className="w-full accent-amber-400"
                />
                <div className="flex justify-between text-[10px] text-slate-400 num">
                  <span>$500k</span>
                  <span>$2.0M</span>
                  <span>$4.0M</span>
                  <span>$7.0M</span>
                  <span>$10.0M</span>
                </div>
              </div>

              {/* Individual Holding Sliders with Exact Taxable / 401(k) / Roth Split */}
              <div className="space-y-2.5 max-h-[500px] lg:max-h-[640px] overflow-y-auto pr-0.5 sm:pr-1">
                {holdings.map((h) => {
                  const row = plan.holdingRows.find((r) => r.ticker === h.ticker)
                  const weightPct = totalCapitalUsd > 0 ? h.amountUsd / totalCapitalUsd : 0
                  const isSplitOpen = !!expandedSplitTickers[h.ticker]
                  const hasSheltered = h.trad401kUsd > 0 || h.rothUsd > 0
                  const k401Pct = h.amountUsd > 0 ? (h.trad401kUsd / h.amountUsd) * 100 : 0
                  const rothPct = h.amountUsd > 0 ? (h.rothUsd / h.amountUsd) * 100 : 0
                  const taxPct = Math.max(0, 100 - k401Pct - rothPct)
                  const cardTone =
                    h.shell === 'roth'
                      ? 'bg-violet-50/45 border-violet-200'
                      : h.shell === 'trad401k'
                      ? 'bg-orange-50/45 border-orange-200'
                      : h.shell === 'mixed'
                      ? 'bg-sky-50/35 border-sky-200'
                      : 'bg-white border-slate-200/90'
                  return (
                    <div
                      key={h.ticker}
                      className={`rounded-lg border p-2.5 space-y-1.5 transition-colors ${cardTone}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: h.color }}
                          />
                          <span className="text-xs font-bold text-ink">{h.ticker}</span>
                          <span className="text-[11px] text-muted truncate">{h.short}</span>
                          <span className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 truncate">
                            {h.taxTag}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <div className="inline-flex items-center rounded-md border border-slate-200 bg-white p-0.5 text-[10px] font-semibold">
                            <button
                              type="button"
                              onClick={() => handleSetHoldingShellAll(h.ticker, 'taxable')}
                              className={`px-1.5 py-0.5 rounded transition-colors ${
                                h.shell === 'taxable'
                                  ? 'bg-slate-800 text-white'
                                  : 'text-slate-600 hover:bg-slate-100'
                              }`}
                              title="100% 放普通应税账户"
                            >
                              普通
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetHoldingShellAll(h.ticker, 'trad401k')}
                              className={`px-1.5 py-0.5 rounded transition-colors ${
                                h.shell === 'trad401k'
                                  ? 'bg-orange-600 text-white'
                                  : 'text-orange-700 hover:bg-orange-50'
                              }`}
                              title="100% 放传统 401(k) / Traditional IRA"
                            >
                              401k
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSetHoldingShellAll(h.ticker, 'roth')}
                              className={`px-1.5 py-0.5 rounded transition-colors ${
                                h.shell === 'roth'
                                  ? 'bg-violet-600 text-white'
                                  : 'text-violet-700 hover:bg-violet-50'
                              }`}
                              title="100% 放 Roth IRA / Roth 401(k)"
                            >
                              Roth
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleSplitEditor(h.ticker)}
                              className={`px-1.5 py-0.5 rounded inline-flex items-center gap-0.5 transition-colors ${
                                isSplitOpen || h.shell === 'mixed'
                                  ? 'bg-sky-600 text-white'
                                  : 'text-sky-700 hover:bg-sky-50'
                              }`}
                              title="自定义该标的分别放多少美元进普通账户 / 401(k) / Roth"
                            >
                              <span>分账</span>
                              {isSplitOpen ? (
                                <ChevronUp className="w-2.5 h-2.5" />
                              ) : (
                                <ChevronDown className="w-2.5 h-2.5" />
                              )}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveHolding(h.ticker)}
                            className="text-slate-400 hover:text-rose-600 p-0.5"
                            title="移除该标的"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Main Holding Total Slider */}
                      <div className="flex items-center gap-2 sm:gap-2.5">
                        <input
                          type="range"
                          min={0}
                          max={maxPerHoldingSlider}
                          step={5_000}
                          value={Math.min(maxPerHoldingSlider, h.amountUsd)}
                          onChange={(e) => handleHoldingAmount(h.ticker, Number(e.target.value))}
                          className="flex-1 min-w-0 accent-blue-600"
                        />
                        <div className="text-right num shrink-0 w-20 sm:w-24">
                          <div className="text-xs font-bold text-ink">{fmtUsd(h.amountUsd, true)}</div>
                          <div className="text-[10px] text-muted">{fmtPct(weightPct, 1)}</div>
                        </div>
                      </div>

                      {/* Compact 3-Account Visual Bar when any amount is in 401(k) or Roth */}
                      {hasSheltered && h.amountUsd > 0 && (
                        <div
                          onClick={() => toggleSplitEditor(h.ticker)}
                          className="cursor-pointer space-y-1 pt-0.5"
                          title="点击展开/收起 401(k) 与 Roth 金额滑块"
                        >
                          <div className="h-1.5 w-full rounded-full overflow-hidden flex bg-slate-200">
                            {taxPct > 0 && <div className="bg-slate-600 h-full" style={{ width: `${taxPct}%` }} />}
                            {k401Pct > 0 && <div className="bg-orange-500 h-full" style={{ width: `${k401Pct}%` }} />}
                            {rothPct > 0 && <div className="bg-violet-600 h-full" style={{ width: `${rothPct}%` }} />}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] num">
                            {h.taxableUsd > 0 && (
                              <span className="text-slate-700">普通 {fmtUsd(h.taxableUsd, true)}</span>
                            )}
                            {h.trad401kUsd > 0 && (
                              <span className="text-orange-700 font-semibold">401k {fmtUsd(h.trad401kUsd, true)}</span>
                            )}
                            {h.rothUsd > 0 && (
                              <span className="text-violet-700 font-semibold">Roth {fmtUsd(h.rothUsd, true)}</span>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Expandable Per-Ticker 401(k) & Roth Exact Dollar Sliders */}
                      {isSplitOpen && h.amountUsd > 0 && (
                        <div className="mt-1.5 pt-2 border-t border-slate-200/80 bg-white/85 rounded-md p-2 space-y-2 text-[11px]">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-orange-800">🟧 放进传统 401(k)/IRA</span>
                              <span className="num font-bold text-orange-900">
                                {fmtUsd(h.trad401kUsd)} ({Math.round(k401Pct)}%)
                              </span>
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

                          <div className="space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-violet-800">🟣 放进 Roth IRA/401k</span>
                              <span className="num font-bold text-violet-900">
                                {fmtUsd(h.rothUsd)} ({Math.round(rothPct)}%)
                              </span>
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

                          <div className="flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-slate-100 text-[10.5px] num">
                            <span className="text-slate-600">
                              🟦 剩余留普通应税：<strong>{fmtUsd(h.taxableUsd)}</strong> ({Math.round(taxPct)}%)
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleHolding401kAmount(h.ticker, Math.round(h.amountUsd * 0.5))}
                                className="px-1.5 py-0.5 rounded bg-orange-50 border border-orange-200 text-orange-800"
                              >
                                一半401k
                              </button>
                              <button
                                type="button"
                                onClick={() => handleHoldingRothAmount(h.ticker, Math.round(h.amountUsd * 0.5))}
                                className="px-1.5 py-0.5 rounded bg-violet-50 border border-violet-200 text-violet-800"
                              >
                                一半Roth
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] num text-slate-600">
                        <span>
                          年息:{' '}
                          <strong className={hasSheltered ? 'text-violet-700' : 'text-emerald-700'}>
                            {fmtUsd(row?.annualCashDivUsd || 0)}
                          </strong>
                          {row && row.trad401kCashDivUsd + row.rothCashDivUsd > 0 && (
                            <span className="text-violet-700">
                              {' '}
                              (挡税 {fmtUsd(row.trad401kCashDivUsd + row.rothCashDivUsd, true)})
                            </span>
                          )}
                        </span>
                        {row && row.suggestedSellUsd > 0 ? (
                          <span className="text-amber-700 font-semibold">
                            建议应税年卖 {fmtUsd(row.suggestedSellUsd)}
                          </span>
                        ) : (
                          <span className="text-slate-400">无需卖出</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Add extra ticker bar */}
              {availableToAdd.length > 0 && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-slate-100">
                  <select
                    value={addTickerChoice}
                    onChange={(e) => setAddTickerChoice(e.target.value)}
                    className="w-full sm:flex-1 min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 sm:py-1.5 text-xs text-ink"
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
                    className="inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-semibold shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    添加标的
                  </button>
                </div>
              )}
            </div>

            {/* Panel C: 401(k) & Roth Annual Withdrawal / Roth Conversion Controls */}
            <div className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <h2 className="text-sm font-bold text-ink flex items-center gap-1.5">
                  <PiggyBank className="w-4 h-4 text-violet-600 shrink-0" />
                  3. 今年 401(k) / Roth 动用与提款策略
                </h2>
                <span className="text-[11px] text-muted">401k 计普通税 · Roth 0税0MAGI</span>
              </div>

              {plan.trad401kCapitalUsd === 0 && plan.rothCapitalUsd === 0 ? (
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs text-slate-600 leading-relaxed">
                  当前 401(k) 与 Roth 余额均为 <strong>$0</strong>。在上方点击任意标的的 <strong>401k / Roth / 分账</strong>，或点右上角「按我的 401k/Roth 额度自动装」，即可解锁 401(k) 提款/转Roth 阶梯与 Roth 免税保医保断崖模拟！
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Traditional 401(k) Draw or Roth Conversion */}
                  <div className={`rounded-lg border p-3 space-y-2 ${plan.trad401kCapitalUsd > 0 ? 'bg-orange-50/40 border-orange-200' : 'bg-slate-50 border-slate-200 opacity-60'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                      <span className="font-semibold text-orange-950">
                        🟧 传统 401(k)/IRA 当年动用（余额 {fmtUsd(plan.trad401kCapitalUsd, true)}）
                      </span>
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
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="inline-flex rounded-md border border-orange-200 bg-white p-0.5 font-medium">
                        <button
                          type="button"
                          onClick={() => setTrad401kIsConversion(false)}
                          className={`px-2 py-0.5 rounded ${
                            !trad401kIsConversion ? 'bg-orange-600 text-white' : 'text-slate-600'
                          }`}
                        >
                          提取当生活费
                        </button>
                        <button
                          type="button"
                          onClick={() => setTrad401kIsConversion(true)}
                          className={`px-2 py-0.5 rounded ${
                            trad401kIsConversion ? 'bg-orange-600 text-white' : 'text-slate-600'
                          }`}
                        >
                          转入 Roth 阶梯
                        </button>
                      </div>
                      <span className="text-[10.5px] text-orange-900/80">
                        计 100% 普通收入与 MAGI · 免 3.8% NIIT{stateId === 'IL' ? ' · IL 0%州税' : ''}
                      </span>
                    </div>
                  </div>

                  {/* Roth Tax-Free Draw (0% Tax & $0 ACA MAGI!) */}
                  <div className={`rounded-lg border p-3 space-y-2 ${plan.rothCapitalUsd > 0 ? 'bg-violet-50/45 border-violet-200' : 'bg-slate-50 border-slate-200 opacity-60'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
                      <span className="font-semibold text-violet-950">
                        🟣 Roth IRA/401k 免税取出补生活费（余额 {fmtUsd(plan.rothCapitalUsd, true)}）
                      </span>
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
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="text-violet-900/85">
                        0% 联邦/州税 · <strong>$0 MAGI</strong>（少卖应税股、保 ACA 补贴王牌）
                      </span>
                      {plan.rothCapitalUsd > 0 && plan.aca.magiHeadroomUsd < 2_000 && (
                        <button
                          type="button"
                          onClick={handleAutoRothToSaveCliff}
                          className="px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white text-[10.5px] font-semibold"
                        >
                          🛡️ 自动抽 Roth 压回 400% 悬崖内
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN (7 cols): ACA Cliff Radar, 2-vs-3 Family Comparator, 10-State Comparison, Cashflow Waterfall */}
          <div className="lg:col-span-7 min-w-0 space-y-4 sm:space-y-5">
            {/* ==================== CHART 1: ACA SUBSIDY CLIFF RADAR + EXTRA SALE SIMULATOR ==================== */}
            <section className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-5 shadow-sm space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-ink flex items-center gap-2">
                    <HeartPulse className="w-4 h-4 text-rose-600" />
                    奥巴马医保（ACA）补贴与 400% 断崖实时雷达 · {plan.stateProfile.name}
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    2026–2027 年 400% FPL 硬悬崖已恢复：跨过红线哪怕 $1，全年政府保费补贴瞬间归零！绿色阴影越厚代表政府替您省得越多。
                  </p>
                </div>
                <span className="rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1 text-xs font-semibold num text-slate-800">
                  {plan.household.shortLabel} · {adultAge} 岁 · 基准银计划原价 {fmtUsd(plan.aca.fullStickerAnnualUsd)}/年
                </span>
              </div>

              {/* Extra Stock Sale "Cliff Stress Test" Slider */}
              <div className="rounded-xl bg-amber-50/80 border border-amber-200/90 p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-950">
                    🧪 额外多卖股票压力测试（测测买车 / 旅游 / 额外变现多卖多少就会触发断崖！）
                  </span>
                  <div className="flex items-center gap-2 num">
                    <span className="text-sm font-bold text-amber-800">
                      额外多卖 +{fmtUsd(extraSellWhatIfUsd)}
                    </span>
                    {extraSellWhatIfUsd > 0 && (
                      <button
                        type="button"
                        onClick={() => setExtraSellWhatIfUsd(0)}
                        className="text-[11px] underline text-amber-700 hover:text-amber-900"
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
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs num pt-1">
                  <div className="rounded-lg bg-white/90 border border-amber-200/70 px-3 py-2">
                    <div className="text-[10.5px] text-muted">当前 ACA MAGI / 悬崖线</div>
                    <div className="font-bold text-ink mt-0.5">
                      {fmtUsd(plan.acaMagiUsd)} / {fmtUsd(plan.aca.cliff400Usd)}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/90 border border-amber-200/70 px-3 py-2">
                    <div className="text-[10.5px] text-muted">
                      {plan.aca.magiHeadroomUsd >= 0 ? '还能多卖多少股票不掉崖' : '需少卖多少股票回到补贴区'}
                    </div>
                    <div
                      className={`font-bold mt-0.5 ${
                        plan.aca.magiHeadroomUsd >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {plan.aca.magiHeadroomUsd >= 0
                        ? `+${fmtUsd(plan.aca.extraSellBeforeCliffUsd)}`
                        : `${fmtUsd(plan.aca.extraSellBeforeCliffUsd)}`}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/90 border border-amber-200/70 px-3 py-2">
                    <div className="text-[10.5px] text-muted">医疗报销档位 & 娃医保</div>
                    <div className="font-bold text-slate-800 mt-0.5 truncate" title={`${plan.aca.csrTierLabel} | ${plan.aca.kidsCoverageNote}`}>
                      {plan.household.children > 0 ? plan.aca.kidsCoverageNote : plan.aca.csrTierLabel}
                    </div>
                  </div>
                </div>
              </div>

              <PlotlyChart data={acaCliffChart.traces} layout={acaCliffChart.layout} height={310} />
            </section>

            {/* ==================== DEDICATED 2-PERSON vs 3-PERSON SIDE-BY-SIDE COMPARATOR ==================== */}
            <section className="rounded-xl bg-surface border border-slate-200/90 p-4 sm:p-5 shadow-sm space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-ink flex items-center gap-2">
                    <Users className="w-4 h-4 text-teal-600" />
                    👫 二人之家 vs 👨‍👩‍👦 三口之家（同组合 · 同花销 · {plan.stateProfile.shortLabel} 实时对照）
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    直观对比“加一个娃”对 400% 悬崖线、儿童医保（如 WA Apple Health）、联邦儿童抵免（$2,300）及允许卖股空间的真实影响。
                  </p>
                </div>
              </div>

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
                      className={`cursor-pointer rounded-xl border p-4 space-y-2.5 transition-all ${
                        selected
                          ? 'bg-teal-50/40 border-teal-500 ring-1 ring-teal-500/30'
                          : 'bg-slate-50/60 border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-sm font-bold text-ink">{title}</span>
                        <span
                          className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full num shrink-0 ${
                            p.aca.status === 'over_cliff'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {p.aca.fplPct.toFixed(0)}% FPL
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5 sm:gap-2 text-xs num">
                        <div className="rounded-lg bg-white border border-slate-200/80 p-2 sm:p-2.5 min-w-0">
                          <div className="text-[10px] text-muted">400% 悬崖线</div>
                          <div className="font-bold text-ink mt-0.5">{fmtUsd(p.aca.cliff400Usd)}</div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200/80 p-2 sm:p-2.5 min-w-0">
                          <div className="text-[10px] text-muted">年缴所得税 (联+州)</div>
                          <div className="font-bold text-rose-700 mt-0.5">
                            {fmtUsd(p.totalTaxUsd)}
                            {p.childTaxCreditUsd > 0 && (
                              <span className="block sm:inline text-[10px] text-emerald-700 sm:ml-1">(-{fmtUsd(p.childTaxCreditUsd, true)}娃抵)</span>
                            )}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200/80 p-2 sm:p-2.5 min-w-0">
                          <div className="text-[10px] text-muted">全家实付医保 / 年省</div>
                          <div className="font-bold text-ink mt-0.5">
                            {fmtUsd(p.aca.actualOutOfPocketAnnualUsd)}{' '}
                            <span className="block sm:inline text-emerald-700 text-[11px]">
                              (省{fmtUsd(p.aca.annualSubsidySavedUsd, true)})
                            </span>
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200/80 p-2 sm:p-2.5 min-w-0">
                          <div className="text-[10px] text-muted">
                            {p.aca.magiHeadroomUsd >= 0 ? '还能多卖多少股' : '超崖需少卖多少股'}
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

                      <div className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-1 pt-1 border-t border-slate-200/70">
                        <span>{p.aca.csrTierLabel}</span>
                        {key === '3_family' && (
                          <span className="font-semibold text-teal-700">{p.aca.kidsCoverageNote}</span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Net Kid Delta Highlight Strip */}
              <div className="rounded-lg bg-slate-900 text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs num">
                <span className="font-semibold text-amber-300">
                  💡 同组合下「二人 → 三口之家」净变化：
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <span className="inline-flex items-center gap-1">
                    {kidPremiumDelta <= 0 ? (
                      <ArrowDownRight className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <ArrowUpRight className="w-3.5 h-3.5 text-rose-400" />
                    )}
                    全家实付保费：
                    <strong className={kidPremiumDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      {kidPremiumDelta <= 0
                        ? `倒省 ${fmtUsd(-kidPremiumDelta)}/年`
                        : `+${fmtUsd(kidPremiumDelta)}/年`}
                    </strong>
                  </span>
                  <span>
                    所得税变化：
                    <strong className={kidTaxDelta <= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                      {kidTaxDelta <= 0 ? `${fmtUsd(kidTaxDelta)}/年` : `+${fmtUsd(kidTaxDelta)}/年`}
                    </strong>
                  </span>
                  <span>
                    断崖卖股空间：
                    <strong className="text-sky-300">
                      +{fmtUsd(Math.max(0, kidExtraSellGain))}
                    </strong>
                  </span>
                </div>
              </div>
            </section>

            {/* ==================== CHART 2: 10-STATE TAX + HEALTHCARE COMPARISON ==================== */}
            <section className="rounded-xl bg-surface border border-slate-200/90 p-4 sm:p-5 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-ink flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-blue-600" />
                    全美 10 大热门州/市横评：联邦税 + 州/市税 + ACA 医保实付（从省到贵排序）
                  </h2>
                  <p className="text-xs text-muted mt-0.5">
                    同一份投资组合与花销（{plan.household.shortLabel} · 税后 {fmtUsd(targetNetLivingUsd)}/年），搬到不同州每年总刚性支出差多少一眼看清！
                  </p>
                </div>
              </div>

              <PlotlyChart data={stateComparisonChart.traces} layout={stateComparisonChart.layout} height={300} />

              <div className="sm:hidden text-[10.5px] text-muted">← 左右滑动查看完整 10 州对比明细 →</div>
              <div className="overflow-x-auto -mx-1 px-1">
                <table className="w-full min-w-[540px] text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-muted text-left">
                      <th className="py-2 pr-2 font-semibold">州 / 代表城市</th>
                      <th className="py-2 px-2 font-semibold text-right">联邦净税</th>
                      <th className="py-2 px-2 font-semibold text-right">州 / 市税</th>
                      <th className="py-2 px-2 font-semibold text-right">医保实付</th>
                      <th className="py-2 px-2 font-semibold text-right">医保年省</th>
                      <th className="py-2 pl-2 font-semibold text-right">税+医保合计</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 num">
                    {allStatePlans.map((sp) => {
                      const isSel = sp.stateId === stateId
                      const diffVsSel = sp.totalTaxPlusHealthUsd - plan.totalTaxPlusHealthUsd
                      return (
                        <tr
                          key={sp.stateId}
                          onClick={() => setStateId(sp.stateId)}
                          className={`cursor-pointer transition-colors ${
                            isSel ? 'bg-blue-50/80 font-semibold' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2 pr-2 font-sans">
                            <span className="font-semibold text-ink">
                              {isSel ? '★ ' : ''}
                              {sp.stateProfile.name}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right text-blue-700">{fmtUsd(sp.netFederalTaxUsd)}</td>
                          <td
                            className={`py-2 px-2 text-right ${
                              sp.stateLocalTaxUsd === 0 ? 'text-emerald-700 font-semibold' : 'text-rose-700'
                            }`}
                          >
                            {sp.stateLocalTaxUsd === 0 ? '$0' : fmtUsd(sp.stateLocalTaxUsd)}
                          </td>
                          <td className="py-2 px-2 text-right text-violet-700">
                            {fmtUsd(sp.aca.actualOutOfPocketAnnualUsd)}
                          </td>
                          <td className="py-2 px-2 text-right text-emerald-700">
                            {sp.aca.annualSubsidySavedUsd > 0 ? fmtUsd(sp.aca.annualSubsidySavedUsd) : '—'}
                          </td>
                          <td className="py-2 pl-2 text-right font-bold text-ink">
                            {fmtUsd(sp.totalTaxPlusHealthUsd)}
                            {!isSel && (
                              <span
                                className={`ml-1.5 text-[10px] font-semibold ${
                                  diffVsSel < 0 ? 'text-emerald-700' : 'text-rose-600'
                                }`}
                              >
                                ({diffVsSel < 0 ? fmtUsd(diffVsSel, true) : `+${fmtUsd(diffVsSel, true)}`})
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* ==================== CHART 3 & 4: WATERFALL + INCOME TAX CHARACTER DONUT ==================== */}
            <section className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-7 min-w-0 rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm">
                <h3 className="text-sm font-bold text-ink">年度现金流与税负瀑布图（钱从哪来、缴多少税）</h3>
                <p className="text-[11px] text-muted mt-0.5">
                  分红不足部分按比例卖出稳健标的补齐，卖回自身本金部分免税也不计入 MAGI。
                </p>
                <PlotlyChart data={cashflowWaterfallChart.traces} layout={cashflowWaterfallChart.layout} height={270} />
              </div>

              <div className="md:col-span-5 min-w-0 rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm">
                <h3 className="text-sm font-bold text-ink">全盘分红 & 利息税务属性拆分</h3>
                <p className="text-[11px] text-muted mt-0.5">
                  把红色「普通分红」切进免税壳，是压低 MAGI 的第一杠杆。
                </p>
                <PlotlyChart data={incomeMixChart.traces} layout={incomeMixChart.layout} height={270} />
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}
