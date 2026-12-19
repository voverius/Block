import { useMemo, useState } from 'react'
import { useContainers, useEntries, useItems, useNow, usePersisted } from '../app'
import { toggleIn } from '../lib/persist'
import { toCsv } from '../lib/csv'
import { formatClock, toLocalInput } from '../lib/format'
import {
  buildReport,
  flattenReport,
  rangeFor,
  type Range,
  type RangeKind,
  type ReportNode,
} from '../lib/report'
import type { Container } from '../lib/types'
import { SpaceAvatar } from './Sidebar'
import { Caret, ChevronLeft, ChevronRight, Calendar } from './icons'

const PERIODS: { title: string; kind: RangeKind; back: number }[] = [
  { title: 'This Week', kind: 'week', back: 0 },
  { title: 'Last Week', kind: 'week', back: 1 },
  { title: 'This Month', kind: 'month', back: 0 },
  { title: 'Last Month', kind: 'month', back: 1 },
  { title: 'This Year', kind: 'year', back: 0 },
  { title: 'Last Year', kind: 'year', back: 1 },
]

function shifted(kind: RangeKind, back: number, now: number): Range {
  const d = new Date(now)
  if (kind === 'week') d.setDate(d.getDate() - 7 * back)
  else if (kind === 'month') d.setMonth(d.getMonth() - back, 1)
  else d.setFullYear(d.getFullYear() - back)
  return rangeFor(kind, d.getTime())
}

const short = (r: Range) => {
  const f = (ms: number) =>
    new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
  return `${f(r.from)} - ${f(r.to - 1)}`
}

/** Lists (and other containers holding tasks) with their path, for the "By Project" tab. */
function projects(nodes: ReportNode[], path: string[] = []): { node: ReportNode; path: string }[] {
  return nodes
    .filter((n) => n.kind === 'container')
    .flatMap((n) => {
      const inner = n.children.filter((c) => c.kind === 'container')
      const own = n.children.some((c) => c.kind === 'item') || inner.length === 0
      return [
        ...(own && n.trackedMs > 0 ? [{ node: n, path: path.join(' / ') }] : []),
        ...projects(inner, [...path, n.name]),
      ]
    })
}

