/** The line chart of the weight and lift cards, as wide as the box it is in. */
import { useRef } from 'react'
import { daysBetween } from '../lib/food'
import { gridOf } from '../lib/chart'
import { useHeight, useWidth } from './room'

/** The phone's proportion; a wider card grows the plot up to the most it can use. */
const WIDTH = 340
const HEIGHT = 180
const LEFT = 40

interface Line {
  className: string
  /** Null breaks the line. */
  points: { date: string; value: number | null }[]
  dot?: 'end' | 'all'
}

export function Chart({
  label,
  from,
  to,
  lines,
  steps,
  marks,
  goal,
  band,
  maxHeight = 360,
  fill,
  intervals,
}: {
  label: string
  from: string
  to: string
  lines: Line[]
  steps: number[]
  marks: { date: string; label: string }[]
  goal?: number
  /** The range that counts as holding, shaded. */
  band?: [number, number]
  maxHeight?: number
  /** As tall as the box its card leaves for it, not by its width. */
  fill?: boolean
  /** The most gaps between grid lines; 3 unless said. */
  intervals?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box, WIDTH)
  const byWidth = Math.round(Math.min((width * HEIGHT) / WIDTH, maxHeight))
  const boxHeight = useHeight(box, byWidth)
  const height = fill ? boxHeight : byWidth
  const PLOT = { left: LEFT, right: width - 8, top: 8, bottom: height - 24 }
  const values = lines.flatMap((l) => l.points.flatMap((p) => (p.value === null ? [] : [p.value])))
  const { bottom, top, ticks } = gridOf(
    [...values, ...(goal === undefined ? [] : [goal]), ...(band ?? [])],
    steps,
    intervals,
  )
  const span = Math.max(1, daysBetween(from, to))
  const x = (date: string) =>
    PLOT.left + 4 + (daysBetween(from, date) / span) * (PLOT.right - PLOT.left - 8)
  const y = (v: number) => PLOT.bottom - ((v - bottom) / (top - bottom)) * (PLOT.bottom - PLOT.top)
  const path = (points: Line['points']) =>
    points
      .map((p, i) =>
        p.value === null
          ? ''
          : `${i > 0 && points[i - 1]!.value !== null ? 'L' : 'M'}${x(p.date)} ${y(p.value)}`,
      )
      .join(' ')
  return (
    <div ref={box} className={fill ? 'pg-fill' : undefined}>
      <svg className="pg-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
        {ticks.map((t) => (
          <g key={t}>
            <path d={`M${PLOT.left} ${y(t)} H${PLOT.right}`} className="pg-grid" />
            <text x={PLOT.left - 5} y={y(t) + 4} textAnchor="end">
              {t.toLocaleString('en-GB', { maximumFractionDigits: 2 })}
            </text>
          </g>
        ))}
        {band && (
          <rect
            className="pg-band"
            x={PLOT.left}
            y={y(band[1])}
            width={PLOT.right - PLOT.left}
            height={y(band[0]) - y(band[1])}
          />
        )}
        {goal !== undefined && (
          <>
            <path d={`M${PLOT.left} ${y(goal)} H${PLOT.right}`} className="pg-goal" />
            <text x={PLOT.left + 4} y={y(goal) - 4}>
              Goal
            </text>
          </>
        )}
        {lines.map((line) => {
          const shown = line.points.filter((p) => p.value !== null)
          const dots = line.dot === 'all' ? shown : line.dot === 'end' ? shown.slice(-1) : []
          return (
            <g key={line.className} className={line.className}>
              <path d={path(line.points)} />
              {dots.map((p) => (
                <circle key={p.date} cx={x(p.date)} cy={y(p.value!)} r="3.5" />
              ))}
            </g>
          )
        })}
        {marks.map((m) => (
          <text
            key={m.date}
            x={x(m.date)}
            y={height - 6}
            textAnchor={
              // a date at either end stays inside: centred, the first would meet the y labels
              m.label.length === 1
                ? 'middle'
                : x(m.date) > PLOT.right - 20
                  ? 'end'
                  : x(m.date) < PLOT.left + 20
                    ? 'start'
                    : 'middle'
            }
          >
            {m.label}
          </text>
        ))}
      </svg>
    </div>
  )
}
