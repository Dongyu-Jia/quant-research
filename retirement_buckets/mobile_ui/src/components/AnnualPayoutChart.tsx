import React, { useMemo } from 'react'
import { formatMoney, type CurrencyMode, type DisasterOption } from '../data/worldConfig'

export interface AnnualLedgerCompact {
  y: number
  dm: number
  st: string
  sp: number
  rm: number
  nm: number
  dv: number
  b2: number
  b1: number
  inf: number
  end: number
}

interface AnnualPayoutChartProps {
  ledger: AnnualLedgerCompact[]
  annualUsd: number
  currency: CurrencyMode
  disaster: DisasterOption
  valueMode?: 'nominal' | 'npv'
}

/**
 * Ultra-Concise 3-Second "每月到手生活费" Headline Block:
 * - Defaults to actual nominal monthly payout (starting amount -> inflation-grown 2026 payout)
 * - Supports 1-tap NPV mode (constant today's purchasing power)
 */
export const AnnualPayoutChart: React.FC<AnnualPayoutChartProps> = ({
  ledger,
  annualUsd,
  currency,
  disaster,
  valueMode = 'nominal',
}) => {
  const isNpv = valueMode === 'npv'

  const summary = useMemo(() => {
    const totalYears = ledger.length
    const totalMonths = totalYears * 12
    const disasterMonths = ledger.reduce((acc, r) => acc + r.dm, 0)
    const normalMonths = Math.max(0, totalMonths - disasterMonths)
    const totalRealMult = ledger.reduce((acc, r) => acc + r.rm, 0)
    const totalNominalMult = ledger.reduce((acc, r) => acc + r.nm, 0)
    const shortfallMult = Math.max(0, totalYears - totalRealMult)
    const shortfallPct = totalYears > 0 ? shortfallMult / totalYears : 0

    const monthlyFullUsd = annualUsd / 12
    const lastInf = ledger.length > 0 ? ledger[ledger.length - 1].inf : 1.0
    const latestMonthlyNominalUsd = monthlyFullUsd * lastInf
    const monthlyDisasterUsd = monthlyFullUsd * disaster.cut
    const totalShortfallRealUsd = shortfallMult * annualUsd
    const totalNominalUsd = totalNominalMult * annualUsd
    const totalRealUsd = totalRealMult * annualUsd

    return {
      totalYears,
      totalMonths,
      disasterMonths,
      normalMonths,
      shortfallPct,
      monthlyFullUsd,
      latestMonthlyNominalUsd,
      monthlyDisasterUsd,
      totalShortfallRealUsd,
      totalNominalUsd,
      totalRealUsd,
    }
  }, [ledger, annualUsd, disaster.cut])

  if (!ledger.length) return null

  const isZeroCut = disaster.cut <= 0.01
  const isFullPay = disaster.cut >= 0.99

  return (
    <div className="space-y-2.5">
      {/* 1. Headline Monthly Take-Home */}
      <div className="space-y-1">
        <div className="text-xs font-black text-amber-200">💸 一、每月到手生活费</div>
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-black text-emerald-300 num">
              {formatMoney(summary.monthlyFullUsd, currency, false)}
            </span>
            <span className="text-xs font-bold text-white/80">
              {isNpv ? '/月' : '/月 起'}
            </span>
          </div>
          {isNpv ? (
            <span className="rounded-full bg-emerald-400/20 border border-emerald-300/35 px-2 py-0.5 text-[10px] font-bold text-emerald-200 whitespace-nowrap">
              NPV 折合今日购买力
            </span>
          ) : (
            <span className="rounded-full bg-amber-400/18 border border-amber-300/35 px-2 py-0.5 text-[10px] font-bold text-amber-200 num whitespace-nowrap">
              2026年涨至 {formatMoney(summary.latestMonthlyNominalUsd, currency, false)}/月
            </span>
          )}
        </div>
        <div className="text-[11px] text-slate-300 num">
          {isNpv
            ? `已扣除房租与通胀影响，27 年折现共领 ${formatMoney(summary.totalRealUsd, currency)}，购买力不缩水`
            : `每年随房租与通胀自动调涨，27 年实际共领 ${formatMoney(summary.totalNominalUsd, currency)}`}
        </div>
      </div>

      {/* 2. One-Line Bear-Market Payout Summary */}
      <div className="rounded-2xl bg-black/45 border border-white/15 px-3.5 py-2.5">
        <div className="text-xs text-white leading-snug num">
          {isFullPay ? (
            <span>
              ✅ <strong className="text-emerald-300">{summary.totalMonths} 个月全额发放</strong>，极端熊市也 0 打折
            </span>
          ) : isZeroCut ? (
            <span>
              📉 {summary.totalMonths} 个月里 <strong className="text-emerald-300">{summary.normalMonths} 个月满额</strong>，仅{' '}
              <strong className="text-rose-300">{summary.disasterMonths} 个极端熊市月</strong>停发（
              {isNpv
                ? `折现少领 ${formatMoney(summary.totalShortfallRealUsd, currency)}`
                : `约占总月数 ${((summary.disasterMonths / Math.max(summary.totalMonths, 1)) * 100).toFixed(1)}%`}
              ，期间建议降低花销或打零工过渡）
            </span>
          ) : (
            <span>
              🛡️ {summary.totalMonths} 个月里 <strong className="text-emerald-300">{summary.normalMonths} 个月满额</strong>，仅{' '}
              <strong className="text-amber-300">{summary.disasterMonths} 个极端熊市月</strong>按 6 折发放{' '}
              {formatMoney(summary.monthlyDisasterUsd, currency, false)}/月（仅少领 {(summary.shortfallPct * 100).toFixed(1)}%，期间可适当降低花销或打零工补充）
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
