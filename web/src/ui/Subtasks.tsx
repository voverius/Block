import { useTable } from '../lib/sharedLive'
import { useMemo, useRef, useState } from 'react'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { usePersisted, useStatusColors } from '../app'
import { formatChip, formatDateRange } from '../lib/dates'
import { toggleIn } from '../lib/persist'
import { isClosed, type StatusRow } from '../lib/status'
import { statusNameOf } from '../lib/views'
import { subtaskPosition, subtaskProgress, type Progress } from '../lib/subtasks'
import { formatTracked } from '../lib/format'
import { trackedMs } from '../lib/timer'
import type { TimeFormat } from '../lib/settings'
import type { Item } from '../lib/types'
import { AddLine } from './AddLine'
import { StatusPicker } from './StatusPicker'
import { Caret, Plus } from './icons'
import { DatePicker } from './DatePicker'
import { DragGhost, usePointerDrag } from './pointerDrag'
import { Button } from './controls/Button'

const actions = makeActions(store)

/** Top-level subtask rows drawn at first; a task with hundreds (Gym 2024) shows the rest on ask. */
export const FIRST_SUBTASKS = 50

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
 * The task modal's Subtasks section: "Subtasks", "2 of 5 done" and a progress bar, one row per
 * subtask (status icon, name, short date, tracked time) nested under its parent, and an inline
 * add row.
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
  const entries = useTable('time_entries')
  // Tracked time per task with its subtasks, worked out once per render rather than per row.
  const tracked = useMemo(() => {
    const own = new Map<string, number>()
    for (const e of entries) {
      if (e.item_id === null) continue
      own.set(e.item_id, (own.get(e.item_id) ?? 0) + trackedMs([e], now))
    }
    const under = new Map<string, string[]>()
    for (const i of all) {
      if (i.deleted_at !== null || i.parent_item_id === null) continue
      const list = under.get(i.parent_item_id)
      if (list) list.push(i.id)
      else under.set(i.parent_item_id, [i.id])
    }
    const memo = new Map<string, number>()
    const total = (id: string, seen: Set<string>): number => {
      const hit = memo.get(id)
      if (hit !== undefined) return hit
      seen.add(id)
      let sum = own.get(id) ?? 0
      for (const k of under.get(id) ?? []) if (!seen.has(k)) sum += total(k, seen)
      memo.set(id, sum)
      return sum
    }
    return (id: string) => total(id, new Set())
  }, [entries, all, now])
  // Which task's subtasks are all shown; opening another task starts with the first rows again.
  const [allFor, setAllFor] = useState<string | null>(null)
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
  // Children per parent, sorted, built once: per-row filtering made 786 subtasks quadratic.
  const children = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const i of shown) {
      if (i.parent_item_id === null) continue
      const list = m.get(i.parent_item_id)
      if (list) list.push(i)
      else m.set(i.parent_item_id, [i])
    }
    for (const list of m.values()) list.sort((a, b) => a.position - b.position)
    return m
  }, [shown])
  const kids = (id: string) => children.get(id) ?? []
  const progress = useMemo(() => {
    const memo = new Map<string, Progress>()
    const of = (id: string, seen: Set<string>): Progress => {
      const hit = memo.get(id)
      if (hit) return hit
      seen.add(id)
      const p = { done: 0, total: 0, open: 0 }
      for (const k of children.get(id) ?? []) {
        if (seen.has(k.id)) continue
        const sub = of(k.id, seen)
        const closed = isClosed(k.status) ? 1 : 0
        p.total += 1 + sub.total
        p.done += closed + sub.done
      }
      p.open = p.total - p.done
      memo.set(id, p)
      return p
    }
    return (id: string) => of(id, new Set())
  }, [children])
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
  const render = (id: string, depth: number, limit = Infinity) =>
    depth > 12
      ? []
      : kids(id)
          .slice(0, limit)
          .map((s) => {
            const sub = kids(s.id)
            const p = progress(s.id)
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
                          <span className="tp-dash" title="Set a due date">
                            –
                          </span>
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
                  <span className="sb-tracked">
                    {tracked(s.id) > 0 ? formatTracked(tracked(s.id)) : ''}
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
  const top = kids(parent.id).length
  const showAll = allFor === parent.id
  const limit = showAll ? Infinity : FIRST_SUBTASKS
  return (
    <section className="tp-section" aria-label="Subtasks">
      <div className="tp-h-row">
        <h3 className="tp-h">Subtasks</h3>
        {p.total > 0 && (
          <>
            <span className="tp-count">
              {p.done} of {p.total} done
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
          </>
        )}
      </div>
      {p.total > 0 && (
        <ul className="sb-list" ref={listRef}>
          {render(parent.id, 0, limit)}
        </ul>
      )}
      {top > FIRST_SUBTASKS && (
        <Button
          variant="ghost"
          className="sb-more"
          onClick={() => setAllFor(showAll ? null : parent.id)}
        >
          {showAll ? `Show the first ${FIRST_SUBTASKS}` : `Show all ${top} subtasks`}
        </Button>
      )}
      <DragGhost drag={dragging} />
      <AddLine
        key={String(adding)}
        label="Add subtask"
        button="Add"
        autoFocus={adding}
        icon={<Plus size={14} />}
        onDone={() => onAddingChange(false)}
        onAdd={add(parent)}
      />
    </section>
  )
}
