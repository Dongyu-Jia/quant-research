import React, { useMemo, useRef } from 'react'
import { ChevronRight } from 'lucide-react'
import { formatMoney, type CurrencyMode } from '../data/worldConfig'
import {
  ATLAS_TIER_META,
  formatAxisCapital,
  formatUpgradeYears,
  type CityAtlasEvaluation,
  type CustomCityUpgradePlan,
} from '../data/isoCapitalEngine'

interface IsoContourChartProps {
  evaluations: CityAtlasEvaluation[]
  capitalUsd: number
  currency: CurrencyMode
  selectedCityId: string | null
  customPlan?: CustomCityUpgradePlan | null
  onSelectCity: (cityId: string) => void
  onOpenDetail: (ev: CityAtlasEvaluation) => void
}

const PREFERRED_ANCHORS = new Set([
  'chiangmai',
  'nanchang',
  'chengdu',
  'hangzhou',
  'shanghai',
  'tokyo',
  'lisbon',
  'houston',
  'seattle',
  'sf',
  'singapore',
  'zurich',
  'nyc',
  'sydney',
])

function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return ''
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = p1.y + (p2.y - p0.y) / 6
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
  }
  return d
}

function buildBandPath(
  lower: Array<{ x: number; y: number }>,
  upper: Array<{ x: number; y: number }>
): string {
  if (lower.length === 0 || upper.length === 0) return ''
  const topPath = buildSmoothPath(upper)
  const revLower = [...lower].reverse()
  const bottomPath = buildSmoothPath(revLower).replace(/^M/, 'L')
  return `${topPath} ${bottomPath} Z`
}

