import React, { useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, X } from 'lucide-react'
import {
  ASSET_FRIENDLY,
  type CitySpec,
  type CountrySpec,
  type CurrencyMode,
  type DisasterOption,
  type TierSpec,
} from '../data/worldConfig'

interface SharePosterModalProps {
  open: boolean
  onClose: () => void
  country: CountrySpec
  city: CitySpec
  tier: TierSpec
  disaster: DisasterOption
  personaTitle: string
  annualUsd: number
  schemeLabel: string
  minCapitalUsd: number
  homePriceUsd: number
  housingMode: 'rent' | 'buy'
  divCoveragePct: number
  effectiveWeights: Record<string, number>
  extraUsd: number
  blendedCagr: number
  endWealthUsd: number
  currency: CurrencyMode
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

export const SharePosterModal: React.FC<SharePosterModalProps> = ({
  open,
  onClose,
  country,
  city,
  tier,
  effectiveWeights,
  blendedCagr,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [dataUrl, setDataUrl] = useState<string>('')
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)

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

    const drawPoster = (bgImg: HTMLImageElement | null) => {
      // Full-bleed painted scene backdrop
      if (bgImg) {
        const imgAspect = bgImg.width / Math.max(bgImg.height, 1)
        const canAspect = W / H
        let sx = 0
        let sy = 0
        let sw = bgImg.width
        let sh = bgImg.height
        if (imgAspect > canAspect) {
          sw = bgImg.height * canAspect
          sx = (bgImg.width - sw) * 0.5
        } else {
          sh = bgImg.width / canAspect
          sy = (bgImg.height - sh) * 0.5
        }
        ctx.drawImage(bgImg, sx, sy, sw, sh, 0, 0, W, H)
      } else {
        const g = ctx.createLinearGradient(0, 0, 0, H)
        g.addColorStop(0, '#1E293B')
        g.addColorStop(0.5, '#0F172A')
        g.addColorStop(1, '#020617')
        ctx.fillStyle = g
        ctx.fillRect(0, 0, W, H)
      }

      // Light editorial scrim leaving center & artwork bright and vibrant
      const scrim = ctx.createLinearGradient(0, 0, 0, H)
      scrim.addColorStop(0, 'rgba(9, 13, 22, 0.46)')
      scrim.addColorStop(0.24, 'rgba(9, 13, 22, 0.08)')
      scrim.addColorStop(0.64, 'rgba(9, 13, 22, 0.12)')
      scrim.addColorStop(0.82, 'rgba(9, 13, 22, 0.48)')
      scrim.addColorStop(1, 'rgba(9, 13, 22, 0.68)')
      ctx.fillStyle = scrim
      ctx.fillRect(0, 0, W, H)

      // Top passport pill (borderless translucent glass, zero wealth-tier leakage)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.34)'
      roundRect(ctx, 56, 54, 340, 50, 25)
      ctx.fill()
      ctx.fillStyle = '#FFFFFF'
      ctx.font = 'bold 24px "PingFang SC", sans-serif'
      ctx.fillText(`🛂 退休护照 · ${country.flag} ${city.name}`, 80, 88, 292)

      // Subtle passport stamp top right
      ctx.save()
      ctx.translate(766, 110)
      ctx.rotate(-0.11)
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.72)'
      ctx.lineWidth = 3
      roundRect(ctx, -86, -36, 172, 72, 14)
      ctx.stroke()
      ctx.fillStyle = 'rgba(15, 23, 42, 0.32)'
      ctx.fill()
      ctx.fillStyle = '#FDA4AF'
      ctx.font = '900 25px "PingFang SC", sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText(city.stampCode, 0, -3)
      ctx.font = 'bold 18px "PingFang SC", sans-serif'
      ctx.fillText('退休宣言', 0, 24)
      ctx.restore()
      ctx.textAlign = 'left'

      // First-person viral declaration directly over sky (use short city name before "/" + hard maxWidth so it NEVER overflows!)
      const shortCityName = city.name.split('/')[0].trim()
      ctx.shadowColor = 'rgba(0,0,0,0.52)'
      ctx.shadowBlur = 18
      ctx.fillStyle = '#FDE68A'
      ctx.font = 'bold 28px "PingFang SC", sans-serif'
      ctx.fillText('AGI 来了，我已经选好退休目的地：', 56, 192, 788)
      ctx.fillStyle = '#FFFFFF'
      ctx.font = '900 68px "PingFang SC", sans-serif'
      ctx.fillText(`我要在 ${country.flag} ${shortCityName} 退休`, 56, 276, 788)
      ctx.font = 'bold 26px "PingFang SC", sans-serif'
      ctx.fillStyle = '#6EE7B7'
      ctx.fillText(`✨ ${city.poeticLine}`, 56, 330, 788)
      ctx.shadowBlur = 0

      // Compact 3-column, translucent, borderless bottom Portfolio Holdings Card (maximizes scenic artwork!)
      const topAssets = Object.entries(effectiveWeights)
        .filter(([, w]) => w >= 0.005)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 9)
      const cols = 3
      const rowsCount = Math.ceil(topAssets.length / cols)
      const rowStep = 52
      const pillH = 42
      const boxX = 68
      const boxW = 764
      const bannerH = 92
      const bannerY = H - 36 - bannerH
      const cardH = 74 + rowsCount * rowStep + 10
      const cardY = bannerY - 14 - cardH

