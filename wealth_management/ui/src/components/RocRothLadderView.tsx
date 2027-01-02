import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HeartPulse,
  Layers,
  ShieldCheck,
  Sliders,
  Sparkles,
  TrendingUp,
  Wand2,
} from 'lucide-react'
import { PlotlyChart } from './PlotlyChart'
import {
  DEFAULT_LADDER_WEIGHTS,
  simulateRocRothLadder21Y,
  solveMaxSafeIncomeBaseUsd,
  type PlacementMode,
} from '../data/rocRothLadderEngine'
import {
  HOUSEHOLD_PRESETS,
  US_STATE_PROFILES,
  type HouseholdPreset,
  type UsStateId,
} from '../data/usTaxAcaEngine'

interface RocRothLadderViewProps {
  stateId: UsStateId
  householdPreset: HouseholdPreset
  /** Optional callback to load this 4-segment Income Base directly into the single-year Tax Planning ledger */
  onApplyToSingleYear?: (payload: {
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
  }) => void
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

function fmtWanUsd(v: number): string {
  return `$${(v / 10_000).toFixed(1)}万`
}

const PLACEMENT_META: Record<
  PlacementMode,
  {
    label: string
    badge: string
    desc: string
    recommendedCapNote: string
  }
> = {
  bdc_in_ret: {
    label: '🏆 推荐最优：BDC 放退休 · QQQI 不放',
    badge: '理论最优 · 推荐',
    desc: 'BDC (25%) 放 401k 挡普通重税；QQQI (25%) 留普通账户吃 95% ROC + 0% LTCG 且直接领现金花；油气 (35%) 必放普通账户；Roth 专留纯进攻成长股（QQQ/BN）',
    recommendedCapNote: '底座锁死 $90万–$100万：20年不破$8万红线 + 连续14年 $0 联邦税',
  },
  bdc_qqqi_in_ret: {
    label: '备选：BDC + QQQI 双放退休',
    badge: '仅超大底座用',
    desc: '仅当您想把生息底座做到 $120万–$180万、怕第 8 年 QQQI 归零撞穿医保悬崖时才选（否则塞进 401k 会把 LTCG 洗成普通税，塞进 Roth 会浪费成长天花板）',
    recommendedCapNote: '代价：401k 将 LTCG 变普通税 / Roth 少吃纯成长复利',
  },
  all_taxable: {
    label: '对照组：全部放普通账户',
    badge: '反面教材对比',
    desc: '100% 放普通账户（含 BDC 交普通收入税），第 8 年起 MAGI 直接飙破红线，用来直观对比为何必须把 BDC 塞进退休账户',
    recommendedCapNote: '保 20 年不破 $8万红线被迫压到仅 ~$64万底座',
  },
}

export const RocRothLadderView: React.FC<RocRothLadderViewProps> = ({
  stateId,
  householdPreset,
  onApplyToSingleYear,
}) => {
  const [placementMode, setPlacementMode] = useState<PlacementMode>('bdc_in_ret')
  const [incomeBaseUsd, setIncomeBaseUsd] = useState<number>(920_000)
  const [targetMagiUsd, setTargetMagiUsd] = useState<number>(78_000)
  const [attackDivUsd, setAttackDivUsd] = useState<number>(9_500)
  const [initial401kUsd, setInitial401kUsd] = useState<number>(700_000)
  const [initialRothUsd, setInitialRothUsd] = useState<number>(100_000)
  const [startAge, setStartAge] = useState<number>(40)
  const [bridgeSellYears1To5Usd, setBridgeSellYears1To5Usd] = useState<number>(40_000)
  const [bridgeSellGainRatio, setBridgeSellGainRatio] = useState<number>(0.2)
  const [post595RothPullUsd, setPost595RothPullUsd] = useState<number>(50_000)

  // Segment weights (default optimal two-bucket income base: 35 / 25 / 25 / 15)
  const [wOilGas, setWOilGas] = useState<number>(35)
  const [wBdc, setWBdc] = useState<number>(25)
  const [wQqqi, setWQqqi] = useState<number>(25)
  const [wDefDiv, setWDefDiv] = useState<number>(15)

  const [chartTab, setChartTab] = useState<'spend_magi' | 'basis_roth'>('spend_magi')
  const [showAdvancedWeights, setShowAdvancedWeights] = useState<boolean>(false)
  const [showFullTable, setShowFullTable] = useState<boolean>(true)

  const stateProfile = US_STATE_PROFILES[stateId]
  const household = HOUSEHOLD_PRESETS[householdPreset]
  const cliff400Usd = Math.round(household.fpl2027 * (stateProfile.isHighFplState ? 1.15 : 1.0)) * 4

  const simParams = useMemo(
    () => ({
      stateId,
      householdPreset,
      placementMode,
      incomeBaseUsd,
      targetMagiUsd,
      attackDivUsd,
      initial401kUsd,
      initialRothUsd,
      startAge,
      bridgeSellYears1To5Usd,
      bridgeSellGainRatio,
      post595RothPullUsd,
      weights: {
        oilGas: wOilGas / 100,
        bdc: wBdc / 100,
        qqqi: wQqqi / 100,
        defDiv: wDefDiv / 100,
      },
      years: 21,
    }),
    [
      stateId,
      householdPreset,
      placementMode,
      incomeBaseUsd,
      targetMagiUsd,
      attackDivUsd,
      initial401kUsd,
      initialRothUsd,
      startAge,
      bridgeSellYears1To5Usd,
      bridgeSellGainRatio,
      post595RothPullUsd,
      wOilGas,
      wBdc,
      wQqqi,
      wDefDiv,
    ]
  )

  const sim = useMemo(() => simulateRocRothLadder21Y(simParams), [simParams])

  const maxSafeBaseUsd = useMemo(
    () => solveMaxSafeIncomeBaseUsd(simParams),
    [simParams]
  )

  const handleSwitchPlacement = (nextMode: PlacementMode) => {
    setPlacementMode(nextMode)
    // Auto-solve safe 20Y base when toggling placement mode so the user immediately sees the structural power!
    const nextSafe = solveMaxSafeIncomeBaseUsd({ ...simParams, placementMode: nextMode })
    setIncomeBaseUsd(nextSafe)
    // If switching to BDC+QQQI in retirement, ensure initial401k+Roth is at least big enough to illustrate
    if (nextMode === 'bdc_qqqi_in_ret' && initial401kUsd + initialRothUsd < nextSafe * 0.5) {
      setInitial401kUsd(Math.max(initial401kUsd, Math.ceil((nextSafe * 0.55) / 50_000) * 50_000))
    }
  }

  const handleSnapToMaxSafeBase = () => {
    setIncomeBaseUsd(maxSafeBaseUsd)
  }

  const handleAlignTargetToCliff = () => {
    // Set target MAGI safely $4k below current household 400% FPL cliff (rounded to $1k)
    const safeMagi = Math.max(40_000, Math.floor((cliff400Usd - 4_000) / 1_000) * 1_000)
    setTargetMagiUsd(safeMagi)
    const nextSafe = solveMaxSafeIncomeBaseUsd({ ...simParams, targetMagiUsd: safeMagi })
    setIncomeBaseUsd(nextSafe)
  }

  // ==================== CHARTS ====================
  const spendVsMagiChart = useMemo(() => {
    const xLabels = sim.rows.map((r) => `第${r.year}年\n(${r.age}岁)`)
    const shapes: Record<string, unknown>[] = [
      {
        type: 'line',
        xref: 'paper',
        x0: 0,
        x1: 1,
        y0: targetMagiUsd,
        y1: targetMagiUsd,
        line: { color: '#DC2626', width: 2, dash: 'dash' },
      },
    ]
    const annotations: Record<string, unknown>[] = [
      {
        xref: 'paper',
        x: 0.99,
        y: targetMagiUsd,
        xanchor: 'right',
        yanchor: 'bottom',
        text: `🎯 目标 MAGI 红线 ${fmtUsd(targetMagiUsd)}（400%悬崖 ${fmtUsd(sim.acaCliff400Usd)}）`,
        showarrow: false,
        font: { size: 10.5, color: '#DC2626', family: 'JetBrains Mono, monospace' },
        bgcolor: 'rgba(254,242,242,0.92)',
      },
    ]
    if (sim.qqqiBasisZeroYear !== null && sim.qqqiBasisZeroYear <= sim.rows.length) {
      const idx = sim.qqqiBasisZeroYear - 1
      shapes.push({
        type: 'line',
        x0: xLabels[idx],
        x1: xLabels[idx],
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: '#9333EA', width: 1.4, dash: 'dot' },
      })
      annotations.push({
        x: xLabels[idx],
        y: 0.99,
        yref: 'paper',
        text: `第${sim.qqqiBasisZeroYear}年 QQQI基数归0`,
        showarrow: false,
        yanchor: 'top',
        font: { size: 10, color: '#7E22CE' },
        bgcolor: 'rgba(250,245,255,0.92)',
      })
    }
    if (sim.oilGasBasisZeroYear !== null && sim.oilGasBasisZeroYear <= sim.rows.length) {
      const idx = sim.oilGasBasisZeroYear - 1
      shapes.push({
        type: 'line',
        x0: xLabels[idx],
        x1: xLabels[idx],
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: '#EA580C', width: 1.4, dash: 'dot' },
      })
      annotations.push({
        x: xLabels[idx],
        y: 0.89,
        yref: 'paper',
        text: `第${sim.oilGasBasisZeroYear}年 油气基数归0`,
        showarrow: false,
        yanchor: 'top',
        font: { size: 10, color: '#C2410C' },
        bgcolor: 'rgba(255,247,237,0.92)',
      })
    }

    return {
      traces: [
        {
          type: 'bar',
          name: '普通账户现金分红（扣税后）',
          x: xLabels,
          y: sim.rows.map((r) => Math.max(0, r.taxableDivCashUsd - r.totalTaxUsd)),
          marker: { color: '#0D9488' },
          hovertemplate: '%{x}<br>普通账户税后分红: <b>$%{y:,.0f}</b><extra></extra>',
        },
        {
          type: 'bar',
          name: '前5年卖高成本股（401k买回）',
          x: xLabels,
          y: sim.rows.map((r) => r.bridgeSellCashUsd),
          marker: { color: '#3B82F6' },
          hovertemplate: '%{x}<br>卖高成本股补现: <b>$%{y:,.0f}</b><extra></extra>',
        },
        {
          type: 'bar',
          name: 'Roth 0税0MAGI解锁提现',
          x: xLabels,
          y: sim.rows.map((r) => r.rothLadderPullUsd),
          marker: { color: '#7C3AED' },
          hovertemplate: '%{x}<br>Roth免税提现: <b>$%{y:,.0f}</b><extra></extra>',
        },
        {
          type: 'scatter',
          mode: 'lines+markers',
          name: '实际报税总 MAGI',
          x: xLabels,
          y: sim.rows.map((r) => r.totalMagiUsd),
          line: { color: '#0F172A', width: 2.6 },
          marker: {
            size: 6,
            color: sim.rows.map((r) => (r.isOverCliff ? '#DC2626' : r.isOverTargetMagi ? '#D97706' : '#0F172A')),
          },
          hovertemplate: '%{x}<br>报税总 MAGI: <b>$%{y:,.0f}</b><extra></extra>',
        },
      ],
      layout: {
        barmode: 'stack',
        yaxis: {
          title: { text: '年度金额（今日购买力 $）', font: { size: 11 } },
          tickprefix: '$',
          gridcolor: '#EEF2F6',
          rangemode: 'tozero',
        },
        xaxis: { tickfont: { size: 9.5 } },
        shapes,
        annotations,
        legend: { orientation: 'h', y: 1.16, x: 0, font: { size: 10.5 } },
        margin: { t: 48, r: 18, b: 48, l: 64 },
      },
    }
  }, [sim, targetMagiUsd])

  const basisAndRothChart = useMemo(() => {
    const xLabels = sim.rows.map((r) => `第${r.year}年\n(${r.age}岁)`)
    return {
      traces: [
        {
          type: 'scatter',
          mode: 'lines+markers',
          name: '🟣 Roth 免税金库余额',
          x: xLabels,
          y: sim.rows.map((r) => r.rothEndUsd),
          line: { color: '#7C3AED', width: 3 },
          fill: 'tozeroy',
          fillcolor: 'rgba(124, 58, 237, 0.10)',
          hovertemplate: '%{x}<br>Roth 金库: <b>$%{y:,.0f}</b><extra></extra>',
        },
        {
          type: 'scatter',
          mode: 'lines',
          name: '🟧 剩余传统 401(k)/IRA',
          x: xLabels,
          y: sim.rows.map((r) => r.trad401kEndUsd),
          line: { color: '#F97316', width: 2, dash: 'dash' },
          hovertemplate: '%{x}<br>传统 401k 余额: <b>$%{y:,.0f}</b><extra></extra>',
        },
        {
          type: 'scatter',
          mode: 'lines+markers',
          name: '🛢️ 油气 ROC 剩余基数',
          x: xLabels,
          y: sim.rows.map((r) => r.oilGasBasisEndUsd),
          line: { color: '#C2410C', width: 2.2 },
          marker: { size: 4 },
          hovertemplate: '%{x}<br>油气剩余基数: <b>$%{y:,.0f}</b><extra></extra>',
        },
        ...(placementMode !== 'bdc_qqqi_in_ret'
          ? [
              {
                type: 'scatter',
                mode: 'lines+markers',
                name: '⚡ QQQI ROC 剩余基数',
                x: xLabels,
                y: sim.rows.map((r) => r.qqqiBasisEndUsd),
                line: { color: '#DB2777', width: 2.2 },
                marker: { size: 4 },
                hovertemplate: '%{x}<br>QQQI 剩余基数: <b>$%{y:,.0f}</b><extra></extra>',
              },
            ]
          : []),
      ],
      layout: {
        yaxis: {
          title: { text: '余额 / 剩余成本基数 ($)', font: { size: 11 } },
          tickprefix: '$',
          gridcolor: '#EEF2F6',
          rangemode: 'tozero',
        },
        xaxis: { tickfont: { size: 9.5 } },
        legend: { orientation: 'h', y: 1.15, x: 0, font: { size: 10.5 } },
        margin: { t: 46, r: 18, b: 48, l: 64 },
      },
    }
  }, [sim, placementMode])

  const totalWeightSum = wOilGas + wBdc + wQqqi + wDefDiv
  const isAllSafe20Y = sim.firstBreachTargetYear === null && sim.firstBreachCliffYear === null

  return (
    <div className="space-y-4 min-w-0 max-w-full overflow-x-hidden">
      {/* ==================== 1. HEADER & 3-MODE PLACEMENT SWITCHER ==================== */}
      <section className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm space-y-3.5 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="space-y-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-ink">
                <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                21 年极限省税 + 奥巴马医保薅补贴模拟（ROC 递延 + Roth 5 年梯子）
              </span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 text-[10.5px] font-bold">
                {stateProfile.shortLabel} · {household.shortLabel}
              </span>
            </div>
            <p className="text-[11.5px] text-slate-600 leading-relaxed">
              利用 <strong>油气 MLP (85% ROC)</strong> 与 <strong>QQQI (95% ROC)</strong> 前期不计 MAGI 的税务红利，在 40–59.5 岁把 401(k) 趁低税窗口洗进 Roth IRA，再靠 5 年梯子 0 税 0 罚金 0 MAGI 提现，实现<strong>「年花 $10万–$13万、报税死卡 ≤$8万、连续多年 $0 联邦税 + 全额医保补贴」</strong>。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleSnapToMaxSafeBase}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>一键对齐 20 年不断崖上限 ({fmtUsd(maxSafeBaseUsd, true)})</span>
            </button>
            {onApplyToSingleYear && (
              <button
                type="button"
                onClick={() =>
                  onApplyToSingleYear({
                    incomeBaseUsd,
                    placementMode,
                    alloc: sim.alloc,
                    initial401kUsd,
                    initialRothUsd,
                  })
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-xs font-semibold transition-colors"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>同步到单年损益表</span>
              </button>
            )}
          </div>
        </div>

        {/* 3 Account Placement Strategy Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
          {(['bdc_in_ret', 'bdc_qqqi_in_ret', 'all_taxable'] as PlacementMode[]).map((mode) => {
            const m = PLACEMENT_META[mode]
            const active = placementMode === mode
            return (
              <button
                key={mode}
                type="button"
                onClick={() => handleSwitchPlacement(mode)}
                className={`text-left rounded-xl border p-3 transition-all space-y-1 ${
                  active
                    ? 'bg-emerald-50/70 border-emerald-500 ring-1 ring-emerald-500/30 shadow-sm'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-bold text-ink">{m.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                      active ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {m.badge}
                  </span>
                </div>
                <p className="text-[10.5px] text-slate-600 leading-relaxed">{m.desc}</p>
                <div className="text-[10px] font-semibold text-emerald-800 pt-0.5">{m.recommendedCapNote}</div>
              </button>
            )
          })}
        </div>

        {/* 6 Core Interactive Sliders */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2 border-t border-slate-100 text-xs">
          {/* 1. Total Income Base Capital */}
          <div className="rounded-lg bg-slate-50 border border-slate-200/90 p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-slate-700">生息底座总本金</span>
              <span className="num font-bold text-brand text-sm">{fmtUsd(incomeBaseUsd, true)}</span>
            </div>
            <input
              type="range"
              min={300_000}
              max={2_500_000}
              step={20_000}
              value={incomeBaseUsd}
              onChange={(e) => setIncomeBaseUsd(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
            <div className="flex justify-between text-[10px] text-slate-500 num">
              <span>🟦 普通 {fmtUsd(sim.alloc.taxableBaseUsd, true)}</span>
              <span>🟧 退休 {fmtUsd(sim.alloc.retiredBaseUsd, true)} · 综合息 {(sim.alloc.blendedYieldPct * 100).toFixed(1)}%</span>
            </div>
          </div>

          {/* 2. Target MAGI Cap */}
          <div className="rounded-lg bg-rose-50/50 border border-rose-200/90 p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-rose-950">🎯 目标 MAGI 死守红线</span>
              <div className="flex items-center gap-1.5 num">
                <span className="font-bold text-rose-700 text-sm">{fmtUsd(targetMagiUsd)}</span>
                <button
                  type="button"
                  onClick={handleAlignTargetToCliff}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 font-semibold"
                  title="自动对齐当前家庭 400% FPL 悬崖下沿"
                >
                  贴崖
                </button>
              </div>
            </div>
            <input
              type="range"
              min={45_000}
              max={135_000}
              step={1_000}
              value={targetMagiUsd}
              onChange={(e) => setTargetMagiUsd(Number(e.target.value))}
              className="w-full accent-rose-600"
            />
            <div className="flex justify-between text-[10px] text-rose-900/75 num">
              <span>当前 {household.shortLabel} 400% 悬崖：{fmtUsd(cliff400Usd)}</span>
              <span>安全余量 {fmtUsd(cliff400Usd - targetMagiUsd)}</span>
            </div>
          </div>

          {/* 3. Attack Bucket Dividend + Cash Interest */}
          <div className="rounded-lg bg-slate-50 border border-slate-200/90 p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-slate-700">进攻桶股息 + 应急现金息</span>
              <span className="num font-bold text-ink text-sm">{fmtUsd(attackDivUsd)}/年</span>
            </div>
            <input
              type="range"
              min={0}
              max={30_000}
              step={500}
              value={attackDivUsd}
              onChange={(e) => setAttackDivUsd(Number(e.target.value))}
              className="w-full accent-slate-700"
            />
            <div className="flex justify-between text-[10px] text-slate-500 num">
              <span>生息桶可用 MAGI 额度 ≈ {fmtUsd(Math.max(0, targetMagiUsd - attackDivUsd))}</span>
            </div>
          </div>

          {/* 4. Initial 401(k) & Roth */}
          <div className="rounded-lg bg-orange-50/45 border border-orange-200/90 p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-orange-950">🟧 初始 401(k) / 传统 IRA</span>
              <span className="num font-bold text-orange-800 text-sm">{fmtUsd(initial401kUsd, true)}</span>
            </div>
            <input
              type="range"
              min={100_000}
              max={2_500_000}
              step={50_000}
              value={initial401kUsd}
              onChange={(e) => setInitial401kUsd(Number(e.target.value))}
              className="w-full accent-orange-500"
            />
            <div className="flex justify-between text-[10px] text-orange-900/75 num">
              <span>内放退休底座 {fmtUsd(sim.alloc.retiredBaseUsd, true)}</span>
              <span>🟣 初始 Roth {fmtUsd(initialRothUsd, true)}</span>
            </div>
          </div>

          {/* 5. Start Age & Initial Roth */}
          <div className="rounded-lg bg-violet-50/45 border border-violet-200/90 p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-violet-950">退休起步年龄（联动 CMS 保费）</span>
              <span className="num font-bold text-violet-800 text-sm">{startAge} 岁</span>
            </div>
            <input
              type="range"
              min={30}
              max={55}
              step={1}
              value={startAge}
              onChange={(e) => setStartAge(Number(e.target.value))}
              className="w-full accent-violet-600"
            />
            <div className="flex justify-between text-[10px] text-violet-900/75 num">
              <span>模拟 {startAge} → {startAge + 20} 岁</span>
              <span>59.5 岁后 Roth 无限制解封</span>
            </div>
          </div>

          {/* 6. Years 1-5 Bridge Stock Sell */}
          <div className="rounded-lg bg-blue-50/45 border border-blue-200/90 p-2.5 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <span className="font-semibold text-blue-950">前 5 年卖高成本股补现</span>
              <span className="num font-bold text-blue-800 text-sm">{fmtUsd(bridgeSellYears1To5Usd)}/年</span>
            </div>
            <input
              type="range"
              min={0}
              max={100_000}
              step={5_000}
              value={bridgeSellYears1To5Usd}
              onChange={(e) => setBridgeSellYears1To5Usd(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
            <div className="flex justify-between text-[10px] text-blue-900/75 num">
              <span>浮盈 {Math.round(bridgeSellGainRatio * 100)}% 仅占 {fmtUsd(bridgeSellYears1To5Usd * bridgeSellGainRatio)} MAGI</span>
              <span>401k 内息买回</span>
            </div>
          </div>
        </div>

        {/* Exact 4-Segment Allocation Strip */}
        <div className="pt-2 border-t border-slate-100 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-ink inline-flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-slate-600" />
              生息底座四板块实买清单（合计 {fmtUsd(incomeBaseUsd)} · 综合现金息 {(sim.alloc.blendedYieldPct * 100).toFixed(1)}%）
            </span>
            <button
              type="button"
              onClick={() => setShowAdvancedWeights((v) => !v)}
              className="text-[11px] font-semibold text-brand hover:underline inline-flex items-center gap-1"
            >
              <Sliders className="w-3 h-3" />
              {showAdvancedWeights ? '收起权重与细节参数' : '微调四板块比例 / Roth余额'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
            <div className="rounded-lg border border-orange-200/80 bg-orange-50/40 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-orange-950">🛢️ 油气管道 ({Math.round((wOilGas / Math.max(totalWeightSum, 1)) * 100)}%)</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[9.5px] font-bold">🟦 必放普通</span>
              </div>
              <div className="num font-bold text-ink">{fmtUsd(sim.alloc.oilGasUsd, true)}</div>
              <div className="text-[10px] text-slate-600 num">
                EPD {fmtUsd(sim.alloc.epdUsd, true)} + MPLX {fmtUsd(sim.alloc.mplxUsd, true)} · 85% ROC
              </div>
            </div>

            <div className="rounded-lg border border-rose-200/80 bg-rose-50/40 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-rose-950">🏦 BDC Top ({Math.round((wBdc / Math.max(totalWeightSum, 1)) * 100)}%)</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                    placementMode === 'all_taxable'
                      ? 'bg-slate-800 text-white'
                      : 'bg-orange-600 text-white'
                  }`}
                >
                  {placementMode === 'all_taxable' ? '🟦 普通' : '🟧 401k/IRA'}
                </span>
              </div>
              <div className="num font-bold text-ink">{fmtUsd(sim.alloc.bdcUsd, true)}</div>
              <div className="text-[10px] text-slate-600 num">
                ARCC {fmtUsd(sim.alloc.arccUsd, true)} + OBDC {fmtUsd(sim.alloc.obdcUsd, true)} · 息 11.4%
              </div>
            </div>

            <div className="rounded-lg border border-purple-200/80 bg-purple-50/40 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-purple-950">⚡ QQQI ({Math.round((wQqqi / Math.max(totalWeightSum, 1)) * 100)}%)</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                    placementMode === 'bdc_qqqi_in_ret'
                      ? 'bg-violet-600 text-white'
                      : 'bg-slate-800 text-white'
                  }`}
                >
                  {placementMode === 'bdc_qqqi_in_ret' ? '🟣 退休账户' : '🟦 普通'}
                </span>
              </div>
              <div className="num font-bold text-ink">{fmtUsd(sim.alloc.qqqiUsd, true)}</div>
              <div className="text-[10px] text-slate-600 num">
                14.0% 高息 · {placementMode === 'bdc_qqqi_in_ret' ? '账户内永不进MAGI' : '95% ROC (~7年)'}
              </div>
            </div>

            <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/40 px-2.5 py-2 space-y-0.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-bold text-emerald-950">🛡️ SCHD+XLU ({Math.round((wDefDiv / Math.max(totalWeightSum, 1)) * 100)}%)</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-800 text-white text-[9.5px] font-bold">🟦 普通</span>
              </div>
              <div className="num font-bold text-ink">{fmtUsd(sim.alloc.defDivUsd, true)}</div>
              <div className="text-[10px] text-slate-600 num">
                SCHD {fmtUsd(sim.alloc.schdUsd, true)} + XLU {fmtUsd(sim.alloc.xluUsd, true)} · 抗通胀涨息
              </div>
            </div>
          </div>

          {showAdvancedWeights && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="flex justify-between">
                  <span className="font-semibold">油气占比</span>
                  <span className="num font-bold">{wOilGas}%</span>
                </div>
                <input type="range" min={5} max={45} step={5} value={wOilGas} onChange={(e) => setWOilGas(Number(e.target.value))} className="w-full accent-orange-600" />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="font-semibold">BDC 占比</span>
                  <span className="num font-bold">{wBdc}%</span>
                </div>
                <input type="range" min={5} max={45} step={5} value={wBdc} onChange={(e) => setWBdc(Number(e.target.value))} className="w-full accent-rose-600" />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="font-semibold">QQQI 占比</span>
                  <span className="num font-bold">{wQqqi}%</span>
                </div>
                <input type="range" min={5} max={45} step={5} value={wQqqi} onChange={(e) => setWQqqi(Number(e.target.value))} className="w-full accent-purple-600" />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="font-semibold">SCHD+XLU 占比</span>
                  <span className="num font-bold">{wDefDiv}%</span>
                </div>
                <input type="range" min={5} max={45} step={5} value={wDefDiv} onChange={(e) => setWDefDiv(Number(e.target.value))} className="w-full accent-emerald-600" />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="font-semibold">初始 Roth IRA 余额</span>
                  <span className="num font-bold">{fmtUsd(initialRothUsd, true)}</span>
                </div>
                <input type="range" min={0} max={1_000_000} step={25_000} value={initialRothUsd} onChange={(e) => setInitialRothUsd(Number(e.target.value))} className="w-full accent-violet-600" />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="font-semibold">前5年卖股浮盈比例</span>
                  <span className="num font-bold">{Math.round(bridgeSellGainRatio * 100)}%</span>
                </div>
                <input type="range" min={0.1} max={0.6} step={0.05} value={bridgeSellGainRatio} onChange={(e) => setBridgeSellGainRatio(Number(e.target.value))} className="w-full accent-blue-600" />
              </div>
              <div>
                <div className="flex justify-between">
                  <span className="font-semibold">60岁后每年 Roth 提取</span>
                  <span className="num font-bold">{fmtUsd(post595RothPullUsd)}</span>
                </div>
                <input type="range" min={0} max={120_000} step={5_000} value={post595RothPullUsd} onChange={(e) => setPost595RothPullUsd(Number(e.target.value))} className="w-full accent-violet-600" />
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() => {
                    setWOilGas(Math.round(DEFAULT_LADDER_WEIGHTS.oilGas * 100))
                    setWBdc(Math.round(DEFAULT_LADDER_WEIGHTS.bdc * 100))
                    setWQqqi(Math.round(DEFAULT_LADDER_WEIGHTS.qqqi * 100))
                    setWDefDiv(Math.round(DEFAULT_LADDER_WEIGHTS.defDiv * 100))
                    setBridgeSellGainRatio(0.2)
                    setPost595RothPullUsd(50_000)
                  }}
                  className="w-full py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100"
                >
                  恢复最优默认 (35/25/25/15)
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ==================== 2. STATUS BANNER + 4 EXECUTIVE KPI CARDS ==================== */}
      <div
        className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
          isAllSafe20Y
            ? 'bg-emerald-50/85 border-emerald-300 text-emerald-950'
            : sim.firstBreachCliffYear !== null
            ? 'bg-rose-50/85 border-rose-300 text-rose-950'
            : 'bg-amber-50/85 border-amber-300 text-amber-950'
        }`}
      >
        <div className="flex items-start gap-2 min-w-0">
          {isAllSafe20Y ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          )}
          <div className="leading-relaxed num">
            {isAllSafe20Y ? (
              <>
                <strong>✅ 21 年全程稳卡红线通关！</strong>即使
                {sim.qqqiBasisZeroYear ? `第 ${sim.qqqiBasisZeroYear} 年 QQQI 归零、` : ''}
                {sim.oilGasBasisZeroYear ? `第 ${sim.oilGasBasisZeroYear} 年油气 ROC 也彻底归零` : '全周期运行'}
                ，报税 MAGI 依然全程 ≤ <strong>{fmtUsd(targetMagiUsd)}</strong>，一分不少拿满 {stateProfile.shortLabel} 奥巴马医保补贴！
              </>
            ) : sim.firstBreachCliffYear !== null ? (
              <>
                <strong>⚠️ 第 {sim.firstBreachCliffYear} 年将跌出 400% ACA 悬崖（{fmtUsd(sim.acaCliff400Usd)}）！</strong>
                当前生息底座过大，建议点右侧一键缩容至 <strong>{fmtUsd(maxSafeBaseUsd, true)}</strong> 以保 20 年不断崖。
              </>
            ) : (
              <>
                <strong>ℹ️ 第 {sim.firstBreachTargetYear} 年起基础分红略超目标线 {fmtUsd(targetMagiUsd)}</strong>（但尚未跌出 400% 悬崖 {fmtUsd(sim.acaCliff400Usd)}），可点右侧对齐至最优上限 <strong>{fmtUsd(maxSafeBaseUsd, true)}</strong>。
              </>
            )}
          </div>
        </div>
        {!isAllSafe20Y && (
          <button
            type="button"
            onClick={handleSnapToMaxSafeBase}
            className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold shrink-0"
          >
            🔧 一键调回安全上限 {fmtUsd(maxSafeBaseUsd, true)}
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-slate-900 text-white p-3.5 shadow-sm space-y-1">
          <div className="text-[11px] text-slate-300 font-semibold">🔥 21年年均税后可花现金</div>
          <div className="text-xl sm:text-2xl font-bold num text-emerald-300">
            {fmtWanUsd(sim.avgNetSpendAfterTaxUsd)}
            <span className="text-xs font-normal text-slate-300">/年</span>
          </div>
          <div className="text-[10.5px] text-slate-300 num">
            区间 {fmtWanUsd(sim.minNetSpendAfterTaxUsd)} – {fmtWanUsd(sim.maxNetSpendAfterTaxUsd)} · 扣医保后均剩 {fmtWanUsd(sim.avgNetSpendAfterTaxAndAcaUsd)}
          </div>
        </div>

        <div className="rounded-xl bg-surface border border-slate-200/90 p-3.5 shadow-sm space-y-1">
          <div className="text-[11px] text-slate-600 font-semibold flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            联邦 + 州总所得税
          </div>
          <div className="text-xl sm:text-2xl font-bold num text-emerald-700">
            {sim.zeroFedTaxYearsCount} 年 <span className="text-sm font-bold">$0 联邦税</span>
          </div>
          <div className="text-[10.5px] text-muted num">
            21年累计税 {fmtUsd(sim.totalTax21YUsd, true)}（联邦 {fmtUsd(sim.totalFederalTax21YUsd, true)} + 州 {fmtUsd(sim.totalStateTax21YUsd, true)} · 均税率 {sim.avgEffectiveTaxRatePct.toFixed(1)}%）
          </div>
        </div>

        <div className="rounded-xl bg-surface border border-slate-200/90 p-3.5 shadow-sm space-y-1">
          <div className="text-[11px] text-slate-600 font-semibold flex items-center gap-1">
            <HeartPulse className="w-3.5 h-3.5 text-rose-600" />
            21年累计薅奥巴马医保补贴
          </div>
          <div className="text-xl sm:text-2xl font-bold num text-rose-700">
            +{fmtUsd(sim.totalAcaSubsidySaved21YUsd, true)}
          </div>
          <div className="text-[10.5px] text-muted num">
            {startAge}→{Math.min(64, startAge + 20)}岁原价保费随年龄飙升，越老省越狠
          </div>
        </div>

        <div className="rounded-xl bg-surface border border-slate-200/90 p-3.5 shadow-sm space-y-1">
          <div className="text-[11px] text-slate-600 font-semibold flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-violet-600" />
            第 21 年免税 Roth 金库
          </div>
          <div className="text-xl sm:text-2xl font-bold num text-violet-700">
            {fmtUsd(sim.endingRothVaultUsd, true)}
          </div>
          <div className="text-[10.5px] text-muted num">
            累计低税洗白 401k {fmtUsd(sim.totalRothConverted21YUsd, true)} · 余 401k {fmtUsd(sim.ending401kUsd, true)}
          </div>
        </div>
      </div>

      {/* ==================== 3. VISUAL CHART CARD ==================== */}
      <section className="rounded-xl bg-surface border border-slate-200/90 p-3.5 sm:p-4 shadow-sm space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setChartTab('spend_magi')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                chartTab === 'spend_magi' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-ink'
              }`}
            >
              💸 实际可花现金 vs 报税 MAGI 红线
            </button>
            <button
              type="button"
              onClick={() => setChartTab('basis_roth')}
              className={`px-2.5 py-1 rounded-md transition-colors ${
                chartTab === 'basis_roth' ? 'bg-white text-violet-700 shadow-sm' : 'text-slate-600 hover:text-ink'
              }`}
            >
              📉 ROC 基数倒计时 + Roth 金库成长
            </button>
          </div>
          <span className="text-[11px] text-muted">
            全部按今日美元实际购买力折算（假设税阶与医保线同步随 CPI 上调）
          </span>
        </div>

        {chartTab === 'spend_magi' ? (
          <PlotlyChart data={spendVsMagiChart.traces} layout={spendVsMagiChart.layout} height={335} />
        ) : (
          <PlotlyChart data={basisAndRothChart.traces} layout={basisAndRothChart.layout} height={335} />
        )}
      </section>

      {/* ==================== 4. COMPLETE 21-YEAR AUDITABLE LEDGER TABLE ==================== */}
      <section className="rounded-xl bg-surface border border-slate-200/90 shadow-sm overflow-hidden min-w-0">
        <button
          type="button"
          onClick={() => setShowFullTable((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left bg-slate-900 text-white"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-bold min-w-0">
            <span>📊 第 1 年 → 第 21 年逐年极限操作实盘明细表（401k 洗 Roth + ROC + ACA 实算）</span>
          </div>
          {showFullTable ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
        </button>

        {showFullTable && (
          <div className="p-3 sm:p-4 space-y-3 min-w-0">
            <div className="sm:hidden text-[10.5px] text-muted">← 左右滑动查看完整 21 年每列明细 →</div>
            <div className="w-full max-w-full overflow-x-auto">
              <table className="w-full min-w-[940px] text-[11.5px] border-collapse">
                <thead>
                  <tr className="border-b-2 border-slate-200 text-slate-600 text-right bg-slate-50/80">
                    <th className="py-2 pl-2 pr-2 text-left font-semibold">年份 / 年龄</th>
                    <th className="py-2 px-2 text-left font-semibold">阶段里程碑</th>
                    <th className="py-2 px-2 font-semibold">普通账户分红</th>
                    <th className="py-2 px-2 font-semibold">卖股补现</th>
                    <th className="py-2 px-2 font-semibold text-violet-800">Roth 0税提现</th>
                    <th className="py-2 px-2 font-semibold text-orange-800">当年转 Roth</th>
                    <th className="py-2 px-2 font-semibold">报税 MAGI</th>
                    <th className="py-2 px-2 font-semibold">联邦 / 州税</th>
                    <th className="py-2 px-2 font-semibold text-rose-700">ACA 省补贴</th>
                    <th className="py-2 px-2 font-semibold text-emerald-800">🔥 税后可花</th>
                    <th className="py-2 pr-2 pl-2 font-semibold">油气/QQQI 余基数</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 num">
                  {sim.rows.map((r) => {
                    const pillCls =
                      r.phaseTone === 'indigo'
                        ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                        : r.phaseTone === 'teal'
                        ? 'bg-teal-50 text-teal-800 border-teal-200'
                        : r.phaseTone === 'amber'
                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                        : r.phaseTone === 'violet'
                        ? 'bg-violet-100 text-violet-900 border-violet-300'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    return (
                      <tr
                        key={r.year}
                        className={`hover:bg-slate-50/90 ${
                          r.isOverCliff
                            ? 'bg-rose-50/50'
                            : r.year === sim.qqqiBasisZeroYear || r.year === sim.oilGasBasisZeroYear
                            ? 'bg-amber-50/35'
                            : ''
                        }`}
                      >
                        <td className="py-1.5 pl-2 pr-2 text-left font-semibold text-ink whitespace-nowrap">
                          第{r.year}年 <span className="text-muted font-normal">({r.age}岁)</span>
                        </td>
                        <td className="py-1.5 px-2 text-left font-sans whitespace-nowrap">
                          <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${pillCls}`}>
                            {r.phaseTag}
                          </span>
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-700">{fmtUsd(r.taxableDivCashUsd)}</td>
                        <td className="py-1.5 px-2 text-right text-blue-700">
                          {r.bridgeSellCashUsd > 0 ? `+${fmtUsd(r.bridgeSellCashUsd)}` : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right font-semibold text-violet-700">
                          {r.rothLadderPullUsd > 0 ? `+${fmtUsd(r.rothLadderPullUsd)}` : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-orange-700 font-medium">
                          {r.rothConversionUsd > 0 ? fmtUsd(r.rothConversionUsd) : '$0'}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-bold ${
                            r.isOverCliff
                              ? 'text-rose-700'
                              : r.isOverTargetMagi
                              ? 'text-amber-700'
                              : 'text-ink'
                          }`}
                        >
                          {fmtUsd(r.totalMagiUsd)}
                        </td>
                        <td className="py-1.5 px-2 text-right whitespace-nowrap">
                          <span
                            className={
                              r.federalTaxUsd === 0
                                ? 'px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold'
                                : 'text-rose-700 font-semibold'
                            }
                          >
                            {r.federalTaxUsd === 0 ? '$0' : fmtUsd(r.federalTaxUsd)}
                          </span>
                          {r.stateTaxUsd > 0 && (
                            <span className="text-[10px] text-rose-600 ml-1">+{fmtUsd(r.stateTaxUsd)}州</span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-right text-emerald-700 font-semibold">
                          {r.age >= 65 ? 'Medicare' : `+${fmtUsd(r.acaSubsidySavedUsd)}`}
                        </td>
                        <td className="py-1.5 px-2 text-right font-bold text-emerald-800 text-xs">
                          {fmtUsd(r.netSpendAfterTaxUsd)}
                        </td>
                        <td className="py-1.5 pr-2 pl-2 text-right text-[10.5px] text-slate-500 whitespace-nowrap">
                          油 {fmtUsd(r.oilGasBasisEndUsd, true)} / Q {fmtUsd(r.qqqiBasisEndUsd, true)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Golden Tax-Location Rule Box + 4-Step Execution Playbook */}
            <div className="rounded-xl bg-emerald-50/75 border border-emerald-200/90 p-3.5 space-y-2.5 text-[11.5px] text-emerald-950 leading-relaxed">
              <div className="font-bold text-xs sm:text-sm flex flex-wrap items-center gap-2">
                <span>🏆 终极分账黄金铁律：为什么理论最优是「BDC 放退休 · QQQI 不放退休 · 生息总和封顶 $90万–$100万」？</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <div className="rounded-lg bg-white/90 border border-slate-200 p-2.5 space-y-1">
                  <div className="font-bold text-slate-900">🟦 普通应税账户：油气 + QQQI + SCHD/XLU</div>
                  <p className="text-slate-700">
                    <strong>① 油气 K-1（EPD/MPLX）严禁进退休账户</strong>（防 UBTI 37% 惩罚税），放普通账户享 85% ROC；
                    <strong>② QQQI 推荐留普通账户</strong>：前 7 年 95% ROC 几乎 0 税，第 8 年起归零后享 <strong>0% 长期利得税</strong>，且 40 岁就能直接领 14% 现金花，不浪费退休账户稀缺额度！
                  </p>
                </div>
                <div className="rounded-lg bg-white/90 border border-orange-200 p-2.5 space-y-1">
                  <div className="font-bold text-orange-950">🟧 传统 401(k) / IRA：优先装满 BDC</div>
                  <p className="text-slate-700">
                    <strong>BDC（ARCC/OBDC）必须优先塞进 401(k)</strong>，彻底挡掉 100% 普通高税率 + 0 MAGI；
                    <strong>不推荐把 QQQI 塞进传统 401(k)</strong>——否则会把原本享受 0%–15% 长期利得税的资产强行洗成 100% 普通收入税（除非底座超 $120万会撞穿医保悬崖）。
                  </p>
                </div>
                <div className="rounded-lg bg-white/90 border border-violet-200 p-2.5 space-y-1">
                  <div className="font-bold text-violet-950">🟣 Roth IRA：死装纯进攻成长股（QQQ / BN）</div>
                  <p className="text-slate-700">
                    Roth 是全美最稀缺的「永久 0 税 0 MAGI 复利金库」，最该留给<strong>上不封顶的纯成长进攻股</strong>；
                    <strong>不推荐把 QQQI 放进 Roth</strong>（卖 Call 封住暴涨上限会浪费 Roth 复利天花板）。生息总和封顶 <strong>$90万–$100万</strong>，其余全部留给进攻桶！
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200/90 p-3.5 grid grid-cols-1 md:grid-cols-2 gap-3 text-[11.5px] text-slate-700 leading-relaxed">
              <div className="space-y-1">
                <div className="font-bold text-ink">🪜 第 1–5 年（40–44岁）：跨账户左手倒右手 + 狂洗 401(k)</div>
                <p>
                  普通账户挑<strong>成本最高（浮盈仅 ~20%）</strong>的进攻股每年卖 {fmtUsd(bridgeSellYears1To5Usd)} 补足生活费（仅占极少 MAGI），同时用 401(k) 里 BDC 免税赚到的分红买回等额进攻股；把 ROC 腾出的大额低税 MAGI 空间全部做 <strong>401(k) → Roth 转换</strong>（注意：必须切断高薪 W-2 工资，否则工资垫底会把 0% 利得税、低税转换与医保补贴全部压塌）。
                </p>
              </div>
              <div className="space-y-1">
                <div className="font-bold text-ink">👑 第 6–21 年+：5 年梯子解锁 + 0% LTCG 零联邦税闭环</div>
                <p>
                  第 6 年起 5 年前洗进 Roth 的本金按年解锁，<strong>0 税 0 罚金 0 MAGI 直接刷卡花</strong>，不再卖股！第 9 年起夫妻标准扣除（$32.2k）吃光普通收入，超额 ROC 按 <strong>0% 长期利得税</strong>计征，连续十余年实现 <strong>$0 联邦税 + 全额 ACA 补贴</strong>，无缝衔接 59.5 岁 Roth 金库全面解封。
                </p>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
