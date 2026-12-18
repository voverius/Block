import { useMemo, useState } from 'react'
import { useContainers, useEntries, useItems, useNow } from '../app'
import { toCsv } from '../lib/csv'
import { formatDuration, toLocalInput } from '../lib/format'
import {
  buildReport, flattenReport, rangeFor, type Range, type RangeKind,
} from '../lib/report'

type Kind = RangeKind | 'custom'

const dateInput = (ms: number) => toLocalInput(ms).slice(0, 10)
const label = (r: Range) =>
  `${new Date(r.from).toLocaleDateString('en-GB')} – ${new Date(r.to - 1).toLocaleDateString('en-GB')}`

export function Reports() {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const now = useNow(30_000)
  const [kind, setKind] = useState<Kind>('week')
  const [anchor, setAnchor] = useState(() => Date.now())
  const [custom, setCustom] = useState<Range>(() => rangeFor('week', Date.now()))
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const range = kind === 'custom' ? custom : rangeFor(kind, anchor)
  const tree = useMemo(
    () => buildReport({ containers, items, entries }, range, now),
    [containers, items, entries, range.from, range.to, now], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const rows = flattenReport(tree, expanded)
  const total = tree.reduce((a, n) => a + n.trackedMs, 0)
  const planned = tree.reduce((a, n) => a + n.plannedMs, 0)

  const step = (dir: 1 | -1) => {
    const d = new Date(anchor)
    if (kind === 'week') d.setDate(d.getDate() + 7 * dir)
    else if (kind === 'month') d.setMonth(d.getMonth() + dir)
    else d.setFullYear(d.getFullYear() + dir)
    setAnchor(d.getTime())
  }
  const toggle = (id: string) => {
    const n = new Set(expanded)
    if (!n.delete(id)) n.add(id)
    setExpanded(n)
  }
  const exportCsv = () => {
    const out = [['Level', 'Type', 'Name', 'Tracked (min)', 'Planned (min)', 'Share of parent (%)'],
      ...rows.map((r) => [r.depth, r.kind, r.name, Math.round(r.trackedMs / 60_000),
        Math.round(r.plannedMs / 60_000), Math.round(r.pct * 1000) / 10])]
    const url = URL.createObjectURL(new Blob([toCsv(out)], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `block-report-${dateInput(range.from)}_${dateInput(range.to - 1)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="reports pad">
      <div className="cal-toolbar">
        <select aria-label="Range" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          <option value="week">Week</option>
          <option value="month">Month</option>
          <option value="year">Year</option>
          <option value="custom">Custom</option>
        </select>
        {kind === 'custom' ? (
          <>
            <input type="date" aria-label="From" value={dateInput(custom.from)} onChange={(e) => {
              const t = new Date(`${e.target.value}T00:00`).getTime()
              if (!Number.isNaN(t)) setCustom({ ...custom, from: t })
            }} />
            <input type="date" aria-label="To" value={dateInput(custom.to - 1)} onChange={(e) => {
              const t = new Date(`${e.target.value}T00:00`)
              t.setDate(t.getDate() + 1)
              if (!Number.isNaN(t.getTime())) setCustom({ ...custom, to: t.getTime() })
            }} />
          </>
        ) : (
          <>
            <button className="btn icon" aria-label="Previous range" onClick={() => step(-1)}>‹</button>
            <button className="btn icon" aria-label="Next range" onClick={() => step(1)}>›</button>
            <button className="btn" onClick={() => setAnchor(Date.now())}>Today</button>
          </>
        )}
        <span className="cal-title">{label(range)}</span>
        <button className="btn" onClick={exportCsv} disabled={!rows.length}>Export CSV</button>
      </div>
      <table className="list report">
        <thead>
          <tr><th>Name</th><th className="num">Tracked</th><th className="num">Planned</th>
            <th className="num">Share</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={`lvl-${Math.min(r.depth, 2)}`}>
              <td style={{ paddingLeft: 8 + r.depth * 18 }}>
                {r.children.length ? (
                  <button className="icon-btn" aria-expanded={expanded.has(r.id)}
                    aria-label={`${expanded.has(r.id) ? 'Collapse' : 'Expand'} ${r.name}`}
                    onClick={() => toggle(r.id)}>{expanded.has(r.id) ? '▾' : '▸'}</button>
                ) : <span className="icon-btn" />}
                {r.name}
              </td>
              <td className="num">{formatDuration(r.trackedMs)}</td>
              <td className="num">{formatDuration(r.plannedMs)}</td>
              <td className="num">{Math.round(r.pct * 100)}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td>Total</td><td className="num">{formatDuration(total)}</td>
            <td className="num">{formatDuration(planned)}</td><td /></tr>
        </tfoot>
      </table>
      {!rows.length && <p className="muted">Nothing tracked or planned in this range.</p>}
    </div>
  )
}
