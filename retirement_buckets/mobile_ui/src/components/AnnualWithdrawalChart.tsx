import React, { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { formatMoney, type CurrencyMode, type DisasterOption } from '../data/worldConfig'
import type { AnnualLedgerCompact } from './AnnualPayoutChart'

interface AnnualWithdrawalChartProps {
  ledger: AnnualLedgerCompact[]
  annualUsd: number
  currency: CurrencyMode
  disaster: DisasterOption
}

/**
 * Chart 2 on Step 5: Clean 27-Year Annual Withdrawal Chart in Real Purchasing Power (NPV, 2000–2026)
 * - Every bar is discounted by cumulative Rent/PCE inflation back to TODAY's purchasing power (`r.rm * annualUsd`)
 * - Full-pay years sit solidly at 100% baseline (proving zero inflation erosion); bear-market years show clean amber/rose dips
 * - Touch/slide across any year 2000–2026 to inspect exact NPV annual & monthly payout (with nominal inflation reference)
 */
export const AnnualWithdrawalChart: React.FC<AnnualWithdrawalChartProps> = ({
  ledger,
  annualUsd,
  currency,
  disaster,
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null)
  const [showTable, setShowTable] = useState<boolean>(false)

  const isFullPay = disaster.cut >= 0.99
  const isZeroCut = disaster.cut <= 0.01

  const stats = useMemo(() => {
    if (!ledger.length) return null
    // Real NPV purchasing power in today's dollars/RMB (deflated by cumulative Max(Rent, PCE))
    const realValues = ledger.map((r) => r.rm * annualUsd)
    const totalRealUsd = realValues.reduce((acc, v) => acc + v, 0)
    const maxV = Math.max(...realValues, annualUsd) * 1.15
    return { realValues, totalRealUsd, maxV }
  }, [ledger, annualUsd])

  if (!stats || !ledger.length) return null

  const n = ledger.length
  const focusIdx = selectedIdx !== null && selectedIdx < n ? selectedIdx : n - 1
  const focusRow = ledger[focusIdx]
  const focusAnnualRealUsd = stats.realValues[focusIdx]
  const focusMonthlyRealUsd = focusAnnualRealUsd / 12
  const focusIsDis = focusRow.dm > 0 && !isFullPay

  const W = 360
  const H = 148
  const padL = 6
  const padR = 6
  const padT = 14
  const padB = 24
  const innerW = W - padL - padR
  const innerH = H - padT - padB
  const slotW = innerW / n
  const barW = Math.max(5.5, slotW - 3.6)

  const xCenter = (i: number) => padL + (i + 0.5) * slotW
  const fullLineY = padT + innerH - (annualUsd / Math.max(stats.maxV, 1)) * innerH
  const tickIndices = [0, 8, 16, n - 1]

  return (
    <div className="space-y-2.5">
      {/* Section Heading */}
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-black text-amber-200">
          💰 三、每年实际提取（折合今日购买力）
        </div>
        <span className="text-[11px] font-bold text-slate-300 num whitespace-nowrap">
          27年折现共领 <strong className="text-white">{formatMoney(stats.totalRealUsd, currency)}</strong>
        </span>
      </div>

      {/* Live Year Readout (NPV) */}
      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="text-[11px] text-slate-300 font-semibold num">
            {focusRow.y} 年提取（已按通胀折现为今日购买力）
          </div>
          <div className="flex items-baseline gap-2 mt-0.5 flex-wrap">
            <span className="text-2xl font-black text-white num">
              {formatMoney(focusAnnualRealUsd, currency)}
            </span>
            <span className="text-[11px] font-bold text-emerald-300 num whitespace-nowrap">
              月均 {formatMoney(focusMonthlyRealUsd, currency, false)}
            </span>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-extrabold border whitespace-nowrap shrink-0 num ${
            focusIsDis
              ? isZeroCut
                ? 'bg-rose-500/20 border-rose-300/40 text-rose-200'
                : 'bg-amber-400/20 border-amber-300/40 text-amber-200'
              : 'bg-emerald-500/20 border-emerald-300/40 text-emerald-200'
          }`}
        >
          {focusIsDis
            ? `熊市 ${focusRow.dm} 个月${isZeroCut ? '停发' : '6折'}`
            : '满额 12 个月'}
        </span>
      </div>

      {/* Clean Interactive 27-Bar NPV SVG */}
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[144px] overflow-visible touch-none"
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const relX = (e.clientX - rect.left) / Math.max(rect.width, 1)
            const idx = Math.floor(relX * n)
            setSelectedIdx(Math.max(0, Math.min(n - 1, idx)))
          }}
          onPointerDown={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const relX = (e.clientX - rect.left) / Math.max(rect.width, 1)
            const idx = Math.floor(relX * n)
            setSelectedIdx(Math.max(0, Math.min(n - 1, idx)))
          }}
          onPointerLeave={() => setSelectedIdx(null)}
        >
          <defs>
            <linearGradient id="withdrawNormalBar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6EE7B7" />
              <stop offset="100%" stopColor="#10B981" stopOpacity="0.82" />
            </linearGradient>
            <linearGradient id="withdrawAmberBar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FDE047" />
              <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.85" />
            </linearGradient>
            <linearGradient id="withdrawRoseBar" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FDA4AF" />
              <stop offset="100%" stopColor="#F43F5E" stopOpacity="0.85" />
            </linearGradient>
          </defs>

          {/* 100% Full-Pay Purchasing Power Guide Line */}
          <line
            x1={padL}
            y1={fullLineY}
            x2={W - padR}
            y2={fullLineY}
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />

          {/* 27 Annual Withdrawal Bars (NPV / Today's Purchasing Power) */}
          {ledger.map((r, i) => {
            const val = stats.realValues[i]
            const h = Math.max(4, (val / Math.max(stats.maxV, 1)) * innerH)
            const x = xCenter(i) - barW / 2
            const y = padT + innerH - h
            const isDis = r.dm > 0 && !isFullPay
            const isActive = i === focusIdx
            const fillUrl = isDis
              ? isZeroCut
                ? 'url(#withdrawRoseBar)'
                : 'url(#withdrawAmberBar)'
              : 'url(#withdrawNormalBar)'

            return (
              <g key={r.y}>
                {isActive && (
                  <rect
                    x={x - 2}
                    y={padT}
                    width={barW + 4}
                    height={innerH}
                    rx="4"
                    fill="rgba(255,255,255,0.10)"
                  />
                )}
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={h}
                  rx="2.5"
                  fill={fillUrl}
                  opacity={selectedIdx === null || isActive ? 1 : 0.45}
                  stroke={isActive ? '#FFFFFF' : 'none'}
                  strokeWidth={isActive ? '1.2' : '0'}
                />
              </g>
            )
          })}

          {/* Baseline */}
          <line
            x1={padL}
            y1={padT + innerH}
            x2={W - padR}
            y2={padT + innerH}
            stroke="rgba(255,255,255,0.22)"
            strokeWidth="1"
          />

          {/* X-axis Year Labels */}
          {tickIndices.map((idx) => (
            <text
              key={`wyr-${idx}`}
              x={xCenter(idx)}
              y={H - 5}
              textAnchor={idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle'}
              fill="rgba(255,255,255,0.88)"
              fontSize="10.5"
              fontWeight="700"
            >
              {ledger[idx].y}
            </text>
          ))}
        </svg>
      </div>

      {/* Minimal Legend */}
      <div className="flex items-center justify-between gap-2 text-[10.5px] text-white/80">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" />
            100%满额
          </span>
          {!isFullPay && (
            <span className="inline-flex items-center gap-1">
              <span
                className={`w-2.5 h-2.5 rounded-sm inline-block ${
                  isZeroCut ? 'bg-rose-400' : 'bg-amber-400'
                }`}
              />
              熊市{isZeroCut ? '停发月' : '减发月'}
            </span>
          )}
        </div>
        <span className="text-white/70">👆 滑动查每年</span>
      </div>

      {/* Practical tip when any bear-market pause or cut occurs */}
      {!isFullPay && ledger.some((r) => r.dm > 0) && (
        <div
          className={`rounded-2xl px-3 py-2 text-[11px] leading-snug border ${
            isZeroCut
              ? 'bg-rose-500/12 border-rose-300/30 text-rose-100'
              : 'bg-amber-400/12 border-amber-300/30 text-amber-100'
          }`}
        >
          💡 遇到极端熊市{isZeroCut ? '停发' : '减发'}月份：
          <strong className="text-white">建议降低花销，或者打零工过渡</strong>
          ，避免在股市低谷割肉卖股。
        </div>
      )}

      {/* Quiet Collapsible Year-by-Year Withdrawal Table (NPV) */}
      <button
        type="button"
        onClick={() => setShowTable((v) => !v)}
        className="w-full flex items-center justify-between text-[11px] font-bold text-slate-300 hover:text-white pt-1"
      >
        <span>📋 {showTable ? '收起' : '展开'} 27 年逐年折现提取明细</span>
        {showTable ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {showTable && (
        <div className="rounded-2xl bg-black/50 border border-white/12 overflow-hidden">
          <div className="grid grid-cols-12 px-3 py-1.5 text-[9.5px] font-bold text-slate-400 border-b border-white/10">
            <span className="col-span-2">年份</span>
            <span className="col-span-4">状态</span>
            <span className="col-span-3 text-right">折现年领</span>
            <span className="col-span-3 text-right">折现月均</span>
          </div>
          <div className="max-h-[210px] overflow-y-auto divide-y divide-white/8 text-[10.5px] num">
            {ledger.map((r) => {
              const yrRealUsd = r.rm * annualUsd
              const moRealUsd = yrRealUsd / 12
              const isDis = r.dm > 0 && !isFullPay
              return (
                <div key={r.y} className="grid grid-cols-12 items-center px-3 py-1.5">
                  <span className="col-span-2 font-black text-white">{r.y}</span>
                  <span
                    className={`col-span-4 text-[10px] font-bold ${
                      isDis ? (isZeroCut ? 'text-rose-300' : 'text-amber-300') : 'text-emerald-300'
                    }`}
                  >
                    {isDis ? `熊市 ${r.dm} 个月` : '满额12月'}
                  </span>
                  <span className="col-span-3 text-right font-extrabold text-white">
                    {formatMoney(yrRealUsd, currency, false)}
                  </span>
                  <span className="col-span-3 text-right text-emerald-300 font-bold">
                    {formatMoney(moRealUsd, currency, false)}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
