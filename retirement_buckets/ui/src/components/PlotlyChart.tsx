import React, { useEffect, useRef } from 'react'
// @ts-expect-error plotly dist min lacks bundled ts types
import Plotly from 'plotly.js-dist-min'

interface PlotlyChartProps {
  data: any[]
  layout?: Record<string, any>
  config?: Record<string, any>
  className?: string
  height?: number
}

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = {},
  config = {},
  className = '',
  height = 340,
}) => {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current as any
    if (!el) return
    const mergedLayout = {
      font: {
        family: 'Inter, -apple-system, "PingFang SC", sans-serif',
        size: 12,
        color: '#44403C',
      },
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: '#FFFFFF',
      margin: { t: 28, r: 20, b: 42, l: 58 },
      height,
      hoverlabel: {
        bgcolor: '#1C1917',
        font: { color: '#FFFFFF', family: 'JetBrains Mono, monospace', size: 11 },
        bordercolor: '#1C1917',
      },
      ...layout,
    }
    const mergedConfig = {
      displayModeBar: false,
      responsive: true,
      ...config,
    }
    Plotly.react(el, data, mergedLayout, mergedConfig)
    return () => {
      try {
        Plotly.purge(el)
      } catch {}
    }
  }, [data, layout, config, height])

  return <div ref={ref} className={`w-full ${className}`} />
}
