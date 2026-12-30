import React, { useEffect, useMemo, useState } from 'react'
import { Calendar, Play, ShieldCheck } from 'lucide-react'
import { fmtNum, fmtPct } from '../api'
import type { BacktestResponse, PerformanceMetrics } from '../types'
import { PlotlyChart } from './PlotlyChart'

interface Props {
  btYears: number
  setBtYears: (v: number) => void
  rebalanceFreq: string
  setRebalanceFreq: (v: string) => void
  pitMuMode: string
  setPitMuMode: (v: string) => void
  costBps: number
  setCostBps: (v: number) => void
  bandThreshold: number
  setBandThreshold: (v: number) => void
  enableCrashGuard: boolean
  setEnableCrashGuard: (v: boolean) => void
  crashGuardVolCap: number
  setCrashGuardVolCap: (v: number) => void
  solverMode: string
  volModel: string
  covModel: string
  constraintSummary?: string
  btData: BacktestResponse | null
  loading: boolean
  onRun: () => void
}

const PIT_MU_OPTIONS = [
  { id: 'reverse_implied_pit', label: '4.1 滚动公式反推均衡先验 (默认，100% 因果无穿越)' },
  { id: 'sec_fcf_pit_blend', label: '4.1 + SEC EDGAR Filing-Date 历史 FCF 混合 (严格按公告发布日)' },
  { id: 'shrinkage_mean_pit', label: 'Bayes-Stein 历史均值收缩 (75% 强收缩防过拟合)' },
  { id: 'risk_parity_only', label: '纯风险平价 / HRP（完全不依赖 μ）' },
]

