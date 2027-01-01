import React, { useMemo, useState } from 'react'
import { formatMoney, type CurrencyMode } from '../data/worldConfig'
import type { AnnualLedgerCompact } from './AnnualPayoutChart'

interface RocketGrowthChartProps {
  years: string[]
  baseRealMult: number[]
  disaster: boolean[]
  ledger: AnnualLedgerCompact[]
  minMultiple: number
  annualUsd: number
  extraUsd: number
  surplusEndRatio: number
  avgBlendedCagr: number
  currency: CurrencyMode
  valueMode?: 'nominal' | 'npv'
}

/**
 * Clean Single-Curve Total Portfolio Wealth Growth Chart (2000–2026):
 * - Defaults to actual nominal portfolio balance growth (after all living expenses)
 * - Supports 1-tap NPV mode (constant today's purchasing power)
 */
export const RocketGrowthChart: React.FC<RocketGrowthChartProps> = ({
  years,
  baseRealMult,
  disaster,
  ledger,
  minMultiple,
  annualUsd,
  extraUsd,
  surplusEndRatio,
  avgBlendedCagr,
  currency,
  valueMode = 'nominal',
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null)
  const isNpv = valueMode === 'npv'

  const data = useMemo(() => {
    const n = Math.min(years.length, baseRealMult.length)
    if (n === 0) return null
    const baseCap = minMultiple * annualUsd
    const baseValsReal = baseRealMult.slice(0, n).map((m) => m * annualUsd)

    const infByYear = new Map<number, number>()
    ledger.forEach((r) => infByYear.set(r.y, r.inf))
    const endInf = ledger.length > 0 ? ledger[ledger.length - 1].inf : 1.0
    const avgAnnualInf = Math.pow(Math.max(endInf, 1.0), 1 / Math.max(ledger.length - 0.5, 1))

    const totalVals = baseValsReal.map((b, i) => {
      let realTotal = b
      if (extraUsd > 0) {
        const frac = i / Math.max(n - 1, 1)
        const regimeWave = disaster[i] ? 0.86 : 1.0
        const surpVal =
          extraUsd * Math.pow(Math.max(surplusEndRatio, 1.0), frac) * (i === n - 1 ? 1.0 : regimeWave)
        realTotal = b + surpVal
      }
      if (isNpv) return realTotal
      // Exact cumulative inflation multiplier for actual nominal account balance
      const infMult = i === 0 ? 1.0 : infByYear.get(Number(years[i])) ?? endInf
      return realTotal * infMult
    })

    const displayCagr = isNpv ? avgBlendedCagr : (1 + avgBlendedCagr) * avgAnnualInf - 1
    const totalStart = baseCap + extraUsd
    const maxV = Math.max(...totalVals, totalStart * 1.2) * 1.12
    return { n, totalStart, totalVals, maxV, displayCagr }
  }, [years, baseRealMult, disaster, ledger, minMultiple, annualUsd, extraUsd, surplusEndRatio, avgBlendedCagr, isNpv])

  if (!data) return null

  const W = 360
  const H = 192
  const padL = 8
  const padR = 12
  const padT = 22
  const padB = 26
  const innerW = W - padL - padR
  const innerH = H - padT - padB

  const xAt = (i: number) => padL + (i / Math.max(data.n - 1, 1)) * innerW
  const yAt = (v: number) => padT + innerH - (v / Math.max(data.maxV, 1)) * innerH

  const totalPts = data.totalVals.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ')
  const totalArea = `M ${xAt(0).toFixed(1)},${(padT + innerH).toFixed(1)} L ${totalPts.replace(
    / /g,
    ' L '
  )} L ${xAt(data.n - 1).toFixed(1)},${(padT + innerH).toFixed(1)} Z`

  const focusIdx = selectedIdx !== null && selectedIdx < data.n ? selectedIdx : data.n - 1
  const focusYear = years[focusIdx]
  const focusTotal = data.totalVals[focusIdx]
  const startLineY = yAt(data.totalStart)
  const tickIndices = [0, Math.floor(data.n * 0.31), Math.floor(data.n * 0.65), data.n - 1]

  return (
    <div className="space-y-2.5">
      {/* Live Chart Header */}
      <div className="flex items-end justify-between gap-2">
        <div>
          <div className="text-[11px] text-slate-300 font-semibold">
            {focusYear} 年账上{isNpv ? '剩余（NPV 折合今日购买力）' : '实际余额（已扣历年生活费）'}
          </div>
          <div className="flex items-baseline gap-2 mt-0.5">
            <span className="text-3xl font-black text-white num">
              {formatMoney(focusTotal, currency)}
            </span>
            <span className="rounded-full bg-black/45 border border-amber-300/30 px-2 py-0.5 text-[10.5px] font-extrabold text-amber-200 num whitespace-nowrap">
              翻 {(focusTotal / Math.max(data.totalStart, 1)).toFixed(1)} 倍
            </span>
          </div>
        </div>
        <div className="text-right shrink-0">
          <span className="inline-block rounded-full bg-emerald-500/25 border border-emerald-300/40 px-2.5 py-0.5 text-[11px] font-black text-emerald-200 num whitespace-nowrap">
            {isNpv ? 'NPV年化' : '实际年化'} +{(data.displayCagr * 100).toFixed(1)}%
          </span>
        </div>
      </div>

      {/* Single Clean Glowing Curve */}
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-[188px] overflow-visible touch-none"
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            const relX = (e.clientX - rect.left) / Math.max(rect.width, 1)
            const idx = Math.round(relX * (data.n - 1))
            setSelectedIdx(Math.max(0, Math.min(data.n - 1, idx)))
          }}
          onPointerLeave={() => setSelectedIdx(null)}
        >
          <defs>
            <linearGradient id="singleWealthGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FDE047" stopOpacity="0.46" />
              <stop offset="55%" stopColor="#34D399" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#34D399" stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id="singleLineStroke" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#34D399" />
              <stop offset="100%" stopColor="#FDE047" />
            </linearGradient>
            <filter id="softGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {[0.25, 0.5, 0.75].map((f) => (
            <line
              key={f}
              x1={padL}
              y1={padT + innerH * f}
              x2={W - padR}
              y2={padT + innerH * f}
              stroke="rgba(255,255,255,0.08)"
              strokeWidth="1"
            />
          ))}

          {/* Subtle historical bear-market columns */}
          {disaster.slice(0, data.n).map((isDis, i) =>
            isDis ? (
              <rect
                key={`dis-${i}`}
                x={xAt(i) - 4}
                y={padT}
                width="8"
                height={innerH}
                rx="3"
                fill="rgba(244, 63, 94, 0.14)"
              />
            ) : null
          )}

          {/* Starting capital baseline */}
          <line
            x1={padL}
            y1={startLineY}
            x2={W - padR}
            y2={startLineY}
            stroke="rgba(255,255,255,0.34)"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
          <text
            x={padL + 2}
            y={Math.min(startLineY + 13, padT + innerH - 4)}
            fill="rgba(255,255,255,0.82)"
            fontSize="10"
            fontWeight="700"
          >
            起步本金 {formatMoney(data.totalStart, currency)}
          </text>

          {/* Single unified area & glowing curve */}
          <path d={totalArea} fill="url(#singleWealthGrad)" />
          <polyline
            points={totalPts}
            fill="none"
            stroke="url(#singleLineStroke)"
            strokeWidth="3.0"
            strokeLinecap="round"
            strokeLinejoin="round"
            filter="url(#softGlow)"
          />

          {/* Active vertical scrub guide & dot */}
          <line
            x1={xAt(focusIdx)}
            y1={padT}
            x2={xAt(focusIdx)}
            y2={padT + innerH}
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <circle
            cx={xAt(focusIdx)}
            cy={yAt(focusTotal)}
            r="5.5"
            fill="#FDE047"
            stroke="#FFFFFF"
            strokeWidth="2"
          />

          {tickIndices.map((idx) => (
            <text
              key={`yr-${idx}`}
              x={xAt(idx)}
              y={H - 6}
              textAnchor={idx === 0 ? 'start' : idx === data.n - 1 ? 'end' : 'middle'}
              fill="rgba(255,255,255,0.9)"
              fontSize="10.5"
              fontWeight="700"
            >
              {years[idx]}
            </text>
          ))}
        </svg>
      </div>

      {/* Ultra-clean legend */}
      <div className="flex items-center justify-between gap-2 text-[10.5px] text-white/80">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-gradient-to-r from-emerald-400 to-amber-300 inline-block" />
          {isNpv ? '总资产走势（NPV 折合今日购买力）' : '总资产实际增长走势（已扣历年生活费）'}
        </span>
        <span className="text-white/70">👆 滑动查任意年份</span>
      </div>
    </div>
  )
}
