import React, { useMemo } from 'react'
import { RefreshCw } from 'lucide-react'
import { fmtNum, fmtPct } from '../api'
import type { RiskModelResponse } from '../types'
import { PlotlyChart } from './PlotlyChart'

interface Props {
  volModel: string
  setVolModel: (v: string) => void
  covModel: string
  setCovModel: (v: string) => void
  wShort: number
  setWShort: (v: number) => void
  wLong: number
  setWLong: (v: number) => void
  wCrisis: number
  setWCrisis: (v: number) => void
  riskData: RiskModelResponse | null
  loading: boolean
  onRun: () => void
}

const VOL_OPTIONS = [
  { id: 'blend_conservative', label: '保守混合 Blend (默认：max(EWMA) + GJR-GARCH)' },
  { id: 'ewma_094', label: 'EWMA 短期灵敏 (λ = 0.94)' },
  { id: 'ewma_097', label: 'EWMA 中低频稳健 (λ = 0.97)' },
  { id: 'garch_11', label: 'GARCH(1,1) Student-t (arch 库 21日预测)' },
  { id: 'gjr_garch', label: 'GJR-GARCH(1,1,1) 暴跌不对称 (arch 库)' },
  { id: 'yang_zhang', label: 'Yang-Zhang OHLC 开高低收波动率' },
  { id: 'sample', label: '历史样本波动率 (基线对比)' },
]

const COV_OPTIONS = [
  { id: 'weighted_blend_lw', label: '加权平均 + Ledoit-Wolf 收缩去噪 (默认)' },
  { id: 'weighted_blend_rmt', label: '加权平均 + Marchenko-Pastur RMT 随机矩阵去噪' },
  { id: 'ledoit_wolf', label: '标准 Ledoit-Wolf 收缩 (sklearn / PyPortfolioOpt)' },
  { id: 'oas', label: 'Oracle Approximating Shrinkage (OAS)' },
  { id: 'exp_cov', label: 'PyPortfolioOpt 指数加权协方差 (ExpCov)' },
  { id: 'sample', label: '原始样本协方差 (未去噪基线)' },
]

