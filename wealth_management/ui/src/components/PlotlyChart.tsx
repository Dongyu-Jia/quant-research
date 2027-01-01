import React, { useEffect, useRef } from 'react'
// @ts-expect-error plotly dist min lacks bundled ts types
import Plotly from 'plotly.js-dist-min'

interface PlotlyChartProps {
  data: any[]
  layout?: Record<string, any>
  config?: Record<string, any>
  className?: string
  height?: number
  onPointClick?: (point: { x: any; y: any; pointIndex: number }) => void
}

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = {},
  config = {},
  className = '',
  height = 340,
  onPointClick,
}) => {
  const ref = useRef<HTMLDivElement>(null)
  const clickCbRef = useRef(onPointClick)
  clickCbRef.current = onPointClick

  useEffect(() => {
    const el = ref.current as any
    if (!el) return

    let lastWidth = 0
    const renderChart = () => {
      const w = el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 800)
      lastWidth = w
      const isMobile = w < 560
      const baseMargin = { t: 28, r: 20, b: 44, l: 56, ...(layout.margin || {}) }
      const hasTopLegend = Boolean(
        layout.legend && (layout.legend.y === undefined || layout.legend.y >= 0.9)
      )
      const mobileMargin = isMobile
        ? {
            t: hasTopLegend ? Math.max(baseMargin.t, 56) : Math.min(baseMargin.t, 32),
            r: Math.min(baseMargin.r, 12),
            b: Math.max(baseMargin.b, 54),
            l: Math.min(baseMargin.l, 50),
          }
        : baseMargin

      const responsiveHeight = isMobile ? Math.min(height, Math.max(250, Math.round(height * 0.92))) : height

      const mergedLayout: Record<string, any> = {
        font: {
          family: 'Inter, -apple-system, "PingFang SC", sans-serif',
          size: isMobile ? 10 : 12,
          color: '#334155',
        },
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: '#FFFFFF',
        autosize: true,
        hoverlabel: {
          bgcolor: '#0F172A',
          font: { color: '#FFFFFF', family: 'JetBrains Mono, monospace', size: isMobile ? 10 : 11 },
          bordercolor: '#0F172A',
        },
        ...layout,
        xaxis: { automargin: true, ...(layout.xaxis || {}) },
        yaxis: { automargin: true, ...(layout.yaxis || {}) },
        margin: mobileMargin,
        height: responsiveHeight,
      }

      if (isMobile && mergedLayout.legend) {
        const isBottomLegend = typeof mergedLayout.legend.y === 'number' && mergedLayout.legend.y < 0
        mergedLayout.legend = {
          ...mergedLayout.legend,
          orientation: 'h',
          x: 0,
          y: isBottomLegend ? mergedLayout.legend.y : 1.03,
          yanchor: isBottomLegend ? 'top' : 'bottom',
          font: { ...(mergedLayout.legend.font || {}), size: 9.5 },
        }
      }

      const mergedConfig = {
        displayModeBar: false,
        responsive: true,
        scrollZoom: false,
        ...config,
      }
      Plotly.react(el, data, mergedLayout, mergedConfig)
    }

    renderChart()

    if (typeof el.removeAllListeners === 'function') {
      el.removeAllListeners('plotly_click')
    }
    if (clickCbRef.current && typeof el.on === 'function') {
      el.on('plotly_click', (ev: any) => {
        const pt = ev?.points?.[0]
        if (pt && clickCbRef.current) {
          clickCbRef.current({ x: pt.x, y: pt.y, pointIndex: pt.pointIndex })
        }
      })
    }

    let resizeTimer: number | null = null
    const scheduleResize = () => {
      if (!ref.current) return
      const nextW = ref.current.clientWidth
      if (nextW <= 0 || Math.abs(nextW - lastWidth) < 4) return
      if (resizeTimer) window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        if (ref.current) {
          renderChart()
          try {
            Plotly.Plots.resize(ref.current)
          } catch {}
        }
      }, 120)
    }

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(scheduleResize)
      ro.observe(el)
    }
    window.addEventListener('resize', scheduleResize)

    return () => {
      if (resizeTimer) window.clearTimeout(resizeTimer)
      if (ro) ro.disconnect()
      window.removeEventListener('resize', scheduleResize)
    }
  }, [data, layout, config, height])

  return (
    <div
      ref={ref}
      className={`w-full min-w-0 overflow-hidden ${className}`}
      style={{ minHeight: Math.min(height, 230) }}
    />
  )
}
