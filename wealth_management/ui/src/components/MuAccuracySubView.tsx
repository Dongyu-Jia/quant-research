import React, { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Info, Play, ShieldCheck } from 'lucide-react'
import { fmtNum, fmtPct } from '../api'
import type { MuAccuracyAuditResponse } from '../types'
import { PlotlyChart } from './PlotlyChart'

interface Props {
  auditData: MuAccuracyAuditResponse | null
  auditYears: number
  setAuditYears: (v: number) => void
  excludeLeveraged: boolean
  setExcludeLeveraged: (v: boolean) => void
  loading: boolean
  onRunAudit: () => void
}

export const MuAccuracySubView: React.FC<Props> = ({
  auditData,
  auditYears,
  setAuditYears,
  excludeLeveraged,
  setExcludeLeveraged,
  loading,
  onRunAudit,
}) => {
  const [selectedHorizon, setSelectedHorizon] = useState<'3M' | '1Y' | '3Y'>('1Y')
  const [scatterModel, setScatterModel] = useState<'pred_blend' | 'pred_40' | 'pred_41' | 'pred_42' | 'pred_43'>('pred_blend')

  const activeHorizonBlock = useMemo(() => {
    if (!auditData) return null
    return auditData.horizons.find((h) => h.key === selectedHorizon) ?? auditData.horizons[1] ?? auditData.horizons[0]
  }, [auditData, selectedHorizon])

  const icChartData = useMemo(() => {
    if (!activeHorizonBlock) return []
    const tl = activeHorizonBlock.ic_timeline
    const vals = tl.blend
    const colors = vals.map((v) => (v === null ? '#CBD5E1' : v >= 0 ? '#047857' : '#BE123C'))
    const validNums = vals.filter((v): v is number => v !== null)
    const meanIc = validNums.length > 0 ? validNums.reduce((a, b) => a + b, 0) / validNums.length : 0
    return [
      {
        type: 'bar',
        name: '当前策略截面 Rank IC',
        x: tl.dates,
        y: vals,
        marker: { color: colors },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `均值 (${meanIc >= 0 ? '+' : ''}${meanIc.toFixed(3)})`,
        x: tl.dates,
        y: tl.dates.map(() => meanIc),
        line: { color: '#1D4ED8', width: 2, dash: 'dash' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'C. 基本面估值 IC',
        x: tl.dates,
        y: tl.m42,
        line: { color: '#B45309', width: 1.4 },
      },
      ...(tl.m40
        ? [
            {
              type: 'scatter',
              mode: 'lines',
              name: 'A. 5Y OLS IC',
              x: tl.dates,
              y: tl.m40,
              line: { color: '#7C3AED', width: 1.3, dash: 'dot' },
            },
          ]
        : []),
      ...(tl.m43
        ? [
            {
              type: 'scatter',
              mode: 'lines',
              name: 'D. 机构目标价 IC (个股)',
              x: tl.dates,
              y: tl.m43,
              line: { color: '#64748B', width: 1.2, dash: 'dashdot' },
            },
          ]
        : []),
    ]
  }, [activeHorizonBlock])

  const scatterChartData = useMemo(() => {
    if (!auditData) return []
    const pts = (selectedHorizon === '3Y' ? auditData.scatter_3y : auditData.scatter_1y).filter(
      (p) => p[scatterModel] !== null && p[scatterModel] !== undefined
    )
    if (pts.length === 0) return []

    const xs = pts.map((p) => (p[scatterModel] as number) * 100)
    const ys = pts.map((p) => p.realized * 100)
    const minV = Math.min(...xs, ...ys, -10)
    const maxV = Math.max(...xs, ...ys, 30)

    // Simple OLS line for visual calibration
    const n = xs.length
    const mx = xs.reduce((a, b) => a + b, 0) / n
    const my = ys.reduce((a, b) => a + b, 0) / n
    let num = 0
    let den = 0
    for (let i = 0; i < n; i++) {
      num += (xs[i] - mx) * (ys[i] - my)
      den += (xs[i] - mx) ** 2
    }
    const slope = den > 1e-6 ? num / den : 0
    const intercept = my - slope * mx
    const xMin = Math.min(...xs)
    const xMax = Math.max(...xs)

    return [
      {
        type: 'scatter',
        mode: 'markers',
        name: '季度样本点 (预测 vs 真实)',
        x: xs,
        y: ys,
        text: pts.map((p) => `${p.ticker} (${p.date})`),
        hovertemplate: '%{text}<br>预测 μ: %{x:.1f}%<br>真实收益: %{y:.1f}%<extra></extra>',
        marker: {
          size: 5.5,
          color: '#1D4ED8',
          opacity: 0.55,
        },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: '完美预测线 (y = x)',
        x: [minV, maxV],
        y: [minV, maxV],
        line: { color: '#94A3B8', width: 1.4, dash: 'dot' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `线性拟合 (斜率 β=${slope.toFixed(2)})`,
        x: [xMin, xMax],
        y: [intercept + slope * xMin, intercept + slope * xMax],
        line: { color: '#B45309', width: 2 },
      },
    ]
  }, [auditData, selectedHorizon, scatterModel])

  const h1y = auditData?.horizons.find((h) => h.key === '1Y')
  const h3y = auditData?.horizons.find((h) => h.key === '3Y')
  const active1y = h1y?.models.find((m) => m.is_active)
  const val3y = h3y?.models.find((m) => m.key === 'valuation_42')

  return (
    <div className="space-y-5">
      {/* Top Control & Zero-Lookahead Audit Bar */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              3.1 预期收益 μ 样本外准度审计（Rank IC · 截面 RMSE/MSE · 样本外 R²）
            </h2>
            <p className="text-xs text-muted mt-0.5">
              严格零时间穿越：每季度末仅用当时可见的波动率、历史指数 PE、SEC 公告日财报与 FRED 利率计算年度 μ，再对照随后 3M / 1Y / 3Y 真实收益打分。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <select
              value={auditYears}
              onChange={(e) => setAuditYears(Number(e.target.value))}
              className="rounded border border-slate-300 bg-surface px-2.5 py-1.5"
            >
              {[5, 8, 10].map((y) => (
                <option key={y} value={y}>
                  审计最近 {y} 年样本外
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={excludeLeveraged}
                onChange={(e) => setExcludeLeveraged(e.target.checked)}
                className="rounded border-slate-300 text-brand"
              />
              <span>剔除 2x 杠杆标的 (如 QLD) 防拉偏</span>
            </label>
            <button
              type="button"
              onClick={onRunAudit}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-brand text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              {loading ? '正在滚动审计...' : '运行 3.1 准度审计'}
            </button>
          </div>
        </div>

        {/* Plain-language KPI Guide */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100 text-[11px] text-muted">
          <div className="rounded bg-canvas border border-slate-200/70 px-3 py-2">
            <span className="font-semibold text-ink">支柱 1 · 截面 Rank IC（排得准不准）</span>
            <p className="mt-0.5 leading-relaxed">
              只看各资产收益名次相关度（-1 至 +1）。满仓无杠杆组合核心看此指标，`&gt;+0.15` 属强排序信号。
            </p>
          </div>
          <div className="rounded bg-canvas border border-slate-200/70 px-3 py-2">
            <span className="font-semibold text-ink">支柱 2 · 截面 RMSE / 截面 OOS R²（差值准不准）</span>
            <p className="mt-0.5 leading-relaxed">
              扣掉大盘共同涨跌后的百分点均方根误差（由 MSE 开根号）。`OOS R² &gt; 0%` 说明相对涨幅预判战胜无观点基准且未吹牛。
            </p>
          </div>
          <div className="rounded bg-canvas border border-slate-200/70 px-3 py-2">
            <span className="font-semibold text-ink">支柱 3 · 总 RMSE &amp; 系统偏差 Bias（水位偏不偏）</span>
            <p className="mt-0.5 leading-relaxed">
              绝对收益率误差与高估/低估均值。满仓模式影响小；开启现金或凯利杠杆时，Bias 过大将导致长期踏空或过度加杠杆。
            </p>
          </div>
        </div>
      </section>

      {loading && !auditData && (
        <section className="bg-surface border border-slate-200 rounded-lg px-6 py-14 text-center text-xs text-muted">
          正在对全部历史季度进行严格因果 Point-in-Time 预测与真实收益核对，约需 2–4 秒...
        </section>
      )}

      {auditData && (
        <>
          {/* Automated Verdict Banner + 4 Headline KPI Cards */}
          <section
            className={`rounded-lg border px-4 py-3.5 text-xs space-y-2 ${
              auditData.verdict.status === 'strong'
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : auditData.verdict.status === 'moderate'
                ? 'bg-amber-50/70 border-amber-200 text-amber-950'
                : 'bg-rose-50/70 border-rose-200 text-rose-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {auditData.verdict.status === 'strong' ? (
                  <CheckCircle2 className="w-4 h-4 text-up" />
                ) : auditData.verdict.status === 'moderate' ? (
                  <Info className="w-4 h-4 text-kelly" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-down" />
                )}
                <span>{auditData.verdict.headline}</span>
              </div>
              <span className="num text-[11px] opacity-80">
                {auditData.meta.start_date} → {auditData.meta.end_date} · {auditData.meta.n_quarters} 个季度 ·{' '}
                {auditData.meta.n_obs} 条样本
                {auditData.meta.excluded_leveraged_tickers.length > 0 &&
                  `（已剔除杠杆标的: ${auditData.meta.excluded_leveraged_tickers.join(', ')}）`}
              </span>
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px] leading-relaxed">
              {auditData.verdict.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </section>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              title="1Y 截面 Rank IC (当前策略)"
              value={active1y?.rank_ic !== null && active1y?.rank_ic !== undefined ? `${active1y.rank_ic >= 0 ? '+' : ''}${active1y.rank_ic.toFixed(3)}` : '—'}
              sub={`季胜率 ${fmtPct(active1y?.ic_hit_rate, 1)} · 非重叠 t = ${active1y?.ic_t_stat ?? '—'}`}
              tone={(active1y?.rank_ic ?? 0) >= 0.15 ? 'up' : 'brand'}
            />
            <KpiCard
              title="1Y 截面去市场 RMSE"
              value={fmtPct(active1y?.cs_rmse, 2)}
              sub={`等权基准 ${fmtPct(h1y?.benchmark_cs_rmse, 2)} · 截面 OOS R² ${fmtPct(active1y?.cs_oos_r2, 1, true)}`}
              tone={(active1y?.cs_oos_r2 ?? -1) > 0 ? 'up' : 'down'}
            />
            <KpiCard
              title="3Y C. 基本面估值 Rank IC / OOS R²"
              value={val3y?.rank_ic !== null && val3y?.rank_ic !== undefined ? `${val3y.rank_ic >= 0 ? '+' : ''}${val3y.rank_ic.toFixed(3)}` : '—'}
              sub={`截面 OOS R² ${fmtPct(val3y?.cs_oos_r2, 1, true)} · 胜率 ${fmtPct(val3y?.ic_hit_rate, 0)}`}
              tone={(val3y?.cs_oos_r2 ?? -1) > 0 ? 'up' : 'brand'}
            />
            <KpiCard
              title="1Y 绝对总 RMSE / Bias"
              value={fmtPct(active1y?.total_rmse, 2)}
              sub={`平均系统偏差 Bias ${fmtPct(active1y?.bias, 2, true)} · MAE ${fmtPct(active1y?.total_mae, 2)}`}
              tone="muted"
            />
          </div>

          {/* Multi-Horizon Comparison Matrix (3M / 1Y / 3Y) */}
          <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-brand" />
                <h3 className="text-sm font-semibold text-ink">多周期横向对照：当前混合 vs A(OLS) vs B(反推) vs C(估值) vs D(机构) vs 历史均值</h3>
              </div>
              <div className="flex items-center gap-1 bg-canvas border border-slate-200 rounded-md p-0.5 text-xs">
                {auditData.horizons.map((h) => (
                  <button
                    key={h.key}
                    type="button"
                    onClick={() => setSelectedHorizon(h.key)}
                    className={`px-2.5 py-1 rounded transition ${
                      selectedHorizon === h.key
                        ? 'bg-brand text-white font-medium'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {h.key === '3M' ? '1 季度 (3M)' : h.key === '1Y' ? '1 年期 (1Y · 设计口径)' : '3 年年化 (3Y)'}
                  </button>
                ))}
              </div>
            </div>

            {activeHorizonBlock && (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-subtle text-muted border-b border-slate-200">
                    <tr>
                      <th className="text-left font-medium px-3 py-2">预测模型</th>
                      <th className="text-right font-medium px-2.5 py-2">截面 Rank IC</th>
                      <th className="text-right font-medium px-2.5 py-2">IC 季胜率</th>
                      <th className="text-right font-medium px-2.5 py-2">非重叠 t 值</th>
                      <th className="text-right font-medium px-2.5 py-2">Top−Bot 差</th>
                      <th className="text-right font-medium px-2.5 py-2">截面 RMSE</th>
                      <th className="text-right font-medium px-2.5 py-2">截面 MSE</th>
                      <th className="text-right font-medium px-2.5 py-2 text-brand">截面 OOS R²</th>
                      <th className="text-right font-medium px-2.5 py-2">总 RMSE</th>
                      <th className="text-right font-medium px-2.5 py-2">系统偏差 Bias</th>
                      <th className="text-right font-medium px-2.5 py-2">纯择时 R²</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeHorizonBlock.models.map((m) => (
                      <tr
                        key={m.key}
                        className={m.is_active ? 'bg-blue-50/50 font-medium' : 'hover:bg-slate-50'}
                      >
                        <td className="px-3 py-2.5 text-ink">
                          {m.label}
                          {m.is_active && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-blue-100 text-brand">
                              当前策略
                            </span>
                          )}
                        </td>
                        <td
                          className={`px-2.5 py-2.5 text-right num font-semibold ${
                            (m.rank_ic ?? 0) >= 0.15
                              ? 'text-up'
                              : (m.rank_ic ?? 0) > 0
                              ? 'text-brand'
                              : 'text-down'
                          }`}
                        >
                          {m.rank_ic !== null ? `${m.rank_ic >= 0 ? '+' : ''}${fmtNum(m.rank_ic, 3)}` : '—'}
                        </td>
                        <td className="px-2.5 py-2.5 text-right num">{fmtPct(m.ic_hit_rate, 1)}</td>
                        <td className="px-2.5 py-2.5 text-right num">
                          {m.ic_t_stat !== null ? `${m.ic_t_stat >= 0 ? '+' : ''}${fmtNum(m.ic_t_stat, 2)}` : '—'}
                        </td>
                        <td
                          className={`px-2.5 py-2.5 text-right num ${
                            (m.top_bottom_spread ?? 0) >= 0 ? 'text-up' : 'text-down'
                          }`}
                        >
                          {fmtPct(m.top_bottom_spread, 2, true)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right num">{fmtPct(m.cs_rmse, 2)}</td>
                        <td className="px-2.5 py-2.5 text-right num text-muted">
                          {m.cs_mse !== null ? `${(m.cs_mse * 10000).toFixed(1)} %²` : '—'}
                        </td>
                        <td
                          className={`px-2.5 py-2.5 text-right num font-semibold bg-blue-50/30 ${
                            (m.cs_oos_r2 ?? -1) > 0 ? 'text-up' : 'text-down'
                          }`}
                        >
                          {fmtPct(m.cs_oos_r2, 2, true)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right num">{fmtPct(m.total_rmse, 2)}</td>
                        <td className="px-2.5 py-2.5 text-right num text-muted">{fmtPct(m.bias, 2, true)}</td>
                        <td
                          className={`px-2.5 py-2.5 text-right num ${
                            (m.timing_r2 ?? 0) > 0 ? 'text-up' : 'text-down'
                          }`}
                        >
                          {fmtPct(m.timing_r2, 1, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="px-4 py-2 bg-canvas/70 border-t border-slate-100 text-[11px] text-muted flex flex-wrap justify-between gap-2">
                  <span>
                    无观点等权基准（预测所有标的同涨幅）截面 RMSE ={' '}
                    <strong className="num text-ink">{fmtPct(activeHorizonBlock.benchmark_cs_rmse, 2)}</strong>
                  </span>
                  <span>
                    注：截面 MSE 单位为 <span className="num">%²</span>（即 `(误差百分比)²` 均值），开根号即左侧「截面 RMSE」。
                  </span>
                </div>
              </div>
            )}
          </section>

          {/* 2 Visual Diagnostic Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="bg-surface border border-slate-200 rounded-lg p-4">
              <div className="flex items-center justify-between gap-2 mb-1">
                <h3 className="text-sm font-semibold text-ink">
                  逐季截面 Rank IC 稳定性（{selectedHorizon} 窗口）
                </h3>
                <span className="text-[11px] text-muted">绿柱 = 当季排序预测正确</span>
              </div>
              <PlotlyChart
                data={icChartData}
                height={310}
                layout={{
                  yaxis: { title: 'Spearman Rank IC', range: [-1.05, 1.05], gridcolor: '#F1F5F9', zeroline: true, zerolinecolor: '#94A3B8' },
                  xaxis: { gridcolor: '#F1F5F9' },
                  legend: { orientation: 'h', x: 0, y: -0.2, yanchor: 'top', font: { size: 11 } },
                  margin: { t: 10, r: 14, b: 72, l: 50 },
                }}
              />
            </section>

            <section className="bg-surface border border-slate-200 rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                <h3 className="text-sm font-semibold text-ink">
                  预测 μ vs 随后真实收益校准散点（{selectedHorizon === '3Y' ? '3Y 年化' : '1Y'}）
                </h3>
                <select
                  value={scatterModel}
                  onChange={(e) => setScatterModel(e.target.value as any)}
                  className="text-[11px] rounded border border-slate-300 bg-surface px-2 py-0.5"
                >
                  <option value="pred_blend">当前策略混合 μ</option>
                  <option value="pred_40">A. 5Y OLS 拟合 μ</option>
                  <option value="pred_41">B. 公式反推 μ</option>
                  <option value="pred_42">C. 基本面估值 μ</option>
                  <option value="pred_43">D. 机构目标价 μ (个股)</option>
                </select>
              </div>
              <PlotlyChart
                data={scatterChartData}
                height={310}
                layout={{
                  xaxis: { title: '模型预测年度 μ (%)', gridcolor: '#F1F5F9', zeroline: true, zerolinecolor: '#CBD5E1' },
                  yaxis: { title: '随后真实年化收益 (%)', gridcolor: '#F1F5F9', zeroline: true, zerolinecolor: '#CBD5E1' },
                  legend: { orientation: 'h', x: 0, y: -0.2, yanchor: 'top', font: { size: 11 } },
                  margin: { t: 10, r: 14, b: 72, l: 52 },
                }}
              />
            </section>
          </div>

          {/* Per-Asset Time-Series Accuracy Table */}
          <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200">
              <h3 className="text-sm font-semibold text-ink">分标的预测准度与 3 年估值择时解释力明细</h3>
              <p className="text-xs text-muted mt-0.5">
                展示每只标的在过去审计期内的平均预测值 vs 实际 1 年期均收益、绝对 RMSE / 系统偏差，以及 C. 基本面估值对未来 1Y / 3Y 收益的时间序列择时解释力。
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-subtle text-muted border-b border-slate-200">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">标的</th>
                    <th className="text-right font-medium px-2.5 py-2">1Y 样本季数</th>
                    <th className="text-right font-medium px-2.5 py-2">A. OLS均值</th>
                    <th className="text-right font-medium px-2.5 py-2">B. 反推均值</th>
                    <th className="text-right font-medium px-2.5 py-2">C. 估值均值</th>
                    <th className="text-right font-medium px-2.5 py-2">D. 机构均值</th>
                    <th className="text-right font-medium px-2.5 py-2">混合均值</th>
                    <th className="text-right font-medium px-2.5 py-2">真实 1Y 均值</th>
                    <th className="text-right font-medium px-2.5 py-2">1Y 总 RMSE</th>
                    <th className="text-right font-medium px-2.5 py-2">偏差 Bias</th>
                    <th className="text-right font-medium px-2.5 py-2">C. 1Y 择时 r</th>
                    <th className="text-right font-medium px-2.5 py-2">C. 3Y 择时 r</th>
                    <th className="text-right font-medium px-3 py-2 text-brand">C. 3Y 解释力 R²</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditData.per_asset.map((r) => (
                    <tr key={r.ticker} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-semibold num text-ink">
                        {r.ticker}
                        {r.is_leveraged && (
                          <span className="ml-1 text-[10px] px-1 py-0.5 rounded bg-amber-50 text-kelly border border-amber-200">
                            2x
                          </span>
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right num text-muted">{r.n_1y}</td>
                      <td className="px-2.5 py-2 text-right num">{fmtPct(r.avg_40, 2, true)}</td>
                      <td className="px-2.5 py-2 text-right num">{fmtPct(r.avg_41, 2, true)}</td>
                      <td className="px-2.5 py-2 text-right num">{fmtPct(r.avg_42, 2, true)}</td>
                      <td className="px-2.5 py-2 text-right num text-muted">{fmtPct(r.avg_43, 2, true)}</td>
                      <td className="px-2.5 py-2 text-right num font-medium">{fmtPct(r.avg_blend, 2, true)}</td>
                      <td
                        className={`px-2.5 py-2 text-right num font-semibold ${
                          (r.real_1y ?? 0) >= 0 ? 'text-up' : 'text-down'
                        }`}
                      >
                        {fmtPct(r.real_1y, 2, true)}
                      </td>
                      <td className="px-2.5 py-2 text-right num">{fmtPct(r.rmse_1y, 2)}</td>
                      <td className="px-2.5 py-2 text-right num text-muted">{fmtPct(r.bias_1y, 2, true)}</td>
                      <td
                        className={`px-2.5 py-2 text-right num ${
                          (r.ts_r_42_1y ?? 0) > 0.15 ? 'text-up' : (r.ts_r_42_1y ?? 0) < -0.15 ? 'text-down' : 'text-muted'
                        }`}
                      >
                        {r.ts_r_42_1y !== null ? `${r.ts_r_42_1y >= 0 ? '+' : ''}${fmtNum(r.ts_r_42_1y, 2)}` : '—'}
                      </td>
                      <td
                        className={`px-2.5 py-2 text-right num ${
                          (r.ts_r_42_3y ?? 0) > 0.25 ? 'text-up font-medium' : 'text-muted'
                        }`}
                      >
                        {r.ts_r_42_3y !== null ? `${r.ts_r_42_3y >= 0 ? '+' : ''}${fmtNum(r.ts_r_42_3y, 2)}` : '—'}
                      </td>
                      <td
                        className={`px-3 py-2 text-right num font-semibold bg-blue-50/30 ${
                          (r.ts_r2_42_3y ?? 0) >= 0.2 ? 'text-up' : (r.ts_r2_42_3y ?? 0) > 0 ? 'text-brand' : 'text-muted'
                        }`}
                      >
                        {r.ts_r2_42_3y !== null ? fmtPct(r.ts_r2_42_3y, 1) : '—'}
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

const KpiCard: React.FC<{ title: string; value: string; sub: string; tone: 'up' | 'down' | 'brand' | 'muted' }> = ({
  title,
  value,
  sub,
  tone,
}) => {
  const color =
    tone === 'up' ? 'text-up' : tone === 'down' ? 'text-down' : tone === 'brand' ? 'text-brand' : 'text-ink'
  return (
    <div className="bg-surface border border-slate-200 rounded-lg p-3.5 space-y-1">
      <div className="text-[11px] text-muted">{title}</div>
      <div className={`text-xl font-bold num ${color}`}>{value}</div>
      <div className="text-[11px] text-muted num truncate" title={sub}>
        {sub}
      </div>
    </div>
  )
}