export const RiskModelView: React.FC<Props> = ({
  volModel,
  setVolModel,
  covModel,
  setCovModel,
  wShort,
  setWShort,
  wLong,
  setWLong,
  wCrisis,
  setWCrisis,
  riskData,
  loading,
  onRun,
}) => {
  const corrHeatmap = useMemo(() => {
    if (!riskData) return []
    const { tickers, matrix } = riskData.correlation
    return [
      {
        type: 'heatmap',
        x: tickers,
        y: tickers,
        z: matrix,
        text: matrix.map((r) => r.map((v) => v.toFixed(2))),
        texttemplate: '%{text}',
        textfont: { size: 10, family: 'JetBrains Mono, monospace' },
        colorscale: [
          [0, '#BE123C'],
          [0.5, '#F8FAFC'],
          [1, '#1D4ED8'],
        ],
        zmin: -1,
        zmax: 1,
        colorbar: { thickness: 12, tickfont: { size: 10 } },
      },
    ]
  }, [riskData])

  const eigChart = useMemo(() => {
    if (!riskData) return []
    const idx = riskData.diagnostics.raw_eigenvalues.map((_, i) => `λ${i + 1}`)
    const mp = riskData.diagnostics.mp_lambda_plus
    return [
      {
        type: 'bar',
        name: '原始样本特征值',
        x: idx,
        y: riskData.diagnostics.raw_eigenvalues,
        marker: { color: '#CBD5E1' },
      },
      {
        type: 'bar',
        name: '去噪后特征值',
        x: idx,
        y: riskData.diagnostics.denoised_eigenvalues,
        marker: { color: '#1D4ED8' },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: `MP 噪声上界 (${mp.toFixed(2)})`,
        x: idx,
        y: idx.map(() => mp),
        line: { color: '#B45309', width: 2, dash: 'dash' },
      },
    ]
  }, [riskData])

  const volHistChart = useMemo(() => {
    if (!riskData) return []
    const h = riskData.portfolio_vol_history
    return [
      {
        type: 'scatter',
        mode: 'lines',
        name: '60日滚动波动率',
        x: h.dates,
        y: h.rolling_60d.map((v) => v * 100),
        line: { color: '#94A3B8', width: 1.5 },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'EWMA (λ=0.94 灵敏)',
        x: h.dates,
        y: h.ewma_094.map((v) => v * 100),
        line: { color: '#BE123C', width: 1.8 },
      },
      {
        type: 'scatter',
        mode: 'lines',
        name: 'EWMA (λ=0.97 中低频)',
        x: h.dates,
        y: h.ewma_097.map((v) => v * 100),
        line: { color: '#1D4ED8', width: 1.8 },
      },
    ]
  }, [riskData])

  const isBlendedCov = covModel === 'weighted_blend_lw' || covModel === 'weighted_blend_rmt'

  return (
    <div className="space-y-5">
      {/* Configuration Header */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              2. 波动率预测与去噪协方差模型（Σ = D<sub>σ</sub> · R<sub>denoised</sub> · D<sub>σ</sub>）
            </h2>
            <p className="text-xs text-muted mt-0.5">
              解耦架构：用高灵敏度模型预测各资产未来波动率，再对多视窗加权相关性矩阵进行 Ledoit-Wolf 或随机矩阵去噪。
            </p>
          </div>
          <button
            type="button"
            onClick={onRun}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md bg-brand text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? '正在拟合 arch & 去噪...' : '更新风险模型'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium text-ink mb-1">波动率预测模型（默认保守混合）</label>
            <select
              value={volModel}
              onChange={(e) => setVolModel(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-xs"
            >
              {VOL_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-ink mb-1">协方差去噪模型（默认加权平均后去噪）</label>
            <select
              value={covModel}
              onChange={(e) => setCovModel(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-surface px-3 py-2 text-xs"
            >
              {COV_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isBlendedCov && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100 text-xs">
            <div>
              <div className="flex justify-between mb-1">
                <span className="text-muted">短期 EWMA 相关性权重</span>
                <span className="num font-medium">{Math.round(wShort * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(wShort * 100)}
                onChange={(e) => setWShort(Number(e.target.value) / 100)}
                className="w-full accent-brand"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span className="text-muted">长窗口稳健相关性权重</span>
                <span className="num font-medium">{Math.round(wLong * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(wLong * 100)}
                onChange={(e) => setWLong(Number(e.target.value) / 100)}
                className="w-full accent-brand"
              />
            </div>
            <div>
              <div className="flex justify-between mb-1">
                <span className="text-muted">危机高波动日压力相关性权重</span>
                <span className="num font-medium">{Math.round(wCrisis * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={50}
                value={Math.round(wCrisis * 100)}
                onChange={(e) => setWCrisis(Number(e.target.value) / 100)}
                className="w-full accent-kelly"
              />
            </div>
          </div>
        )}
      </section>

      {/* Diagnostics Strip */}
      {riskData && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">相关性条件数 (原始 → 去噪)</div>
            <div className="mt-1 text-base font-semibold num text-ink">
              {fmtNum(riskData.diagnostics.sample_corr_condition_number, 1)} →{' '}
              <span className="text-brand">{fmtNum(riskData.diagnostics.denoised_corr_condition_number, 1)}</span>
            </div>
          </div>
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">收缩去噪强度 (Shrinkage δ)</div>
            <div className="mt-1 text-base font-semibold num text-ink">
              {riskData.diagnostics.shrinkage_intensity !== null
                ? fmtPct(riskData.diagnostics.shrinkage_intensity)
                : 'RMT 特征值裁剪'}
            </div>
          </div>
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">Marchenko-Pastur 噪声阈值 λ+</div>
            <div className="mt-1 text-base font-semibold num text-kelly">
              {fmtNum(riskData.diagnostics.mp_lambda_plus, 3)}
            </div>
          </div>
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">有效观测样本 / 资产数</div>
            <div className="mt-1 text-base font-semibold num text-ink">
              {riskData.diagnostics.n_obs} 天 / {riskData.diagnostics.n_assets} 标的
            </div>
          </div>
        </div>
      )}

      {/* Charts: Denoised Correlation + Eigenvalue Spectrum */}
      {riskData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="bg-surface border border-slate-200 rounded-lg p-4">
            <h3 className="text-sm font-semibold text-ink">去噪后预测相关性矩阵</h3>
            <p className="text-xs text-muted mb-2">
              混合权重：短期 {Math.round(riskData.blend_weights.short * 100)}% / 长期{' '}
              {Math.round(riskData.blend_weights.long * 100)}% / 危机{' '}
              {Math.round(riskData.blend_weights.crisis * 100)}%
            </p>
            <PlotlyChart
              data={corrHeatmap}
              height={320}
              layout={{
                yaxis: { autorange: 'reversed', tickfont: { family: 'JetBrains Mono, monospace', size: 11 } },
                xaxis: { tickfont: { family: 'JetBrains Mono, monospace', size: 11 } },
                margin: { t: 10, r: 20, b: 44, l: 52 },
              }}
            />
          </section>

          <section className="bg-surface border border-slate-200 rounded-lg p-4">
            <h3 className="text-sm font-semibold text-ink">相关性矩阵特征值谱（去噪前后对比）</h3>
            <p className="text-xs text-muted mb-2">
              低于虚线 λ+ 的小特征值主要由有限样本噪音产生，收缩/RMT 去噪可防求逆放大误差
            </p>
            <PlotlyChart
              data={eigChart}
              height={330}
              layout={{
                barmode: 'group',
                yaxis: { title: '特征值 λ', gridcolor: '#F1F5F9', automargin: true },
                xaxis: { automargin: true },
                legend: { orientation: 'h', x: 0, y: -0.22, yanchor: 'top', font: { size: 11 } },
                margin: { t: 12, r: 16, b: 74, l: 48 },
              }}
            />
          </section>
        </div>
      )}

      {/* Per-Asset Volatility Forecast Comparison Table */}
      {riskData && (
        <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-ink">单资产年化波动率预测全景对照（arch GARCH / EWMA / OHLC）</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-subtle text-muted border-b border-slate-200">
                <tr>
                  <th className="text-left font-medium px-3 py-2">标的</th>
                  <th className="text-right font-medium px-3 py-2 text-brand">当前启用预测 σ</th>
                  <th className="text-right font-medium px-3 py-2">保守混合 Blend</th>
                  <th className="text-right font-medium px-3 py-2">EWMA (0.94)</th>
                  <th className="text-right font-medium px-3 py-2">EWMA (0.97)</th>
                  <th className="text-right font-medium px-3 py-2">GARCH(1,1)</th>
                  <th className="text-right font-medium px-3 py-2">GJR-GARCH</th>
                  <th className="text-right font-medium px-3 py-2">Yang-Zhang</th>
                  <th className="text-right font-medium px-3 py-2">历史样本</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {riskData.per_asset_vols.map((r) => (
                  <tr key={r.ticker} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 font-semibold num text-ink">{r.ticker}</td>
                    <td className="px-3 py-2 text-right num font-semibold text-brand bg-blue-50/40">
                      {fmtPct(r.selected_vol)}
                    </td>
                    <td className="px-3 py-2 text-right num">{fmtPct(r.blend_conservative)}</td>
                    <td className="px-3 py-2 text-right num">{fmtPct(r.ewma_094)}</td>
                    <td className="px-3 py-2 text-right num">{fmtPct(r.ewma_097)}</td>
                    <td className="px-3 py-2 text-right num">{fmtPct(r.garch_11)}</td>
                    <td className="px-3 py-2 text-right num">{fmtPct(r.gjr_garch)}</td>
                    <td className="px-3 py-2 text-right num">{fmtPct(r.yang_zhang)}</td>
                    <td className="px-3 py-2 text-right num text-muted">{fmtPct(r.sample_vol)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Historical Portfolio Dynamic Vol Chart */}
      {riskData && (
        <section className="bg-surface border border-slate-200 rounded-lg p-4">
          <h3 className="text-sm font-semibold text-ink">等权组合历史波动率动态追踪（EWMA vs 60日滚动）</h3>
          <p className="text-xs text-muted mb-2">观察 EWMA 如何在暴跌瞬间快速拉升风险预警，并平滑衰减避免“幽灵回声效应”</p>
          <PlotlyChart
            data={volHistChart}
            height={280}
            layout={{
              yaxis: { title: '年化波动率 (%)', gridcolor: '#F1F5F9', automargin: true },
              xaxis: { gridcolor: '#F1F5F9', automargin: true },
              legend: { orientation: 'h', x: 0, y: -0.24, yanchor: 'top', font: { size: 11 } },
              margin: { t: 10, r: 16, b: 76, l: 52 },
            }}
          />
        </section>
      )}
    </div>
  )
}