      ctx.fillStyle = 'rgba(15, 23, 42, 0.42)'
      roundRect(ctx, boxX, cardY, boxW, cardH, 24)
      ctx.fill()

      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = 8
      ctx.fillStyle = '#FFFFFF'
      ctx.font = '900 24px "PingFang SC", sans-serif'
      ctx.fillText('🧺 我的永续退休持仓配方', boxX + 24, cardY + 42)
      ctx.shadowBlur = 0

      const padX = 24
      const pillGap = 12
      const pillW = (boxW - padX * 2 - pillGap * (cols - 1)) / cols
      topAssets.forEach(([tk, w], idx) => {
        const col = idx % cols
        const row = Math.floor(idx / cols)
        const x = boxX + padX + col * (pillW + pillGap)
        const y = cardY + 60 + row * rowStep
        const info = ASSET_FRIENDLY[tk]
        ctx.fillStyle = 'rgba(255, 255, 255, 0.11)'
        roundRect(ctx, x, y, pillW, pillH, 12)
        ctx.fill()
        ctx.fillStyle = '#FFFFFF'
        ctx.font = 'bold 18px "PingFang SC", sans-serif'
        ctx.fillText(
          `${info?.emoji || '📦'} ${info?.short || tk}`,
          x + 11,
          y + Math.round(pillH * 0.66),
          pillW - 66
        )
        ctx.fillStyle = info?.color || '#34D399'
        ctx.font = '900 20px "PingFang SC", sans-serif'
        ctx.textAlign = 'right'
        ctx.fillText(`${Math.round(w * 100)}%`, x + pillW - 11, y + Math.round(pillH * 0.67))
        ctx.textAlign = 'left'
      })

      // Compact borderless translucent backtest highlight banner
      ctx.fillStyle = 'rgba(15, 23, 42, 0.44)'
      roundRect(ctx, boxX, bannerY, boxW, bannerH, 22)
      ctx.fill()

      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = 8
      ctx.fillStyle = '#FDE047'
      ctx.font = '900 27px "PingFang SC", sans-serif'
      ctx.fillText(
        `领完生活费、扣完通胀后仍年化 +${(blendedCagr * 100).toFixed(1)}%`,
        boxX + 24,
        bannerY + 42,
        boxW - 48
      )
      ctx.fillStyle = 'rgba(241, 245, 249, 0.92)'
      ctx.font = 'bold 19px "PingFang SC", sans-serif'
      ctx.fillText(
        '2000–2026 历史回测：穿越三次大股灾 · 18/18 周期全扛住',
        boxX + 24,
        bannerY + 74,
        boxW - 48
      )
      ctx.shadowBlur = 0

