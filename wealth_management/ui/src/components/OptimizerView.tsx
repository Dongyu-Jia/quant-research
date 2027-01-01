import React, { useMemo } from 'react'
import { AlertTriangle, RefreshCw, ShieldCheck } from 'lucide-react'
import { fmtNum, fmtPct } from '../api'
import type { OptimizeResponse } from '../types'
import { PlotlyChart } from './PlotlyChart'

interface Props {
  solverMode: string
  setSolverMode: (m: string) => void
  unleveredGamma: number
  setUnleveredGamma: (g: number) => void
  maxWeight: number
  setMaxWeight: (w: number) => void
  maxSingleStockWeight: number
  setMaxSingleStockWeight: (w: number) => void
  maxSectorWeight: number
  setMaxSectorWeight: (w: number) => void
  minAssets: number
  setMinAssets: (n: number) => void
  minSectors: number
  setMinSectors: (n: number) => void
  minActiveWeight: number
  setMinActiveWeight: (w: number) => void
  allowCash: boolean
  setAllowCash: (b: boolean) => void
  allowShort: boolean
  setAllowShort: (b: boolean) => void
  maxLeverage: number
  setMaxLeverage: (l: number) => void
  optData: OptimizeResponse | null
  loading: boolean
  onRun: () => void
}

const PRIMARY_SOLVERS = [
  { id: 'unlevered', label: '无杠杆最优 (默认)', desc: '严格禁止借钱加杠杆，允许留无风险现金' },
  { id: 'half_kelly', label: '半凯利 (Half-Kelly)', desc: '理论 1/2 凯利仓位，大幅削减回撤与腰斩概率' },
  { id: 'full_kelly', label: '满凯利 (Full-Kelly)', desc: '理论最大长期复利增速，波动极剧烈需慎用' },
  { id: 'max_sharpe', label: '最大夏普切点', desc: 'PyPortfolioOpt 有效前沿切点组合' },
  { id: 'risk_parity', label: '风险平价 (ERC)', desc: '不依赖 μ，各资产等风险贡献' },
  { id: 'hrp', label: '层级风险平价 (HRP)', desc: 'PyPortfolioOpt 层次聚类抗协方差噪音' },
]

