import React, { useRef, useState } from 'react'

interface ThumbOnlySliderProps {
  value: number
  min: number
  max: number
  step: number
  color?: string
  ariaLabel: string
  onChange: (nextVal: number) => void
  onDragChange?: (dragging: boolean) => void
}

/**
 * Mobile-safe slider that ONLY responds when the user grabs & drags the circular thumb handle.
 * Tapping or brushing the track bar while scrolling vertically will NEVER accidentally jump the value!
 */
export const ThumbOnlySlider: React.FC<ThumbOnlySliderProps> = ({
  value,
  min,
  max,
  step,
  color = '#FCD34D',
  ariaLabel,
  onChange,
  onDragChange,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null)
  const [dragging, setDragging] = useState(false)

  const setDragState = (next: boolean) => {
    setDragging(next)
    onDragChange?.(next)
  }

  const clamped = Math.max(min, Math.min(max, value))
  const ratio = max > min ? (clamped - min) / (max - min) : 0
  const pct = Math.max(0, Math.min(100, ratio * 100))

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0) return
    const rawRatio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    const rawVal = min + rawRatio * (max - min)
    const stepped = Math.round((rawVal - min) / step) * step + min
    const clean = Number(Math.max(min, Math.min(max, stepped)).toFixed(4))
    onChange(clean)
  }

  return (
    <div
      ref={trackRef}
      className="relative flex-1 h-8 flex items-center select-none pointer-events-none"
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={clamped}
    >
      {/* Passive visual track (pointer-events-none so vertical scroll never triggers a jump) */}
      <div className="w-full h-2 rounded-full bg-white/25 ring-1 ring-white/10 overflow-hidden">
        <div
          className="h-full rounded-full transition-[width] duration-75"
          style={{
            width: `${pct}%`,
            backgroundColor: color,
          }}
        />
      </div>

      {/* Interactive Thumb Knob ONLY — user must touch/grab this circle to drag */}
      <button
        type="button"
        tabIndex={0}
        aria-label={ariaLabel}
        onPointerDown={(e) => {
          e.stopPropagation()
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragState(true)
        }}
        onPointerMove={(e) => {
          if (!dragging) return
          e.stopPropagation()
          updateFromClientX(e.clientX)
        }}
        onPointerUp={(e) => {
          if (!dragging) return
          e.stopPropagation()
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
          setDragState(false)
        }}
        onPointerCancel={() => setDragState(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
            e.preventDefault()
            onChange(Number(Math.min(max, clamped + step).toFixed(4)))
          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
            e.preventDefault()
            onChange(Number(Math.max(min, clamped - step).toFixed(4)))
          }
        }}
        style={{
          left: `${pct}%`,
          touchAction: 'none',
        }}
        className={`pointer-events-auto absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-full focus:outline-none cursor-grab active:cursor-grabbing`}
      >
        <span
          className={`block rounded-full border-2 border-slate-950 shadow-[0_2px_10px_rgba(0,0,0,0.55)] transition-transform ${
            dragging ? 'w-5 h-5 scale-115 ring-4 ring-white/30' : 'w-4 h-4'
          }`}
          style={{ backgroundColor: color }}
        />
      </button>
    </div>
  )
}
