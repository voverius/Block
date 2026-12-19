import { useMemo, useRef, useState } from 'react'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { usePersisted, useStatusColors } from '../app'
import { formatChip, formatDateRange } from '../lib/dates'
import { toggleIn } from '../lib/persist'
import { isClosed, type StatusRow } from '../lib/status'
import { statusNameOf } from '../lib/views'
import { subtaskPosition, subtaskProgress } from '../lib/subtasks'
import { toggleTaskTimer } from '../lib/timerShortcuts'
import type { TimeFormat } from '../lib/settings'
import type { Item } from '../lib/types'
import { AddLine } from './AddLine'
import { StatusPicker } from './StatusPicker'
import { Calendar, Caret, Play, Plus } from './icons'
import { DatePicker } from './DatePicker'
import { DragGhost, usePointerDrag } from './pointerDrag'

const actions = makeActions(store)

interface Props {
  parent: Item
  all: Item[]
  onOpen: (id: string) => void
  adding: boolean
  onAddingChange: (adding: boolean) => void
  now: number
  timeFormat?: TimeFormat
  /** The list's statuses for the subtask status pickers. */
  statusRows: StatusRow[]
  /** Sets a subtask's status by name, with an undo. */
  onStatus: (id: string, name: string) => void
}

/**
 * ClickUp's Subtasks section: "Subtasks" with the open count and a progress bar, one row per
 * subtask (status circle, name, dates) nested under its parent, and an inline add row.
 */
