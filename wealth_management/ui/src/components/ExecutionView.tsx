import React, { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import {
  executeOrderBasket,
  fetchBrokerAccount,
  fetchExecutionAudit,
  fmtPct,
  fmtPrice,
  generateRebalancePlan,
  resetSimAccount,
} from '../api'
import type { AccountSnapshot, OptimizeResponse, RebalancePlanResponse } from '../types'

interface Props {
  optData: OptimizeResponse | null
  onEnsureOptimized: () => void
}

export const ExecutionView: React.FC<Props> = ({ optData, onEnsureOptimized }) => {
  const [broker, setBroker] = useState<'paper_sim' | 'ibkr' | 'alpaca'>('paper_sim')
  // IBKR params
  const [ibkrHost, setIbkrHost] = useState('127.0.0.1')
  const [ibkrPort, setIbkrPort] = useState(4002)
  const [ibkrClientId, setIbkrClientId] = useState(11)
  const [ibkrAccount, setIbkrAccount] = useState('')
  // Alpaca params
  const [alpacaKey, setAlpacaKey] = useState('')
  const [alpacaSecret, setAlpacaSecret] = useState('')
  const [alpacaPaper, setAlpacaPaper] = useState(true)

  // Execution rules
  const [orderType, setOrderType] = useState('LIMIT')
  const [slipBps, setSlipBps] = useState(15)
  const [minWeightDiffPct, setMinWeightDiffPct] = useState(2)
  const [minTradeUsd, setMinTradeUsd] = useState(200)
  const [cashBufferPct, setCashBufferPct] = useState(1)
  const [allowFractional, setAllowFractional] = useState(false)
  const [liquidateUnlisted, setLiquidateUnlisted] = useState(false)

  // Live safety interlock
  const [confirmLive, setConfirmLive] = useState(false)
  const [simResetCash, setSimResetCash] = useState(100000)

  // Data states
  const [account, setAccount] = useState<AccountSnapshot | null>(null)
  const [plan, setPlan] = useState<RebalancePlanResponse | null>(null)
  const [execResult, setExecResult] = useState<any | null>(null)
  const [auditLogs, setAuditLogs] = useState<any[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const isLiveTarget =
    (broker === 'ibkr' && (ibkrPort === 4001 || ibkrPort === 7496)) ||
    (broker === 'alpaca' && !alpacaPaper)

  const brokerPayload = () => ({
    broker,
    ibkr_host: ibkrHost,
    ibkr_port: ibkrPort,
    ibkr_client_id: ibkrClientId,
    ibkr_account: ibkrAccount || null,
    alpaca_api_key: alpacaKey || null,
    alpaca_api_secret: alpacaSecret || null,
    alpaca_paper: alpacaPaper,
    sim_initial_cash: simResetCash,
  })

  const refreshAudit = async () => {
    try {
      const res = await fetchExecutionAudit(15)
      setAuditLogs(res.records || [])
    } catch {
      // ignore
    }
  }

  const handleConnect = async () => {
    setBusy('connect')
    setErrMsg(null)
    setExecResult(null)
    try {
      const snap = await fetchBrokerAccount(brokerPayload())
      setAccount(snap)
      setPlan(null)
    } catch (e: any) {
      setErrMsg(e.message)
    } finally {
      setBusy(null)
    }
  }

  const handleGeneratePlan = async () => {
    if (!optData) {
      onEnsureOptimized()
      return
    }
    setBusy('plan')
    setErrMsg(null)
    setExecResult(null)
    try {
      const targetWeights: Record<string, number> = {}
      for (const a of optData.allocations) {
        targetWeights[a.ticker] = a.weight
      }
      const res = await generateRebalancePlan({
        ...brokerPayload(),
        target_weights: targetWeights,
        order_type: orderType,
        limit_slippage_bps: slipBps,
        min_weight_diff: minWeightDiffPct / 100,
        min_trade_usd: minTradeUsd,
        cash_buffer_pct: cashBufferPct / 100,
        allow_fractional: allowFractional,
        liquidate_unlisted: liquidateUnlisted,
      })
      setAccount(res.account)
      setPlan(res)
    } catch (e: any) {
      setErrMsg(e.message)
    } finally {
      setBusy(null)
    }
  }

  const handleExecute = async (dryRun: boolean) => {
    if (!plan || plan.orders.length === 0) return
    setBusy(dryRun ? 'dry_run' : 'execute')
    setErrMsg(null)
    try {
      const res = await executeOrderBasket({
        ...brokerPayload(),
        orders: plan.orders,
        dry_run: dryRun,
        confirm_live: confirmLive,
      })
      setExecResult(res)
      if (res.account_after) {
        setAccount(res.account_after)
      }
      await refreshAudit()
    } catch (e: any) {
      setErrMsg(e.message)
    } finally {
      setBusy(null)
    }
  }

  const handleResetSim = async () => {
    setBusy('reset')
    setErrMsg(null)
    try {
      const snap = await resetSimAccount(simResetCash)
      setAccount(snap)
      setPlan(null)
      setExecResult(null)
    } catch (e: any) {
      setErrMsg(e.message)
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (broker === 'paper_sim' && !account) {
      handleConnect()
    }
    refreshAudit()
  }, [])

  return (
    <div className="space-y-5">
      {/* Header + Broker Adapter Selector */}
      <section className="bg-surface border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              6. 一键实盘执行引擎（IBKR via ib_async / Alpaca REST / 本地模拟盘）
            </h2>
            <p className="text-xs text-muted mt-0.5">
              自动读取券商真实持仓，与「4. 组合求解」目标权重比对，生成「先卖后买」调仓篮子；支持 IBKR What-If 预演与双重实盘防误触保护。
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-subtle text-[11px] text-muted border border-slate-200">
            <Cloud className="w-3.5 h-3.5 text-brand" />
            <span>已支持 Docker + IB Gateway & Cloud Run 云托管</span>
          </div>
        </div>

        {/* Broker Selector Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          <button
            type="button"
            onClick={() => {
              setBroker('paper_sim')
              setConfirmLive(false)
              setErrMsg(null)
            }}
            className={`text-left p-3 rounded-md border transition ${
              broker === 'paper_sim'
                ? 'border-brand bg-blue-50/70'
                : 'border-slate-200 bg-canvas hover:border-slate-300'
            }`}
          >
            <div className="font-semibold text-ink">本地内置模拟盘 (Paper Sim)</div>
            <div className="text-[11px] text-muted mt-0.5">
              零外部依赖，实时市场价 + IBKR Pro 费率模型，开箱即可完整演练一键调仓。
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setBroker('ibkr')
              setConfirmLive(false)
              setErrMsg(null)
            }}
            className={`text-left p-3 rounded-md border transition ${
              broker === 'ibkr'
                ? 'border-brand bg-blue-50/70'
                : 'border-slate-200 bg-canvas hover:border-slate-300'
            }`}
          >
            <div className="font-semibold text-ink">Interactive Brokers (ib_async)</div>
            <div className="text-[11px] text-muted mt-0.5">
              直连 TWS 或云端无头 IB Gateway（4002/7497 Paper，4001/7496 Live），支持 What-If 预演。
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setBroker('alpaca')
              setConfirmLive(false)
              setErrMsg(null)
            }}
            className={`text-left p-3 rounded-md border transition ${
              broker === 'alpaca'
                ? 'border-brand bg-blue-50/70'
                : 'border-slate-200 bg-canvas hover:border-slate-300'
            }`}
          >
            <div className="font-semibold text-ink">Alpaca REST API (云端免网关)</div>
            <div className="text-[11px] text-muted mt-0.5">
              纯 HTTPS 接口，无需运维 Java Gateway，最适合 Google Cloud Run 无服务器一键调仓。
            </div>
          </button>
        </div>

        {/* Broker-Specific Connection Inputs */}
        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-end gap-3 text-xs">
          {broker === 'paper_sim' && (
            <>
              <div>
                <label className="block text-muted mb-1">重置模拟初始本金 ($)</label>
                <input
                  type="number"
                  step={10000}
                  value={simResetCash}
                  onChange={(e) => setSimResetCash(Number(e.target.value))}
                  className="w-36 num rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <button
                type="button"
                onClick={handleResetSim}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 bg-surface hover:bg-subtle text-ink"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                重置模拟账户
              </button>
            </>
          )}

          {broker === 'ibkr' && (
            <>
              <div className="w-full sm:w-auto">
                <label className="block text-muted mb-1">IB Host（Docker内网填 ib-gateway）</label>
                <input
                  type="text"
                  value={ibkrHost}
                  onChange={(e) => setIbkrHost(e.target.value)}
                  className="w-full sm:w-44 num rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div className="w-full sm:w-auto">
                <label className="block text-muted mb-1">端口 (4002 Paper / 4001 Live)</label>
                <select
                  value={ibkrPort}
                  onChange={(e) => {
                    setIbkrPort(Number(e.target.value))
                    setConfirmLive(false)
                  }}
                  className="w-full sm:w-auto max-w-full rounded border border-slate-300 bg-surface px-2.5 py-1.5 num"
                >
                  <option value={4002}>4002 (IB Gateway Paper)</option>
                  <option value={7497}>7497 (TWS Paper)</option>
                  <option value={4001}>4001 (IB Gateway LIVE 实盘)</option>
                  <option value={7496}>7496 (TWS LIVE 实盘)</option>
                </select>
              </div>
              <div>
                <label className="block text-muted mb-1">Client ID</label>
                <input
                  type="number"
                  value={ibkrClientId}
                  onChange={(e) => setIbkrClientId(Number(e.target.value))}
                  className="w-20 num rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="block text-muted mb-1">账户号 (留空自动)</label>
                <input
                  type="text"
                  value={ibkrAccount}
                  onChange={(e) => setIbkrAccount(e.target.value)}
                  placeholder="DU..."
                  className="w-28 num rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
            </>
          )}

          {broker === 'alpaca' && (
            <>
              <div className="w-full sm:w-auto">
                <label className="block text-muted mb-1">Alpaca API Key (留空读 .env)</label>
                <input
                  type="password"
                  value={alpacaKey}
                  onChange={(e) => setAlpacaKey(e.target.value)}
                  placeholder="PK..."
                  className="w-full sm:w-44 num rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div className="w-full sm:w-auto">
                <label className="block text-muted mb-1">Alpaca Secret</label>
                <input
                  type="password"
                  value={alpacaSecret}
                  onChange={(e) => setAlpacaSecret(e.target.value)}
                  placeholder="••••••••"
                  className="w-full sm:w-44 num rounded border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 pb-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={alpacaPaper}
                  onChange={(e) => {
                    setAlpacaPaper(e.target.checked)
                    setConfirmLive(false)
                  }}
                  className="rounded border-slate-300 text-brand"
                />
                <span>Paper 模拟盘（取消勾选为实盘）</span>
              </label>
            </>
          )}

          <button
            type="button"
            onClick={handleConnect}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium rounded-md bg-ink text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'connect' ? 'animate-spin' : ''}`} />
            连接并读取持仓
          </button>

          <button
            type="button"
            onClick={handleGeneratePlan}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium rounded-md bg-brand text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {optData ? '生成「先卖后买」调仓单' : '先运行求解器获取目标权重'}
          </button>
        </div>

        {/* Execution Parameters */}
        <div className="flex flex-wrap items-center gap-3 sm:gap-4 pt-2 border-t border-slate-100 text-xs">
          <div className="flex flex-wrap items-center gap-1.5 max-w-full">
            <span className="text-muted shrink-0">订单类型：</span>
            <select
              value={orderType}
              onChange={(e) => setOrderType(e.target.value)}
              className="max-w-full min-w-0 rounded border border-slate-300 bg-surface px-2 py-1"
            >
              <option value="LIMIT">LIMIT 限价单 (推荐，防扫盘)</option>
              <option value="MIDPRICE">MIDPRICE 中间价 (IBKR 省点差)</option>
              <option value="MOC">MOC 收盘集合竞价</option>
              <option value="MARKET">MARKET 市价单</option>
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted">限价保护 (bps)：</span>
            <input
              type="number"
              value={slipBps}
              onChange={(e) => setSlipBps(Number(e.target.value))}
              className="w-16 num rounded border border-slate-300 px-2 py-1"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted">忽略偏离 &lt; (%)：</span>
            <input
              type="number"
              value={minWeightDiffPct}
              onChange={(e) => setMinWeightDiffPct(Number(e.target.value))}
              className="w-14 num rounded border border-slate-300 px-2 py-1"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted">最小单笔 ($)：</span>
            <input
              type="number"
              value={minTradeUsd}
              onChange={(e) => setMinTradeUsd(Number(e.target.value))}
              className="w-20 num rounded border border-slate-300 px-2 py-1"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-muted">现金缓冲 (%)：</span>
            <input
              type="number"
              value={cashBufferPct}
              onChange={(e) => setCashBufferPct(Number(e.target.value))}
              className="w-14 num rounded border border-slate-300 px-2 py-1"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={allowFractional}
              onChange={(e) => setAllowFractional(e.target.checked)}
              className="rounded border-slate-300 text-brand"
            />
            <span>允许碎股</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={liquidateUnlisted}
              onChange={(e) => setLiquidateUnlisted(e.target.checked)}
              className="rounded border-slate-300 text-brand"
            />
            <span>清仓标的池外旧持仓</span>
          </label>
        </div>

        {errMsg && (
          <div className="px-3.5 py-2 rounded-md border border-rose-200 bg-rose-50 text-xs text-down">
            {errMsg}
          </div>
        )}
      </section>

      {/* Account Snapshot Strip */}
      {account && (
        <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">连接账户 / 模式</div>
            <div className="mt-1 flex items-center gap-2">
              <span className="text-sm font-semibold num text-ink">{account.account_id}</span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                  account.mode === 'LIVE'
                    ? 'bg-rose-100 text-down'
                    : 'bg-emerald-100 text-up'
                }`}
              >
                {account.mode}
              </span>
            </div>
          </div>
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">账户净值 (Net Liq)</div>
            <div className="mt-1 text-base font-semibold num text-ink">
              {fmtPrice(account.net_liquidation)}
            </div>
          </div>
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">可用现金 (Cash)</div>
            <div className="mt-1 text-base font-semibold num text-up">{fmtPrice(account.cash)}</div>
          </div>
          <div className="bg-surface border border-slate-200 rounded-lg px-4 py-3">
            <div className="text-xs text-muted">当前持仓标的数</div>
            <div className="mt-1 text-base font-semibold num text-ink">
              {account.positions.length} 只
            </div>
          </div>
        </section>
      )}

      {/* Rebalance Order Basket & One-Click Execution Panel */}
      {plan && (
        <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-ink">
                待执行调仓篮子（共 {plan.summary.order_count} 笔：先卖 {plan.summary.sell_count} 笔，后买 {plan.summary.buy_count} 笔）
              </h3>
              <p className="text-xs text-muted mt-0.5 num">
                卖出 {fmtPrice(plan.summary.total_sell_usd)} · 买入 {fmtPrice(plan.summary.total_buy_usd)} · 预估佣金{' '}
                {fmtPrice(plan.summary.est_total_commission)} · 调仓后预计现金 {fmtPrice(plan.summary.projected_cash_after)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isLiveTarget && (
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-rose-300 bg-rose-50 text-xs text-down cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={confirmLive}
                    onChange={(e) => setConfirmLive(e.target.checked)}
                    className="rounded border-rose-400 text-down"
                  />
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>我确认向实盘账户发送真实委托</span>
                </label>
              )}

              <button
                type="button"
                onClick={() => handleExecute(true)}
                disabled={busy !== null || plan.orders.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-surface hover:bg-subtle text-ink disabled:opacity-40"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-up" />
                {busy === 'dry_run' ? '预演中...' : 'DRY_RUN / What-If 预演'}
              </button>

              <button
                type="button"
                onClick={() => handleExecute(false)}
                disabled={busy !== null || plan.orders.length === 0 || (isLiveTarget && !confirmLive)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md text-white disabled:opacity-40 ${
                  isLiveTarget ? 'bg-down hover:bg-rose-800' : 'bg-brand hover:bg-blue-800'
                }`}
              >
                <Send className="w-3.5 h-3.5" />
                {busy === 'execute'
                  ? '发送中...'
                  : isLiveTarget
                  ? '一键发送至 LIVE 实盘'
                  : '一键执行模拟调仓'}
              </button>
            </div>
          </div>

          {plan.pre_trade_checks.warnings.length > 0 && (
            <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-kelly space-y-1">
              {plan.pre_trade_checks.warnings.map((w, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-subtle text-muted border-b border-slate-200">
                <tr>
                  <th className="text-left font-medium px-3 py-2">执行序</th>
                  <th className="text-left font-medium px-3 py-2">标的</th>
                  <th className="text-left font-medium px-3 py-2">方向</th>
                  <th className="text-right font-medium px-3 py-2">当前权重 → 目标</th>
                  <th className="text-right font-medium px-3 py-2">委托股数</th>
                  <th className="text-left font-medium px-3 py-2">类型</th>
                  <th className="text-right font-medium px-3 py-2">现价 / 保护限价</th>
                  <th className="text-right font-medium px-3 py-2">预估金额</th>
                  <th className="text-right font-medium px-3 py-2">预估佣金</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {plan.orders.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-6 text-center text-muted">
                      当前持仓已与目标权重对齐（全部偏离小于阈值），无需调仓。
                    </td>
                  </tr>
                ) : (
                  plan.orders.map((o, idx) => (
                    <tr key={`${o.ticker}-${o.side}`} className="hover:bg-slate-50">
                      <td className="px-3 py-2 num text-muted">#{idx + 1}</td>
                      <td className="px-3 py-2 font-semibold num text-ink">{o.ticker}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                            o.side === 'SELL' ? 'bg-rose-50 text-down' : 'bg-emerald-50 text-up'
                          }`}
                        >
                          {o.side}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right num">
                        {fmtPct(o.current_weight, 1)} → <span className="font-semibold text-brand">{fmtPct(o.target_weight, 1)}</span>
                      </td>
                      <td className="px-3 py-2 text-right num font-semibold">{o.qty}</td>
                      <td className="px-3 py-2 num text-muted">{o.order_type}</td>
                      <td className="px-3 py-2 text-right num">
                        {fmtPrice(o.ref_price)} / <span className="text-ink font-medium">{fmtPrice(o.limit_price)}</span>
                      </td>
                      <td className="px-3 py-2 text-right num">{fmtPrice(o.est_notional)}</td>
                      <td className="px-3 py-2 text-right num text-muted">{fmtPrice(o.est_commission)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Execution Receipt */}
      {execResult && (
        <section className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-4 text-xs space-y-2">
          <div className="flex items-center gap-2 font-semibold text-up">
            <CheckCircle2 className="w-4 h-4" />
            <span>
              执行完成 · 模式：{execResult.mode} · 共处理 {execResult.submitted_count} 笔订单
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 num text-[11px] text-emerald-950">
            {execResult.fills?.map((f: any, idx: number) => (
              <div key={idx} className="bg-white/80 rounded px-2.5 py-1.5 border border-emerald-200/70 flex justify-between">
                <span>
                  {f.side} <strong>{f.ticker}</strong> × {f.qty} @ {fmtPrice(f.price)}
                </span>
                <span className="text-up font-medium">{f.status}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Bottom Split: Current Broker Positions + Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-ink">当前账户持仓明细</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-subtle text-muted border-b border-slate-200">
                <tr>
                  <th className="text-left font-medium px-3 py-2">标的</th>
                  <th className="text-right font-medium px-3 py-2">股数</th>
                  <th className="text-right font-medium px-3 py-2">成本价</th>
                  <th className="text-right font-medium px-3 py-2">现价</th>
                  <th className="text-right font-medium px-3 py-2">市值</th>
                  <th className="text-right font-medium px-3 py-2">当前占比</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!account || account.positions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-muted">
                      当前账户为 100% 现金空仓状态，点击上方「生成调仓单」即可一键建仓。
                    </td>
                  </tr>
                ) : (
                  account.positions.map((p) => (
                    <tr key={p.ticker} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-semibold num text-ink">{p.ticker}</td>
                      <td className="px-3 py-2 text-right num">{p.qty}</td>
                      <td className="px-3 py-2 text-right num text-muted">{fmtPrice(p.avg_cost)}</td>
                      <td className="px-3 py-2 text-right num">{fmtPrice(p.market_price)}</td>
                      <td className="px-3 py-2 text-right num font-medium">{fmtPrice(p.market_value)}</td>
                      <td className="px-3 py-2 text-right num text-brand font-semibold">
                        {fmtPct(p.current_weight)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-surface border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-ink">不可篡改执行审计日志 (Audit Trail)</h3>
          </div>
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
            {auditLogs.length === 0 ? (
              <div className="px-4 py-6 text-center text-muted">暂无执行记录</div>
            ) : (
              auditLogs.map((rec, i) => (
                <div key={i} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <span className="num font-semibold text-ink">{rec.broker}</span>{' '}
                    <span className="px-1.5 py-0.5 rounded bg-subtle text-[10px] num">{rec.mode}</span>
                    <div className="text-[11px] text-muted mt-0.5">
                      提交 {rec.submitted_count} 笔订单
                      {rec.total_commission !== undefined ? ` · 佣金 ${fmtPrice(rec.total_commission)}` : ''}
                    </div>
                  </div>
                  <span className="num text-[11px] text-slate-400">{rec.timestamp}</span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
