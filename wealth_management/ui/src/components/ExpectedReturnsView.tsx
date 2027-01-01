import React, { useState } from 'react'
import { BarChart3, Bot, ChevronDown, ChevronRight, RefreshCw, ShieldCheck, Sliders } from 'lucide-react'
import { fmtNum, fmtPct, fmtPrice } from '../api'
import type {
  ExpectedReturnRow,
  ExpectedReturnsResponse,
  MuAccuracyAuditResponse,
  SourceWeights,
  ValuationMetric,
} from '../types'
import { MuAccuracySubView } from './MuAccuracySubView'
import { TickerHistoryCharts } from './TickerHistoryCharts'

interface Props {
  erData: ExpectedReturnsResponse | null
  muSubTab: 'engine' | 'audit'
  setMuSubTab: (t: 'engine' | 'audit') => void
  muAuditData: MuAccuracyAuditResponse | null
  muAuditYears: number
  setMuAuditYears: (v: number) => void
  muExcludeLeveraged: boolean
  setMuExcludeLeveraged: (v: boolean) => void
  muAuditLoading: boolean
  onRunMuAudit: () => void
  sourceWeights: SourceWeights
  setSourceWeights: (w: SourceWeights) => void
  aggregationMode: 'weighted_avg' | 'black_litterman'
  setAggregationMode: (m: 'weighted_avg' | 'black_litterman') => void
  priorMode: 'risk_parity' | 'market_cap'
  setPriorMode: (m: 'risk_parity' | 'market_cap') => void
  deductSbc: boolean
  setDeductSbc: (v: boolean) => void
  valuationMetric: ValuationMetric
  setValuationMetric: (m: ValuationMetric) => void
  useLive42Snapshot: boolean
  setUseLive42Snapshot: (v: boolean) => void
  subjectiveTargets: Record<string, string>
  setSubjectiveTargets: (next: Record<string, string>) => void
  loading: boolean
  llmRunning: boolean
  onRecalculate: () => void
  onRunLLM: (forceRefresh: boolean) => void
  onGoOptimize: () => void
}

const SOURCE_LABELS: Record<
  keyof SourceWeights,
  { short: string; full: string; backtestable: boolean; tag: string }
> = {
  ols_trend: { short: 'A. 5Y OLS', full: '过去5年股价最小二乘外推', backtestable: true, tag: '全链路可回测' },
  reverse_implied: { short: 'B. 反推', full: '公式反推均衡 μ', backtestable: true, tag: '全链路可回测' },
  fcf_valuation: { short: 'C. 估值', full: '盈利增速 × 历史分位倍数', backtestable: true, tag: '全链路可回测' },
  analyst_consensus: { short: 'D. 机构', full: '华尔街机构目标价', backtestable: false, tag: '仅今日观点' },
  llm_news: { short: 'E. LLM', full: '大模型新闻预测', backtestable: false, tag: '仅今日观点' },
  subjective: { short: 'F. 主观', full: '主观目标价', backtestable: false, tag: '仅今日观点' },
}

