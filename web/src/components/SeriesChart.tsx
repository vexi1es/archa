import { useEffect, useRef } from 'react'
import uPlot from 'uplot'
import type { SeriesPoint } from '../api/types'

/** NDVI (left axis, fixed −0.2…1.0) and NBR (right axis, fixed −0.6…1.0) by summer; the band marks year−1 → year. */
export default function SeriesChart({ series, breakYear, prevYear }: { series: SeriesPoint[]; breakYear: number; prevYear: number }) {
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!el.current) return
    const xs = series.map((s) => s.year)
    const data: uPlot.AlignedData = [xs, series.map((s) => s.ndvi), series.map((s) => s.nbr)]
    const opts: uPlot.Options = {
      width: el.current.clientWidth || 320,
      height: 170,
      legend: { show: true },
      cursor: { drag: { x: false, y: false } },
      scales: { x: { time: false }, ndvi: { range: [-0.2, 1] }, nbr: { range: [-0.6, 1] } },
      axes: [
        { stroke: '#a3ada6', grid: { stroke: '#262d29' }, ticks: { stroke: '#262d29' }, values: (_u, v) => v.map((x) => String(x)) },
        { scale: 'ndvi', stroke: '#a3ada6', grid: { stroke: '#262d29' }, size: 40 },
        { scale: 'nbr', side: 1, stroke: '#a3ada6', grid: { show: false }, size: 40 },
      ],
      series: [
        { label: 'Summer' },
        { label: 'NDVI', scale: 'ndvi', stroke: '#C8F36A', width: 2, points: { show: true, size: 6 }, spanGaps: false },
        { label: 'NBR', scale: 'nbr', stroke: '#56B4E9', width: 1.5, dash: [4, 3], points: { show: true, size: 5 }, spanGaps: false },
      ],
      hooks: {
        drawClear: [
          (u) => {
            const x0 = u.valToPos(prevYear, 'x', true)
            const x1 = u.valToPos(breakYear, 'x', true)
            const ctx = u.ctx
            ctx.save()
            ctx.fillStyle = 'rgba(200,243,106,0.12)'
            ctx.fillRect(Math.min(x0, x1), u.bbox.top, Math.abs(x1 - x0), u.bbox.height)
            ctx.restore()
          },
        ],
      },
    }
    const plot = new uPlot(opts, data, el.current)
    return () => plot.destroy()
  }, [series, breakYear, prevYear])
  return <div ref={el} />
}
