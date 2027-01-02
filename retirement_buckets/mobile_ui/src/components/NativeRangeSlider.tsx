import React from 'react'

interface NativeRangeSliderProps {
  value: number
  min: number
  max: number
  step: number
  color?: string
  ariaLabel: string
  onChange: (nextVal: number) => void
}

/**
 * Tactile native range slider: tap anywhere on the bar or drag smoothly from anywhere.
 * Uses a generous vertical touch target (36px) so mobile Safari / WeChat sliders feel effortless.
 */
export const NativeRangeSlider: React.FC<NativeRangeSliderProps> = ({
  value,
  min,
  max,
  step,
  color = '#FFDF6B',
  ariaLabel,
  onChange,
}) => {
  const clamped = Math.max(min, Math.min(max, value))
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0

  return (
    <div className="relative flex-1 h-9 flex items-center">
      {/* Visual filled track behind native range */}
      <div className="pointer-events-none w-full h-2 rounded-full bg-white/22 ring-1 ring-white/10 overflow-hidden">
        <div
          className="h-full rounded-full"
          style={{
            width: `${Math.max(0, Math.min(100, pct))}%`,
            backgroundColor: color,
          }}
        />
      </div>

      {/* Native full-bar interactive range input */}
      <input
        type="range"
        aria-label={ariaLabel}
        min={min}
        max={max}
        step={step}
        value={clamped}
        onChange={(e) => onChange(Number(e.target.value))}
        className="atlas-range absolute inset-0 w-full h-full m-0 cursor-pointer"
        style={{ ['--thumb-color' as string]: color }}
      />
    </div>
  )
}
