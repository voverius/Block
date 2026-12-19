import { useMemo, useState, type ReactNode } from 'react'
import { locationKey, toggleIn } from '../lib/persist'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { useContainers, useEntries, useItems, useNow, usePersisted, useStatusColors } from '../app'
import { store } from '../data/store'
import { formatDuration, toDateInput } from '../lib/format'
import {
  dropDownSelection,
  emojiGlyph,
  labelOptions,
  ratingMax,
  relevantDefs,
  toBool,
  toNumber,
} from '../lib/fields'
import { groupByStatus, type ListNode } from '../lib/list'
import { STATUSES, isClosed, statusLabel } from '../lib/status'
import { containerPath, descendantIds, liveContainerIds } from '../lib/tree'
import type { FieldDef, Status } from '../lib/types'
import { runningEntries } from '../lib/timer'
import {
  Calendar,
  Caret,
  CircleCheck,
  Layers,
  Play,
  Plus,
  PriorityFlag,
  Square,
  StatusIcon,
  SubtaskIcon,
} from './icons'

interface Props {
  selected: string | null
  onOpen: (id: string) => void
}

const MAX_FIELDS = 5
const OPEN: Status[] = ['todo', 'in_progress']

/** A custom field value in a table cell, ClickUp style. */
function FieldCell({ def, value }: { def: FieldDef; value: unknown }) {
  if (value === null || value === undefined || value === '') return <span className="empty">–</span>
  switch (def.type) {
    case 'labels': {
      const sel = new Set(Array.isArray(value) ? value.map(String) : [])
      const opts = labelOptions(def).filter((o) => sel.has(o.id))
      return (
        <span className="cell-chips">
          {opts.map((o) => (
            <span
              key={o.id}
              className="chip label"
              style={o.color ? { background: o.color } : undefined}
            >
              {o.label}
            </span>
          ))}
        </span>
      )
    }
    case 'drop_down': {
      const o = dropDownSelection(def, value)
      return o ? (
        <span className="chip label wide" style={o.color ? { background: o.color } : undefined}>
          {o.name}
        </span>
      ) : (
        <span className="empty">–</span>
      )
    }
    case 'checkbox':
      return <input type="checkbox" checked={toBool(value)} readOnly aria-label={def.name} />
    case 'rating':
    case 'emoji': {
      const n = toNumber(value) ?? 0
      return (
        <span className="cell-rating">{emojiGlyph(def).repeat(Math.min(n, ratingMax(def)))}</span>
      )
    }
    case 'number':
    case 'currency':
    case 'formula': {
      const n = toNumber(value)
      return <span className="num">{n === null ? String(value) : n.toLocaleString('en-US')}</span>
    }
    case 'date': {
      const n = toNumber(value)
      return <span>{n === null ? '–' : toDateInput(n)}</span>
    }
    default:
      return (
        <span className="cell-text">
          {typeof value === 'string' ? value : JSON.stringify(value)}
        </span>
      )
  }
}

