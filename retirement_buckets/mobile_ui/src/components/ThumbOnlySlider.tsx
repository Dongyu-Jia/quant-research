import React from 'react'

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
 * Restored smooth native range slider (tap anywhere on the bar or drag smoothly from anywhere).
 * Preserves the original component API so all Passport & Atlas sliders share one silky mobile feel.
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
  const clamped = Math.max(min, Math.min(max, value))
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0

  return (
    <div className="relative flex-1 h-9 flex items-center">
      <div className="pointer-events-none w-full h-2 rounded-full bg-white/22 ring-1 ring-white/10 overflow-hidden">
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.max(0, Math.min(100, pct))}%`,
            backgroundColor: color,
          }}
        />
      </div>

      <input
        type="range"
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={step}
        value={clamped}
        onPointerDown={() => onDragChange?.(true)}
        onPointerUp={() => onDragChange?.(false)}
        onPointerCancel={() => onDragChange?.(false)}
        onTouchStart={() => onDragChange?.(true)}
        onTouchEnd={() => onDragChange?.(false)}
        onChange={(e) => onChange(Number(e.target.value))}
        className="atlas-range absolute inset-0 w-full h-full m-0 cursor-pointer"
        style={{ ['--thumb-color' as string]: color }}
      />
    </div>
  )
}