export function Subtasks({
  parent,
  all,
  onOpen,
  adding,
  onAddingChange,
  now,
  timeFormat,
  statusRows,
  onStatus,
}: Props) {
  const statusColors = useStatusColors()
  // Collapsed subtask rows, kept for every task panel (subtask ids are unique).
  const [collapsedIds, setCollapsedIds] = usePersisted<string[]>('block.subtasks.collapsed', [])
  const collapsed = useMemo(() => new Set(collapsedIds), [collapsedIds])
  const [picker, setPicker] = useState<string | null>(null)
  const [datePick, setDatePick] = useState<string | null>(null)
  const [addUnder, setAddUnder] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; zone: 'before' | 'after' } | null>(null)
  const overRef = useRef(over)
  const listRef = useRef<HTMLUListElement>(null)
  const shown = useMemo(() => all.filter((i) => !i.archived), [all])
  const kids = (id: string) =>
    shown.filter((i) => i.parent_item_id === id).sort((a, b) => a.position - b.position)
  const add = (under: Item) => (n: string) =>
    store.createItem({
      container_id: under.container_id,
      parent_item_id: under.id,
      name: n,
    })
  const sameParent = (id: string, to: Item) =>
    id !== to.id && shown.find((i) => i.id === id)?.parent_item_id === to.parent_item_id
  const mark = (o: typeof over) => {
    if (JSON.stringify(o) === JSON.stringify(overRef.current)) return
    overRef.current = o
    setOver(o)
  }
  // Reordering among siblings by pointer (mouse or long press); one undo step per drop.
  const { drag: dragging, source } = usePointerDrag({
    onMove: (id, x, y) => {
      const el = document.elementFromPoint(x, y)
      const row = el && listRef.current?.contains(el) && el.closest<HTMLElement>('[data-sb]')
      const to = row ? shown.find((i) => i.id === row.dataset.sb) : undefined
      if (!row || !to || !sameParent(id, to)) return mark(null)
      const r = row.getBoundingClientRect()
      mark({ id: to.id, zone: y - r.top < r.height / 2 ? 'before' : 'after' })
    },
    onDrop: (id) => {
      const o = overRef.current
      mark(null)
      const moving = shown.find((i) => i.id === id)
      const position = o && moving ? subtaskPosition(shown, id, o.id, o.zone) : null
      if (!moving || position === null) return
      const { parent_item_id, container_id } = moving
      void actions.dropTask(id, { parent_item_id, container_id, position }, null)
    },
    onCancel: () => mark(null),
  })
  const drag = dragging?.id ?? null
  const toggle = (id: string) => setCollapsedIds(toggleIn(collapsedIds, id))
  const render = (id: string, depth: number) =>
    depth > 12
      ? []
      : kids(id).map((s) => {
          const sub = kids(s.id)
          const p = subtaskProgress(shown, s.id, isClosed)
          const open = !collapsed.has(s.id)
          const when = formatDateRange(s.start_at, s.due_at, now, timeFormat)
          return (
            <li key={s.id}>
              <div
                className={
                  'sb-row' +
                  (isClosed(s.status) ? ' closed' : '') +
                  (over?.id === s.id ? ` over-${over.zone}` : '') +
                  (drag === s.id ? ' dragging' : '')
                }
                style={{ paddingLeft: depth * 20 }}
                data-sb={s.id}
                {...source(s.id, s.name)}
              >
                {sub.length > 0 ? (
                  <button
                    className="sb-caret"
                    aria-label={`${open ? 'Collapse' : 'Expand'} ${s.name}`}
                    aria-expanded={open}
                    onClick={() => toggle(s.id)}
                  >
                    <Caret open={open} size={8} />
                  </button>
                ) : (
                  <span className="sb-caret" />
                )}
                <StatusPicker
                  dot
                  status={s.status}
                  rows={statusRows}
                  name={statusNameOf(s, statusRows)}
                  palette={statusColors.paletteOf(s.container_id)}
                  color={statusColors.colorOf(s)}
                  open={picker === s.id}
                  onOpenChange={(o) => setPicker(o ? s.id : null)}
                  onChange={(_, name) => onStatus(s.id, name)}
                />
                <button className="sb-name" onClick={() => onOpen(s.id)}>
                  {s.name}
                </button>
                {p.total > 0 && (
                  <span className="sb-count" aria-label="Subtask progress">
                    {p.done}/{p.total}
                  </span>
                )}
                <span className="sb-acts">
                  <button
                    className="sb-act"
                    aria-label={`Add subtask under ${s.name}`}
                    title="Add subtask"
                    onClick={() => setAddUnder(s.id)}
                  >
                    <Plus size={14} />
                  </button>
                  <button
                    className="sb-act"
                    aria-label={`Start or stop timer on ${s.name}`}
                    title="Start or stop timer"
                    onClick={() => void toggleTaskTimer(s.id)}
                  >
                    <Play size={9} fill="currentColor" />
                  </button>
                </span>
                <span className="sb-due" title={when || undefined}>
                  <DatePicker
                    value={{ start_at: s.start_at, due_at: s.due_at }}
                    now={now}
                    timeFormat={timeFormat}
                    initial="due_at"
                    closeOnPick
                    buttonLabel={`Due date of ${s.name}`}
                    label={
                      s.due_at !== null ? (
                        <span className={s.due_at < now && !isClosed(s.status) ? 'red' : ''}>
                          {formatChip(s.due_at, now)}
                        </span>
                      ) : (
                        <Calendar size={14} className="muted" />
                      )
                    }
                    open={datePick === s.id}
                    onOpenChange={(o) => setDatePick(o ? s.id : null)}
                    onChange={(p) =>
                      void actions.setDates(
                        s.id,
                        { start_at: s.start_at, due_at: s.due_at, ...p },
                        `Changed dates of “${s.name}”`,
                      )
                    }
                  />
                </span>
              </div>
              {addUnder === s.id && (
                <div style={{ paddingLeft: (depth + 1) * 20 }}>
                  <AddLine
                    label="Subtask name"
                    button="Add"
                    autoFocus
                    icon={<Plus size={14} />}
                    onDone={() => setAddUnder(null)}
                    onAdd={add(s)}
                  />
                </div>
              )}
              {open && sub.length > 0 && <ul>{render(s.id, depth + 1)}</ul>}
            </li>
          )
        })
  const p = subtaskProgress(shown, parent.id, isClosed)
  return (
    <section className="tp-section" aria-label="Subtasks">
      <div className="tp-section-head">
        <h3>Subtasks</h3>
        {p.total > 0 && (
          <>
            <span className="tp-count" aria-label="Open subtasks">
              {p.open} open
            </span>
            <span
              className="sb-bar"
              role="progressbar"
              aria-label="Subtasks done"
              aria-valuemin={0}
              aria-valuemax={p.total}
              aria-valuenow={p.done}
            >
              <span style={{ width: `${(p.done / p.total) * 100}%` }} />
            </span>
            <span className="tp-count">
              {p.done}/{p.total}
            </span>
          </>
        )}
      </div>
      {p.total > 0 && (
        <ul className="sb-list" ref={listRef}>
          {render(parent.id, 0)}
        </ul>
      )}
      <DragGhost drag={dragging} />
      {adding ? (
        <AddLine
          label="Subtask name"
          button="Add"
          autoFocus
          icon={<Plus size={14} />}
          onDone={() => onAddingChange(false)}
          onAdd={add(parent)}
        />
      ) : (
        <button className="tp-add" onClick={() => onAddingChange(true)}>
          <Plus size={14} /> Add subtask
        </button>
      )}
    </section>
  )
}
