import React, { useEffect, useRef, useState } from 'react'
import { Eye, EyeOff, X } from 'lucide-react'
import type { CurrencyMode } from '../data/worldConfig'
import type { HousingMode } from '../data/budgetBreakdown'
import {
  ATLAS_TIER_META,
  ATLAS_TIER_ORDER,
  formatAxisCapital,
  formatExactHeroCapital,
  formatUpgradeYears,
  type AtlasSummary,
  type AtlasTierKey,
  type CityAtlasEvaluation,
} from '../data/isoCapitalEngine'

interface AtlasShareModalProps {
  open: boolean
  onClose: () => void
  evaluations: CityAtlasEvaluation[]
  summary: AtlasSummary
  capitalUsd: number
  currency: CurrencyMode
  housingMode: HousingMode
  disasterLabel: string
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

export const AtlasShareModal: React.FC<AtlasShareModalProps> = ({
  open,
  onClose,
  evaluations,
  summary,
  capitalUsd,
  currency,
  housingMode,
  disasterLabel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [dataUrl, setDataUrl] = useState('')
  // Default privacy ON so users feel comfortable sharing on WeChat Moments without exposing net worth
  const [hideAmount, setHideAmount] = useState(true)

  useEffect(() => {
    if (!open) return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = 900
    const H = 1520
    canvas.width = W
    canvas.height = H

    // 1. Deep nocturnal nautical atlas background
    const bg = ctx.createLinearGradient(0, 0, 0, H)
    bg.addColorStop(0, '#0B1628')
    bg.addColorStop(0.5, '#08111E')
    bg.addColorStop(1, '#050B14')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    // Subtle atmospheric horizon glow
    const glow = ctx.createRadialGradient(W * 0.5, 220, 40, W * 0.5, 240, 520)
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.16)')
    glow.addColorStop(0.6, 'rgba(245, 183, 49, 0.06)')
    glow.addColorStop(1, 'rgba(5, 11, 20, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, W, H)

    // 2. Top Header
    ctx.fillStyle = 'rgba(255, 223, 107, 0.14)'
    roundRect(ctx, 56, 56, 260, 44, 22)
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 223, 107, 0.42)'
    ctx.lineWidth = 1.5
    ctx.stroke()

    ctx.fillStyle = '#FFDF6B'
    ctx.font = 'bold 21px "PingFang SC", system-ui, sans-serif'
    ctx.fillText('🗺️ 全球等退休金额图', 82, 85)

    ctx.fillStyle = '#F8FAFC'
    ctx.font = '900 50px "PingFang SC", system-ui, sans-serif'
    const heroFmt = formatExactHeroCapital(capitalUsd, currency)
    if (hideAmount) {
      ctx.fillText('我的全球退休段位图谱', 56, 174)
    } else {
      const prefix = currency === 'CNY' ? '¥' : '$'
      ctx.fillText(`${prefix}${heroFmt.primaryNumber}${heroFmt.primaryUnit} · 全球段位图谱`, 56, 174)
    }

    ctx.fillStyle = '#94A3B8'
    ctx.font = '600 23px "PingFang SC", system-ui, sans-serif'
    const modeTag = housingMode === 'buy' ? '全款买房自住' : '租房自由'
    ctx.fillText(
      `全球 ${summary.totalCities} 城已解锁 ${summary.unlockedCount} 城 · ${modeTag} · ${disasterLabel}`,
      56,
      218
    )

    // 3. Draw Iso-Capital Topographic Contour Chart inside Poster
    const cX = 56
    const cY = 258
    const cW = W - 112
    const cH = 385
    ctx.fillStyle = 'rgba(13, 26, 43, 0.92)'
    roundRect(ctx, cX, cY, cW, cH, 28)
    ctx.fill()
    ctx.strokeStyle = 'rgba(148, 184, 224, 0.22)'
    ctx.lineWidth = 1.5
    ctx.stroke()

    const padL = cX + 34
    const padR = cX + cW - 94
    const padT = cY + 34
    const padB = cY + cH - 54
    const pW = padR - padL
    const pH = padB - padT

    const n = evaluations.length
    if (n > 1) {
      let minV = Number.POSITIVE_INFINITY
      let maxV = 0
      for (const ev of evaluations) {
        minV = Math.min(minV, ev.tiers.x1.totalRequiredUsd)
        maxV = Math.max(maxV, ev.tiers.x7.totalRequiredUsd)
      }
      minV = Math.min(minV * 0.78, capitalUsd * 0.75)
      maxV = Math.max(maxV * 1.15, capitalUsd * 1.2)
      const lMin = Math.log(Math.max(50_000, minV))
      const lMax = Math.log(Math.max(minV * 4, maxV))

      const xAt = (i: number) => padL + (i / (n - 1)) * pW
      const yAt = (usd: number) => {
        const r = (Math.log(Math.max(10_000, usd)) - lMin) / Math.max(lMax - lMin, 0.01)
        return padT + (1 - Math.max(0, Math.min(1, r))) * pH
      }

      const drawBand = (
        getLow: (e: CityAtlasEvaluation) => number,
        getHigh: (e: CityAtlasEvaluation) => number,
        fill: string
      ) => {
        ctx.beginPath()
        evaluations.forEach((ev, i) => {
          const x = xAt(i)
          const y = getHigh(ev)
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        for (let i = n - 1; i >= 0; i--) {
          ctx.lineTo(xAt(i), getLow(evaluations[i]))
        }
        ctx.closePath()
        ctx.fillStyle = fill
        ctx.fill()
      }

      drawBand(
        (e) => yAt(e.tiers.x1.totalRequiredUsd),
        (e) => yAt(e.tiers.x2.totalRequiredUsd),
        'rgba(163, 230, 53, 0.16)'
      )
      drawBand(
        (e) => yAt(e.tiers.x2.totalRequiredUsd),
        (e) => yAt(e.tiers.x35.totalRequiredUsd),
        'rgba(56, 189, 248, 0.20)'
      )
      drawBand(
        (e) => yAt(e.tiers.x35.totalRequiredUsd),
        (e) => yAt(e.tiers.x7.totalRequiredUsd),
        'rgba(45, 212, 191, 0.22)'
      )
      drawBand(
        (e) => yAt(e.tiers.x7.totalRequiredUsd),
        () => padT,
        'rgba(245, 183, 49, 0.20)'
      )

      const drawLine = (key: 'x1' | 'x2' | 'x35' | 'x7', label: string) => {
        ctx.beginPath()
        evaluations.forEach((ev, i) => {
          const x = xAt(i)
          const y = yAt(ev.tiers[key].totalRequiredUsd)
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.strokeStyle = ATLAS_TIER_META[key].color
        ctx.lineWidth = 3
        ctx.stroke()

        const lastY = yAt(evaluations[n - 1].tiers[key].totalRequiredUsd)
        ctx.fillStyle = ATLAS_TIER_META[key].color
        ctx.font = 'bold 20px "PingFang SC", sans-serif'
        ctx.fillText(label, padR + 12, lastY + 6)
      }

      drawLine('x1', '平民')
      drawLine('x2', '小康')
      drawLine('x35', '小阀')
      drawLine('x7', '大富豪')

      // Iso-Capital Horizontal Dashed Line
      const isoY = yAt(capitalUsd)
      ctx.save()
      ctx.setLineDash([12, 8])
      ctx.strokeStyle = '#FFDF6B'
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(padL, isoY)
      ctx.lineTo(padR, isoY)
      ctx.stroke()
      ctx.restore()

      // Beads along Iso-Line
      evaluations.forEach((ev, i) => {
        ctx.beginPath()
        ctx.arc(xAt(i), isoY, 6, 0, Math.PI * 2)
        ctx.fillStyle = ev.tierMeta.color
        ctx.fill()
        ctx.strokeStyle = '#08111E'
        ctx.lineWidth = 2
        ctx.stroke()
      })

      // Tag on Iso-Line
      const isoTag = hideAmount
        ? '我的等退休金额基准线'
        : `等退休金额线 ${formatAxisCapital(capitalUsd, currency)}`
      ctx.font = 'bold 20px "PingFang SC", sans-serif'
      const tagW = ctx.measureText(isoTag).width + 32
      const tagY = Math.max(padT + 8, Math.min(padB - 40, isoY - 40))
      ctx.fillStyle = '#FFDF6B'
      roundRect(ctx, padL + 8, tagY, tagW, 34, 17)
      ctx.fill()
      ctx.fillStyle = '#08111E'
      ctx.fillText(isoTag, padL + 24, tagY + 24)

      // Bottom anchor city ticks
      const sampleCount = 6
      ctx.fillStyle = '#94A3B8'
      ctx.font = '600 19px "PingFang SC", sans-serif'
      ctx.textAlign = 'center'
      for (let s = 0; s < sampleCount; s++) {
        const idx = Math.round((s / (sampleCount - 1)) * (n - 1))
        ctx.fillText(evaluations[idx].geo.shortName, xAt(idx), padB + 30)
      }
      ctx.textAlign = 'left'
    }

    // 4. Tier Distribution Summary Cards (4 unlocked tiers + locked)
    let curY = cY + cH + 30
    const tierBlocks: AtlasTierKey[] = ATLAS_TIER_ORDER.filter((tk) => summary.counts[tk] > 0)

    for (const tk of tierBlocks) {
      const meta = ATLAS_TIER_META[tk]
      const list = evaluations
        .filter((e) => e.unlockedTier === tk)
        .sort((a, b) => b.equivMultiple - a.equivMultiple)

      const maxPerRow = 5
      const rows = Math.min(2, Math.ceil(list.length / maxPerRow))
      const blockH = 66 + rows * 44 + 14
      if (curY + blockH > H - 96) break

      ctx.fillStyle = 'rgba(16, 29, 47, 0.88)'
      roundRect(ctx, 56, curY, W - 112, blockH, 22)
      ctx.fill()
      ctx.strokeStyle = meta.border
      ctx.lineWidth = 1.6
      ctx.stroke()

      // Tier header
      ctx.fillStyle = meta.color
      ctx.font = '900 26px "PingFang SC", sans-serif'
      ctx.fillText(`${meta.emoji} ${meta.label}（${list.length} 城）`, 82, curY + 42)

      ctx.fillStyle = 'rgba(203, 213, 225, 0.72)'
      ctx.font = '600 20px "PingFang SC", sans-serif'
      ctx.textAlign = 'right'
      ctx.fillText(meta.vibeTag, W - 82, curY + 41)
      ctx.textAlign = 'left'

      // City pills (with compact +1 upgrade years when applicable)
      const shown = list.slice(0, 8)
      let px = 82
      let py = curY + 66
      ctx.font = 'bold 20px "PingFang SC", sans-serif'
      for (const ev of shown) {
        const upHint =
          tk !== 'x7' && ev.upgrade1 && ev.upgrade1.yearsFromNow !== null
            ? ` ${formatUpgradeYears(ev.upgrade1.yearsFromNow)}↑`
            : ''
        const txt = `${ev.country.flag} ${ev.geo.shortName}${upHint}`
        const w = ctx.measureText(txt).width + 24
        if (px + w > W - 82) {
          px = 82
          py += 44
          if (py + 34 > curY + blockH) break
        }
        ctx.fillStyle = meta.softBg
        roundRect(ctx, px, py, w, 34, 17)
        ctx.fill()
        ctx.fillStyle = '#F8FAFC'
        ctx.fillText(txt, px + 12, py + 24)
        px += w + 8
      }

      if (list.length > shown.length) {
        const moreTxt = `+${list.length - shown.length}城`
        ctx.fillStyle = '#94A3B8'
        ctx.font = 'bold 19px "PingFang SC", sans-serif'
        ctx.fillText(moreTxt, Math.min(px + 4, W - 150), py + 24)
      }

      curY += blockH + 16
    }

    // 5. Minimal Editorial Footer
    ctx.fillStyle = 'rgba(148, 163, 184, 0.68)'
    ctx.font = '600 20px "PingFang SC", sans-serif'
    ctx.fillText('复利方舟 · 退休护照 × 全球等退休金额图（2000–2026 双桶真实回测）', 56, H - 46)

    setDataUrl(canvas.toDataURL('image/png'))
  }, [open, evaluations, summary, capitalUsd, currency, housingMode, disasterLabel, hideAmount])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 bg-black/82 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-[390px] max-h-[92dvh] rounded-3xl bg-[#0D1A2B] border border-white/15 overflow-hidden flex flex-col shadow-2xl">
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-black text-white">长按图片保存到相册</div>
            <div className="text-[11px] text-slate-300/75">可一键隐藏具体金额，发朋友圈不露底</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-white active:scale-90"
            aria-label="关闭"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 pt-3 pb-2 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setHideAmount((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold border transition-all ${
              hideAmount
                ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                : 'bg-amber-400/20 border-amber-300/45 text-amber-200'
            }`}
          >
            {hideAmount ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            <span>{hideAmount ? '隐私模式：已隐藏具体金额' : '完整模式：显示具体金额'}</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 pb-4">
          <canvas ref={canvasRef} className="hidden" />
          {dataUrl ? (
            <img
              src={dataUrl}
              alt="全球等退休金额图海报"
              className="w-full rounded-2xl border border-white/15 shadow-xl"
            />
          ) : (
            <div className="h-[460px] rounded-2xl bg-white/5 animate-pulse" />
          )}
        </div>
      </div>
    </div>
  )
}