export const OptimizerView: React.FC<Props> = ({
  solverMode,
  setSolverMode,
  unleveredGamma,
  setUnleveredGamma,
  maxWeight,
  setMaxWeight,
  maxSingleStockWeight,
  setMaxSingleStockWeight,
  maxSectorWeight,
  setMaxSectorWeight,
  minAssets,
  setMinAssets,
  minSectors,
  setMinSectors,
  minActiveWeight,
  setMinActiveWeight,
  allowCash,
  setAllowCash,
  allowShort,
  setAllowShort,
  maxLeverage,
  setMaxLeverage,
  optData,
  loading,
  onRun,
}) => {
  const frontierTraces = useMemo(() => {
    if (!optData) return []
    const g = optData.geometry
    const traces: any[] = []

    if (g.frontier.length > 0) {
      traces.push({
        type: 'scatter',
        mode: 'lines',
        name: '无杠杆有效前沿 (Efficient Frontier)',
        x: g.frontier.map((p) => p.vol * 100),
        y: g.frontier.map((p) => p.ret * 100),
        line: { color: '#1D4ED8', width: 2.6 },
      })
    }

    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: '资本市场线 (CML)',
      x: g.cml.map((p) => p.vol * 100),
      y: g.cml.map((p) => p.ret * 100),
      line: { color: '#047857', width: 1.6, dash: solverMode === 'unlevered' ? 'dot' : 'solid' },
    })

    traces.push({
      type: 'scatter',
      mode: 'lines',
      name: `等复利抛物线 (γ=${g.parabola_gamma})`,
      x: g.iso_parabola.map((p) => p.vol * 100),
      y: g.iso_parabola.map((p) => p.ret * 100),
      line: { color: '#B45309', width: 2.0, dash: 'dash' },
    })

    const sortedAssets = [...g.assets].sort((a, b) => a.vol - b.vol)
    const positions = sortedAssets.map((_, idx) =>
      idx % 3 === 0 ? 'top center' : idx % 3 === 1 ? 'bottom center' : 'middle right'
    )
    traces.push({
      type: 'scatter',
      mode: 'markers+text',
      name: '单个标的',
      x: sortedAssets.map((a) => a.vol * 100),
      y: sortedAssets.map((a) => a.ret * 100),
      text: sortedAssets.map((a) => a.ticker),
      textposition: positions,
      textfont: { size: 10, family: 'JetBrains Mono, monospace', color: '#475569' },
      marker: { size: 7, color: '#94A3B8', line: { color: '#475569', width: 1 } },
    })

    traces.push({
      type: 'scatter',
      mode: 'markers',
      name: `切点 T (Sharpe=${g.tangency_point.sharpe.toFixed(2)})`,
      x: [g.tangency_point.vol * 100],
      y: [g.tangency_point.ret * 100],
      marker: { size: 10, color: '#047857', symbol: 'diamond', line: { color: '#FFFFFF', width: 1.5 } },
    })

    traces.push({
      type: 'scatter',
      mode: 'markers',
      name: `当前最优解：${g.selected_point.label}`,
      x: [g.selected_point.vol * 100],
      y: [g.selected_point.ret * 100],
      marker: { size: 13, color: '#B45309', symbol: 'star', line: { color: '#FFFFFF', width: 1.5 } },
    })

    return traces
  }, [optData, solverMode])

  const weightRiskChart = useMemo(() => {
    if (!optData) return []
    const rows = [...optData.allocations].sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
    const labels = [...rows.map((r) => r.ticker), ...(optData.summary.cash_weight > 0.005 ? ['CASH'] : [])]
    const weights = [
      ...rows.map((r) => r.weight * 100),
      ...(optData.summary.cash_weight > 0.005 ? [optData.summary.cash_weight * 100] : []),
    ]
    const rcs = [
      ...rows.map((r) => r.risk_contribution * 100),
      ...(optData.summary.cash_weight > 0.005 ? [0] : []),
    ]

    return [
      {
        type: 'bar',
        name: '资金权重 (%)',
        x: labels,
        y: weights,
        marker: { color: '#1D4ED8' },
      },
      {
        type: 'bar',
        name: '风险贡献 RC (%)',
        x: labels,
        y: rcs,
        marker: { color: '#B45309' },
      },
    ]
  }, [optData])

  const isLeveraged = (optData?.summary.gross_leverage ?? 0) > 1.01

  return (
    <div className="space-y-5">
      {/* Solver Mode Selector & Constraints */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">4. 投资组合求解器（基于综合 μ 与去噪协方差 Σ）</h2>
            <p className="text-xs text-muted mt-0.5">
              调用 cvxpy 与 PyPortfolioOpt 求解严格无杠杆有效前沿最优解、半凯利或满凯利仓位，并横向对比经典配置基准。
            </p>
          </div>
          <button
            type="button"
            onClick={onRun}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-brand text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? '求解中...' : '重新求解'}
          </button>
        </div>

        {/* Solver selector buttons */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
          {PRIMARY_SOLVERS.map((s) => {
            const active = solverMode === s.id
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setSolverMode(s.id)}
                className={`text-left p-2.5 rounded-md border transition ${
                  active
                    ? 'border-brand bg-blue-50/70 text-ink'
                    : 'border-slate-200 bg-canvas text-muted hover:border-slate-300 hover:text-ink'
                }`}
              >
                <div className={`text-xs font-semibold ${active ? 'text-brand' : 'text-ink'}`}>{s.label}</div>
                <div className="text-[11px] text-muted mt-0.5 leading-snug">{s.desc}</div>
              </button>
            )
          })}
        </div>

        {/* Constraint Controls */}
        <div className="flex flex-wrap items-center gap-3 sm:gap-5 pt-2 border-t border-slate-100 text-xs">
          {solverMode === 'unlevered' && (
            <>
              <div className="flex flex-wrap items-center gap-2 max-w-full">
                <span className="text-muted shrink-0">无杠杆目标曲率：</span>
                <select
                  value={unleveredGamma}
                  onChange={(e) => setUnleveredGamma(Number(e.target.value))}
                  className="max-w-full min-w-0 rounded border border-slate-300 bg-surface px-2 py-1"
                >
                  <option value={2.0}>半凯利风险厌恶 (γ = 2, 推荐)</option>
                  <option value={1.0}>满凯利最大化长期复利 (γ = 1)</option>
                  <option value={3.0}>保守防御型 (γ = 3)</option>
                </select>
              </div>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allowCash}
                  onChange={(e) => setAllowCash(e.target.checked)}
                  className="rounded border-slate-300 text-brand"
                />
                <span>允许保留无风险现金 (∑w ≤ 1)</span>
              </label>
            </>
          )}

          {(solverMode === 'half_kelly' || solverMode === 'full_kelly') && (
            <>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allowShort}
                  onChange={(e) => setAllowShort(e.target.checked)}
                  className="rounded border-slate-300 text-brand"
                />
                <span>允许做空 (Long/Short)</span>
              </label>
              <div className="flex items-center gap-2">
                <span className="text-muted">最大总杠杆上限：</span>
                <input
                  type="range"
                  min={10}
                  max={50}
                  step={5}
                  value={Math.round(maxLeverage * 10)}
                  onChange={(e) => setMaxLeverage(Number(e.target.value) / 10)}
                  className="w-28 accent-kelly"
                />
                <span className="num font-semibold text-kelly">{maxLeverage.toFixed(1)}x</span>
              </div>
            </>
          )}

          <div className="flex items-center gap-2">
            <span className="text-muted">单标的通用上限：</span>
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              value={Math.round(maxWeight * 100)}
              onChange={(e) => setMaxWeight(Number(e.target.value) / 100)}
              className="w-24 accent-brand"
            />
            <span className="num font-semibold">{Math.round(maxWeight * 100)}%</span>
          </div>
        </div>

        {/* Institutional Portfolio Constraints Panel */}
        <div className="rounded-md bg-canvas border border-slate-200/80 p-3 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-ink">组合风控限制器（同步生效于求解器与回测）</span>
            <span className="text-[11px] text-muted">设为 100% 或 0 表示不限制</span>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div>
              <div className="flex justify-between mb-1">
                <span className="text-muted">单个股上限 (非ETF)</span>
                <span className="num font-semibold text-brand">
                  {maxSingleStockWeight >= 0.999 ? '不限' : `${Math.round(maxSingleStockWeight * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={5}
                max={100}
                step={5}
                value={Math.round(maxSingleStockWeight * 100)}
                onChange={(e) => setMaxSingleStockWeight(Number(e.target.value) / 100)}
                className="w-full accent-brand"
              />
            </div>

            <div>
              <div className="flex justify-between mb-1">
                <span className="text-muted">同行业/类别总上限</span>
                <span className="num font-semibold text-brand">
                  {maxSectorWeight >= 0.999 ? '不限' : `${Math.round(maxSectorWeight * 100)}%`}
                </span>
              </div>
              <input
                type="range"
                min={15}
                max={100}
                step={5}
                value={Math.round(maxSectorWeight * 100)}
                onChange={(e) => setMaxSectorWeight(Number(e.target.value) / 100)}
                className="w-full accent-brand"
              />
            </div>

            <div>
              <label className="block text-muted mb-1">最少持仓标的数 (0=不限)</label>
              <input
                type="number"
                min={0}
                max={20}
                value={minAssets}
                onChange={(e) => setMinAssets(Math.max(0, Math.min(20, Number(e.target.value))))}
                className="w-full num rounded border border-slate-300 bg-surface px-2.5 py-1"
              />
            </div>

            <div>
              <label className="block text-muted mb-1">最少覆盖行业数 (0=不限)</label>
              <input
                type="number"
                min={0}
                max={10}
                value={minSectors}
                onChange={(e) => setMinSectors(Math.max(0, Math.min(10, Number(e.target.value))))}
                className="w-full num rounded border border-slate-300 bg-surface px-2.5 py-1"
              />
            </div>

            <div>
              <label className="block text-muted mb-1">有效持仓最低仓位 (%)</label>
              <input
                type="number"
                min={1}
                max={15}
                step={1}
                value={Math.round(minActiveWeight * 100)}
                onChange={(e) => setMinActiveWeight(Math.max(0.01, Math.min(0.15, Number(e.target.value) / 100)))}
                className="w-full num rounded border border-slate-300 bg-surface px-2.5 py-1"
              />
            </div>
          </div>
        </div>
      </section>

      {/* KPI Metrics Strip */}
      {optData && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <div className="bg-surface border border-slate-200 rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-muted">预期算术年化 μ<sub>p</sub></div>
              <div className="mt-1 text-lg font-semibold num text-ink">
                {fmtPct(optData.summary.expected_return, 2, true)}
              </div>
            </div>
            <div className="bg-surface border border-slate-200 rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-muted">预测年化波动 σ<sub>p</sub></div>
              <div className="mt-1 text-lg font-semibold num text-ink">
                {fmtPct(optData.summary.expected_vol)}
              </div>
            </div>
            <div className="bg-surface border border-amber-200 bg-amber-50/30 rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-kelly font-medium">长期复利增速 g = μ−½σ²</div>
              <div className="mt-1 text-lg font-semibold num text-kelly">
                {fmtPct(optData.summary.log_growth_g, 2, true)}
              </div>
            </div>
            <div className="bg-surface border border-slate-200 rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-muted">预期夏普比率</div>
              <div className="mt-1 text-lg font-semibold num text-brand">
                {fmtNum(optData.summary.sharpe, 2)}
              </div>
            </div>
            <div className="bg-surface border border-slate-200 rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-muted">总杠杆 / 风险敞口</div>
              <div className={`mt-1 text-lg font-semibold num ${isLeveraged ? 'text-down' : 'text-up'}`}>
                {optData.summary.gross_leverage.toFixed(2)}x
              </div>
            </div>
            <div className="bg-surface border border-slate-200 rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-muted">无风险现金 / 融资</div>
              <div className="mt-1 text-lg font-semibold num text-ink">
                {fmtPct(optData.summary.cash_weight)}
              </div>
            </div>
          </div>

          {/* Risk / Leverage Status Notice */}
          {isLeveraged ? (
            <div className="flex items-start gap-2.5 px-4 py-2.5 rounded-lg border border-rose-200 bg-rose-50/70 text-xs text-down">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                当前求解器使用了 <span className="num font-semibold">{optData.summary.gross_leverage.toFixed(2)}x</span> 杠杆
                {optData.summary.prob_50pct_drawdown !== null && (
                  <>
                    ；理论上哪怕参数 100% 精准，无限期内净值腰斩（回撤 ≥ 50%）概率仍为{' '}
                    <span className="num font-semibold">{fmtPct(optData.summary.prob_50pct_drawdown, 1)}</span>
                  </>
                )}
                。真实融资利率通常高于国债利率，实盘请优先使用「无杠杆最优」或严控杠杆护栏。
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 px-4 py-2 rounded-lg border border-emerald-200 bg-emerald-50/60 text-xs text-up">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                严格无杠杆约束生效（∑w = {fmtPct(optData.summary.net_exposure)}，现金/短债吃息{' '}
                {fmtPct(Math.max(optData.summary.cash_weight, 0))} @ {fmtPct(optData.risk_free_rate)}），零强平爆仓风险。
              </span>
            </div>
          )}

          {/* Constraint Verification & Sector Exposure Strip */}
          {optData.constraint_audit && (
            <section className="bg-surface border border-slate-200 rounded-lg p-3.5 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">限制器合规体检 & 行业暴露分布</span>
                <div className="flex flex-wrap items-center gap-2 num text-[11px]">
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      optData.constraint_audit.checks.single_stock_ok
                        ? 'bg-emerald-50 border-emerald-200 text-up'
                        : 'bg-rose-50 border-rose-200 text-down'
                    }`}
                  >
                    个股最高 {fmtPct(optData.constraint_audit.max_single_stock_actual, 1)}
                    {maxSingleStockWeight < 0.999 ? ` (≤${Math.round(maxSingleStockWeight * 100)}%)` : ''}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      optData.constraint_audit.checks.sector_cap_ok
                        ? 'bg-emerald-50 border-emerald-200 text-up'
                        : 'bg-rose-50 border-rose-200 text-down'
                    }`}
                  >
                    行业最高 {optData.constraint_audit.max_sector_name}{' '}
                    {fmtPct(optData.constraint_audit.max_sector_actual, 1)}
                    {maxSectorWeight < 0.999 ? ` (≤${Math.round(maxSectorWeight * 100)}%)` : ''}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      optData.constraint_audit.checks.min_assets_ok
                        ? 'bg-emerald-50 border-emerald-200 text-up'
                        : 'bg-amber-50 border-amber-200 text-kelly'
                    }`}
                  >
                    持仓标的 {optData.constraint_audit.active_asset_count} 只
                    {minAssets > 0 ? ` (≥${minAssets})` : ''}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border ${
                      optData.constraint_audit.checks.min_sectors_ok
                        ? 'bg-emerald-50 border-emerald-200 text-up'
                        : 'bg-amber-50 border-amber-200 text-kelly'
                    }`}
                  >
                    覆盖行业 {optData.constraint_audit.active_sector_count} 个
                    {minSectors > 0 ? ` (≥${minSectors})` : ''}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2">
                {optData.constraint_audit.sector_exposures.map((s) => (
                  <div key={s.sector} className="rounded bg-canvas border border-slate-200/80 px-2.5 py-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-medium text-ink truncate">{s.sector}</span>
                      <span className="num font-semibold text-brand">{fmtPct(s.weight, 1)}</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200/70 rounded overflow-hidden mt-1">
                      <div
                        className="h-full bg-brand rounded"
                        style={{ width: `${Math.min(100, s.weight * 100)}%` }}
                      />
                    </div>
                    <div className="text-[10px] num text-muted truncate mt-1">
                      {s.tickers.length ? s.tickers.join(', ') : '未持仓'}
                    </div>
                  </div>
                ))}
              </div>
              {optData.constraint_audit.notes && optData.constraint_audit.notes.length > 0 && (
                <div className="text-[11px] text-kelly">{optData.constraint_audit.notes.join(' · ')}</div>
              )}
            </section>
          )}

          {/* Main Interactive Geometry Plot: Efficient Frontier + CML + Kelly Parabola */}
          <section className="bg-surface border border-slate-200 rounded-lg p-4">
            <div className="mb-1">
              <h3 className="text-sm font-semibold text-ink">
                有效前沿、资本市场线（CML）与凯利等复利抛物线几何定位
              </h3>
              <p className="text-xs text-muted">
                橙色虚线为当前求解器的等复利/等实用效用抛物线；星标为最终落点，菱形为最大夏普切点 T
              </p>
            </div>
            <PlotlyChart
              data={frontierTraces}
              height={390}
              layout={{
                xaxis: { title: '年化波动率 σ (%)', gridcolor: '#F1F5F9', zeroline: false, automargin: true },
                yaxis: { title: '预期年化收益率 μ (%)', gridcolor: '#F1F5F9', zeroline: false, automargin: true },
                legend: { orientation: 'h', x: 0, y: -0.20, yanchor: 'top', font: { size: 11 } },
                margin: { t: 16, r: 24, b: 92, l: 56 },
              }}
            />
          </section>

          {/* Bottom Split: Weights & Risk Contributions + Solver Comparison */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-ink">最优资金权重 vs 风险贡献（RC）</h3>
                <p className="text-xs text-muted">检查是否存在“资金占比不高但风险贡献被单一高波标的绑架”的隐患</p>
              </div>
              <PlotlyChart
                data={weightRiskChart}
                height={290}
                layout={{
                  barmode: 'group',
                  yaxis: { title: '占比 (%)', gridcolor: '#F1F5F9', automargin: true },
                  xaxis: { automargin: true, tickfont: { family: 'JetBrains Mono, monospace', size: 11 } },
                  legend: { orientation: 'h', x: 0, y: -0.22, yanchor: 'top' },
                  margin: { t: 10, r: 20, b: 74, l: 48 },
                }}
              />
              <div className="overflow-x-auto border-t border-slate-100 pt-2">
                <table className="w-full text-xs">
                  <thead className="text-muted">
                    <tr>
                      <th className="text-left font-medium py-1.5">标的</th>
                      <th className="text-right font-medium py-1.5">建议权重</th>
                      <th className="text-right font-medium py-1.5">风险贡献 RC</th>
                      <th className="text-right font-medium py-1.5">综合 μ</th>
                      <th className="text-right font-medium py-1.5">预测 σ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {optData.allocations
                      .slice()
                      .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
                      .map((a) => (
                        <tr key={a.ticker}>
                          <td className="py-1.5 font-semibold num text-ink">{a.ticker}</td>
                          <td className="py-1.5 text-right num font-semibold text-brand">{fmtPct(a.weight)}</td>
                          <td className="py-1.5 text-right num text-kelly">{fmtPct(a.risk_contribution)}</td>
                          <td className="py-1.5 text-right num">{fmtPct(a.mu, 2, true)}</td>
                          <td className="py-1.5 text-right num text-muted">{fmtPct(a.vol)}</td>
                        </tr>
                      ))}
                    {Math.abs(optData.summary.cash_weight) > 0.001 && (
                      <tr className="bg-subtle/60">
                        <td className="py-1.5 font-semibold num text-ink">
                          {optData.summary.cash_weight >= 0 ? 'CASH (无风险短债)' : 'MARGIN (融资负债)'}
                        </td>
                        <td className="py-1.5 text-right num font-semibold">{fmtPct(optData.summary.cash_weight)}</td>
                        <td className="py-1.5 text-right num text-muted">0.00%</td>
                        <td className="py-1.5 text-right num">{fmtPct(optData.risk_free_rate)}</td>
                        <td className="py-1.5 text-right num text-muted">0.00%</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-ink">全部求解器同台横向对比</h3>
                <p className="text-xs text-muted">点击任意行可直接切换主求解器</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-subtle text-muted border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-2.5 py-2">求解器</th>
                      <th className="text-right font-medium px-2 py-2">预期 μ</th>
                      <th className="text-right font-medium px-2 py-2">波动 σ</th>
                      <th className="text-right font-medium px-2 py-2 text-kelly">复利 g</th>
                      <th className="text-right font-medium px-2 py-2">夏普</th>
                      <th className="text-right font-medium px-2 py-2">杠杆</th>
                      <th className="text-right font-medium px-2 py-2">现金</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {optData.comparison.map((row) => (
                      <tr
                        key={row.solver}
                        onClick={() => setSolverMode(row.solver)}
                        className={`cursor-pointer transition ${
                          row.is_selected ? 'bg-blue-50/70 font-medium' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-2.5 py-2.5 text-ink">
                          {row.label}
                          {row.is_selected && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-brand text-white">当前</span>
                          )}
                        </td>
                        <td className="px-2 py-2.5 text-right num">{fmtPct(row.expected_return, 1, true)}</td>
                        <td className="px-2 py-2.5 text-right num">{fmtPct(row.expected_vol, 1)}</td>
                        <td className="px-2 py-2.5 text-right num font-semibold text-kelly">
                          {fmtPct(row.log_growth_g, 2, true)}
                        </td>
                        <td className="px-2 py-2.5 text-right num">{fmtNum(row.sharpe, 2)}</td>
                        <td className={`px-2 py-2.5 text-right num ${row.gross_leverage > 1.01 ? 'text-down' : 'text-up'}`}>
                          {row.gross_leverage.toFixed(2)}x
                        </td>
                        <td className="px-2 py-2.5 text-right num text-muted">{fmtPct(row.cash_weight, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
