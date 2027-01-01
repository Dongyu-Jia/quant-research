import React, { useMemo, useState } from 'react'
import { Filter, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { filterUniverse, fmtNum, fmtPct, fmtPrice, validateTicker } from '../api'
import type { CatalogResponse, UniverseOverviewResponse } from '../types'
import { PlotlyChart } from './PlotlyChart'

interface Props {
  catalog: CatalogResponse | null
  tickers: string[]
  setTickers: (next: string[]) => void
  lookbackYears: number
  setLookbackYears: (yrs: number) => void
  overview: UniverseOverviewResponse | null
  loading: boolean
  onRefresh: () => void
}

export const UniverseView: React.FC<Props> = ({
  catalog,
  tickers,
  setTickers,
  lookbackYears,
  setLookbackYears,
  overview,
  loading,
  onRefresh,
}) => {
  const [manualInput, setManualInput] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState<string | null>(null)
  const [showFilter, setShowFilter] = useState(false)
  const [matrixMode, setMatrixMode] = useState<'corr' | 'cov'>('corr')

  // Rule filter state
  const [assetType, setAssetType] = useState('ALL')
  const [selectedClasses, setSelectedClasses] = useState<string[]>([])
  const [minDvM, setMinDvM] = useState(20)
  const [minHistYrs, setMinHistYrs] = useState(3)
  const [maxVolPct, setMaxVolPct] = useState(65)
  const [reqPosFcf, setReqPosFcf] = useState(false)
  const [maxAssets, setMaxAssets] = useState(12)
  const [filtering, setFiltering] = useState(false)

  const maxLimit = catalog?.max_universe_size ?? 20

  const handleManualAdd = async () => {
    const rawList = manualInput
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
    if (!rawList.length) return
    setAdding(true)
    setAddError(null)
    try {
      const next = [...tickers]
      for (const sym of rawList) {
        if (next.includes(sym)) continue
        if (next.length >= maxLimit) {
          setAddError(`标的池上限为 ${maxLimit} 个，请先移除部分标的再添加。`)
          break
        }
        await validateTicker(sym)
        next.push(sym)
      }
      setTickers(next)
      setManualInput('')
    } catch (e: any) {
      setAddError(e?.message || '标的校验失败')
    } finally {
      setAdding(false)
    }
  }

  const handleRemove = (sym: string) => {
    if (tickers.length <= 2) {
      setAddError('至少需保留 2 个标的以计算协方差矩阵。')
      return
    }
    setAddError(null)
    setTickers(tickers.filter((t) => t !== sym))
  }

  const handleApplyRules = async () => {
    setFiltering(true)
    setAddError(null)
    try {
      const res = await filterUniverse({
        asset_type: assetType,
        asset_classes: selectedClasses.length ? selectedClasses : null,
        min_dollar_volume_m: minDvM,
        min_history_years: minHistYrs,
        max_annual_vol: maxVolPct / 100,
        require_positive_fcf: reqPosFcf,
        max_assets: Math.min(maxAssets, maxLimit),
      })
      if (res.tickers.length < 2) {
        setAddError(`当前规则仅筛出 ${res.tickers.length} 个标的，请适当放宽过滤条件。`)
      } else {
        setTickers(res.tickers)
        setShowFilter(false)
      }
    } catch (e: any) {
      setAddError(e?.message || '规则筛选失败')
    } finally {
      setFiltering(false)
    }
  }

  const equityPlotData = useMemo(() => {
    if (!overview) return []
    const palette = [
      '#1D4ED8', '#B45309', '#047857', '#7C3AED', '#BE123C',
      '#0284C7', '#D97706', '#059669', '#4F46E5', '#E11D48',
      '#0F766E', '#6D28D9', '#CA8A04', '#2563EB', '#DC2626',
    ]
    return overview.tickers.map((sym, i) => ({
      type: 'scatter',
      mode: 'lines',
      name: sym,
      x: overview.equity_curves.dates,
      y: overview.equity_curves.series[sym] || [],
      line: { width: 1.9, color: palette[i % palette.length] },
    }))
  }, [overview])

  const heatmapData = useMemo(() => {
    if (!overview) return []
    const mat = matrixMode === 'corr' ? overview.sample_correlation : overview.sample_covariance
    const z = mat.matrix
    const text = z.map((row) =>
      row.map((val) => (matrixMode === 'corr' ? val.toFixed(2) : (val * 100).toFixed(2) + '%'))
    )
    return [
      {
        type: 'heatmap',
        x: mat.tickers,
        y: mat.tickers,
        z,
        text,
        texttemplate: '%{text}',
        textfont: { size: 10, family: 'JetBrains Mono, monospace' },
        colorscale:
          matrixMode === 'corr'
            ? [
                [0, '#BE123C'],
                [0.5, '#F8FAFC'],
                [1, '#1D4ED8'],
              ]
            : [
                [0, '#F8FAFC'],
                [1, '#1D4ED8'],
              ],
        zmin: matrixMode === 'corr' ? -1 : 0,
        zmax: matrixMode === 'corr' ? 1 : undefined,
        showscale: true,
        colorbar: { thickness: 12, tickfont: { size: 10 } },
      },
    ]
  }, [overview, matrixMode])

  return (
    <div className="space-y-5">
      {/* Control Panel: Presets, Manual Add, Rule Filter Toggle */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">1. 标的池过滤器（Universe Selector）</h2>
            <p className="text-xs text-muted mt-0.5">
              支持 ETF 与个股混合配置，可按规则筛选或手动增删，上限 {maxLimit} 个标的。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-slate-200 bg-subtle p-0.5 text-xs shrink-0">
              {[3, 5, 10].map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => setLookbackYears(y)}
                  className={`px-2.5 py-1 rounded font-medium whitespace-nowrap transition ${
                    lookbackYears === y ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                  }`}
                >
                  近 {y} 年
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowFilter((s) => !s)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap rounded-md border transition ${
                showFilter
                  ? 'border-brand bg-blue-50 text-brand'
                  : 'border-slate-200 bg-surface text-ink hover:bg-subtle'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              按规则过滤
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap rounded-md bg-brand text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新数据
            </button>
          </div>
        </div>

        {/* Presets */}
        {catalog && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted mr-1">快捷预设：</span>
            {Object.entries(catalog.presets).map(([key, preset]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setAddError(null)
                  setTickers(preset.tickers.slice(0, maxLimit))
                }}
                title={preset.description}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-slate-200 bg-canvas hover:border-brand hover:text-brand transition"
              >
                <Sparkles className="w-3 h-3 text-kelly" />
                {preset.name}
              </button>
            ))}
          </div>
        )}

        {/* Rule-Based Filter Drawer */}
        {showFilter && catalog && (
          <div className="border border-slate-200 rounded-md bg-canvas p-4 space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-6 gap-3 text-xs">
              <div>
                <label className="block text-muted mb-1">标的类型</label>
                <select
                  value={assetType}
                  onChange={(e) => setAssetType(e.target.value)}
                  className="w-full rounded border border-slate-300 bg-surface px-2 py-1.5"
                >
                  <option value="ALL">全部 (ETF + 个股)</option>
                  <option value="ETF">仅 ETF</option>
                  <option value="STOCK">仅个股</option>
                </select>
              </div>
              <div>
                <label className="block text-muted mb-1">最小日成交额 ($M)</label>
                <input
                  type="number"
                  value={minDvM}
                  onChange={(e) => setMinDvM(Number(e.target.value))}
                  className="w-full num rounded border border-slate-300 bg-surface px-2 py-1.5"
                />
              </div>
              <div>
                <label className="block text-muted mb-1">最少历史年限</label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={minHistYrs}
                  onChange={(e) => setMinHistYrs(Number(e.target.value))}
                  className="w-full num rounded border border-slate-300 bg-surface px-2 py-1.5"
                />
              </div>
              <div>
                <label className="block text-muted mb-1">最大年化波动 (%)</label>
                <input
                  type="number"
                  min={10}
                  max={150}
                  value={maxVolPct}
                  onChange={(e) => setMaxVolPct(Number(e.target.value))}
                  className="w-full num rounded border border-slate-300 bg-surface px-2 py-1.5"
                />
              </div>
              <div>
                <label className="block text-muted mb-1">最多保留数量 (≤20)</label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  value={maxAssets}
                  onChange={(e) => setMaxAssets(Math.min(20, Math.max(2, Number(e.target.value))))}
                  className="w-full num rounded border border-slate-300 bg-surface px-2 py-1.5"
                />
              </div>
              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={reqPosFcf}
                    onChange={(e) => setReqPosFcf(e.target.checked)}
                    className="rounded border-slate-300 text-brand"
                  />
                  <span>个股仅保留正 FCF</span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted mr-1">资产大类/板块（不选即全选）：</span>
              {catalog.asset_classes.map((cls) => {
                const active = selectedClasses.includes(cls)
                return (
                  <button
                    key={cls}
                    type="button"
                    onClick={() =>
                      setSelectedClasses(
                        active ? selectedClasses.filter((c) => c !== cls) : [...selectedClasses, cls]
                      )
                    }
                    className={`px-2 py-0.5 rounded border transition ${
                      active
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-300 bg-surface text-muted hover:text-ink'
                    }`}
                  >
                    {cls}
                  </button>
                )
              })}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowFilter(false)}
                className="px-3 py-1.5 text-xs rounded border border-slate-300 bg-surface text-muted hover:text-ink"
              >
                收起
              </button>
              <button
                type="button"
                onClick={handleApplyRules}
                disabled={filtering}
                className="px-3.5 py-1.5 text-xs font-medium rounded bg-ink text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {filtering ? '正在按规则筛选...' : '执行规则筛选并替换标的池'}
              </button>
            </div>
          </div>
        )}

        {/* Active Universe Chips + Manual Add */}
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5 flex-1">
            {tickers.map((sym) => (
              <span
                key={sym}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-subtle border border-slate-200 text-xs font-medium num text-ink"
              >
                {sym}
                <button
                  type="button"
                  onClick={() => handleRemove(sym)}
                  className="text-slate-400 hover:text-down transition"
                  aria-label={`移除 ${sym}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <span className="text-xs text-muted num ml-1">
              ({tickers.length} / {maxLimit})
            </span>
          </div>

          <div className="flex items-center gap-1.5 w-full sm:w-auto">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleManualAdd()}
              placeholder="手动加标的，如 TSLA, AVGO"
              className="flex-1 sm:flex-none sm:w-48 min-w-0 text-xs num rounded-md border border-slate-300 px-2.5 py-1.5 focus:outline-none focus:border-brand"
            />
            <button
              type="button"
              onClick={handleManualAdd}
              disabled={adding || tickers.length >= maxLimit}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-surface hover:bg-subtle disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" />
              {adding ? '校验中' : '添加'}
            </button>
          </div>
        </div>

        {addError && <p className="text-xs text-down">{addError}</p>}
      </section>

      {/* 1.5 Historical Returns Table */}
      <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">1.5 标的池历史收益与风险画像</h3>
            {overview && (
              <p className="text-xs text-muted mt-0.5 num">
                对齐区间：{overview.common_start} 至 {overview.common_end}（{overview.n_obs} 个交易日） · 当前 FRED 3M 无风险利率 {fmtPct(overview.risk_free_rate)}
              </p>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-subtle text-muted border-b border-slate-200">
              <tr>
                <th className="text-left font-medium px-3 py-2">代码</th>
                <th className="text-left font-medium px-3 py-2">名称 / 类别</th>
                <th className="text-right font-medium px-3 py-2">最新价</th>
                <th className="text-right font-medium px-3 py-2">年化复利 (CAGR)</th>
                <th className="text-right font-medium px-3 py-2">算术年化</th>
                <th className="text-right font-medium px-3 py-2">年化波动率</th>
                <th className="text-right font-medium px-3 py-2">历史夏普</th>
                <th className="text-right font-medium px-3 py-2">最大回撤</th>
                <th className="text-right font-medium px-3 py-2">股息率</th>
                <th className="text-right font-medium px-3 py-2">日均成交额</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !overview ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-muted">
                    正在拉取 yfinance 复权行情与 FRED 无风险利率...
                  </td>
                </tr>
              ) : (
                overview?.assets.map((a) => (
                  <tr key={a.ticker} className="hover:bg-slate-50/80">
                    <td className="px-3 py-2 font-semibold num text-ink">{a.ticker}</td>
                    <td className="px-3 py-2">
                      <div className="text-ink truncate max-w-[200px]">{a.name}</div>
                      <div className="text-[11px] text-muted">
                        {a.asset_type} · {a.asset_class}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right num">{fmtPrice(a.price)}</td>
                    <td
                      className={`px-3 py-2 text-right num font-medium ${
                        a.cagr >= 0 ? 'text-up' : 'text-down'
                      }`}
                    >
                      {fmtPct(a.cagr, 2, true)}
                    </td>
                    <td className="px-3 py-2 text-right num">{fmtPct(a.ann_arith_return, 2, true)}</td>
                    <td className="px-3 py-2 text-right num">{fmtPct(a.ann_vol)}</td>
                    <td className="px-3 py-2 text-right num font-medium">{fmtNum(a.sharpe, 2)}</td>
                    <td className="px-3 py-2 text-right num text-down">{fmtPct(a.max_drawdown)}</td>
                    <td className="px-3 py-2 text-right num">{fmtPct(a.dividend_yield)}</td>
                    <td className="px-3 py-2 text-right num text-muted">
                      ${a.avg_dollar_volume_m.toLocaleString()}M
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 1.5 Visual Charts: Normalized Equity Curves + Covariance / Correlation Heatmap */}
      {overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="bg-surface border border-slate-200 rounded-lg p-4">
            <div className="mb-2">
              <h3 className="text-sm font-semibold text-ink">历史标准化累计走势（起点 = 100）</h3>
              <p className="text-xs text-muted">复权全收益曲线（含分红与拆股），点击图例可单独显隐标的</p>
            </div>
            <PlotlyChart
              data={equityPlotData}
              height={360}
              layout={{
                yaxis: { title: '净值 (Base=100)', gridcolor: '#F1F5F9', automargin: true },
                xaxis: { gridcolor: '#F1F5F9', automargin: true },
                legend: { orientation: 'v', x: 1.02, y: 1, xanchor: 'left', font: { size: 10, family: 'JetBrains Mono, monospace' } },
                margin: { t: 16, r: 86, b: 44, l: 52 },
              }}
            />
          </section>

          <section className="bg-surface border border-slate-200 rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  历史样本{matrixMode === 'corr' ? '相关性矩阵 (Correlation)' : '年化协方差矩阵 (Covariance)'}
                </h3>
                <p className="text-xs text-muted">未去噪原始样本统计（可在「2. 风险模型」查看去噪改善）</p>
              </div>
              <div className="inline-flex rounded-md border border-slate-200 bg-subtle p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setMatrixMode('corr')}
                  className={`px-2 py-0.5 rounded font-medium ${
                    matrixMode === 'corr' ? 'bg-surface text-ink shadow-sm' : 'text-muted'
                  }`}
                >
                  相关性
                </button>
                <button
                  type="button"
                  onClick={() => setMatrixMode('cov')}
                  className={`px-2 py-0.5 rounded font-medium ${
                    matrixMode === 'cov' ? 'bg-surface text-ink shadow-sm' : 'text-muted'
                  }`}
                >
                  协方差
                </button>
              </div>
            </div>
            <PlotlyChart
              data={heatmapData}
              height={340}
              layout={{
                yaxis: { autorange: 'reversed', tickfont: { family: 'JetBrains Mono, monospace', size: 11 } },
                xaxis: { tickfont: { family: 'JetBrains Mono, monospace', size: 11 } },
                margin: { t: 12, r: 20, b: 44, l: 52 },
              }}
            />
          </section>
        </div>
      )}
    </div>
  )
}
