import React, { useEffect, useRef } from 'react'
import type { AtmosphereType } from '../data/worldConfig'

interface CanvasAtmosphereProps {
  mode: AtmosphereType
  intensity?: number // 1.0 default; higher speeds up warp stars when dragging extra capital!
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  alpha: number
  phase: number
  rot: number
  vrot: number
  hue: string
  life: number
  maxLife: number
}

/**
 * Real-time 60fps HTML5 Canvas atmospheric physics layer:
 * - Sakura petals with 3D wind drift & petal spin
 * - Floating warm sky lanterns with soft radial bloom
 * - Sunlit ocean glints & golden dust motes
 * - City twilight bokeh & alpine snowflakes
 * - Rising golden champagne effervescence
 * - Multi-depth rain streaks, puddle splash rings, lightning sheet flash & rising noodle-stall steam
 * - Warp-speed compounding starlight streaks for the Extra Capital Rocket Bucket
 */
export const CanvasAtmosphere: React.FC<CanvasAtmosphereProps> = ({
  mode,
  intensity = 1.0,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const intensityRef = useRef(intensity)
  intensityRef.current = intensity

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let rafId = 0
    let width = 0
    let height = 0

    const resize = () => {
      const parent = canvas.parentElement
      const rect = parent ? parent.getBoundingClientRect() : { width: 420, height: 840 }
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = Math.max(rect.width, 320)
      height = Math.max(rect.height, 480)
      canvas.width = Math.floor(width * dpr)
      canvas.height = Math.floor(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    resize()
    window.addEventListener('resize', resize)

    const particles: Particle[] = []
    const isRain =
      mode === 'rain_neon' ||
      mode === 'rain_steam' ||
      mode === 'rain_cozy' ||
      mode === 'rain_shield'

    const count =
      mode === 'sakura'
        ? 34
        : mode === 'lanterns'
        ? 18
        : isRain
        ? 78
        : mode === 'warp_stars'
        ? 64
        : 36

    const spawn = (randomY = true): Particle => {
      const x = Math.random() * width
      const y = randomY ? Math.random() * height : -20
      if (mode === 'sakura') {
        return {
          x: Math.random() * (width + 120),
          y: randomY ? Math.random() * height : -15,
          vx: -0.55 - Math.random() * 0.7,
          vy: 0.75 + Math.random() * 0.95,
          size: 5 + Math.random() * 6,
          alpha: 0.55 + Math.random() * 0.4,
          phase: Math.random() * Math.PI * 2,
          rot: Math.random() * Math.PI * 2,
          vrot: (Math.random() - 0.5) * 0.04,
          hue: Math.random() > 0.4 ? '#FBCFE8' : '#F9A8D4',
          life: 0,
          maxLife: 1,
        }
      }
      if (mode === 'lanterns') {
        return {
          x,
          y: randomY ? Math.random() * height : height + 30,
          vx: (Math.random() - 0.5) * 0.25,
          vy: -0.25 - Math.random() * 0.45,
          size: 7 + Math.random() * 11,
          alpha: 0.45 + Math.random() * 0.45,
          phase: Math.random() * Math.PI * 2,
          rot: 0,
          vrot: 0,
          hue: Math.random() > 0.35 ? '#FBBF24' : '#FB923C',
          life: 0,
          maxLife: 1,
        }
      }
      if (mode === 'snow_bokeh') {
        return {
          x,
          y,
          vx: (Math.random() - 0.5) * 0.4,
          vy: 0.5 + Math.random() * 1.1,
          size: 2 + Math.random() * 4.5,
          alpha: 0.35 + Math.random() * 0.55,
          phase: Math.random() * Math.PI * 2,
          rot: 0,
          vrot: 0,
          hue: '#FFFFFF',
          life: 0,
          maxLife: 1,
        }
      }
      if (mode === 'champagne') {
        return {
          x,
          y: randomY ? Math.random() * height : height + 10,
          vx: (Math.random() - 0.5) * 0.22,
          vy: -0.6 - Math.random() * 1.2,
          size: 2 + Math.random() * 4.2,
          alpha: 0.35 + Math.random() * 0.55,
          phase: Math.random() * Math.PI * 2,
          rot: 0,
          vrot: 0,
          hue: Math.random() > 0.3 ? '#FDE68A' : '#FFFFFF',
          life: 0,
          maxLife: 1,
        }
      }
      if (mode === 'warp_stars') {
        return {
          x,
          y: randomY ? Math.random() * height : height + 10,
          vx: (Math.random() - 0.5) * 0.15,
          vy: -1.4 - Math.random() * 2.8,
          size: 1.5 + Math.random() * 2.6,
          alpha: 0.45 + Math.random() * 0.55,
          phase: Math.random() * Math.PI * 2,
          rot: 0,
          vrot: 0,
          hue: Math.random() > 0.4 ? '#FDE68A' : '#A5B4FC',
          life: 0,
          maxLife: 1,
        }
      }
      if (isRain) {
        return {
          x: Math.random() * (width + 140),
          y: randomY ? Math.random() * height : -30,
          vx: -2.4 - Math.random() * 1.5,
          vy: 10.5 + Math.random() * 7.5,
          size: 14 + Math.random() * 16,
          alpha: 0.22 + Math.random() * 0.36,
          phase: Math.random() * Math.PI * 2,
          rot: 0,
          vrot: 0,
          hue: mode === 'rain_neon' ? '#93C5FD' : '#CBD5E1',
          life: 0,
          maxLife: 1,
        }
      }
      // ocean_glint, golden_motes, city_bokeh
      const palette =
        mode === 'city_bokeh'
          ? ['#FDE68A', '#F472B6', '#38BDF8', '#FFFFFF']
          : mode === 'ocean_glint'
          ? ['#E0F2FE', '#FEF08A', '#5EEAD4', '#FFFFFF']
          : ['#FEF3C7', '#FDE68A', '#FFFFFF']
      return {
        x,
        y,
        vx: (Math.random() - 0.5) * 0.28,
        vy: -0.15 - Math.random() * 0.32,
        size: mode === 'city_bokeh' ? 6 + Math.random() * 16 : 2.5 + Math.random() * 5.5,
        alpha: 0.2 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
        rot: 0,
        vrot: 0,
        hue: palette[Math.floor(Math.random() * palette.length)],
        life: 0,
        maxLife: 1,
      }
    }

    for (let i = 0; i < count; i++) particles.push(spawn(true))

    // Extra steam puffs for noodle stall / cozy home soup
    const steams: Particle[] = []
    if (mode === 'rain_steam' || mode === 'rain_cozy') {
      for (let i = 0; i < 16; i++) {
        steams.push({
          x: width * (0.32 + Math.random() * 0.36),
          y: height * (0.48 + Math.random() * 0.28),
          vx: (Math.random() - 0.5) * 0.35,
          vy: -0.45 - Math.random() * 0.55,
          size: 24 + Math.random() * 32,
          alpha: 0.08 + Math.random() * 0.14,
          phase: Math.random() * Math.PI * 2,
          rot: 0,
          vrot: 0,
          hue: '#FFFBEB',
          life: Math.random(),
          maxLife: 1,
        })
      }
    }

    let t = 0
    let lightningAlpha = 0

    const render = () => {
      t += 0.016
      ctx.clearRect(0, 0, width, height)

      // Occasional soft atmospheric lightning flash during storm modes
      if (isRain && mode !== 'rain_cozy') {
        if (lightningAlpha > 0.005) {
          ctx.fillStyle = `rgba(224, 242, 254, ${lightningAlpha.toFixed(3)})`
          ctx.fillRect(0, 0, width, height)
          lightningAlpha *= 0.86
        } else if (Math.random() < 0.0035) {
          lightningAlpha = 0.22
        }
      }

      // Golden luxury shield dome shimmer for 100% bear-market luxury mode
      if (mode === 'rain_shield') {
        const pulse = 0.16 + 0.08 * Math.sin(t * 2.1)
        const grad = ctx.createRadialGradient(
          width * 0.5,
          height * 0.45,
          width * 0.15,
          width * 0.5,
          height * 0.45,
          width * 0.62
        )
        grad.addColorStop(0, 'rgba(253, 224, 71, 0)')
        grad.addColorStop(0.82, `rgba(250, 204, 21, ${pulse.toFixed(3)})`)
        grad.addColorStop(1, 'rgba(253, 224, 71, 0)')
        ctx.fillStyle = grad
        ctx.fillRect(0, 0, width, height)
      }

      // Rising luminous steam wisps for noodle stall / home soup
      if (steams.length) {
        for (const s of steams) {
          s.y += s.vy
          s.x += s.vx + Math.sin(t * 1.4 + s.phase) * 0.35
          s.life += 0.005
          if (s.life >= 1 || s.y < height * 0.18) {
            s.x = width * (0.32 + Math.random() * 0.36)
            s.y = height * (0.58 + Math.random() * 0.16)
            s.life = 0
          }
          const env = Math.sin(s.life * Math.PI)
          const r = s.size * (0.8 + s.life * 0.7)
          const g = ctx.createRadialGradient(s.x, s.y, 1, s.x, s.y, r)
          g.addColorStop(0, `rgba(255, 251, 235, ${(s.alpha * env).toFixed(3)})`)
          g.addColorStop(1, 'rgba(255, 251, 235, 0)')
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(s.x, s.y, r, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      const speedMult = mode === 'warp_stars' ? Math.max(0.8, intensityRef.current) : 1.0

      for (const p of particles) {
        if (mode === 'sakura') {
          p.x += p.vx + Math.sin(t * 1.5 + p.phase) * 0.45
          p.y += p.vy
          p.rot += p.vrot
          if (p.y > height + 20 || p.x < -30) {
            Object.assign(p, spawn(false))
          }
          ctx.save()
          ctx.translate(p.x, p.y)
          ctx.rotate(p.rot)
          ctx.globalAlpha = p.alpha
          ctx.fillStyle = p.hue
          ctx.beginPath()
          ctx.ellipse(0, 0, p.size, p.size * 0.52, 0, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        } else if (mode === 'lanterns') {
          p.x += p.vx + Math.sin(t * 0.8 + p.phase) * 0.22
          p.y += p.vy
          if (p.y < -40) Object.assign(p, spawn(false))
          const flicker = 0.75 + 0.25 * Math.sin(t * 3.1 + p.phase)
          const glowR = p.size * 3.0
          const g = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, glowR)
          g.addColorStop(0, `rgba(254, 240, 138, ${(p.alpha * flicker).toFixed(3)})`)
          g.addColorStop(0.4, `rgba(251, 146, 60, ${(p.alpha * 0.45 * flicker).toFixed(3)})`)
          g.addColorStop(1, 'rgba(251, 146, 60, 0)')
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(p.x, p.y, glowR, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = `rgba(255, 251, 235, ${(0.85 * flicker).toFixed(3)})`
          ctx.beginPath()
          ctx.ellipse(p.x, p.y, p.size * 0.36, p.size * 0.5, 0, 0, Math.PI * 2)
          ctx.fill()
        } else if (isRain) {
          p.x += p.vx
          p.y += p.vy
          if (p.y > height + 20 || p.x < -30) {
            Object.assign(p, spawn(false))
          }
          ctx.strokeStyle = p.hue
          ctx.globalAlpha = p.alpha
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.moveTo(p.x, p.y)
          ctx.lineTo(p.x + p.vx * 1.15, p.y + p.vy * 1.15)
          ctx.stroke()
        } else if (mode === 'warp_stars') {
          p.y += p.vy * speedMult
          p.x += p.vx
          if (p.y < -30) Object.assign(p, spawn(false))
          const streak = Math.min(36, 4 + speedMult * 8)
          ctx.strokeStyle = p.hue
          ctx.globalAlpha = p.alpha
          ctx.lineWidth = p.size * 0.75
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(p.x, p.y)
          ctx.lineTo(p.x, p.y + streak)
          ctx.stroke()
        } else {
          // bokeh, ocean glint, golden motes, snow, champagne
          p.x += p.vx + Math.sin(t + p.phase) * 0.18
          p.y += p.vy
          if (p.y < -25) {
            p.y = height + 15
            p.x = Math.random() * width
          } else if (p.y > height + 25) {
            p.y = -15
            p.x = Math.random() * width
          }
          const twinkle = 0.45 + 0.55 * Math.sin(t * 2.4 + p.phase)
          const r = p.size
          const g = ctx.createRadialGradient(p.x, p.y, 0.5, p.x, p.y, r * 2.2)
          g.addColorStop(0, p.hue)
          g.addColorStop(1, 'rgba(255,255,255,0)')
          ctx.globalAlpha = p.alpha * twinkle
          ctx.fillStyle = g
          ctx.beginPath()
          ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      ctx.globalAlpha = 1
      if (!reduced) {
        rafId = requestAnimationFrame(render)
      }
    }

    render()

    return () => {
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
    }
  }, [mode])

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 w-full h-full z-10"
      aria-hidden="true"
    />
  )
}