      setDataUrl(canvas.toDataURL('image/png'))
    }

    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => drawPoster(img)
    img.onerror = () => drawPoster(null)
    img.src = city.tierImages[tier.id] || city.image
  }, [
    open,
    country,
    city,
    tier,
    effectiveWeights,
    blendedCagr,
  ])

  if (!open) return null

  const holdingsText = Object.entries(effectiveWeights)
    .filter(([, w]) => w >= 0.005)
    .sort((a, b) => b[1] - a[1])
    .map(([tk, w]) => `${ASSET_FRIENDLY[tk]?.short || tk} ${Math.round(w * 100)}%`)
    .join(' + ')

  const shareText = `🛂 AGI 来了，你准备好退休了吗？
🌍 我要在 ${country.flag}${city.name} 退休！
🧺 我的永续退休持仓：${holdingsText}
📈 2000–2026 历史回测：领完生活费、扣完通胀后仍年化 +${(blendedCagr * 100).toFixed(1)}%，18/18 周期全扛住！
🔥 努力吧少年！来测测你的退休护照～`

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(shareText)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const handleDownload = async () => {
    const canvas = canvasRef.current
    const safeCity = city.name.replace(/[/\\:*?"<>|]/g, '-')
    const filename = `退休护照-${safeCity}.png`

    const triggerBlobDownload = (blob: Blob) => {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 2000)
      setSaved(true)
      setTimeout(() => setSaved(false), 2200)
    }

    if (canvas && canvas.toBlob) {
      canvas.toBlob(async (blob) => {
        if (!blob) return
        // On iOS/Android mobile browsers that support native file sharing, offer Save-to-Photos / Share sheet directly
        try {
          const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent)
          const file = new File([blob], filename, { type: 'image/png' })
          if (
            isMobile &&
            typeof navigator.canShare === 'function' &&
            navigator.canShare({ files: [file] })
          ) {
            await navigator.share({
              files: [file],
              title: `退休护照 · ${city.name}`,
              text: shareText,
            })
            setSaved(true)
            setTimeout(() => setSaved(false), 2200)
            return
          }
        } catch {
          // User cancelled share sheet or browser rejected; fall through to direct file download
        }
        triggerBlobDownload(blob)
      }, 'image/png')
      return
    }

    if (!dataUrl) return
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = filename
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setSaved(true)
    setTimeout(() => setSaved(false), 2200)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[390px] rounded-3xl bg-slate-900/95 border border-white/15 p-4 shadow-2xl space-y-3 max-h-[92vh] overflow-y-auto text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="text-sm font-black">📸 你的专属风景退休护照</div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <canvas ref={canvasRef} className="hidden" />
        {dataUrl && (
          <img
            src={dataUrl}
            alt="退休护照分享海报"
            className="w-full rounded-2xl border border-white/15 shadow-xl"
          />
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center justify-center gap-1.5 rounded-full bg-rose-500 hover:bg-rose-400 text-white py-3 text-xs font-black active:scale-95 transition-transform"
          >
            {saved ? <Check className="w-4 h-4 text-white" /> : <Download className="w-4 h-4" />}
            {saved ? '已保存高清图' : '下载高清图片'}
          </button>
          <button
            type="button"
            onClick={handleCopyText}
            className="flex items-center justify-center gap-1.5 rounded-full bg-white/15 border border-white/20 text-white py-3 text-xs font-extrabold active:scale-95 transition-transform"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            {copied ? '已复制文案' : '复制战绩文案'}
          </button>
        </div>
        <p className="text-center text-[11px] text-slate-400">
          电脑端一键下载 PNG；手机端也可长按上方图片直接存入相册
        </p>
      </div>
    </div>
  )
}