export const IsoContourChart: React.FC<IsoContourChartProps> = ({
  evaluations,
  capitalUsd,
  currency,
  selectedCityId,
  customPlan,
  onSelectCity,
  onOpenDetail,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const draggingRef = useRef(false)

  const W = 380
  const H = 262
  const PAD_L = 48
  const PAD_R = 46
  const PAD_T = 20
  const PAD_B = 46
  const plotW = W - PAD_L - PAD_R
  const plotH = H - PAD_T - PAD_B

  const sorted = evaluations
  const n = sorted.length

  const { logMin, logMax, yTicks } = useMemo(() => {
    if (sorted.length === 0) {
      return { logMin: Math.log(100_000), logMax: Math.log(20_000_000), yTicks: [] as number[] }
    }
    let minVal = Number.POSITIVE_INFINITY
    let maxVal = 0
    for (const ev of sorted) {
      if (ev.tiers.x1.totalRequiredUsd > 1_000) {
        minVal = Math.min(minVal, ev.tiers.x1.totalRequiredUsd)
      }
      maxVal = Math.max(maxVal, ev.tiers.x7.totalRequiredUsd)
    }
    if (!Number.isFinite(minVal)) minVal = 100_000
    minVal = Math.min(minVal * 0.78, capitalUsd * 0.72)
    maxVal = Math.max(maxVal * 1.15, capitalUsd * 1.22, 500_000)
    const lMin = Math.log(Math.max(50_000, minVal))
    const lMax = Math.log(Math.max(minVal * 4, maxVal))

    const candidateTicks =
      currency === 'CNY'
        ? [1_000_000 / 7.22, 3_000_000 / 7.22, 10_000_000 / 7.22, 30_000_000 / 7.22, 100_000_000 / 7.22, 300_000_000 / 7.22]
        : [150_000, 500_000, 1_500_000, 5_000_000, 15_000_000, 50_000_000]

    const ticks = candidateTicks.filter((v) => {
      const lv = Math.log(v)
      return lv >= lMin + 0.04 * (lMax - lMin) && lv <= lMax - 0.04 * (lMax - lMin)
    })
    return { logMin: lMin, logMax: lMax, yTicks: ticks }
  }, [sorted, capitalUsd, currency])

  const xOfIndex = (idx: number) => {
    if (n <= 1) return PAD_L + plotW * 0.5
    return PAD_L + (idx / (n - 1)) * plotW
  }

  const yOfUsd = (usd: number) => {
    if (usd <= 1_000) return PAD_T + plotH
    const lv = Math.log(Math.max(10_000, usd))
    const ratio = (lv - logMin) / Math.max(logMax - logMin, 0.01)
    const clamped = Math.max(0, Math.min(1, ratio))
    return PAD_T + (1 - clamped) * plotH
  }

  const curves = useMemo(() => {
    const ptsX1: Array<{ x: number; y: number }> = []
    const ptsX2: Array<{ x: number; y: number }> = []
    const ptsX35: Array<{ x: number; y: number }> = []
    const ptsX7: Array<{ x: number; y: number }> = []
    const ptsTop: Array<{ x: number; y: number }> = []
    const ptsBot: Array<{ x: number; y: number }> = []

    sorted.forEach((ev, idx) => {
      const x = xOfIndex(idx)
      ptsX1.push({ x, y: yOfUsd(ev.tiers.x1.totalRequiredUsd) })
      ptsX2.push({ x, y: yOfUsd(ev.tiers.x2.totalRequiredUsd) })
      ptsX35.push({ x, y: yOfUsd(ev.tiers.x35.totalRequiredUsd) })
      ptsX7.push({ x, y: yOfUsd(ev.tiers.x7.totalRequiredUsd) })
      ptsTop.push({ x, y: PAD_T })
      ptsBot.push({ x, y: PAD_T + plotH })
    })

    return {
      ptsX1,
      ptsX2,
      ptsX35,
      ptsX7,
      bandLocked: buildBandPath(ptsBot, ptsX1),
      bandX1: buildBandPath(ptsX1, ptsX2),
      bandX2: buildBandPath(ptsX2, ptsX35),
      bandX35: buildBandPath(ptsX35, ptsX7),
      bandX7: buildBandPath(ptsX7, ptsTop),
      lineX1: buildSmoothPath(ptsX1),
      lineX2: buildSmoothPath(ptsX2),
      lineX35: buildSmoothPath(ptsX35),
      lineX7: buildSmoothPath(ptsX7),
    }
  }, [sorted, logMin, logMax])

  // Choose non-overlapping X-axis anchor city labels
  const xAnchors = useMemo(() => {
    if (n === 0) return [] as Array<{ idx: number; x: number; label: string }>
    if (n <= 6) {
      return sorted.map((ev, idx) => ({ idx, x: xOfIndex(idx), label: ev.geo.shortName }))
    }
    const picked: Array<{ idx: number; x: number; label: string }> = []
    const minGapPx = 46
    const tryAdd = (idx: number) => {
      const x = xOfIndex(idx)
      if (picked.every((p) => Math.abs(p.x - x) >= minGapPx)) {
        picked.push({ idx, x, label: sorted[idx].geo.shortName })
      }
    }
    // Always include endpoints first
    tryAdd(0)
    tryAdd(n - 1)
    // Prefer iconic cities spaced evenly
    const targetSlots = 5
    for (let s = 1; s < targetSlots; s++) {
      const idealIdx = Math.round((s / targetSlots) * (n - 1))
      let bestIdx = idealIdx
      let bestScore = -1
      for (let d = -2; d <= 2; d++) {
        const cand = Math.max(1, Math.min(n - 2, idealIdx + d))
        const pref = PREFERRED_ANCHORS.has(sorted[cand].city.id) ? 10 : 0
        const distPenalty = Math.abs(d) * 2
        const sc = pref - distPenalty
        if (sc > bestScore) {
          bestScore = sc
          bestIdx = cand
        }
      }
      tryAdd(bestIdx)
    }
    return picked.sort((a, b) => a.idx - b.idx)
  }, [sorted, n])

  const activeIdx = useMemo(() => {
    if (n === 0) return -1
    if (selectedCityId) {
      const found = sorted.findIndex((e) => e.city.id === selectedCityId)
      if (found >= 0) return found
    }
    // Default highlight: city right near the transition boundary of the user's capital
    const boundaryIdx = sorted.findIndex((e) => e.unlockedTier === 'x2' || e.unlockedTier === 'x1')
    return boundaryIdx >= 0 ? boundaryIdx : Math.floor(n / 2)
  }, [sorted, selectedCityId, n])

  const activeEv = activeIdx >= 0 ? sorted[activeIdx] : null
  const isoY = yOfUsd(capitalUsd)

  // If customPlan matches the active inspected city and user chose a specific tier, mirror its exact upgrade years on the chart
  const activeCustom =
    activeEv && customPlan && customPlan.cityEval.city.id === activeEv.city.id ? customPlan : null
  const chartU1 = activeCustom
    ? activeCustom.nextUpgrade1
      ? {
          targetTier: activeCustom.nextUpgrade1.targetTier,
          targetShortLabel: activeCustom.nextUpgrade1.targetShortLabel,
          targetColor: activeCustom.nextUpgrade1.targetColor,
          targetRequiredUsd: activeCustom.nextUpgrade1.targetRequiredUsd,
          yearsFromNow: activeCustom.nextUpgrade1.stepUpYears,
          isUnlockStep: activeCustom.shortfallUsd > 0,
        }
      : null
    : activeEv?.upgrade1 || null
  const chartU2 = activeCustom
    ? activeCustom.nextUpgrade2
      ? {
          targetTier: activeCustom.nextUpgrade2.targetTier,
          targetShortLabel: activeCustom.nextUpgrade2.targetShortLabel,
          targetColor: activeCustom.nextUpgrade2.targetColor,
          targetRequiredUsd: activeCustom.nextUpgrade2.targetRequiredUsd,
          yearsFromNow: activeCustom.nextUpgrade2.stepUpYears,
          isUnlockStep: false,
        }
      : null
    : activeEv?.upgrade2 || null

  const selectByClientX = (clientX: number) => {
    const svg = svgRef.current
    if (!svg || n === 0) return
    const rect = svg.getBoundingClientRect()
    if (rect.width <= 0) return
    const relX = ((clientX - rect.left) / rect.width) * W
    const t = Math.max(0, Math.min(1, (relX - PAD_L) / Math.max(plotW, 1)))
    const idx = Math.round(t * (n - 1))
    const target = sorted[idx]
    if (target) onSelectCity(target.city.id)
  }

  // Right-edge tier curve labels with vertical de-collision
  const rightLabels = useMemo(() => {
    if (n === 0) return []
    const last = sorted[n - 1]
    const raw = [
      { key: 'x7', label: '大富豪', y: yOfUsd(last.tiers.x7.totalRequiredUsd), color: ATLAS_TIER_META.x7.color },
      { key: 'x35', label: '小阀', y: yOfUsd(last.tiers.x35.totalRequiredUsd), color: ATLAS_TIER_META.x35.color },
      { key: 'x2', label: '小康', y: yOfUsd(last.tiers.x2.totalRequiredUsd), color: ATLAS_TIER_META.x2.color },
      { key: 'x1', label: '平民', y: yOfUsd(last.tiers.x1.totalRequiredUsd), color: ATLAS_TIER_META.x1.color },
    ].sort((a, b) => a.y - b.y)

    const minStep = 13
    for (let i = 1; i < raw.length; i++) {
      if (raw[i].y - raw[i - 1].y < minStep) {
        raw[i].y = raw[i - 1].y + minStep
      }
    }
    return raw
  }, [sorted, n, logMin, logMax])

  return (
    <div className="space-y-2">
      {/* Live inspected city telemetry bar */}
      {activeEv && (
        <button
          type="button"
          onClick={() => onOpenDetail(activeEv)}
          className="w-full flex items-center justify-between gap-2 rounded-2xl bg-[#0D1A2B]/90 border border-sky-200/15 px-3 py-2 text-left active:scale-[0.99] transition-transform"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base leading-none shrink-0">{activeEv.country.flag}</span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[13px] font-black text-white">{activeEv.city.name}</span>
                <span
                  className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-black"
                  style={{
                    backgroundColor: activeEv.tierMeta.softBg,
                    color: activeEv.tierMeta.textColor,
                    border: `1px solid ${activeEv.tierMeta.border}`,
                  }}
                >
                  {activeEv.tierMeta.emoji} {activeEv.tierMeta.label}
                </span>
                <span className="text-[10.5px] font-bold text-amber-200/90 num">
                  相当于当地中位生活 {activeEv.equivMultiple.toFixed(1)} 倍
                </span>
              </div>
              <div className="text-[10.5px] text-slate-300/85 truncate mt-0.5 flex items-center gap-1.5 flex-wrap">
                {activeEv.unlockedTier === 'x7' && (!activeCustom || activeCustom.chosenTier === 'x7') ? (
                  <span className="text-amber-200/95 font-bold">
                    🏆 已登顶大富豪 · 10年复利净资产 ×{activeEv.wealth10YrMult.toFixed(1)}
                  </span>
                ) : (
                  <>
                    {chartU1 && (
                      <span className="font-bold num" style={{ color: chartU1.targetColor }}>
                        {chartU1.isUnlockStep ? '复利' : '升一级 '}
                        {formatUpgradeYears(chartU1.yearsFromNow)}→{chartU1.targetShortLabel}
                      </span>
                    )}
                    {chartU2 && (
                      <>
                        <span className="text-slate-500">·</span>
                        <span className="font-bold num" style={{ color: chartU2.targetColor }}>
                          升两级 {formatUpgradeYears(chartU2.yearsFromNow)}→{chartU2.targetShortLabel}
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="text-[10px] text-slate-400 truncate mt-0.5">
                {activeEv.unlockedTier === 'x7'
                  ? `已超顶配线 +${formatMoney(activeEv.surplusAboveTierUsd, currency)} · 点开看生活Style`
                  : activeEv.nextTierKey
                    ? `距${ATLAS_TIER_META[activeEv.nextTierKey].label}(含+${Math.round(activeEv.tiers[activeEv.nextTierKey].extraRatio * 100)}%额外)还差 ${formatMoney(activeEv.gapToNextUsd, currency)}`
                    : activeEv.flavorTagline}
              </div>
            </div>
          </div>
          <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-sky-300 shrink-0">
            详情
            <ChevronRight className="w-3.5 h-3.5" />
          </span>
        </button>
      )}

      {/* Topographic Iso-Capital Contour SVG */}
      <div className="relative rounded-2xl bg-[#07101C] border border-sky-200/12 overflow-hidden">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto block select-none touch-pan-y cursor-crosshair"
          onPointerDown={(e) => {
            draggingRef.current = true
            selectByClientX(e.clientX)
          }}
          onPointerMove={(e) => {
            if (!draggingRef.current) return
            selectByClientX(e.clientX)
          }}
          onPointerUp={() => {
            draggingRef.current = false
          }}
          onPointerLeave={() => {
            draggingRef.current = false
          }}
        >
          <defs>
            <linearGradient id="isoBandX7" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F5B731" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#F5B731" stopOpacity="0.08" />
            </linearGradient>
            <linearGradient id="isoBandX35" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#2DD4BF" stopOpacity="0.08" />
            </linearGradient>
            <linearGradient id="isoBandX2" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.07" />
            </linearGradient>
            <linearGradient id="isoBandX1" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#A3E635" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#A3E635" stopOpacity="0.05" />
            </linearGradient>
            <filter id="isoGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Horizontal Log Gridlines & Left Capital Axis */}
          {yTicks.map((tv) => {
            const y = yOfUsd(tv)
            return (
              <g key={tv}>
                <line
                  x1={PAD_L}
                  y1={y}
                  x2={W - PAD_R}
                  y2={y}
                  stroke="rgba(148,184,224,0.12)"
                  strokeDasharray="2 3"
                  strokeWidth="1"
                />
                <text
                  x={PAD_L - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="rgba(186,208,232,0.68)"
                  fontSize="9.5"
                  fontWeight="600"
                  className="num"
                >
                  {formatAxisCapital(tv, currency)}
                </text>
              </g>
            )
          })}

          {/* 5 Topographic Lifestyle Elevation Bands */}
          <path d={curves.bandLocked} fill="rgba(15, 23, 42, 0.52)" />
          <path d={curves.bandX1} fill="url(#isoBandX1)" />
          <path d={curves.bandX2} fill="url(#isoBandX2)" />
          <path d={curves.bandX35} fill="url(#isoBandX35)" />
          <path d={curves.bandX7} fill="url(#isoBandX7)" />

          {/* 4 Contour Curve Strokes */}
          <path d={curves.lineX1} fill="none" stroke={ATLAS_TIER_META.x1.color} strokeWidth="1.35" strokeOpacity="0.85" />
          <path d={curves.lineX2} fill="none" stroke={ATLAS_TIER_META.x2.color} strokeWidth="1.45" strokeOpacity="0.9" />
          <path d={curves.lineX35} fill="none" stroke={ATLAS_TIER_META.x35.color} strokeWidth="1.55" strokeOpacity="0.92" />
          <path d={curves.lineX7} fill="none" stroke={ATLAS_TIER_META.x7.color} strokeWidth="1.65" strokeOpacity="0.95" />

          {/* Right-side Contour Labels */}
          {rightLabels.map((rl) => (
            <text
              key={rl.key}
              x={W - PAD_R + 5}
              y={rl.y + 3.2}
              fill={rl.color}
              fontSize="9.5"
              fontWeight="800"
            >
              {rl.label}
            </text>
          ))}

          {/* Active City Vertical Inspection Crosshair, 4-Tier Markers & Upgrade Ladder */}
          {activeEv && activeIdx >= 0 && (() => {
            const cx = xOfIndex(activeIdx)
            const placeLeft = cx > W - PAD_R - 92
            const u1 = chartU1
            const u2 = chartU2
            const y1 = u1 ? yOfUsd(u1.targetRequiredUsd) : null
            const y2 = u2 ? yOfUsd(u2.targetRequiredUsd) : null

            // Prevent badge collision if y1 and y2 are vertically close
            let labelY1 = y1 !== null ? Math.max(PAD_T + 10, Math.min(PAD_T + plotH - 10, y1)) : null
            let labelY2 = y2 !== null ? Math.max(PAD_T + 10, Math.min(PAD_T + plotH - 10, y2)) : null
            if (labelY1 !== null && labelY2 !== null && Math.abs(labelY1 - labelY2) < 18) {
              labelY2 = Math.max(PAD_T + 10, labelY1 - 18)
            }

            const renderBadge = (
              label: string,
              by: number,
              color: string,
              key: string
            ) => {
              const bw = Math.max(66, label.length * 7.8 + 12)
              const bx = placeLeft ? cx - bw - 7 : cx + 7
              return (
                <g key={key} transform={`translate(${bx.toFixed(1)}, ${(by - 8).toFixed(1)})`}>
                  <rect
                    x="0"
                    y="0"
                    width={bw}
                    height="16"
                    rx="8"
                    fill="rgba(7, 16, 28, 0.92)"
                    stroke={color}
                    strokeWidth="1.1"
                  />
                  <text
                    x={bw / 2}
                    y="11"
                    textAnchor="middle"
                    fill={color}
                    fontSize="8.8"
                    fontWeight="800"
                    className="num"
                  >
                    {label}
                  </text>
                </g>
              )
            }

            return (
              <g>
                <line
                  x1={cx}
                  y1={PAD_T}
                  x2={cx}
                  y2={PAD_T + plotH}
                  stroke="rgba(255,255,255,0.34)"
                  strokeWidth="1"
                  strokeDasharray="3 2"
                />

                {/* Illuminated Upgrade Ladder Beam from Iso-Line up to Upgrade 1 & Upgrade 2 */}
                {y1 !== null && (
                  <line
                    x1={cx}
                    y1={isoY}
                    x2={cx}
                    y2={y2 !== null ? y2 : y1}
                    stroke="#FFDF6B"
                    strokeWidth="2.4"
                    strokeOpacity="0.88"
                  />
                )}

                {(['x1', 'x2', 'x35', 'x7'] as const).map((tk) => {
                  const isTarget = tk === u1?.targetTier || tk === u2?.targetTier
                  return (
                    <circle
                      key={tk}
                      cx={cx}
                      cy={yOfUsd(activeEv.tiers[tk].totalRequiredUsd)}
                      r={isTarget ? 4.2 : 2.5}
                      fill={ATLAS_TIER_META[tk].color}
                      stroke={isTarget ? '#FFFFFF' : '#07101C'}
                      strokeWidth={isTarget ? 1.4 : 1}
                    />
                  )
                })}

                {u1 && labelY1 !== null &&
                  renderBadge(
                    `↑${formatUpgradeYears(u1.yearsFromNow)} ${u1.targetShortLabel}`,
                    labelY1,
                    u1.targetColor,
                    'u1'
                  )}
                {u2 && labelY2 !== null &&
                  renderBadge(
                    `↑${formatUpgradeYears(u2.yearsFromNow)} ${u2.targetShortLabel}`,
                    labelY2,
                    u2.targetColor,
                    'u2'
                  )}
              </g>
            )
          })()}

          {/* THE HERO ISO-CAPITAL HORIZONTAL LINE ("你的等退休金额线") */}
          <g>
            <line
              x1={PAD_L}
              y1={isoY}
              x2={W - PAD_R}
              y2={isoY}
              stroke="#FFDF6B"
              strokeWidth="2.2"
              strokeDasharray="5 3"
              filter="url(#isoGlow)"
            />

            {/* City intersection beads along the iso-capital waterline */}
            {sorted.map((ev, idx) => {
              const cx = xOfIndex(idx)
              const isSelected = idx === activeIdx
              return (
                <circle
                  key={ev.city.id}
                  cx={cx}
                  cy={isoY}
                  r={isSelected ? 5.2 : n > 24 ? 2.6 : 3.4}
                  fill={ev.tierMeta.color}
                  stroke={isSelected ? '#FFFFFF' : '#07101C'}
                  strokeWidth={isSelected ? 1.8 : 0.9}
                />
              )
            })}

            {/* Floating Pill Tag on the Iso-Line (flips to right side if inspected city is near left edge) */}
            {(() => {
              const activeX = activeIdx >= 0 ? xOfIndex(activeIdx) : PAD_L + plotW * 0.5
              const tagX = activeX < PAD_L + 125 ? W - PAD_R - 108 : PAD_L + 4
              const tagY = Math.max(PAD_T + 11, Math.min(PAD_T + plotH - 9, isoY + 15))
              return (
                <g transform={`translate(${tagX.toFixed(1)}, ${tagY.toFixed(1)})`}>
                  <rect
                    x="0"
                    y="-9"
                    width="104"
                    height="16"
                    rx="8"
                    fill="rgba(255, 223, 107, 0.95)"
                  />
                  <text
                    x="52"
                    y="2.2"
                    textAnchor="middle"
                    fill="#0B1320"
                    fontSize="9.2"
                    fontWeight="900"
                    className="num"
                  >
                    等额线 {formatAxisCapital(capitalUsd, currency)}
                  </text>
                </g>
              )
            })()}
          </g>

          {/* Bottom X-axis Baseline & Clean Anchor City Ticks */}
          <line
            x1={PAD_L}
            y1={PAD_T + plotH}
            x2={W - PAD_R}
            y2={PAD_T + plotH}
            stroke="rgba(148,184,224,0.22)"
            strokeWidth="1"
          />
          {xAnchors.map((a) => (
            <g key={a.idx}>
              <line
                x1={a.x}
                y1={PAD_T + plotH}
                x2={a.x}
                y2={PAD_T + plotH + 4}
                stroke="rgba(148,184,224,0.45)"
                strokeWidth="1"
              />
              <text
                x={a.x}
                y={PAD_T + plotH + 16}
                textAnchor="middle"
                fill={a.idx === activeIdx ? '#FFDF6B' : 'rgba(203,213,225,0.78)'}
                fontSize="9.5"
                fontWeight={a.idx === activeIdx ? '800' : '600'}
              >
                {a.label}
              </text>
            </g>
          ))}

          {/* Direction Hint */}
          <text
            x={PAD_L}
            y={H - 7}
            fill="rgba(148,163,184,0.68)"
            fontSize="8.8"
          >
            ← 门槛更低（更爽）
          </text>
          <text
            x={W - PAD_R}
            y={H - 7}
            textAnchor="end"
            fill="rgba(148,163,184,0.68)"
            fontSize="8.8"
          >
            门槛更高（一线/欧瑞美）→
          </text>
        </svg>

        <div className="px-3 py-1.5 border-t border-white/8 bg-[#0A1525]/80 flex items-center justify-between text-[10px] text-slate-300/75">
          <span>横轴：按物价排序的 {n} 城 · 纵轴：所需本金（对数）</span>
          <span className="text-amber-200/85 font-semibold">左右滑图查任意城市</span>
        </div>
      </div>
    </div>
  )
}
