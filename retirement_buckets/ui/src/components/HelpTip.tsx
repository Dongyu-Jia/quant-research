import React, { useRef, useState } from 'react'
import { HelpCircle } from 'lucide-react'

interface HelpTipProps {
  text: string
  align?: 'left' | 'center' | 'right'
  widthClass?: string
}

/**
 * Clean, zero-clutter hover/focus `?` tooltip with automatic top/bottom flip
 * so tooltips near the top of the viewport never clip against the top edge.
 */
export const HelpTip: React.FC<HelpTipProps> = ({
  text,
  align = 'center',
  widthClass = 'w-64',
}) => {
  const [open, setOpen] = useState(false)
  const [openBelow, setOpenBelow] = useState(false)
  const btnRef = useRef<HTMLButtonElement | null>(null)

  const show = () => {
    if (btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect()
      setOpenBelow(rect.top < 150)
    }
    setOpen(true)
  }

  const posClass =
    align === 'left'
      ? 'left-0'
      : align === 'right'
      ? 'right-0'
      : 'left-1/2 -translate-x-1/2'

  const vertClass = openBelow ? 'top-full mt-2' : 'bottom-full mb-2'

  return (
    <span
      className="relative inline-flex items-center align-middle ml-1"
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={btnRef}
        type="button"
        aria-label="查看说明"
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation()
          if (open) setOpen(false)
          else show()
        }}
        className="inline-flex items-center justify-center text-stone-400 hover:text-pine focus:text-pine focus:outline-none transition-colors"
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>
      {open && (
        <span
          role="tooltip"
          className={`absolute ${vertClass} ${posClass} ${widthClass} z-50 rounded-lg bg-stone-900/95 text-stone-100 text-[11px] leading-relaxed font-normal px-3 py-2 shadow-lg pointer-events-none whitespace-normal text-left`}
        >
          {text}
        </span>
      )}
    </span>
  )
}