export const BacktestView: React.FC<Props> = ({
  btYears,
  setBtYears,
  rebalanceFreq,
  setRebalanceFreq,
  pitMuMode,
  setPitMuMode,
  costBps,
  setCostBps,
  bandThreshold,
  setBandThreshold,
  enableCrashGuard,
  setEnableCrashGuard,
  crashGuardVolCap,
  setCrashGuardVolCap,
  solverMode,
  volModel,
  covModel,
  constraintSummary,
  btData,
  loading,
  onRun,
}) => {
  const [snapshotIdx, setSnapshotIdx] = useState<number>(0)

  // Reset snapshot index to latest date whenever new backtest data arrives
  useEffect(() => {
    if (btData && btData.weight_history.dates.length > 0) {
      setSnapshotIdx(btData.weight_history.dates.length - 1)
    }
  }, [btData])

  const maxDdIdx = useMemo(() => {
    if (!btData || btData.curves.dd_strategy.length === 0) return 0
    let minVal = Infinity
    let idx = 0
    btData.curves.dd_strategy.forEach((v, i) => {
      if (v < minVal) {
        minVal = v
        idx = i
      }
    })
    return idx
  }, [btData])

  const maxCashIdx = useMemo(() => {
    if (!btData || btData.weight_history.cash.length === 0) return 0
    let maxVal = -Infinity
    let idx = 0
    btData.weight_history.cash.forEach((v, i) => {
      if (v > maxVal) {
        maxVal = v
        idx = i
      }
    })
    return idx
  }, [btData])

  const safeIdx = btData
    ? Math.min(Math.max(0, snapshotIdx), Math.max(0, btData.weight_history.dates.length - 1))
    : 0

  const snapshotDate = btData?.weight_history.dates[safeIdx] ?? ''
  const snapshotRows = useMemo(() => {
    if (!btData || btData.weight_history.dates.length === 0) return []
    const wh = btData.weight_history
    const prevIdx = Math.max(0, safeIdx - 1)
    const rows = wh.tickers.map((sym) => {
      const w = wh.weights[sym]?.[safeIdx] ?? 0
      const prevW = wh.weights[sym]?.[prevIdx] ?? w
      return {
        ticker: sym,
        weight: w,
        delta: w - prevW,
        isCash: false,
      }
    })
    rows.sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
    const cashW = wh.cash[safeIdx] ?? 0
    const prevCashW = wh.cash[prevIdx] ?? cashW
    rows.push({
      ticker: 'CASH (无风险短债)',
      weight: cashW,
      delta: cashW - prevCashW,
      isCash: true,
    })
    return rows
  }, [btData, safeIdx])

  const equityData = useMemo(() => {
    if (!btData) return []
    const c = btData.curves
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: '当前量化策略 (扣费后)',
        x: c.dates,
        y: c.strategy,
        line: { color: '#1D4ED8', width: 2.5 },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '经典 60/40 (SPY/IEF)',
        x: c.dates,
        y: c.bench_6040,
        line: { color: '#047857', width: 1.8, dash: 'dash' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '标的池等权 (1/N)',
        x: c.dates,
        y: c.equal_weight,
        line: { color: '#B45309', width: 1.6, dash: 'dot' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '标普 500 (SPY)',
        x: c.dates,
        y: c.spy,
        line: { color: '#94A3B8', width: 1.5 },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '纳斯达克 100 (QQQ)',
        x: c.dates,
        y: c.qqq,
        line: { color: '#7C3AED', width: 1.7 },
      },
    ]
  }, [btData])

  const drawdownData = useMemo(() => {
    if (!btData) return []
    const c = btData.curves
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: '当前量化策略回撤',
        x: c.dates,
        y: c.dd_strategy.map((v) => v * 100),
        fill: 'tozeroy',
        fillcolor: 'rgba(29, 78, 216, 0.12)',
        line: { color: '#1D4ED8', width: 1.8 },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '60/40 基准回撤',
        x: c.dates,
        y: c.dd_6040.map((v) => v * 100),
        line: { color: '#047857', width: 1.4, dash: 'dash' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'SPY 回撤',
        x: c.dates,
        y: c.dd_spy.map((v) => v * 100),
        line: { color: '#BE123C', width: 1.2, dash: 'dot' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'QQQ 回撤',
        x: c.dates,
        y: c.dd_qqq.map((v) => v * 100),
        line: { color: '#7C3AED', width: 1.3, dash: 'dashdot' },
      },
    ]
  }, [btData])

  const weightAreaData = useMemo(() => {
    if (!btData) return []
    const wh = btData.weight_history
    const palette = [
      '#1D4ED8', '#2563EB', '#0284C7', '#0D9488', '#047857',
      '#B45309', '#D97706', '#7C3AED', '#BE123C', '#4F46E5',
    ]
    const traces = wh.tickers.map((sym, i) => ({
      type: 'scatter',
      mode: 'lines',
      stackgroup: 'one',
      name: sym,
      x: wh.dates,
      y: (wh.weights[sym] || []).map((v) => Math.max(0, v) * 100),
      line: { width: 0.5, color: palette[i % palette.length] },
    }))
    traces.push({
      type: 'scatter',
      mode: 'lines',
      stackgroup: 'one',
      name: 'CASH (无风险短债)',
      x: wh.dates,
      y: wh.cash.map((v) => Math.max(0, v) * 100),
      line: { width: 0.5, color: '#CBD5E1' },
    })
    return traces
  }, [btData])

  const metricRows: { key: string; label: string; m: PerformanceMetrics }[] = btData
    ? [
        { key: 'strategy', label: '当前量化策略 (扣费后)', m: btData.metrics.strategy },
        { key: 'bench_6040', label: '经典 60/40 (SPY/IEF)', m: btData.metrics.bench_6040 },
        { key: 'equal_weight', label: '标的池等权 (1/N)', m: btData.metrics.equal_weight },
        { key: 'spy', label: '标普 500 (SPY Buy&Hold)', m: btData.metrics.spy },
        { key: 'qqq', label: '纳斯达克 100 (QQQ Buy&Hold)', m: btData.metrics.qqq },
      ]
    : []

  return (
    <div className="space-y-5">
      {/* Strict Anti-Lookahead Audit Banner */}
      <section className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-4 py-3 text-xs text-emerald-950 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-up">
            <ShieldCheck className="w-4 h-4" />
            <span>严格零时间穿越 Walk-Forward 审计护栏已启用</span>
          </div>
          <span className="num text-[11px] text-emerald-800">
            同步当前引擎：{solverMode} · {volModel} · {covModel}
            {constraintSummary ? ` · ${constraintSummary}` : ''}
          </span>
        </div>
        <p className="text-emerald-900/90 leading-relaxed">
          每个历史调仓日 <span className="num">T</span> 仅使用截至当日的滚动历史数据计算协方差与因果 <span className="num">μ</span>，权重从 <span className="num">T+1</span> 交易日生效，闲置现金按 FRED 真实历史 3M 美债日化计息。
          系统已强制屏蔽以下仅含当期截面的信号进入历史回测：<strong>4.3 当期机构目标价</strong>、<strong>4.4 当期 LLM 新闻预测</strong>、<strong>4.5 当期主观价格</strong>。
        </p>
      </section>

      {/* Backtest Configuration Controls */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">5. 无时间穿越样本外回测（Walk-Forward Backtest）</h2>
            <p className="text-xs text-muted mt-0.5">
              包含定期再平衡、Davis-Norman 偏离带（只调回带边减少换手）、日度 EWMA 急刹保护与真实交易滑点成本。
            </p>
          </div>
          <button
            type="button"
            onClick={onRun}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-brand text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            {loading ? '正在逐期滚动回测...' : '运行无穿越回测'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="md:col-span-2">
            <label className="block text-muted mb-1">历史无穿越 μ 引擎（Point-in-Time）</label>
            <select
              value={pitMuMode}
              onChange={(e) => setPitMuMode(e.target.value)}
              className="w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5"
            >
              {PIT_MU_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-muted mb-1">样本外回测年限</label>
            <select
              value={btYears}
              onChange={(e) => setBtYears(Number(e.target.value))}
              className="w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5"
            >
              {[3, 5, 8, 10].map((y) => (
                <option key={y} value={y}>
                  最近 {y} 年样本外
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-muted mb-1">定期调仓频率</label>
            <select
              value={rebalanceFreq}
              onChange={(e) => setRebalanceFreq(e.target.value)}
              className="w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5"
            >
              <option value="Q">季度再平衡 (推荐，低摩擦)</option>
              <option value="M">月度再平衡</option>
              <option value="W">周度再平衡</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-2 border-t border-slate-100 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-muted">单边成本 (bps)：</span>
            <input
              type="number"
              min={0}
              max={50}
              step={1}
              value={costBps}
              onChange={(e) => setCostBps(Number(e.target.value))}
              className="w-16 num rounded border border-slate-300 px-2 py-1"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-muted">偏离带死区 (±%)：</span>
            <input
              type="number"
              min={0}
              max={20}
              step={1}
              value={Math.round(bandThreshold * 100)}
              onChange={(e) => setBandThreshold(Number(e.target.value) / 100)}
              className="w-16 num rounded border border-slate-300 px-2 py-1"
            />
          </div>

          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={enableCrashGuard}
              onChange={(e) => setEnableCrashGuard(e.target.checked)}
              className="rounded border-slate-300 text-brand"
            />
            <span>日度 EWMA 急刹（仅建议加杠杆时开启）</span>
          </label>

          {enableCrashGuard && (
            <div className="flex items-center gap-2">
              <span className="text-muted">年化波动红线：</span>
              <input
                type="number"
                min={8}
                max={45}
                step={1}
                value={Math.round(crashGuardVolCap * 100)}
                onChange={(e) => setCrashGuardVolCap(Number(e.target.value) / 100)}
                className="w-16 num rounded border border-slate-300 px-2 py-1"
              />
              <span className="text-muted">%</span>
            </div>
          )}
        </div>
      </section>

      {btData && (
        <>
          {/* Performance Comparison Matrix */}
          <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-ink">样本外风险收益全景对照表</h3>
              <span className="text-xs text-muted num">
                {btData.period.start} 至 {btData.period.end}（{btData.period.years} 年） · 调仓{' '}
                {btData.anti_lookahead_audit.rebalance_count} 次 · 急刹触发{' '}
                {btData.anti_lookahead_audit.crash_guard_active_days} 天
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-subtle text-muted border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">组合</th>
                    <th className="text-right font-medium px-3 py-2">累计收益</th>
                    <th className="text-right font-medium px-3 py-2">年化 CAGR</th>
                    <th className="text-right font-medium px-3 py-2">年化波动</th>
                    <th className="text-right font-medium px-3 py-2">夏普比率</th>
                    <th className="text-right font-medium px-3 py-2">索提诺</th>
                    <th className="text-right font-medium px-3 py-2">卡玛比率</th>
                    <th className="text-right font-medium px-3 py-2">最大回撤</th>
                    <th className="text-right font-medium px-3 py-2">日 CVaR95</th>
                    <th className="text-right font-medium px-3 py-2">胜月率</th>
                    <th className="text-right font-medium px-3 py-2">年化换手</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metricRows.map((r) => (
                    <tr
                      key={r.key}
                      className={r.key === 'strategy' ? 'bg-blue-50/50 font-medium' : 'hover:bg-slate-50'}
                    >
                      <td className="px-3 py-2.5 text-ink">{r.label}</td>
                      <td className="px-3 py-2.5 text-right num">{fmtPct(r.m.total_return, 1, true)}</td>
                      <td
                        className={`px-3 py-2.5 text-right num font-semibold ${
                          r.m.cagr >= 0 ? 'text-up' : 'text-down'
                        }`}
                      >
                        {fmtPct(r.m.cagr, 2, true)}
                      </td>
                      <td className="px-3 py-2.5 text-right num">{fmtPct(r.m.ann_vol)}</td>
                      <td className="px-3 py-2.5 text-right num font-semibold text-brand">
                        {fmtNum(r.m.sharpe, 2)}
                      </td>
                      <td className="px-3 py-2.5 text-right num">{fmtNum(r.m.sortino, 2)}</td>
                      <td className="px-3 py-2.5 text-right num">{fmtNum(r.m.calmar, 2)}</td>
                      <td className="px-3 py-2.5 text-right num text-down">{fmtPct(r.m.max_drawdown)}</td>
                      <td className="px-3 py-2.5 text-right num text-muted">{fmtPct(r.m.cvar_95_daily)}</td>
                      <td className="px-3 py-2.5 text-right num">{fmtPct(r.m.win_month_rate, 1)}</td>
                      <td className="px-3 py-2.5 text-right num text-muted">
                        {r.key === 'strategy' ? fmtPct(r.m.annual_turnover, 0) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Wealth Curve & Drawdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-surface border border-slate-200 rounded-lg p-4">
              <h3 className="text-sm font-semibold text-ink">净值曲线对比（起点 = 100）</h3>
              <PlotlyChart
                data={equityData}
                height={340}
                layout={{
                  yaxis: { title: '组合净值', gridcolor: '#F1F5F9', automargin: true },
                  xaxis: { gridcolor: '#F1F5F9', automargin: true },
                  legend: { orientation: 'h', x: 0, y: -0.18, yanchor: 'top', font: { size: 11 } },
                  margin: { t: 12, r: 16, b: 82, l: 52 },
                }}
              />
            </section>

            <section className="bg-surface border border-slate-200 rounded-lg p-4">
              <h3 className="text-sm font-semibold text-ink">水下回撤曲线（Underwater Drawdown）</h3>
              <PlotlyChart
                data={drawdownData}
                height={340}
                layout={{
                  yaxis: { title: '回撤 (%)', gridcolor: '#F1F5F9', automargin: true },
                  xaxis: { gridcolor: '#F1F5F9', automargin: true },
                  legend: { orientation: 'h', x: 0, y: -0.18, yanchor: 'top', font: { size: 11 } },
                  margin: { t: 12, r: 16, b: 82, l: 52 },
                }}
              />
            </section>
          </div>

          {/* Historical Weight Evolution + Interactive Point-in-Time Snapshot Table */}
          <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  历史动态持仓演变 & 任意时点持仓快照（Snapshot）
                </h3>
                <p className="text-xs text-muted mt-0.5">
                  可直接点击下方堆叠图任意位置、拖动时间轴滑块、或用下拉框选择日期，右侧表格即时展示该日精确仓位分布。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setSnapshotIdx(0)}
                  className="px-2 py-1 rounded border border-slate-200 bg-canvas hover:border-brand hover:text-brand"
                >
                  初始建仓日
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotIdx(maxDdIdx)}
                  className="px-2 py-1 rounded border border-slate-200 bg-canvas hover:border-down hover:text-down"
                >
                  最大回撤谷底 ({btData.weight_history.dates[maxDdIdx]})
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotIdx(maxCashIdx)}
                  className="px-2 py-1 rounded border border-slate-200 bg-canvas hover:border-kelly hover:text-kelly"
                >
                  最高现金避险日 ({btData.weight_history.dates[maxCashIdx]})
                </button>
                <button
                  type="button"
                  onClick={() => setSnapshotIdx(btData.weight_history.dates.length - 1)}
                  className="px-2 py-1 rounded border border-slate-200 bg-canvas hover:border-brand hover:text-brand"
                >
                  最新日期
                </button>
              </div>
            </div>

            {/* Interactive Date Timeline Controls */}
            <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-md bg-canvas border border-slate-200/80 text-xs">
              <div className="flex items-center gap-1.5 shrink-0">
                <Calendar className="w-3.5 h-3.5 text-brand" />
                <span className="text-muted">快照时间点：</span>
                <select
                  value={safeIdx}
                  onChange={(e) => setSnapshotIdx(Number(e.target.value))}
                  className="num font-semibold rounded border border-slate-300 bg-surface px-2 py-1 text-ink"
                >
                  {btData.weight_history.dates.map((d, i) => (
                    <option key={d} value={i}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, btData.weight_history.dates.length - 1)}
                value={safeIdx}
                onChange={(e) => setSnapshotIdx(Number(e.target.value))}
                className="flex-1 min-w-[160px] accent-brand"
              />
              <div className="flex items-center gap-3 num text-[11px] shrink-0">
                <span>
                  当日净值 <strong className="text-ink">{btData.curves.strategy[safeIdx]?.toFixed(2)}</strong>
                </span>
                <span>
                  当日回撤{' '}
                  <strong className="text-down">{fmtPct(btData.curves.dd_strategy[safeIdx])}</strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
              <div className="lg:col-span-2">
                <PlotlyChart
                  data={weightAreaData}
                  height={340}
                  onPointClick={({ pointIndex }) => {
                    if (typeof pointIndex === 'number' && pointIndex >= 0 && pointIndex < btData.weight_history.dates.length) {
                      setSnapshotIdx(pointIndex)
                    }
                  }}
                  layout={{
                    yaxis: { title: '权重 (%)', range: [0, 105], gridcolor: '#F1F5F9', automargin: true },
                    xaxis: { gridcolor: '#F1F5F9', automargin: true },
                    legend: {
                      orientation: 'v',
                      x: 1.02,
                      y: 1,
                      xanchor: 'left',
                      font: { size: 10, family: 'JetBrains Mono, monospace' },
                    },
                    margin: { t: 12, r: 118, b: 44, l: 48 },
                    shapes: snapshotDate
                      ? [
                          {
                            type: 'line',
                            x0: snapshotDate,
                            x1: snapshotDate,
                            y0: 0,
                            y1: 105,
                            line: { color: '#0F172A', width: 1.6, dash: 'dash' },
                          },
                        ]
                      : [],
                  }}
                />
              </div>

              {/* Selected Date Holdings Snapshot Table */}
              <div className="border border-slate-200 rounded-md overflow-hidden">
                <div className="px-3 py-2 bg-subtle border-b border-slate-200 flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink num">{snapshotDate} 持仓快照</span>
                  <span className="num text-[11px] text-muted">
                    风险仓位 {fmtPct(1 - (btData.weight_history.cash[safeIdx] ?? 0), 1)}
                  </span>
                </div>
                <div className="max-h-[300px] overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-canvas text-muted sticky top-0 border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-3 py-1.5">标的</th>
                        <th className="text-right font-medium px-2 py-1.5">权重</th>
                        <th className="text-left font-medium px-2 py-1.5 w-20">占比条</th>
                        <th className="text-right font-medium px-3 py-1.5">较上期 Δ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {snapshotRows.map((row) => (
                        <tr key={row.ticker} className={row.isCash ? 'bg-subtle/60 font-medium' : 'hover:bg-slate-50'}>
                          <td className="px-3 py-1.5 font-semibold num text-ink">{row.ticker}</td>
                          <td
                            className={`px-2 py-1.5 text-right num font-semibold ${
                              row.isCash ? 'text-slate-700' : row.weight > 0.001 ? 'text-brand' : 'text-slate-300'
                            }`}
                          >
                            {fmtPct(row.weight)}
                          </td>
                          <td className="px-2 py-1.5">
                            <div className="w-full h-1.5 bg-slate-100 rounded overflow-hidden">
                              <div
                                className={`h-full rounded ${row.isCash ? 'bg-slate-400' : 'bg-brand'}`}
                                style={{ width: `${Math.min(100, Math.max(0, row.weight * 100))}%` }}
                              />
                            </div>
                          </td>
                          <td
                            className={`px-3 py-1.5 text-right num text-[11px] ${
                              Math.abs(row.delta) < 0.0005
                                ? 'text-slate-300'
                                : row.delta > 0
                                ? 'text-up'
                                : 'text-down'
                            }`}
                          >
                            {Math.abs(row.delta) < 0.0005 ? '0.0%' : fmtPct(row.delta, 1, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>

          {/* Annual Returns Breakdown */}
          <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-ink">逐年收益率对比（策略 vs 60/40 vs SPY vs QQQ）</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-subtle text-muted border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">年份</th>
                    <th className="text-right font-medium px-3 py-2">当前策略</th>
                    <th className="text-right font-medium px-3 py-2">经典 60/40</th>
                    <th className="text-right font-medium px-3 py-2">标的池等权 (1/N)</th>
                    <th className="text-right font-medium px-3 py-2">标普 500 (SPY)</th>
                    <th className="text-right font-medium px-3 py-2 text-purple-700">纳斯达克 100 (QQQ)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {btData.annual_returns.map((row) => (
                    <tr key={row.year} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium num text-ink">{row.year}</td>
                      <td
                        className={`px-3 py-2 text-right num font-semibold ${
                          row.strategy >= 0 ? 'text-up' : 'text-down'
                        }`}
                      >
                        {fmtPct(row.strategy, 2, true)}
                      </td>
                      <td className="px-3 py-2 text-right num text-muted">
                        {fmtPct(row.bench_6040, 2, true)}
                      </td>
                      <td className="px-3 py-2 text-right num text-muted">
                        {fmtPct(row.equal_weight, 2, true)}
                      </td>
                      <td className="px-3 py-2 text-right num text-muted">
                        {fmtPct(row.spy, 2, true)}
                      </td>
                      <td className="px-3 py-2 text-right num font-medium text-purple-700">
                        {fmtPct(row.qqq, 2, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
