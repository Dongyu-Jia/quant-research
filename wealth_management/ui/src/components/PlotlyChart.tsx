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
    const el = ref.current
    if (!el) return
    const mergedLayout = {
      font: {
        family: 'Inter, -apple-system, "PingFang SC", sans-serif',
        size: 12,
        color: '#334155',
      },
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: '#FFFFFF',
      margin: { t: 28, r: 20, b: 44, l: 56 },
      height,
      hoverlabel: {
        bgcolor: '#0F172A',
        font: { color: '#FFFFFF', family: 'JetBrains Mono, monospace', size: 11 },
        bordercolor: '#0F172A',
      },
      ...layout,
    }
    const mergedConfig = {
      displayModeBar: false,
      responsive: true,
      ...config,
    }
    Plotly.react(el, data, mergedLayout, mergedConfig)

    const onResize = () => {
      if (ref.current) Plotly.Plots.resize(ref.current)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
    }
  }, [data, layout, config, height])

  return <div ref={ref} className={`w-full ${className}`} style={{ minHeight: height }} />
}
