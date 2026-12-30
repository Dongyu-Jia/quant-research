import React, { useState } from 'react'
import { Bot, ChevronDown, ChevronRight, RefreshCw, Sliders } from 'lucide-react'
import { fmtNum, fmtPct, fmtPrice } from '../api'
import type { ExpectedReturnRow, ExpectedReturnsResponse, SourceWeights } from '../types'

interface Props {
  erData: ExpectedReturnsResponse | null
  sourceWeights: SourceWeights
  setSourceWeights: (w: SourceWeights) => void
  aggregationMode: 'weighted_avg' | 'black_litterman'
  setAggregationMode: (m: 'weighted_avg' | 'black_litterman') => void
  priorMode: 'risk_parity' | 'market_cap'
  setPriorMode: (m: 'risk_parity' | 'market_cap') => void
  deductSbc: boolean
  setDeductSbc: (v: boolean) => void
  subjectiveTargets: Record<string, string>
  setSubjectiveTargets: (next: Record<string, string>) => void
  loading: boolean
  llmRunning: boolean
  onRecalculate: () => void
  onRunLLM: (forceRefresh: boolean) => void
  onGoOptimize: () => void
}

const SOURCE_LABELS: Record<keyof SourceWeights, { short: string; full: string }> = {
  reverse_implied: { short: '4.1 反推', full: '4.1 公式反推均衡 μ' },
  fcf_valuation: { short: '4.2 估值', full: '4.2 FCF/PE/久期三情景' },
  analyst_consensus: { short: '4.3 机构', full: '4.3 华尔街机构目标价' },
  llm_news: { short: '4.4 LLM', full: '4.4 大模型新闻预测' },
  subjective: { short: '4.5 主观', full: '4.5 主观目标价' },
}