function ReportCard({
  title,
  range,
  containers,
  data,
  now,
}: {
  title: string
  range: Range
  containers: Container[]
  now: number
  data: Parameters<typeof buildReport>[0]
}) {
  const [tab, setTab] = useState<'overall' | 'project'>('overall')
  const [open, setOpen] = usePersisted<string | null>(`block.reports.open.${title}`, null)
  /* eslint-disable-next-line react-hooks/exhaustive-deps */
  const tree = useMemo(() => buildReport(data, range, now), [data, range.from, range.to, now])
  const total = tree.reduce((a, n) => a + n.trackedMs, 0)
  const rows =
    tab === 'overall'
      ? tree.filter((n) => n.trackedMs > 0).map((n) => ({ node: n, path: '' }))
      : projects(tree).sort((a, b) => b.node.trackedMs - a.node.trackedMs)
  const space = (id: string) => containers.find((c) => c.id === id)
  return (
    <section className="rc">
      <header className="rc-head">
        <h3>{title}</h3>
        <span className="rc-range">
          <Calendar size={12} /> {short(range)}
        </span>
      </header>
      <div className="rc-tabs" role="tablist">
        <button
          role="tab"
          aria-selected={tab === 'overall'}
          className={tab === 'overall' ? 'on' : ''}
          onClick={() => setTab('overall')}
        >
          Overall
        </button>
        <button
          role="tab"
          aria-selected={tab === 'project'}
          className={tab === 'project' ? 'on' : ''}
          onClick={() => setTab('project')}
        >
          By Project
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="rc-empty">No Results</p>
      ) : (
        <ul className="rc-rows">
          {rows.map(({ node, path }) => {
            const c = space(node.id)
            const isOpen = open === node.id
            const kids = node.children.filter((k) => k.trackedMs > 0)
            return (
              <li key={node.id}>
                <div className="rc-row">
                  {tab === 'overall' && c && c.parent_id === null ? (
                    <SpaceAvatar space={c} size={18} />
                  ) : (
                    <span className="rc-dot" style={{ background: c?.color ?? '#7b68ee' }} />
                  )}
                  <span className="rc-name">
                    {node.name}
                    {path && <span className="rc-path">{path}</span>}
                  </span>
                  <span className="rc-time">{formatClock(node.trackedMs)}</span>
                  {kids.length > 0 && (
                    <button
                      className="rc-more"
                      aria-expanded={isOpen}
                      aria-label={`Details for ${node.name}`}
                      onClick={() => setOpen(isOpen ? null : node.id)}
                    >
                      <Caret open={isOpen} size={8} />
                    </button>
                  )}
                </div>
                {isOpen && (
                  <ul className="rc-sub">
                    {kids
                      .sort((a, b) => b.trackedMs - a.trackedMs)
                      .slice(0, 12)
                      .map((k) => (
                        <li key={k.id}>
                          <span>{k.name}</span>
                          <span>{formatClock(k.trackedMs)}</span>
                        </li>
                      ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <footer className="rc-total">
        <span>Total</span>
        <span>{formatClock(total)}</span>
      </footer>
    </section>
  )
}

type Kind = RangeKind | 'custom'

const dateInput = (ms: number) => toLocalInput(ms).slice(0, 10)
const label = (r: Range) => `${dateInput(r.from)} - ${dateInput(r.to - 1)}`

export function Reports() {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const now = useNow(30_000)
  const [kind, setKind] = useState<Kind>('week')
  const [anchor, setAnchor] = useState(() => Date.now())
  const [custom, setCustom] = useState<Range>(() => rangeFor('week', Date.now()))
  const [expandedIds, setExpandedIds] = usePersisted<string[]>('block.reports.expanded', [])
  const expanded = useMemo(() => new Set(expandedIds), [expandedIds])

  const range = kind === 'custom' ? custom : rangeFor(kind, anchor)
  const tree = useMemo(
    () => buildReport({ containers, items, entries }, range, now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [containers, items, entries, range.from, range.to, now],
  )
  const rows = flattenReport(tree, expanded)
  const data = useMemo(() => ({ containers, items, entries }), [containers, items, entries])
  const periods = useMemo(
    () => PERIODS.map((p) => ({ ...p, range: shifted(p.kind, p.back, now) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [Math.floor(now / 3_600_000)],
  )
  const total = tree.reduce((a, n) => a + n.trackedMs, 0)
  const planned = tree.reduce((a, n) => a + n.plannedMs, 0)

  const step = (dir: 1 | -1) => {
    const d = new Date(anchor)
    if (kind === 'week') d.setDate(d.getDate() + 7 * dir)
    else if (kind === 'month') d.setMonth(d.getMonth() + dir)
    else d.setFullYear(d.getFullYear() + dir)
    setAnchor(d.getTime())
  }
  const toggle = (id: string) => setExpandedIds(toggleIn(expandedIds, id))
  const exportCsv = () => {
    const out = [
      ['Level', 'Type', 'Name', 'Tracked (min)', 'Planned (min)', 'Share of parent (%)'],
      ...rows.map((r) => [
        r.depth,
        r.kind,
        r.name,
        Math.round(r.trackedMs / 60_000),
        Math.round(r.plannedMs / 60_000),
        Math.round(r.pct * 1000) / 10,
      ]),
    ]
    const url = URL.createObjectURL(new Blob([toCsv(out)], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `block-report-${dateInput(range.from)}_${dateInput(range.to - 1)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="reports">
      <div className="rc-grid">
        {periods.map((p) => (
          <ReportCard
            key={p.title}
            title={p.title}
            range={p.range}
            containers={containers}
            data={data}
            now={now}
          />
        ))}
      </div>
      <h2 className="rc-section">Explorer</h2>
      <div className="cal-toolbar">
        <span className="seg-tabs" role="tablist" aria-label="Range">
          {(['week', 'month', 'year', 'custom'] as Kind[]).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={kind === k}
              className={`tbtn${kind === k ? ' on' : ''}`}
              onClick={() => setKind(k)}
            >
              {k[0]!.toUpperCase() + k.slice(1)}
            </button>
          ))}
        </span>
        {kind === 'custom' ? (
          <>
            <input
              type="date"
              aria-label="From"
              value={dateInput(custom.from)}
              onChange={(e) => {
                const t = new Date(`${e.target.value}T00:00`).getTime()
                if (!Number.isNaN(t)) setCustom({ ...custom, from: t })
              }}
            />
            <input
              type="date"
              aria-label="To"
              value={dateInput(custom.to - 1)}
              onChange={(e) => {
                const t = new Date(`${e.target.value}T00:00`)
                t.setDate(t.getDate() + 1)
                if (!Number.isNaN(t.getTime())) setCustom({ ...custom, to: t.getTime() })
              }}
            />
          </>
        ) : (
          <>
            <button className="tbtn" onClick={() => setAnchor(Date.now())}>
              Today
            </button>
            <button className="tbtn icon" aria-label="Previous range" onClick={() => step(-1)}>
              <ChevronLeft size={16} />
            </button>
            <button className="tbtn icon" aria-label="Next range" onClick={() => step(1)}>
              <ChevronRight size={16} />
            </button>
          </>
        )}
        <span className="cal-title">{label(range)}</span>
        <button className="btn" onClick={exportCsv} disabled={!rows.length}>
          Export CSV
        </button>
      </div>
      <table className="list report">
        <thead>
          <tr>
            <th>Name</th>
            <th className="num">Tracked</th>
            <th className="num">Planned</th>
            <th className="num">Share</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={`lvl-${Math.min(r.depth, 2)}`}>
              <td style={{ paddingLeft: 8 + r.depth * 18 }}>
                {r.children.length ? (
                  <button
                    className="icon-btn"
                    aria-expanded={expanded.has(r.id)}
                    aria-label={`${expanded.has(r.id) ? 'Collapse' : 'Expand'} ${r.name}`}
                    onClick={() => toggle(r.id)}
                  >
                    <Caret open={expanded.has(r.id)} size={9} />
                  </button>
                ) : (
                  <span className="icon-btn" />
                )}
                {r.name}
              </td>
              <td className="num">{formatClock(r.trackedMs)}</td>
              <td className="num">{formatClock(r.plannedMs)}</td>
              <td className="num">{Math.round(r.pct * 100)}%</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td className="num">{formatClock(total)}</td>
            <td className="num">{formatClock(planned)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      {!rows.length && <p className="muted">Nothing tracked or planned in this range.</p>}
    </div>
  )
}