export function ListView({ selected, onOpen }: Props) {
  const containers = useContainers()
  const items = useItems()
  const statusColors = useStatusColors()
  const entries = useEntries()
  const defs = useLiveQuery(() => db.field_defs.toArray(), [], [])
  const locations = useLiveQuery(() => db.field_locations.toArray(), [], [])
  const [showClosed, setShowClosed] = usePersisted('block.list.showClosed', false)
  const [folded, setFolded] = usePersisted<string[]>(locationKey('block.list.folded', selected), [
    'cancelled',
    'complete',
  ])
  // Task rows whose subtasks differ from the expand all default, kept per location.
  const [toggledTrees, setToggledTrees] = usePersisted<string[]>(
    locationKey('block.list.trees', selected),
    [],
  )
  const [expandAll, setExpandAll] = usePersisted(locationKey('block.list.expanded', selected), true)
  const [adding, setAdding] = useState<Status | null>(null)
  const [name, setName] = useState('')
  const running = runningEntries(entries)
  const now = useNow(1000, running.length > 0)
  const container = containers.find((c) => c.id === selected)

  const tracked = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of entries) {
      if (e.item_id && e.deleted_at === null) {
        m.set(e.item_id, (m.get(e.item_id) ?? 0) + ((e.end_at ?? now) - e.start_at))
      }
    }
    return m
  }, [entries, now])

  const scope = useMemo(() => {
    const live = liveContainerIds(containers)
    if (!selected) return live
    return new Set(
      [...descendantIds(containers, selected).add(selected)].filter((id) => live.has(id)),
    )
  }, [containers, selected])
  const rows = useMemo(
    () =>
      items.filter(
        (i) =>
          i.deleted_at === null &&
          !i.archived &&
          scope.has(i.container_id) &&
          (showClosed || !isClosed(i.status)),
      ),
    [items, scope, showClosed],
  )
  const groups = useMemo(() => groupByStatus(rows), [rows])

  const values = useLiveQuery(
    async () => {
      const ids = rows.map((r) => r.id)
      return ids.length ? db.field_values.where('item_id').anyOf(ids).toArray() : []
    },
    [rows],
    [],
  )
  const valueMap = useMemo(() => {
    const m = new Map<string, unknown>()
    for (const v of values)
      if (v.deleted_at === null) m.set(`${v.item_id}|${v.field_def_id}`, v.value)
    return m
  }, [values])
  const columns = useMemo(() => {
    const used = new Map<string, number>()
    for (const v of values) {
      if (v.deleted_at === null && v.value !== null) {
        used.set(v.field_def_id, (used.get(v.field_def_id) ?? 0) + 1)
      }
    }
    // Fields of the lists shown here, of their ancestors and descendants (data derived if none).
    const near = selected
      ? new Set([...containerPath(containers, selected), ...scope])
      : new Set(containers.map((c) => c.id))
    const fits = relevantDefs(
      defs.filter((d) => d.deleted_at === null),
      near,
      new Set(),
      new Set(used.keys()),
      locations,
    )
    return fits
      .filter((d) => used.has(d.id))
      .sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0) || a.name.localeCompare(b.name))
      .slice(0, MAX_FIELDS)
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [defs, values, locations, containers, selected, scope])

  const palette = statusColors.paletteOf(selected)
  const runningIds = new Set(running.map((e) => e.item_id))
  const listId =
    container && containers.every((c) => c.parent_id !== container.id) ? container.id : null
  const order = (s: Status) => STATUSES.findIndex((x) => x.key === s)
  const shownGroups = [
    ...OPEN.filter((s) => listId && !groups.some((g) => g.status === s)).map((s) => ({
      status: s,
      roots: [] as ListNode[],
    })),
    ...groups,
  ].sort((a, b) => order(a.status) - order(b.status))

  const toggleFold = (k: string) => setFolded(toggleIn(folded, k))
  const treeOpen = (id: string) => toggledTrees.includes(id) !== expandAll
  const toggleTree = (id: string) => setToggledTrees(toggleIn(toggledTrees, id))
  const cols = columns.length + 4

  const row = (n: ListNode, depth: number): ReactNode[] => {
    const i = n.item
    const open = treeOpen(i.id)
    const sum = (x: ListNode): number =>
      (tracked.get(x.item.id) ?? 0) + x.children.reduce((a, c) => a + sum(c), 0)
    const t = sum(n)
    const on = runningIds.has(i.id)
    return [
      <tr key={i.id} className="lv-row">
        <td className="lv-name" style={{ paddingLeft: 12 + depth * 22 }}>
          <span className="lv-name-in">
            {n.children.length > 0 ? (
              <button
                className="lv-caret"
                aria-label={open ? 'Collapse subtasks' : 'Expand subtasks'}
                aria-expanded={open}
                onClick={() => toggleTree(i.id)}
              >
                <Caret open={open} size={9} />
              </button>
            ) : (
              <span className="lv-caret-pad" />
            )}
            <button
              className="lv-status"
              title={statusLabel(i.status)}
              aria-label={isClosed(i.status) ? `Reopen ${i.name}` : `Complete ${i.name}`}
              onClick={() => void store.setStatus(i.id, isClosed(i.status) ? 'todo' : 'complete')}
            >
              <StatusIcon status={i.status} color={statusColors.colorOf(i)} size={14} />
            </button>
            <button className={`lv-title${depth === 0 ? ' top' : ''}`} onClick={() => onOpen(i.id)}>
              {i.name}
            </button>
            {n.count > 0 && (
              <span className="lv-subcount" title={`${n.count} subtasks`}>
                <SubtaskIcon size={11} />
                {n.count}
              </span>
            )}
            {i.priority ? <PriorityFlag priority={i.priority} size={13} /> : null}
          </span>
        </td>
        {columns.map((d) => (
          <td key={d.id} className="lv-cell">
            <FieldCell def={d} value={valueMap.get(`${i.id}|${d.id}`)} />
          </td>
        ))}
        <td className="lv-cell lv-date">
          {i.start_at === null ? (
            <Calendar size={14} className="lv-ghost" />
          ) : (
            toDateInput(i.start_at)
          )}
        </td>
        <td className="lv-cell">
          <button
            className={`lv-track${on ? ' on' : ''}`}
            aria-label={on ? 'Stop timer' : `Start timer on ${i.name}`}
            onClick={() => void (on ? store.stopTimer() : store.startTimer(i.id))}
          >
            {on ? <Square size={8} fill="currentColor" /> : <Play size={8} fill="currentColor" />}
            <span>{t ? formatDuration(t) : 'Add time'}</span>
          </button>
        </td>
        <td className="lv-cell lv-date">
          {i.due_at === null ? <Calendar size={14} className="lv-ghost" /> : toDateInput(i.due_at)}
        </td>
      </tr>,
      ...(open ? n.children.flatMap((c) => row(c, depth + 1)) : []),
    ]
  }

  return (
    <div className="list-view">
      <div className="lv-toolbar">
        <span className="lv-chip">
          <Layers size={13} /> Status
        </span>
        <button
          className={`lv-chip${expandAll ? ' on' : ''}`}
          aria-pressed={expandAll}
          onClick={() => {
            setExpandAll(!expandAll)
            setToggledTrees([])
          }}
        >
          <SubtaskIcon size={13} /> {expandAll ? 'Expanded' : 'Collapsed'}
        </button>
        <span className="spacer" />
        <button
          className={`tbtn icon${showClosed ? ' on' : ''}`}
          aria-pressed={showClosed}
          aria-label="Show closed tasks"
          title={showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
          onClick={() => setShowClosed(!showClosed)}
        >
          <CircleCheck size={16} />
        </button>
      </div>
      <div className="lv-scroll">
        <table className="lv">
          <thead>
            <tr>
              <th className="lv-name">Name</th>
              {columns.map((d) => (
                <th key={d.id}>{d.name}</th>
              ))}
              <th>Start date</th>
              <th>Time tracked</th>
              <th>Due date</th>
            </tr>
          </thead>
          {shownGroups.map((g) => {
            const isFolded = folded.includes(g.status)
            const label = statusLabel(g.status)
            return (
              <tbody key={g.status}>
                <tr className="lv-group">
                  <td colSpan={cols}>
                    <span className="lv-group-in">
                      <button
                        className="lv-caret"
                        aria-expanded={!isFolded}
                        aria-label={isFolded ? `Expand ${label}` : `Collapse ${label}`}
                        onClick={() => toggleFold(g.status)}
                      >
                        <Caret open={!isFolded} size={9} />
                      </button>
                      <span
                        className="lv-badge"
                        style={{
                          background: g.status === 'todo' ? '#2e2e2e' : palette[g.status],
                        }}
                      >
                        <StatusIcon status={g.status} color={palette[g.status]} size={12} />
                        {label}
                      </span>
                      <span className="lv-gcount">{g.roots.length}</span>
                      {listId && !isClosed(g.status) && (
                        <button
                          className="lv-gadd"
                          aria-label={`Add task to ${label}`}
                          onClick={() => {
                            setAdding(g.status)
                            setName('')
                          }}
                        >
                          <Plus size={14} />
                        </button>
                      )}
                    </span>
                  </td>
                </tr>
                {!isFolded && g.roots.flatMap((n) => row(n, 0))}
                {!isFolded && listId && !isClosed(g.status) && (
                  <tr className="lv-addrow">
                    <td colSpan={cols}>
                      {adding === g.status ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault()
                            const n = name.trim()
                            if (!n) return
                            void store.createItem({ container_id: listId, name: n }).then((it) => {
                              if (g.status !== 'todo') void store.setStatus(it.id, g.status)
                              setName('')
                            })
                          }}
                        >
                          <StatusIcon status={g.status} color={palette[g.status]} size={14} />
                          <input
                            autoFocus
                            aria-label="Task name"
                            placeholder="Task Name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.stopPropagation()
                                setAdding(null)
                              }
                            }}
                            onBlur={() => !name.trim() && setAdding(null)}
                          />
                          <button className="btn save" type="submit">
                            Save
                          </button>
                        </form>
                      ) : (
                        <button
                          className="lv-add"
                          onClick={() => {
                            setAdding(g.status)
                            setName('')
                          }}
                        >
                          <Plus size={14} /> Add Task
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            )
          })}
        </table>
        {!shownGroups.length && (
          <div className="lv-empty">
            <CircleCheck size={28} />
            <p>{container ? 'No open tasks here.' : 'No open tasks.'}</p>
            {!showClosed && (
              <button className="btn" onClick={() => setShowClosed(true)}>
                Show closed tasks
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