export const ExpectedReturnsView: React.FC<Props> = ({
  erData,
  sourceWeights,
  setSourceWeights,
  aggregationMode,
  setAggregationMode,
  priorMode,
  setPriorMode,
  deductSbc,
  setDeductSbc,
  subjectiveTargets,
  setSubjectiveTargets,
  loading,
  llmRunning,
  onRecalculate,
  onRunLLM,
  onGoOptimize,
}) => {
  const [expanded, setExpanded] = useState<string | null>(null)

  const totalConfiguredWeight = Object.values(sourceWeights).reduce((a, b) => a + b, 0)

  const handleWeightChange = (key: keyof SourceWeights, pct: number) => {
    setSourceWeights({ ...sourceWeights, [key]: pct / 100 })
  }

  return (
    <div className="space-y-5">
      {/* Control Panel: Five-Source Weights + Options + LLM Trigger */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              3. 五源预期收益率引擎（μ 加权聚合，缺失源自动跳过）
            </h2>
            <p className="text-xs text-muted mt-0.5">
              每个标的仅对有效数据源按权重重新归一化；ETF 无企业 FCF/分析师目标价或未填主观价时自动不计入，绝不填 0 污染均值。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onRunLLM(false)}
              disabled={llmRunning || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-kelly/40 bg-amber-50 text-kelly hover:bg-amber-100 disabled:opacity-50"
            >
              <Bot className={`w-3.5 h-3.5 ${llmRunning ? 'animate-pulse' : ''}`} />
              {llmRunning ? '正在调用 LLM 研读新闻...' : '运行 4.4 LLM 新闻预测'}
            </button>
            <button
              type="button"
              onClick={onRecalculate}
              disabled={loading || llmRunning}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-brand text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              重算综合 μ
            </button>
            <button
              type="button"
              onClick={onGoOptimize}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-ink text-white hover:bg-slate-800"
            >
              去求解最优权重 →
            </button>
          </div>
        </div>

        {/* 5-source weight sliders */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2 border-t border-slate-100 text-xs">
          {(Object.keys(SOURCE_LABELS) as (keyof SourceWeights)[]).map((k) => {
            const pct = Math.round(sourceWeights[k] * 100)
            return (
              <div key={k} className="bg-canvas border border-slate-200/80 rounded-md p-2.5">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-medium text-ink">{SOURCE_LABELS[k].short}</span>
                  <span className="num font-semibold text-brand">{pct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={pct}
                  onChange={(e) => handleWeightChange(k, Number(e.target.value))}
                  className="w-full accent-brand"
                />
                <div className="text-[11px] text-muted truncate mt-0.5">{SOURCE_LABELS[k].full}</div>
              </div>
            )
          })}
        </div>

        {/* Secondary controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-muted" />
              <span className="text-muted">融合方式：</span>
              <select
                value={aggregationMode}
                onChange={(e) => setAggregationMode(e.target.value as any)}
                className="rounded border border-slate-300 bg-surface px-2 py-1"
              >
                <option value="weighted_avg">加权平均 (默认，缺失自动跳过)</option>
                <option value="black_litterman">Black-Litterman 贝叶斯融合 (PyPortfolioOpt)</option>
              </select>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-muted">4.1 先验基准：</span>
              <select
                value={priorMode}
                onChange={(e) => setPriorMode(e.target.value as any)}
                className="rounded border border-slate-300 bg-surface px-2 py-1"
              >
                <option value="risk_parity">跨资产逆波动均衡 (推荐)</option>
                <option value="market_cap">市值 / AUM 权重 (CAPM)</option>
              </select>
            </div>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deductSbc}
                onChange={(e) => setDeductSbc(e.target.checked)}
                className="rounded border-slate-300 text-brand"
              />
              <span>4.2 扣除股权激励 (SBC)</span>
            </label>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-muted num">
            <span>配置权重和: {Math.round(totalConfiguredWeight * 100)}%</span>
            {erData?.llm_status && (
              <span
                className={`px-2 py-0.5 rounded border ${
                  erData.llm_status.available
                    ? 'border-emerald-200 bg-emerald-50 text-up'
                    : 'border-slate-200 bg-subtle text-muted'
                }`}
              >
                LLM: {erData.llm_status.available ? erData.llm_status.model : '未配置'}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Main 5-Source Expected Returns Table */}
      <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-ink">各资产五源 μ 明细与主观价格录入</h3>
            <p className="text-xs text-muted mt-0.5">
              点击任意标的左侧箭头可展开 4.2 FCF 三情景目标价、4.3 各大投行最新评级、4.4 LLM 新闻分析摘要；在 4.5 列直接填目标价后点击「重算综合 μ」即可生效。
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-subtle text-muted border-b border-slate-200">
              <tr>
                <th className="w-8 px-2 py-2" />
                <th className="text-left font-medium px-2 py-2">标的</th>
                <th className="text-right font-medium px-2 py-2">现价</th>
                <th className="text-right font-medium px-2 py-2">4.1 公式反推</th>
                <th className="text-right font-medium px-2 py-2">4.2 FCF/PE估值</th>
                <th className="text-right font-medium px-2 py-2">4.3 机构目标价</th>
                <th className="text-right font-medium px-2 py-2">4.4 LLM新闻</th>
                <th className="text-right font-medium px-2 py-2">4.5 主观目标价 ($)</th>
                <th className="text-left font-medium px-3 py-2">实际归一化权重</th>
                <th className="text-right font-medium px-3 py-2 text-brand">综合预期 μ</th>
                <th className="text-right font-medium px-3 py-2">隐含目标价</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !erData ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-muted">
                    正在计算 4.1–4.5 多源预期收益率...
                  </td>
                </tr>
              ) : (
                erData?.rows.map((row) => {
                  const isOpen = expanded === row.ticker
                  return (
                    <React.Fragment key={row.ticker}>
                      <tr className="hover:bg-slate-50/80">
                        <td className="px-2 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => setExpanded(isOpen ? null : row.ticker)}
                            className="p-0.5 text-slate-400 hover:text-ink"
                            aria-label="展开详情"
                          >
                            {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                          </button>
                        </td>
                        <td
                          className="px-2 py-2 cursor-pointer"
                          onClick={() => setExpanded(isOpen ? null : row.ticker)}
                        >
                          <div className="font-semibold num text-ink">{row.ticker}</div>
                          <div className="text-[11px] text-muted truncate max-w-[120px]">{row.name}</div>
                        </td>
                        <td className="px-2 py-2 text-right num">{fmtPrice(row.price)}</td>
                        <td className="px-2 py-2 text-right num">{fmtPct(row.mu_41_reverse, 2, true)}</td>
                        <td className="px-2 py-2 text-right num">
                          {row.mu_42_fcf !== null ? (
                            <span className={row.mu_42_fcf >= 0 ? 'text-up' : 'text-down'}>
                              {fmtPct(row.mu_42_fcf, 2, true)}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right num">
                          {row.mu_43_analyst !== null ? (
                            <span className={row.mu_43_analyst >= 0 ? 'text-up' : 'text-down'}>
                              {fmtPct(row.mu_43_analyst, 2, true)}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right num">
                          {row.mu_44_llm !== null ? (
                            <span className={row.mu_44_llm >= 0 ? 'text-up' : 'text-down'}>
                              {fmtPct(row.mu_44_llm, 2, true)}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <input
                              type="number"
                              step="1"
                              placeholder="留空不计"
                              value={subjectiveTargets[row.ticker] ?? ''}
                              onChange={(e) =>
                                setSubjectiveTargets({
                                  ...subjectiveTargets,
                                  [row.ticker]: e.target.value,
                                })
                              }
                              className="w-24 text-right num text-xs rounded border border-slate-300 px-2 py-1 focus:outline-none focus:border-brand"
                            />
                          </div>
                          {row.mu_45_subjective !== null && (
                            <div className="text-[10px] num text-muted mt-0.5">
                              {fmtPct(row.mu_45_subjective, 1, true)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap gap-1">
                            {Object.entries(row.effective_weights).map(([k, w]) => (
                              <span
                                key={k}
                                className="inline-flex items-center px-1.5 py-0.5 rounded bg-subtle text-[10px] num text-slate-700"
                              >
                                {SOURCE_LABELS[k as keyof SourceWeights]?.short.split(' ')[0]}:{Math.round(w * 100)}%
                              </span>
                            ))}
                          </div>
                        </td>
                        <td
                          className={`px-3 py-2 text-right num font-semibold bg-blue-50/40 ${
                            row.mu_combined >= 0 ? 'text-brand' : 'text-down'
                          }`}
                        >
                          {fmtPct(row.mu_combined, 2, true)}
                        </td>
                        <td className="px-3 py-2 text-right num font-medium">
                          {fmtPrice(row.implied_target_price)}
                        </td>
                      </tr>
                      {isOpen && <AssetDetailDrawer row={row} />}
                    </React.Fragment>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

const AssetDetailDrawer: React.FC<{ row: ExpectedReturnRow }> = ({ row }) => {
  const fcf = row.details.fcf_valuation
  const analyst = row.details.analyst_consensus
  const llm = row.details.llm_news

  return (
    <tr className="bg-canvas/80">
      <td colSpan={11} className="px-5 py-4 border-b border-slate-200">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          {/* 4.2 Multi-Asset Fundamental Valuation Card (FCF / ETF PE / BDC PE / Bond Yield-Duration) */}
          <div className="bg-surface border border-slate-200 rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">4.2 基本面三情景估值</span>
              {fcf?.method_label && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-brand border border-blue-200">
                  {fcf.method_label}
                </span>
              )}
            </div>
            {fcf?.available ? (
              <>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <div className="rounded bg-rose-50/70 border border-rose-100 p-2">
                    <div className="text-[11px] text-muted">悲观 (25%)</div>
                    <div className="num font-semibold text-down mt-0.5">{fmtPrice(fcf.bear_price)}</div>
                    <div className="text-[10px] num text-muted">
                      {fcf.method === 'bond_yield_duration' ? '+50bps' : `${fmtNum(fcf.bear_multiple, 1)}x`}
                    </div>
                  </div>
                  <div className="rounded bg-blue-50/70 border border-blue-100 p-2">
                    <div className="text-[11px] text-muted">中性 (50%)</div>
                    <div className="num font-semibold text-brand mt-0.5">{fmtPrice(fcf.base_price)}</div>
                    <div className="text-[10px] num text-muted">
                      {fcf.method === 'bond_yield_duration' ? '利率持平' : `${fmtNum(fcf.base_multiple, 1)}x`}
                    </div>
                  </div>
                  <div className="rounded bg-emerald-50/70 border border-emerald-100 p-2">
                    <div className="text-[11px] text-muted">乐观 (25%)</div>
                    <div className="num font-semibold text-up mt-0.5">{fmtPrice(fcf.bull_price)}</div>
                    <div className="text-[10px] num text-muted">
                      {fcf.method === 'bond_yield_duration' ? '-50bps' : `${fmtNum(fcf.bull_multiple, 1)}x`}
                    </div>
                  </div>
                </div>
                <div className="space-y-1 text-[11px] text-muted pt-1">
                  <div className="text-slate-600">{fcf.note}</div>
                  {fcf.method !== 'bond_yield_duration' && (
                    <div className="flex justify-between">
                      <span>{fcf.method === 'fcf_multiple' ? '当前 P/FCF · FCF Yield' : '当前 PE · 盈利收益率 (E/P)'}</span>
                      <span className="num text-ink">
                        {fmtNum(fcf.current_p_fcf, 1)}x · {fmtPct(fcf.fcf_yield)}
                      </span>
                    </div>
                  )}
                  {fcf.reverse_dcf_implied_growth !== null && fcf.reverse_dcf_implied_growth !== undefined && (
                    <div className="flex justify-between">
                      <span>Reverse DCF 隐含5年增速</span>
                      <span className="num font-medium text-kelly">
                        {fmtPct(fcf.reverse_dcf_implied_growth)}
                      </span>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <p className="text-muted py-4">{fcf?.reason || '不适用（自动不计入加权）'}</p>
            )}
          </div>

          {/* 4.3 Institutional Consensus & Recent Firm Actions */}
          <div className="bg-surface border border-slate-200 rounded-md p-3 space-y-2">
            <div className="font-semibold text-ink">4.3 华尔街各大机构预测目标价</div>
            {analyst?.available ? (
              <>
                <div className="grid grid-cols-3 gap-2 pt-1 text-center">
                  <div className="rounded bg-subtle p-1.5">
                    <div className="text-[11px] text-muted">最低目标</div>
                    <div className="num font-medium">{fmtPrice(analyst.target_low)}</div>
                  </div>
                  <div className="rounded bg-blue-50/70 border border-blue-100 p-1.5">
                    <div className="text-[11px] text-muted">共识均价 ({analyst.analyst_count}家)</div>
                    <div className="num font-semibold text-brand">{fmtPrice(analyst.target_mean)}</div>
                  </div>
                  <div className="rounded bg-subtle p-1.5">
                    <div className="text-[11px] text-muted">最高目标</div>
                    <div className="num font-medium">{fmtPrice(analyst.target_high)}</div>
                  </div>
                </div>
                {analyst.actions && analyst.actions.length > 0 && (
                  <div className="pt-1 space-y-1 max-h-32 overflow-y-auto">
                    <div className="text-[11px] text-muted">近期投行/基金评级动作：</div>
                    {analyst.actions.slice(0, 5).map((act, idx) => (
                      <div key={idx} className="flex items-center justify-between text-[11px] py-0.5 border-t border-slate-100">
                        <span className="truncate max-w-[130px] text-ink font-medium">{act.firm}</span>
                        <span className="text-muted">{act.to_grade}</span>
                        <span className="num text-ink">{act.current_target ? fmtPrice(act.current_target) : '—'}</span>
                        <span className="num text-slate-400">{act.date.slice(5)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted py-4">{analyst?.reason || '无机构目标价覆盖（自动不计入加权）'}</p>
            )}
          </div>

          {/* 4.4 LLM News Valuation */}
          <div className="bg-surface border border-slate-200 rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink">4.4 大语言模型新闻预测</span>
              {llm?.available && (
                <span className="text-[10px] num px-1.5 py-0.5 rounded bg-amber-50 text-kelly border border-amber-200">
                  情绪 {llm.sentiment_score >= 0 ? `+${llm.sentiment_score}` : llm.sentiment_score} · 置信 {Math.round(llm.confidence * 100)}%
                </span>
              )}
            </div>
            {llm?.available ? (
              <>
                <div className="flex items-center justify-between text-[11px] num bg-subtle rounded px-2.5 py-1.5">
                  <span>悲观 {fmtPrice(llm.bear_price)}</span>
                  <span className="font-semibold text-brand">中性 {fmtPrice(llm.base_price)}</span>
                  <span>乐观 {fmtPrice(llm.bull_price)}</span>
                </div>
                <p className="text-[11px] text-ink leading-relaxed">{llm.summary_zh}</p>
                {llm.headlines && llm.headlines.length > 0 && (
                  <div className="pt-1 border-t border-slate-100 space-y-0.5 max-h-24 overflow-y-auto">
                    {llm.headlines.slice(0, 3).map((h: any, i: number) => (
                      <div key={i} className="text-[10px] text-muted truncate">
                        • [{h.source}] {h.title}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted py-4">{llm?.reason || '尚未运行 LLM 新闻预测（自动不计入加权）'}</p>
            )}
          </div>
        </div>
      </td>
    </tr>
  )
}