export const ExpectedReturnsView: React.FC<Props> = ({
  erData,
  muSubTab,
  setMuSubTab,
  muAuditData,
  muAuditYears,
  setMuAuditYears,
  muExcludeLeveraged,
  setMuExcludeLeveraged,
  muAuditLoading,
  onRunMuAudit,
  sourceWeights,
  setSourceWeights,
  aggregationMode,
  setAggregationMode,
  priorMode,
  setPriorMode,
  deductSbc,
  setDeductSbc,
  valuationMetric,
  setValuationMetric,
  useLive42Snapshot,
  setUseLive42Snapshot,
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
  const llmDisabledByWeight = (sourceWeights.llm_news || 0) <= 0

  const handleWeightChange = (key: keyof SourceWeights, pct: number) => {
    setSourceWeights({ ...sourceWeights, [key]: pct / 100 })
  }

  return (
    <div className="space-y-4">
      {/* Sub-page Switcher: 3.0 Engine vs 3.1 Accuracy Audit */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-surface border border-slate-200 rounded-lg px-3 py-2">
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setMuSubTab('engine')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition ${
              muSubTab === 'engine'
                ? 'bg-brand text-white shadow-xs'
                : 'text-slate-600 hover:bg-subtle hover:text-ink'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            3.0 六源年度 μ 配置 (A–F)
          </button>
          <button
            type="button"
            onClick={() => setMuSubTab('audit')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition ${
              muSubTab === 'audit'
                ? 'bg-brand text-white shadow-xs'
                : 'text-slate-600 hover:bg-subtle hover:text-ink'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            3.1 μ 预测准度审计 (Rank IC · RMSE · R²)
          </button>
        </div>
        <span className="text-[11px] text-muted">
          所有预期收益率 μ 均为 <strong>未来 12 个月年度口径</strong>
        </span>
      </div>

      {muSubTab === 'audit' ? (
        <MuAccuracySubView
          auditData={muAuditData}
          auditYears={muAuditYears}
          setAuditYears={setMuAuditYears}
          excludeLeveraged={muExcludeLeveraged}
          setExcludeLeveraged={setMuExcludeLeveraged}
          loading={muAuditLoading}
          onRunAudit={onRunMuAudit}
        />
      ) : (
        <div className="space-y-5">
      {/* Control Panel: Five-Source Weights + Options + LLM Trigger */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              3. 六源预期收益率引擎（A–F 源加权聚合，缺失源自动跳过）
            </h2>
            <p className="text-xs text-muted mt-0.5">
              每个标的仅对有效数据源按权重重新归一化；ETF 无企业 FCF/机构目标价或未填主观价时自动不计入，绝不填 0 污染均值。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const w40 = sourceWeights.ols_trend || 0
                const w41 = sourceWeights.reverse_implied || 0
                const w42 = sourceWeights.fcf_valuation || 0
                const sumCausal = w40 + w41 + w42
                setUseLive42Snapshot(false)
                setSourceWeights(
                  sumCausal > 0
                    ? {
                        ols_trend: Math.round((w40 / sumCausal) * 20) / 20,
                        reverse_implied: Math.round((w41 / sumCausal) * 20) / 20,
                        fcf_valuation: Math.round((w42 / sumCausal) * 20) / 20,
                        analyst_consensus: 0.0,
                        llm_news: 0.0,
                        subjective: 0.0,
                      }
                    : {
                        ols_trend: 0.0,
                        reverse_implied: 0.5,
                        fcf_valuation: 0.5,
                        analyst_consensus: 0.0,
                        llm_news: 0.0,
                        subjective: 0.0,
                      }
                )
              }}
              className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-emerald-300 bg-emerald-50 text-up hover:bg-emerald-100"
              title="关闭今日实时快照覆盖并清空 D/E/F，保留 A/B/C 因果权重，确保第 4 页与第 5 页 100% 同源对齐"
            >
              一键全链路对齐 (A–C)
            </button>
            <button
              type="button"
              onClick={() => onRunLLM(false)}
              disabled={llmRunning || loading || llmDisabledByWeight}
              title={
                llmDisabledByWeight
                  ? '当前 E. LLM 权重为 0%，已自动屏蔽调用以节省 Token；如需运行请先调高 E 权重'
                  : '调用 LLM 研读最新新闻并生成 E 目标价'
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border disabled:opacity-50 ${
                llmDisabledByWeight
                  ? 'border-slate-200 bg-subtle text-muted cursor-not-allowed'
                  : 'border-kelly/40 bg-amber-50 text-kelly hover:bg-amber-100'
              }`}
            >
              <Bot className={`w-3.5 h-3.5 ${llmRunning ? 'animate-pulse' : ''}`} />
              {llmDisabledByWeight
                ? 'E. LLM 权重为 0（不耗 Token）'
                : llmRunning
                ? '正在调用 LLM 研读新闻...'
                : '运行 E. LLM 新闻预测'}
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

        {/* 6-source weight sliders (4.0 OLS + 4.1..4.5) */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2 border-t border-slate-100 text-xs">
          {(Object.keys(SOURCE_LABELS) as (keyof SourceWeights)[]).map((k) => {
            const pct = Math.round((sourceWeights[k] ?? 0) * 100)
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
                <div className="flex items-center justify-between gap-1 mt-0.5">
                  <span className="text-[11px] text-muted truncate">{SOURCE_LABELS[k].full}</span>
                  {(() => {
                    const isCausalAligned =
                      k === 'fcf_valuation' ? !useLive42Snapshot : SOURCE_LABELS[k].backtestable
                    const badgeText =
                      k === 'fcf_valuation'
                        ? useLive42Snapshot
                          ? '今日快照覆盖'
                          : '全链路可回测'
                        : SOURCE_LABELS[k].tag
                    return (
                      <span
                        className={`shrink-0 text-[10px] px-1 py-0.5 rounded ${
                          isCausalAligned
                            ? 'bg-emerald-50 text-up border border-emerald-200'
                            : 'bg-amber-50 text-kelly border border-amber-200'
                        }`}
                      >
                        {badgeText}
                      </span>
                    )
                  })()}
                </div>
              </div>
            )
          })}
        </div>

        {/* Secondary controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-3 sm:gap-4 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 max-w-full">
              <Sliders className="w-3.5 h-3.5 text-muted shrink-0" />
              <span className="text-muted shrink-0">融合方式：</span>
              <select
                value={aggregationMode}
                onChange={(e) => setAggregationMode(e.target.value as any)}
                className="max-w-full min-w-0 rounded border border-slate-300 bg-surface px-2 py-1"
              >
                <option value="weighted_avg">加权平均 (默认，缺失自动跳过)</option>
                <option value="black_litterman">Black-Litterman 贝叶斯融合 (PyPortfolioOpt)</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 max-w-full">
              <span className="text-muted shrink-0">B. 先验基准：</span>
              <select
                value={priorMode}
                onChange={(e) => setPriorMode(e.target.value as any)}
                className="max-w-full min-w-0 rounded border border-slate-300 bg-surface px-2 py-1"
              >
                <option value="risk_parity">跨资产逆波动均衡 (推荐)</option>
                <option value="market_cap">市值 / AUM 权重 (CAPM)</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 max-w-full">
              <span className="text-muted shrink-0">C. 估值口径：</span>
              <select
                value={valuationMetric}
                onChange={(e) => setValuationMetric(e.target.value as ValuationMetric)}
                className="max-w-full min-w-0 rounded border border-slate-300 bg-surface px-2 py-1 font-medium text-ink"
                title="个股与股票型 ETF 均支持双口径：P/FCF 对 ETF 自动穿透前十大重仓 SEC 滚动 TTM 现金转化率，净抵消指数内买卡循环 CapEx；P/E 用折旧平滑单家公司买卡冲击；50/50 融合兼顾两视角。"
              >
                <option value="blend">P/FCF + P/E 均权融合 (50/50 · 推荐)</option>
                <option value="fcf">P/FCF 自由现金流 (含ETF穿透)</option>
                <option value="pe">P/E 市盈率 (个股平滑CapEx · ETF指数PE)</option>
              </select>
            </div>
            <label
              className={`inline-flex items-center gap-1.5 cursor-pointer select-none ${
                valuationMetric === 'pe' ? 'opacity-50' : ''
              }`}
              title={
                valuationMetric === 'pe'
                  ? 'GAAP 净利润/EPS 本身已计提股权激励费用，无需在 FCF 中二次扣除'
                  : '从经营现金流 FCF 中扣除股权激励 (SBC)'
              }
            >
              <input
                type="checkbox"
                checked={deductSbc}
                onChange={(e) => setDeductSbc(e.target.checked)}
                className="rounded border-slate-300 text-brand"
              />
              <span>C. FCF 扣股权激励 (SBC)</span>
            </label>
            <label
              className="inline-flex items-center gap-1.5 cursor-pointer select-none"
              title="默认关闭：第 3/4 页与第 5 页回测共用同一套历史分位 PE + SEC 公告日 FCF/EPS + FRED 久期因果引擎，保证 A/B/C 权重 100% 同源对齐；开启后用 yfinance 今日截面快照覆盖 C 列。"
            >
              <input
                type="checkbox"
                checked={useLive42Snapshot}
                onChange={(e) => setUseLive42Snapshot(e.target.checked)}
                className="rounded border-slate-300 text-kelly"
              />
              <span className={useLive42Snapshot ? 'text-kelly font-medium' : 'text-ink'}>
                C. 用 yfinance 今日快照覆盖
              </span>
            </label>
          </div>

          <div className="flex items-center gap-3 text-[11px] text-muted num">
            <span>配置权重和: {Math.round(totalConfiguredWeight * 100)}%</span>
            {erData?.llm_status && (
              <span
                className={`px-2 py-0.5 rounded border ${
                  llmDisabledByWeight
                    ? 'border-slate-200 bg-subtle text-muted'
                    : erData.llm_status.available
                    ? 'border-emerald-200 bg-emerald-50 text-up'
                    : 'border-slate-200 bg-subtle text-muted'
                }`}
              >
                LLM:{' '}
                {llmDisabledByWeight
                  ? '权重 0% · 已停用 (0 Token)'
                  : erData.llm_status.available
                  ? erData.llm_status.model
                  : '未配置'}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Main 5-Source Expected Returns Table */}
      <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-3.5 sm:px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-ink">各资产六源（A–F）年度 μ 明细与主观价格录入</h3>
            <p className="text-xs text-muted mt-0.5">
              点击任意标的左侧箭头可展开 <strong>C. 盈利变化 × 历史分位情绪倍数拆解表</strong>、A. 5Y OLS 拟合、D. 华尔街投行评级与 E. LLM 新闻摘要；在 F 列填目标价后点「重算综合 μ」生效。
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
                <th className="text-right font-medium px-2 py-2">A. 5Y OLS</th>
                <th className="text-right font-medium px-2 py-2">B. 公式反推</th>
                <th className="text-right font-medium px-2 py-2">
                  <div>C. 基本面估值</div>
                  <div className="text-[10px] font-normal text-slate-400">总回报 (股价+分红)</div>
                </th>
                <th className="text-right font-medium px-2 py-2">D. 机构目标价</th>
                <th className="text-right font-medium px-2 py-2">E. LLM新闻</th>
                <th className="text-right font-medium px-2 py-2">F. 主观目标价 ($)</th>
                <th className="text-left font-medium px-3 py-2">实际归一化权重</th>
                <th className="text-right font-medium px-3 py-2 text-brand">综合预期 μ</th>
                <th className="text-right font-medium px-3 py-2">隐含目标价</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && !erData ? (
                <tr>
                  <td colSpan={12} className="px-4 py-10 text-center text-muted">
                    正在计算 A–F 六源预期收益率...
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
                        <td className="px-2 py-2 text-right num">
                          {row.mu_40_ols !== null && row.mu_40_ols !== undefined ? (
                            <span className={row.mu_40_ols >= 0 ? 'text-up' : 'text-down'}>
                              {fmtPct(row.mu_40_ols, 2, true)}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right num">{fmtPct(row.mu_41_reverse, 2, true)}</td>
                        <td className="px-2 py-2 text-right num">
                          {row.mu_42_fcf !== null ? (() => {
                            const fcfDet = row.details.fcf_valuation
                            const curP = fcfDet?.current_price
                            const expP = fcfDet?.expected_price
                            const hasSplit =
                              fcfDet?.available &&
                              typeof curP === 'number' &&
                              curP > 0 &&
                              typeof expP === 'number'
                            const priceRet = hasSplit ? (expP - curP) / curP : null
                            const divY = hasSplit
                              ? Number(fcfDet?.dividend_yield ?? row.dividend_yield ?? 0)
                              : null
                            return (
                              <div>
                                <div className={row.mu_42_fcf >= 0 ? 'text-up font-medium' : 'text-down font-medium'}>
                                  {fmtPct(row.mu_42_fcf, 2, true)}
                                </div>
                                {priceRet !== null && divY !== null && (
                                  <div className="text-[10px] leading-tight text-muted whitespace-nowrap mt-0.5">
                                    <span className={priceRet >= 0 ? 'text-slate-600' : 'text-down/80'}>
                                      价{fmtPct(priceRet, 1, true)}
                                    </span>
                                    <span className="mx-0.5 text-slate-300">·</span>
                                    <span className={divY > 0.0005 ? 'text-up/90' : 'text-slate-400'}>
                                      息{fmtPct(divY, 1, true)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            )
                          })() : (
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
                      {isOpen && (
                        <AssetDetailDrawer
                          row={row}
                          deductSbc={deductSbc}
                          valuationMetric={valuationMetric}
                        />
                      )}
                    </React.Fragment>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
        </div>
      )}
    </div>
  )
}

const AssetDetailDrawer: React.FC<{
  row: ExpectedReturnRow
  deductSbc: boolean
  valuationMetric: ValuationMetric
}> = ({ row, deductSbc, valuationMetric }) => {
  const ols = row.details.ols_trend
  const fcf = row.details.fcf_valuation
  const analyst = row.details.analyst_consensus
  const llm = row.details.llm_news
  const isBond = !!fcf?.method?.startsWith('bond_yield_duration')
  const isBlendSub = !!(fcf?.available && fcf?.fcf_sub && fcf?.pe_sub)
  const altMetric = fcf?.alt_metric
  const hasFullBreakdown =
    fcf?.available &&
    !isBond &&
    !isBlendSub &&
    fcf.current_earning !== undefined &&
    fcf.bear_earning !== undefined &&
    fcf.hist_p25 !== undefined

  // Explicit price-gain vs cash-dividend decomposition across Bear / Base / Bull / Weighted-Expected
  const curPrice = typeof fcf?.current_price === 'number' && fcf.current_price > 0 ? fcf.current_price : row.price ?? 0
  const divYield = fcf?.available ? Number(fcf.dividend_yield ?? row.dividend_yield ?? 0) : 0
  const divPerShare = curPrice > 0 ? curPrice * divYield : 0
  const bearPrice = typeof fcf?.bear_price === 'number' ? fcf.bear_price : curPrice
  const basePrice = typeof fcf?.base_price === 'number' ? fcf.base_price : curPrice
  const bullPrice = typeof fcf?.bull_price === 'number' ? fcf.bull_price : curPrice
  const expPrice = typeof fcf?.expected_price === 'number' ? fcf.expected_price : curPrice

  const bearPriceRet = curPrice > 0 ? (bearPrice - curPrice) / curPrice : 0
  const basePriceRet = curPrice > 0 ? (basePrice - curPrice) / curPrice : 0
  const bullPriceRet = curPrice > 0 ? (bullPrice - curPrice) / curPrice : 0
  const expPriceRet = curPrice > 0 ? (expPrice - curPrice) / curPrice : 0

  const bearTotalRet = bearPriceRet + divYield
  const baseTotalRet = basePriceRet + divYield
  const bullTotalRet = bullPriceRet + divYield
  const expTotalUnclipped = expPriceRet + divYield
  const expTotalMu = typeof fcf?.mu === 'number' ? fcf.mu : expTotalUnclipped
  const isMuClipped = Math.abs(expTotalUnclipped - expTotalMu) > 0.0015

  const expEarning = hasFullBreakdown
    ? 0.25 * Number(fcf.bear_earning) + 0.5 * Number(fcf.base_earning) + 0.25 * Number(fcf.bull_earning)
    : null
  const expEarnGrowth =
    hasFullBreakdown && Number(fcf.current_earning) > 0 && expEarning !== null
      ? expEarning / Number(fcf.current_earning) - 1
      : null
  const expMultiple = hasFullBreakdown
    ? 0.25 * Number(fcf.bear_multiple) + 0.5 * Number(fcf.base_multiple) + 0.25 * Number(fcf.bull_multiple)
    : null
  const expMultipleChg =
    hasFullBreakdown && Number(fcf.current_p_fcf) > 0 && expMultiple !== null
      ? expMultiple / Number(fcf.current_p_fcf) - 1
      : null

  return (
    <tr className="bg-canvas/80">
      <td colSpan={12} className="px-5 py-4 border-b border-slate-200 space-y-3">
        {/* Interactive Historical Price / Earnings / EPS Growth / Valuation Multiple Charts */}
        <TickerHistoryCharts
          ticker={row.ticker}
          deductSbc={deductSbc}
          valuationMetric={valuationMetric}
          modelBaseGrowth={!isBond ? fcf?.base_growth ?? null : null}
        />

        {/* C. Full-Width Decomposed Valuation Card: Earnings x Multiple + Price vs Dividend Split */}
        <div className="bg-surface border border-slate-200 rounded-md p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-ink">
                {isBond
                  ? 'C. 债券基本面三情景拆解（净价利率波动 + 票息分红）'
                  : 'C. 基本面三情景拆解（盈利 × 倍数 → 股价回报 + 现金分红）'}
              </span>
              {fcf?.method_label && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-brand border border-blue-200">
                  {fcf.method_label}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {typeof fcf?.lookthrough_cr === 'number' && (
                <span
                  className={`text-[11px] num px-2 py-0.5 rounded border ${
                    fcf.lookthrough_cr < 0.7
                      ? 'bg-rose-50/80 border-rose-200 text-down'
                      : 'bg-emerald-50/80 border-emerald-200 text-up'
                  }`}
                  title={`穿透 ${fcf.lookthrough_base_etf ?? row.ticker} 前 ${fcf.lookthrough_holdings_count ?? 10} 大重仓（覆盖权重 ${fmtPct(fcf.lookthrough_coverage ?? 0, 1)}）的 SEC 10-K/10-Q 合并现金流与净利润之比`}
                >
                  穿透 {fcf.lookthrough_base_etf ?? row.ticker} Top{fcf.lookthrough_holdings_count ?? 10} (覆盖{' '}
                  {fmtPct(fcf.lookthrough_coverage ?? 0, 0)}) · 现金转化率 FCF/NI{' '}
                  <strong>{fmtPct(fcf.lookthrough_cr, 1)}</strong>
                </span>
              )}
              {altMetric && (
                <span className="text-[11px] num px-2 py-0.5 rounded bg-amber-50/80 border border-amber-200/80 text-ink">
                  对照 {altMetric.multiple_label}：<strong>{fmtNum(altMetric.current_multiple, 1)}x</strong>
                  {altMetric.current_percentile !== undefined && (
                    <span className="text-muted"> (P{Math.round(altMetric.current_percentile * 100)})</span>
                  )}
                  {' · '}预期 μ{' '}
                  <strong className={altMetric.mu >= 0 ? 'text-up' : 'text-down'}>
                    {fmtPct(altMetric.mu, 1, true)}
                  </strong>
                </span>
              )}
              {hasFullBreakdown && (
                <span className="text-[11px] num text-muted">
                  倍数基准：{fcf.multiple_source} · 历史 P25 <strong className="text-ink">{fmtNum(fcf.hist_p25, 1)}x</strong> / 中位 P50{' '}
                  <strong className="text-ink">{fmtNum(fcf.hist_p50, 1)}x</strong> / P75{' '}
                  <strong className="text-ink">{fmtNum(fcf.hist_p75, 1)}x</strong> · 当前处{' '}
                  <strong className="text-brand">P{Math.round((fcf.current_percentile ?? 0.5) * 100)} 分位</strong>
                </span>
              )}
            </div>
          </div>

          {fcf?.available ? (
            hasFullBreakdown ? (
              <>
                <div className="overflow-x-auto border border-slate-200/80 rounded-md">
                  <table className="w-full text-xs">
                    <thead className="bg-subtle text-muted border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-3 py-1.5">拆解维度</th>
                        <th className="text-right font-medium px-3 py-1.5">当前值</th>
                        <th className="text-right font-medium px-3 py-1.5 text-down">悲观 (25%)</th>
                        <th className="text-right font-medium px-3 py-1.5 text-brand">中性 (50%)</th>
                        <th className="text-right font-medium px-3 py-1.5 text-up">乐观 (25%)</th>
                        <th className="text-right font-medium px-3 py-1.5 text-ink bg-blue-50/50">期望合成 (加权)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 num">
                      <tr>
                        <td className="px-3 py-2 font-sans">
                          <div className="font-medium text-ink">
                            ① 盈利变化（{fcf.earning_label || 'EPS / FCF'}）
                          </div>
                          {fcf.growth_source && (
                            <div className="text-[10px] text-muted mt-0.5 leading-snug">
                              来源：{fcf.growth_source}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-ink">{fmtPrice(fcf.current_earning)}</td>
                        <td className="px-3 py-2 text-right">
                          <span className="font-medium text-ink">{fmtPrice(fcf.bear_earning)}</span>{' '}
                          <span className={fcf.bear_growth >= 0 ? 'text-up' : 'text-down'}>
                            ({fmtPct(fcf.bear_growth, 1, true)})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className="font-medium text-ink">{fmtPrice(fcf.base_earning)}</span>{' '}
                          <span className={fcf.base_growth >= 0 ? 'text-up' : 'text-down'}>
                            ({fmtPct(fcf.base_growth, 1, true)})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className="font-medium text-ink">{fmtPrice(fcf.bull_earning)}</span>{' '}
                          <span className={fcf.bull_growth >= 0 ? 'text-up' : 'text-down'}>
                            ({fmtPct(fcf.bull_growth, 1, true)})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right bg-blue-50/25">
                          <span className="font-medium text-ink">{fmtPrice(expEarning)}</span>{' '}
                          {expEarnGrowth !== null && (
                            <span className={expEarnGrowth >= 0 ? 'text-up' : 'text-down'}>
                              ({fmtPct(expEarnGrowth, 1, true)})
                            </span>
                          )}
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2 font-sans">
                          <div className="font-medium text-ink">
                            ② 情绪估值倍数（{fcf.multiple_label || 'P/E'} · 历史分位驱动）
                          </div>
                          <div className="text-[10px] text-muted mt-0.5 leading-snug">
                            来源：{fcf.multiple_source}，对数四分位半宽 ±{fmtPct(fcf.hist_iqr_pct, 1)}（高分位加重悲观、收敛乐观）
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right text-ink">
                          {fmtNum(fcf.current_p_fcf, 1)}x{' '}
                          <span className="text-[10px] text-muted">
                            (P{Math.round((fcf.current_percentile ?? 0.5) * 100)})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className="font-medium text-down">{fmtNum(fcf.bear_multiple, 1)}x</span>{' '}
                          <span className="text-[11px] text-muted">
                            ({fmtPct(fcf.bear_multiple_chg, 1, true)})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className="font-medium text-brand">{fmtNum(fcf.base_multiple, 1)}x</span>{' '}
                          <span className="text-[11px] text-muted">
                            ({fmtPct(fcf.base_multiple_chg, 1, true)})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <span className="font-medium text-up">{fmtNum(fcf.bull_multiple, 1)}x</span>{' '}
                          <span className="text-[11px] text-muted">
                            ({fmtPct(fcf.bull_multiple_chg, 1, true)})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right bg-blue-50/25">
                          <span className="font-medium text-ink">{fmtNum(expMultiple, 1)}x</span>{' '}
                          {expMultipleChg !== null && (
                            <span className="text-[11px] text-muted">
                              ({fmtPct(expMultipleChg, 1, true)})
                            </span>
                          )}
                        </td>
                      </tr>
                      <tr className="border-t-2 border-slate-200 bg-slate-50/60">
                        <td className="px-3 py-2 font-sans">
                          <div className="font-medium text-ink">
                            {(fcf.leverage_mult ?? 1) > 1
                              ? `③ 股价部分：${fcf.leverage_mult}x 杠杆目标价与涨跌（不含分红）`
                              : fcf.is_option_income
                              ? '③ 股价部分：除息目标价与资本利得（封顶上行 − 高派息除权）'
                              : '③ 股价部分：目标股价与资本利得（① × ②，不含分红）'}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right text-ink">{fmtPrice(curPrice)}</td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-medium text-ink">{fmtPrice(bearPrice)}</div>
                          <div className={`text-[11px] ${bearPriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(bearPriceRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-medium text-ink">{fmtPrice(basePrice)}</div>
                          <div className={`text-[11px] ${basePriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(basePriceRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-medium text-ink">{fmtPrice(bullPrice)}</div>
                          <div className={`text-[11px] ${bullPriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(bullPriceRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right bg-blue-50/35">
                          <div className="font-semibold text-ink">{fmtPrice(expPrice)}</div>
                          <div className={`text-[11px] font-semibold ${expPriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(expPriceRet, 2, true)}
                          </div>
                        </td>
                      </tr>
                      <tr className="bg-emerald-50/25">
                        <td className="px-3 py-2 font-sans">
                          <div className="font-medium text-ink">④ 分红部分：TTM 现金分红 / 股息收益</div>
                          <div className="text-[10px] text-muted mt-0.5 leading-snug">
                            按过去 12 个月实际现金派息率计算，独立于股价涨跌
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right text-muted">
                          <div>{fmtPrice(divPerShare)}/股</div>
                          <div className="text-[10px]">{fmtPct(divYield, 2)}</div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="text-up">+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px] text-up">{fmtPct(divYield, 2, true)}</div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="text-up">+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px] text-up">{fmtPct(divYield, 2, true)}</div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="text-up">+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px] text-up">{fmtPct(divYield, 2, true)}</div>
                        </td>
                        <td className="px-3 py-2 text-right bg-emerald-50/50">
                          <div className="font-semibold text-up">+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px] font-semibold text-up">{fmtPct(divYield, 2, true)}</div>
                        </td>
                      </tr>
                      <tr className="bg-canvas font-semibold border-t border-slate-200">
                        <td className="px-3 py-2.5 font-sans text-ink">
                          ⑤ 合计预期总回报（③ 股价涨跌 + ④ 现金分红）
                        </td>
                        <td className="px-3 py-2.5 text-right text-muted font-normal text-[11px]">含息总值 / 回报</td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="text-ink">{fmtPrice(bearPrice + divPerShare)}</div>
                          <div className={bearTotalRet >= 0 ? 'text-up' : 'text-down'}>
                            {fmtPct(bearTotalRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="text-ink">{fmtPrice(basePrice + divPerShare)}</div>
                          <div className={baseTotalRet >= 0 ? 'text-up' : 'text-down'}>
                            {fmtPct(baseTotalRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="text-ink">{fmtPrice(bullPrice + divPerShare)}</div>
                          <div className={bullTotalRet >= 0 ? 'text-up' : 'text-down'}>
                            {fmtPct(bullTotalRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right bg-blue-50/70">
                          <div className="text-ink">{fmtPrice(expPrice + divPerShare)}</div>
                          <div className={`text-sm font-bold ${expTotalMu >= 0 ? 'text-brand' : 'text-down'}`}>
                            {fmtPct(expTotalMu, 2, true)}
                            {isMuClipped && (
                              <span className="ml-1 text-[10px] font-normal text-kelly">(风控截断)</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                  {(fcf.leverage_mult ?? 1) > 1 && fcf.underlying_expected_tr !== null && fcf.underlying_expected_tr !== undefined ? (
                    <span>
                      杠杆算术合成：{fcf.leverage_mult}× 标的预期总回报{' '}
                      <strong className="num text-ink">{fmtPct(fcf.underlying_expected_tr, 2, true)}</strong> − 融资与费率{' '}
                      <strong className="num text-down">{fmtPct(fcf.leverage_fin_cost, 2)}</strong> ={' '}
                      <strong className="num text-brand">{fmtPct(expTotalMu, 2, true)}</strong>（波动率损耗由第 4 页协方差统一扣除，不重复扣）
                    </span>
                  ) : (
                    <span>
                      口径校验：股价期望涨跌 <strong className="num text-ink">{fmtPct(expPriceRet, 2, true)}</strong> + 现金分红{' '}
                      <strong className="num text-up">{fmtPct(divYield, 2, true)}</strong> ={' '}
                      <strong className="num text-brand">C 预期 μ {fmtPct(expTotalMu, 2, true)}</strong>
                    </span>
                  )}
                  <span className="text-[10px]">
                    历史对数分位半宽 ±{fmtPct(fcf.hist_iqr_pct, 1)}（高分位自动放大悲观跌幅、收敛乐观扩张）
                  </span>
                </div>
              </>
            ) : (
              <>
                <div className="overflow-x-auto border border-slate-200/80 rounded-md">
                  <table className="w-full text-xs">
                    <thead className="bg-subtle text-muted border-b border-slate-200">
                      <tr>
                        <th className="text-left font-medium px-3 py-1.5">拆解维度</th>
                        <th className="text-right font-medium px-3 py-1.5">当前值</th>
                        <th className="text-right font-medium px-3 py-1.5 text-down">
                          {isBond ? `利率+${fcf.rate_shift_bps ?? 50}bps 悲观 (25%)` : '悲观 (25%)'}
                        </th>
                        <th className="text-right font-medium px-3 py-1.5 text-brand">
                          {isBond ? '利率持平 中性 (50%)' : '中性 (50%)'}
                        </th>
                        <th className="text-right font-medium px-3 py-1.5 text-up">
                          {isBond ? `利率-${fcf.rate_shift_bps ?? 50}bps 乐观 (25%)` : '乐观 (25%)'}
                        </th>
                        <th className="text-right font-medium px-3 py-1.5 text-ink bg-blue-50/50">期望合成 (加权)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 num">
                      {isBlendSub && (
                        <>
                          <tr>
                            <td className="px-3 py-2 font-sans">
                              <div className="font-medium text-ink">
                                ① {fcf.fcf_sub.multiple_label || 'P/FCF'} 子模型 (50% 权重)
                              </div>
                              <div className="text-[10px] text-muted mt-0.5">
                                {fcf.fcf_sub.earning_label} {fmtPrice(fcf.fcf_sub.current_earning)} ·{' '}
                                {fcf.fcf_sub.multiple_label || 'P/FCF'} {fmtNum(fcf.fcf_sub.current_p_fcf, 1)}x
                                {fcf.fcf_sub.current_percentile !== undefined &&
                                  ` (P${Math.round(fcf.fcf_sub.current_percentile * 100)})`}
                                {typeof fcf.fcf_sub.lookthrough_cr === 'number' &&
                                  ` · 现金转化率 ${fmtPct(fcf.fcf_sub.lookthrough_cr, 1)}`}{' '}
                                · 独立 μ {fmtPct(fcf.fcf_sub.mu, 2, true)}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right text-ink">
                              {fmtNum(fcf.fcf_sub.current_p_fcf, 1)}x
                            </td>
                            <td className="px-3 py-2 text-right text-down">{fmtPrice(fcf.fcf_sub.bear_price)}</td>
                            <td className="px-3 py-2 text-right text-brand">{fmtPrice(fcf.fcf_sub.base_price)}</td>
                            <td className="px-3 py-2 text-right text-up">{fmtPrice(fcf.fcf_sub.bull_price)}</td>
                            <td className="px-3 py-2 text-right bg-blue-50/25">
                              <div className="font-medium text-ink">{fmtPrice(fcf.fcf_sub.expected_price)}</div>
                              <div className="text-[10px] text-muted">μ {fmtPct(fcf.fcf_sub.mu, 1, true)}</div>
                            </td>
                          </tr>
                          <tr>
                            <td className="px-3 py-2 font-sans">
                              <div className="font-medium text-ink">
                                ② {fcf.pe_sub.multiple_label || 'P/E'} 子模型 (50% 权重)
                              </div>
                              <div className="text-[10px] text-muted mt-0.5">
                                {fcf.pe_sub.earning_label} {fmtPrice(fcf.pe_sub.current_earning)} ·{' '}
                                {fcf.pe_sub.multiple_label || 'P/E'} {fmtNum(fcf.pe_sub.current_p_fcf, 1)}x
                                {fcf.pe_sub.current_percentile !== undefined &&
                                  ` (P${Math.round(fcf.pe_sub.current_percentile * 100)})`}{' '}
                                · 独立 μ {fmtPct(fcf.pe_sub.mu, 2, true)}
                              </div>
                            </td>
                            <td className="px-3 py-2 text-right text-ink">
                              {fmtNum(fcf.pe_sub.current_p_fcf, 1)}x
                            </td>
                            <td className="px-3 py-2 text-right text-down">{fmtPrice(fcf.pe_sub.bear_price)}</td>
                            <td className="px-3 py-2 text-right text-brand">{fmtPrice(fcf.pe_sub.base_price)}</td>
                            <td className="px-3 py-2 text-right text-up">{fmtPrice(fcf.pe_sub.bull_price)}</td>
                            <td className="px-3 py-2 text-right bg-blue-50/25">
                              <div className="font-medium text-ink">{fmtPrice(fcf.pe_sub.expected_price)}</div>
                              <div className="text-[10px] text-muted">μ {fmtPct(fcf.pe_sub.mu, 1, true)}</div>
                            </td>
                          </tr>
                        </>
                      )}
                      {!isBond && !isBlendSub && (
                        <tr>
                          <td className="px-3 py-2 font-sans font-medium text-ink">① 目标估值倍数</td>
                          <td className="px-3 py-2 text-right text-ink">{fmtNum(fcf.current_p_fcf, 1)}x</td>
                          <td className="px-3 py-2 text-right text-down">{fmtNum(fcf.bear_multiple, 1)}x</td>
                          <td className="px-3 py-2 text-right text-brand">{fmtNum(fcf.base_multiple, 1)}x</td>
                          <td className="px-3 py-2 text-right text-up">{fmtNum(fcf.bull_multiple, 1)}x</td>
                          <td className="px-3 py-2 text-right bg-blue-50/25 text-muted">—</td>
                        </tr>
                      )}
                      <tr className="bg-slate-50/60 border-t-2 border-slate-200">
                        <td className="px-3 py-2 font-sans font-medium text-ink">
                          {isBond
                            ? '① 净价部分：债券目标价与资本利得（不含票息）'
                            : isBlendSub
                            ? '③ 股价部分：50/50 融合目标股价与资本利得（不含分红）'
                            : '② 股价部分：目标股价与资本利得（不含分红）'}
                        </td>
                        <td className="px-3 py-2 text-right text-ink">{fmtPrice(curPrice)}</td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-medium text-ink">{fmtPrice(bearPrice)}</div>
                          <div className={`text-[11px] ${bearPriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(bearPriceRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-medium text-ink">{fmtPrice(basePrice)}</div>
                          <div className={`text-[11px] ${basePriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(basePriceRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="font-medium text-ink">{fmtPrice(bullPrice)}</div>
                          <div className={`text-[11px] ${bullPriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(bullPriceRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right bg-blue-50/35">
                          <div className="font-semibold text-ink">{fmtPrice(expPrice)}</div>
                          <div className={`text-[11px] font-semibold ${expPriceRet >= 0 ? 'text-up' : 'text-down'}`}>
                            {fmtPct(expPriceRet, 2, true)}
                          </div>
                        </td>
                      </tr>
                      <tr className="bg-emerald-50/25">
                        <td className="px-3 py-2 font-sans font-medium text-ink">
                          {isBond
                            ? '② 票息部分：年度现金票息收益（FRED / TTM）'
                            : isBlendSub
                            ? '④ 分红部分：TTM 现金分红 / 股息收益'
                            : '③ 分红部分：TTM 现金分红 / 股息收益'}
                        </td>
                        <td className="px-3 py-2 text-right text-muted">
                          <div>{fmtPrice(divPerShare)}/股</div>
                          <div className="text-[10px]">{fmtPct(divYield, 2)}</div>
                        </td>
                        <td className="px-3 py-2 text-right text-up">
                          <div>+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px]">{fmtPct(divYield, 2, true)}</div>
                        </td>
                        <td className="px-3 py-2 text-right text-up">
                          <div>+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px]">{fmtPct(divYield, 2, true)}</div>
                        </td>
                        <td className="px-3 py-2 text-right text-up">
                          <div>+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px]">{fmtPct(divYield, 2, true)}</div>
                        </td>
                        <td className="px-3 py-2 text-right bg-emerald-50/50 text-up font-semibold">
                          <div>+{fmtPrice(divPerShare)}</div>
                          <div className="text-[11px]">{fmtPct(divYield, 2, true)}</div>
                        </td>
                      </tr>
                      <tr className="bg-canvas font-semibold border-t border-slate-200">
                        <td className="px-3 py-2.5 font-sans text-ink">
                          {isBond
                            ? '③ 合计预期总回报（① 净价 + ② 票息）'
                            : isBlendSub
                            ? '⑤ 合计预期总回报（③ 融合股价 + ④ 分红）'
                            : '④ 合计预期总回报（② 股价 + ③ 分红）'}
                        </td>
                        <td className="px-3 py-2.5 text-right text-muted font-normal text-[11px]">含息总值 / 回报</td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="text-ink">{fmtPrice(bearPrice + divPerShare)}</div>
                          <div className={bearTotalRet >= 0 ? 'text-up' : 'text-down'}>
                            {fmtPct(bearTotalRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="text-ink">{fmtPrice(basePrice + divPerShare)}</div>
                          <div className={baseTotalRet >= 0 ? 'text-up' : 'text-down'}>
                            {fmtPct(baseTotalRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="text-ink">{fmtPrice(bullPrice + divPerShare)}</div>
                          <div className={bullTotalRet >= 0 ? 'text-up' : 'text-down'}>
                            {fmtPct(bullTotalRet, 2, true)}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right bg-blue-50/70">
                          <div className="text-ink">{fmtPrice(expPrice + divPerShare)}</div>
                          <div className={`text-sm font-bold ${expTotalMu >= 0 ? 'text-brand' : 'text-down'}`}>
                            {fmtPct(expTotalMu, 2, true)}
                          </div>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="text-[11px] text-slate-600">{fcf.note}</div>
              </>
            )
          ) : (
            <p className="text-muted py-2">{fcf?.reason || '不适用（自动不计入加权）'}</p>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          {/* A. 5-Year OLS Price Trend Extrapolation Card */}
          <div className="bg-surface border border-slate-200 rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-ink">A. 5年股价最小二乘 (OLS)</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-up border border-emerald-200">
                ln(P)=a+b·t
              </span>
            </div>
            {ols?.available ? (
              <>
                <div className="grid grid-cols-2 gap-2 pt-1 text-center">
                  <div className="rounded bg-subtle p-2">
                    <div className="text-[11px] text-muted">今日趋势线拟合价</div>
                    <div className="num font-semibold text-ink mt-0.5">{fmtPrice(ols.fit_today_price)}</div>
                    <div className="text-[10px] num text-muted">现价偏离 {fmtPct(ols.deviation_from_trend, 1, true)}</div>
                  </div>
                  <div className="rounded bg-blue-50/70 border border-blue-100 p-2">
                    <div className="text-[11px] text-muted">外推 1 年目标价</div>
                    <div className="num font-semibold text-brand mt-0.5">{fmtPrice(ols.target_price)}</div>
                    <div className="text-[10px] num text-muted">年化斜率 {fmtPct(ols.trend_slope_ann, 1, true)}</div>
                  </div>
                </div>
                <div className="space-y-1 text-[11px] text-muted pt-1">
                  <div className="flex justify-between">
                    <span>5Y OLS 拟合优度 R²</span>
                    <span className="num text-ink font-medium">{fmtNum(ols.fit_r2, 3)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>拟合样本跨度</span>
                    <span className="num text-ink">
                      {ols.span_years} 年 ({ols.n_days} 交易日)
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-muted py-4">{ols?.reason || '缺少足够历史股价序列'}</p>
            )}
          </div>

          {/* D. Institutional Consensus & Recent Firm Actions */}
          <div className="bg-surface border border-slate-200 rounded-md p-3 space-y-2">
            <div className="font-semibold text-ink">D. 华尔街各大机构预测目标价</div>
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

          {/* E. LLM News Valuation */}
          <div className="bg-surface border border-slate-200 rounded-md p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink">E. 大语言模型新闻预测</span>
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
