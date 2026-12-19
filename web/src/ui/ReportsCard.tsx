import { useEffect, useMemo, useState, type DragEvent } from 'react'
import { usePersisted } from '../app'
import { toggleIn } from '../lib/persist'
import { toCsv } from '../lib/csv'
import { formatClock } from '../lib/format'
import {
  aggregate,
  cardConfigOf,
  exportRows,
  type CardConfig,
  type CardRow,
} from '../lib/reportCards'
import { rangeText, specRange } from '../lib/reportRange'
import type { Container, Item, ReportCard, TimeEntry } from '../lib/types'
import { DateChip, GroupChip } from './ReportsChips'
import { Popover } from './Popover'
import { SpaceAvatar } from './Sidebar'
import { Caret, Download, Ellipsis, Maximize2, Minimize2, RefreshCw } from './icons'

export interface CardActions {
  rename: (id: string, title: string) => void
  configure: (id: string, c: CardConfig) => void
  duplicate: (id: string) => void
  remove: (id: string) => void
  move: (id: string, delta: -1 | 1) => void
  dropOn: (dragged: string, target: string) => void
}

interface Props {
  card: ReportCard
  now: number
  data: { containers: Container[]; items: Item[]; entries: TimeEntry[] }
  first: boolean
  last: boolean
  actions: CardActions
}

export function downloadCsv(name: string, rows: (string | number)[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export const CSV_HEAD = ['Level', 'Name', 'Path', 'Tracked (s)', 'Planned (s)']

/** One dashboard card: chips, rows with chevron drill-down, totals row. */
export function ReportsCard({ card, now, data, first, last, actions }: Props) {
  const config = useMemo(() => cardConfigOf(card), [card.config]) // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = usePersisted<string[]>(`block.reports.open.${card.id}`, [])
  const [at, setAt] = useState(0)
  const [full, setFull] = useState(false)
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const t = Math.max(now, at)
  const range = useMemo(() => specRange(config.date, t), [config.date, t])
  const out = useMemo(() => aggregate(data, range, config, t), [data, range, config, t])
  const openSet = useMemo(() => new Set(open), [open])
  const spaces = useMemo(() => new Map(data.containers.map((c) => [c.id, c])), [data.containers])
  const toggle = (id: string) => setOpen(toggleIn(open, id))
  const exportCsv = () =>
    downloadCsv(`${card.title.replace(/[^\w-]+/g, '_')}.csv`, [
      CSV_HEAD,
      ...exportRows(out.rows, (id) => openSet.has(id)),
      [
        0,
        'Total',
        rangeText(range),
        Math.round(out.trackedMs / 1000),
        Math.round(out.plannedMs / 1000),
      ],
    ])

  useEffect(() => {
    if (!full) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [full])

  const renderRow = (r: CardRow, depth: number) => {
    const can = r.children.length > 0
    const isOpen = can && openSet.has(r.id)
    const space = r.spaceId ? spaces.get(r.spaceId) : undefined
    return (
      <li key={r.id}>
        <div
          className={`rc-row k-${r.kind}${can ? ' can' : ''}`}
          style={{ paddingLeft: 14 + depth * 16 }}
          onClick={can ? () => toggle(r.id) : undefined}
        >
          {r.kind === 'group' && space ? (
            <SpaceAvatar space={space} size={18} />
          ) : r.kind === 'entry' ? null : (
            <span className="rc-dot" style={{ background: r.color ?? '#7b68ee' }} />
          )}
          <span className="rc-name">
            <span className="rc-title">{r.name}</span>
            {r.path && <span className="rc-path">{r.path}</span>}
          </span>
          <span className="rc-time">{formatClock(r.trackedMs)}</span>
          {config.planned && <span className="rc-time">{formatClock(r.plannedMs)}</span>}
          <span className="rc-chev">
            {can && (
              <button
                aria-expanded={isOpen}
                aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${r.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  toggle(r.id)
                }}
              >
                <Caret open={isOpen} size={9} />
              </button>
            )}
          </span>
        </div>
        {isOpen && <ul className="rc-sub">{r.children.map((c) => renderRow(c, depth + 1))}</ul>}
      </li>
    )
  }

  const drag = (e: DragEvent) => {
    e.dataTransfer.setData('text/block-card', card.id)
    e.dataTransfer.effectAllowed = 'move'
  }
  const allow = (e: DragEvent) => {
    if (e.dataTransfer.types.includes('text/block-card')) e.preventDefault()
  }
  const drop = (e: DragEvent) => {
    const id = e.dataTransfer.getData('text/block-card')
    if (id && id !== card.id) {
      e.preventDefault()
      actions.dropOn(id, card.id)
    }
  }
  const item = (label: string, run: () => void, disabled = false) => (
    <button
      key={label}
      className="pop-row"
      disabled={disabled}
      onClick={() => {
        setMenu(false)
        run()
      }}
    >
      {label}
    </button>
  )

  return (
    <section
      className={`rc${full ? ' full' : ''}${config.wide ? ' wide' : ''}`}
      aria-label={card.title}
      onDragOver={allow}
      onDrop={drop}
    >
      <header className="rc-head" draggable={!full && !renaming} onDragStart={drag}>
        {renaming ? (
          <input
            className="rc-rename"
            aria-label="Card title"
            autoFocus
            defaultValue={card.title}
            onBlur={(e) => {
              const v = e.target.value.trim()
              if (v && v !== card.title) actions.rename(card.id, v)
              setRenaming(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                e.currentTarget.value = card.title
                e.currentTarget.blur()
              }
            }}
          />
        ) : (
          <h3>{card.title}</h3>
        )}
        <span className="rc-acts">
          <button
            className="rc-act hov"
            aria-label="Refresh"
            title="Refresh"
            onClick={() => setAt(Date.now())}
          >
            <RefreshCw size={14} />
          </button>
          <button
            className="rc-act hov"
            aria-label={full ? 'Exit full screen' : 'Full screen'}
            title={full ? 'Exit full screen' : 'Full screen'}
            onClick={() => setFull(!full)}
          >
            {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            className="rc-act hov"
            aria-label="Export CSV"
            title="Export CSV"
            onClick={exportCsv}
          >
            <Download size={14} />
          </button>
          <span className="rc-anchor">
            <button
              className="rc-act"
              aria-label="Card menu"
              title="Card menu"
              aria-expanded={menu}
              aria-haspopup="menu"
              onClick={() => setMenu(!menu)}
            >
              <Ellipsis size={16} />
            </button>
            {menu && (
              <Popover label="Card menu" className="rc-pop" onClose={() => setMenu(false)}>
                {item('Rename', () => setRenaming(true))}
                {item('Duplicate', () => actions.duplicate(card.id))}
                {item('Refresh', () => setAt(Date.now()))}
                {item(full ? 'Exit full screen' : 'Full screen', () => setFull(!full))}
                {item('Export CSV', exportCsv)}
                {item(config.wide ? 'Normal width' : 'Wide', () =>
                  actions.configure(card.id, { ...config, wide: !config.wide }),
                )}
                {item('Move up', () => actions.move(card.id, -1), first)}
                {item('Move down', () => actions.move(card.id, 1), last)}
                {item('Delete card', () => actions.remove(card.id))}
              </Popover>
            )}
          </span>
        </span>
      </header>
      <div className="rc-chips">
        <DateChip
          spec={config.date}
          now={t}
          onChange={(date) => actions.configure(card.id, { ...config, date })}
        />
        <GroupChip config={config} onChange={(c) => actions.configure(card.id, c)} />
      </div>
      {out.rows.length === 0 ? (
        <p className="rc-empty">No Results</p>
      ) : (
        <>
          <div className="rc-cols" aria-hidden>
            <span>Tracked</span>
            {config.planned && <span>Planned</span>}
            <span className="rc-chev" />
          </div>
          <ul className="rc-rows">{out.rows.map((r) => renderRow(r, 0))}</ul>
        </>
      )}
      <footer className="rc-total">
        <span className="grow">Total</span>
        <span className="rc-time">{formatClock(out.trackedMs)}</span>
        {config.planned && <span className="rc-time">{formatClock(out.plannedMs)}</span>}
        <span className="rc-chev" />
      </footer>
    </section>
  )
}
