import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { useEntries, useNow, usePersisted, useStatusColors } from '../app'
import { store } from '../data/store'
import { formatDuration, isoDate, toDateInput } from '../lib/format'
import {
  dropDownSelection,
  emojiGlyph,
  labelOptions,
  ratingMax,
  relevantDefs,
  toBool,
  toNumber,
} from '../lib/fields'
import { toggleIn } from '../lib/persist'
import { isClosed, mapStatus, statusLabel, statusPillColor } from '../lib/status'
import { runningEntries } from '../lib/timer'
import type { FieldDef, Item } from '../lib/types'
import {
  allColumns,
  buildGroups,
  CALC_LABELS,
  calculate,
  groupItems,
  isCollapsed,
  shownColumns,
  type Col,
  type Data,
  type Group,
  type RowNode,
} from '../lib/views'
import { useItemMenu } from './ItemMenu'
import { Popover } from './Popover'
import type { ViewProps } from './LocationView'
import {
  Calendar,
  Caret,
  CircleCheck,
  Columns3,
  Ellipsis,
  Filter,
  Layers,
  Play,
  Plus,
  PriorityFlag,
  Search,
  Square,
  StatusIcon,
  SubtaskIcon,
  X,
  priorityInfo,
} from './icons'

const NAME_WIDTH = 350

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

export function ListView({
  view,
  rows,
  byId,
  names,
  selected,
  listId,
  statusRows,
  onOpen,
}: ViewProps) {
  const statusColors = useStatusColors()
  const entries = useEntries()
  const itemMenu = useItemMenu()
  const defRows = useLiveQuery(() => db.field_defs.toArray(), [], [])
  const locations = useLiveQuery(() => db.field_locations.toArray(), [], [])
  const isDefault = view.id.startsWith('default.')
  const id = view.id

  // The user's own choices, kept per view; they win over what ClickUp saved once touched.
  const [touched, setTouched] = usePersisted<Record<string, boolean>>(`block.vg.${id}`, {})
  const [closedOverride, setClosedOverride] = usePersisted<boolean | null>(`block.vc.${id}`, null)
  const [colOverrides, setColOverrides] = usePersisted<Record<string, boolean>>(
    `block.vcol.${id}`,
    {},
  )
  const [filtersOn, setFiltersOn] = usePersisted(`block.vf.${id}`, true)
  const [expandAll, setExpandAll] = usePersisted(`block.ve.${id}`, view.showSubtasks !== 1)
  const [toggledTrees, setToggledTrees] = usePersisted<string[]>(`block.vt.${id}`, [])
  const [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [colsOpen, setColsOpen] = useState(false)
  const [adding, setAdding] = useState<string | null>(null)
  const [name, setName] = useState('')
  // The row that was tapped last: on phones only it shows its "..." button.
  const [active, setActive] = useState<string | null>(null)

  const running = runningEntries(entries)
  const now = useNow(1000, running.length > 0)
  const runningIds = new Set(running.map((e) => e.item_id))
  const showClosed = closedOverride ?? view.filters.showClosed

  const tracked = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of entries) {
      if (e.item_id && e.deleted_at === null) {
        m.set(e.item_id, (m.get(e.item_id) ?? 0) + ((e.end_at ?? now) - e.start_at))
      }
    }
    return m
  }, [entries, now])

  const values = useLiveQuery(
    async () => {
      const ids = rows.map((r) => r.id)
      return ids.length ? db.field_values.where('item_id').anyOf(ids).toArray() : []
    },
    [rows],
    [],
  )
  const data: Data = useMemo(() => {
    const vals = new Map<string, unknown>()
    for (const v of values) {
      if (v.deleted_at === null) vals.set(`${v.item_id}|${v.field_def_id}`, v.value)
    }
    return {
      values: vals,
      defs: new Map(defRows.filter((d) => d.deleted_at === null).map((d) => [d.id, d])),
      tracked,
    }
  }, [values, defRows, tracked])

  // A location without imported views derives its custom field columns from the data.
  const effective = useMemo(() => {
    if (!isDefault) return view
    const used = new Map<string, number>()
    for (const v of values) {
      if (v.deleted_at === null && v.value !== null) {
        used.set(v.field_def_id, (used.get(v.field_def_id) ?? 0) + 1)
      }
    }
    const near = new Set(rows.map((r) => r.container_id))
    const fits = relevantDefs(
      defRows.filter((d) => d.deleted_at === null),
      near,
      new Set(),
      new Set(used.keys()),
      locations,
    )
      .filter((d) => used.has(d.id))
      .sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0) || a.name.localeCompare(b.name))
      .slice(0, 5)
      .sort((a, b) => a.name.localeCompare(b.name))
    const col = (field: string, width: number) => ({ field, hidden: false, width, calc: null })
    return {
      ...view,
      columns: [
        ...fits.map((d) => col(`cf:${d.id}`, 160)),
        col('startDate', 105),
        col('timeLogged', 120),
        col('dueDate', 105),
      ],
    }
  }, [view, isDefault, values, rows, defRows, locations])

  const columns = useMemo(
    () => shownColumns(effective, data.defs, colOverrides),
    [effective, data.defs, colOverrides],
  )
  const chooser = useMemo(() => allColumns(effective, data.defs), [effective, data.defs])

  const groups = useMemo(
    () =>
      buildGroups(rows, {
        view: effective,
        data,
        statusRows,
        showClosed,
        search,
        filtersOn,
        now: Math.floor(now / 60_000) * 60_000,
      }),
    [rows, effective, data, statusRows, showClosed, search, filtersOn, now],
  )

  /** Colour and glyph of a ClickUp status name inside this location. */
  const statusInfo = (n: string | null, fallback: Item | null) => {
    const key = (n ?? '').trim().toLowerCase()
    const r = statusRows.find((x) => x.name.trim().toLowerCase() === key)
    const s = r ? mapStatus(r.name, r.type) : (fallback?.status ?? mapStatus(n ?? '', null))
    const color =
      r?.color ?? (fallback ? statusColors.colorOf(fallback) : statusColors.paletteOf(selected)[s])
    return { status: s, color: color || statusPillColor(s) }
  }
  const isClosedName = (n: string): boolean => isClosed(statusInfo(n, null).status)

  const grouped = effective.grouping.field !== 'none'
  const byStatus = effective.grouping.field === 'status'
  const treeOpen = (i: string) => toggledTrees.includes(i) !== expandAll
  const toggleTree = (i: string) => setToggledTrees(toggleIn(toggledTrees, i))
  const toggleGroup = (g: Group) => setTouched({ ...touched, [g.key]: !isCollapsed(g, touched) })
  const total = NAME_WIDTH + columns.reduce((a, c) => a + c.width, 0)
  const cols = columns.length + 2
  const separate = effective.showSubtasks === 3
  const groupLabel =
    effective.grouping.field === 'none'
      ? 'None'
      : effective.grouping.field === 'status'
        ? 'Status'
        : effective.grouping.field === 'priority'
          ? 'Priority'
          : (data.defs.get(effective.grouping.field.slice(3))?.name ??
            effective.grouping.field.replace(/([A-Z])/g, ' $1'))
  const activeFilters = effective.filters.fields.length

  const startAdd = (g: Group) => {
    setTouched({ ...touched, [g.key]: false })
    setAdding(g.key)
    setName('')
  }
  const addable = (g: Group) => !byStatus || !g.statusName || !isClosedName(g.statusName)
  const firstAddable = groups.find(addable)

  const cell = (c: Col, i: Item, t: number): ReactNode => {
    switch (c.kind) {
      case 'date': {
        const ms =
          c.field === 'startDate'
            ? i.start_at
            : c.field === 'dueDate'
              ? i.due_at
              : c.field === 'dateCreated'
                ? i.created_at
                : c.field === 'dateUpdated'
                  ? i.updated_at
                  : c.field === 'dateClosed'
                    ? i.closed_at
                    : i.done_at
        return ms === null ? <Calendar size={14} className="lv-ghost" /> : isoDate(ms)
      }
      case 'priority':
        return i.priority ? (
          <span className="lv-prio">
            <PriorityFlag priority={i.priority} size={14} />
            {priorityInfo(i.priority)?.label}
          </span>
        ) : (
          <span className="lv-ghost">–</span>
        )
      case 'duration': {
        if (c.field === 'timeEstimate') {
          return i.time_estimate_ms ? formatDuration(i.time_estimate_ms) : '–'
        }
        const on = runningIds.has(i.id)
        return (
          <button
            className={`lv-track${on ? ' on' : ''}`}
            aria-label={on ? 'Stop timer' : `Start timer on ${i.name}`}
            onClick={() => void (on ? store.stopTimer() : store.startTimer(i.id))}
          >
            {on ? <Square size={8} fill="currentColor" /> : <Play size={8} fill="currentColor" />}
            <span>{t ? formatDuration(t) : 'Add time'}</span>
          </button>
        )
      }
      case 'status': {
        const info = statusInfo(i.source_status, i)
        return (
          <span className="lv-badge" style={{ background: info.color }}>
            {i.source_status ?? statusLabel(i.status)}
          </span>
        )
      }
      default:
        return c.def ? (
          <FieldCell def={c.def} value={data.values.get(`${i.id}|${c.def.id}`)} />
        ) : null
    }
  }

  const row = (n: RowNode, depth: number): ReactNode[] => {
    const i = n.item
    const open = treeOpen(i.id)
    const sum = (x: RowNode): number =>
      (tracked.get(x.item.id) ?? 0) + x.children.reduce((a, c) => a + sum(c), 0)
    const t = sum(n)
    const info = statusInfo(i.source_status, i)
    const parent = i.parent_item_id ? byId.get(i.parent_item_id) : undefined
    const showParent = parent && depth === 0 && (separate || effective.showParentNames)
    const where = effective.showTaskLocations ? names.get(i.container_id) : null
    return [
      <tr
        key={i.id}
        className={`lv-row${active === i.id ? ' act' : ''}`}
        onClick={() => setActive(i.id)}
        onContextMenu={(e) => {
          // Long press on touch screens, right click with a mouse.
          e.preventDefault()
          setActive(i.id)
          itemMenu.open(i, e.clientX, e.clientY)
        }}
      >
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
              title={i.source_status ?? statusLabel(i.status)}
              aria-label={isClosed(i.status) ? `Reopen ${i.name}` : `Complete ${i.name}`}
              onClick={() => void store.setStatus(i.id, isClosed(i.status) ? 'todo' : 'complete')}
            >
              <StatusIcon status={info.status} color={info.color} size={14} />
            </button>
            <button className={`lv-title${depth === 0 ? ' top' : ''}`} onClick={() => onOpen(i.id)}>
              {i.name}
            </button>
            {showParent && (
              <span className="lv-parent" title={`Subtask of ${parent.name}`}>
                <SubtaskIcon size={11} />
                {parent.name}
              </span>
            )}
            {where && <span className="lv-where">{where}</span>}
            {n.count > 0 && (
              <span className="lv-subcount" title={`${n.count} subtasks`}>
                <SubtaskIcon size={11} />
                {n.count}
              </span>
            )}
            {i.priority && !columns.some((c) => c.kind === 'priority') ? (
              <PriorityFlag priority={i.priority} size={13} />
            ) : null}
            <button
              className="lv-more"
              aria-label={`Actions for ${i.name}`}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                itemMenu.open(i, r.left, r.bottom)
              }}
            >
              <Ellipsis size={16} />
            </button>
          </span>
        </td>
        {columns.map((c) => (
          <td key={c.field} className={`lv-cell lv-${c.kind}`}>
            {cell(c, i, t)}
          </td>
        ))}
        <td className="lv-fill" />
      </tr>,
      ...(open ? n.children.flatMap((c) => row(c, depth + 1)) : []),
    ]
  }

  const calcCell = (c: Col, g: Group): ReactNode => {
    if (!c.calc) return null
    const v = calculate(c.calc, c, groupItems(g), data)
    if (v === null) return null
    const text =
      c.kind === 'duration'
        ? formatDuration(v, true)
        : c.kind === 'date'
          ? isoDate(v)
          : v.toLocaleString('en-US', { maximumFractionDigits: 2 })
    return (
      <span className="lv-calc">
        <span>{CALC_LABELS[c.calc] ?? c.calc}</span> {text}
      </span>
    )
  }

  const submit = (g: Group) => {
    const n = name.trim()
    if (!n || !listId) return
    void store.createItem({ container_id: listId, name: n }).then((it) => {
      if (byStatus && g.statusName) {
        const r = statusRows.find((x) => x.name.trim().toLowerCase() === g.key)
        const s = mapStatus(g.statusName, r?.type ?? null)
        if (s !== 'todo') void store.setStatus(it.id, s)
      }
      setName('')
    })
  }

  const addRow = (g: Group): ReactNode => {
    const info = statusInfo(g.statusName, null)
    return (
      <tr className="lv-addrow" key={`add-${g.key}`}>
        <td className="lv-name">
          {adding === g.key ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                submit(g)
              }}
            >
              <StatusIcon status={info.status} color={info.color} size={14} />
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
          ) : listId && addable(g) ? (
            <button className="lv-add" onClick={() => startAdd(g)}>
              <Plus size={14} /> Add Task
            </button>
          ) : null}
        </td>
        {columns.map((c) => (
          <td key={c.field} className="lv-cell lv-calcs">
            {calcCell(c, g)}
          </td>
        ))}
        <td className="lv-fill" />
      </tr>
    )
  }

  const renderHeader = (g: Group): ReactNode => {
    const folded = isCollapsed(g, touched)
    const info = byStatus ? statusInfo(g.statusName, null) : null
    const bg = info ? (info.status === 'todo' ? '#2e2e2e' : info.color) : (g.color ?? '#2e2e2e')
    return (
      <tr className="lv-group">
        <td colSpan={cols}>
          <span className="lv-group-in">
            <button
              className="lv-caret"
              aria-expanded={!folded}
              aria-label={folded ? `Expand ${g.label}` : `Collapse ${g.label}`}
              onClick={() => toggleGroup(g)}
            >
              <Caret open={!folded} size={9} />
            </button>
            <span className="lv-badge" style={{ background: bg }}>
              {info && <StatusIcon status={info.status} color={info.color} size={12} />}
              {effective.grouping.field === 'priority' && g.key !== '0' && (
                <PriorityFlag priority={Number(g.key)} size={12} />
              )}
              {g.label}
            </span>
            <span className="lv-gcount">{g.roots.length}</span>
            {listId && addable(g) && (
              <button
                className="lv-gadd"
                aria-label={`Add task to ${g.label}`}
                onClick={() => startAdd(g)}
              >
                <Plus size={14} />
              </button>
            )}
          </span>
        </td>
      </tr>
    )
  }

  const width = (w: number): CSSProperties => ({ width: w })

  return (
    <div className="list-view">
      <div className="lv-toolbar">
        <span className="lv-chip" title={`Grouped by ${groupLabel}`}>
          <Layers size={13} /> {groupLabel}
        </span>
        {!separate && (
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
        )}
        {activeFilters > 0 && (
          <button
            className={`lv-chip${filtersOn ? ' on' : ''}`}
            aria-pressed={filtersOn}
            title="Apply the filters saved in this view"
            onClick={() => setFiltersOn(!filtersOn)}
          >
            <Filter size={13} /> Filter {activeFilters}
          </button>
        )}
        <span className="spacer" />
        {searching ? (
          <span className="lv-search">
            <Search size={14} />
            <input
              autoFocus
              aria-label="Search tasks"
              placeholder="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearch('')
                  setSearching(false)
                }
              }}
            />
            <button
              className="tbtn icon"
              aria-label="Clear search"
              onClick={() => {
                setSearch('')
                setSearching(false)
              }}
            >
              <X size={14} />
            </button>
          </span>
        ) : (
          <button
            className="tbtn icon"
            aria-label="Search tasks"
            title="Search tasks"
            onClick={() => setSearching(true)}
          >
            <Search size={16} />
          </button>
        )}
        <span className="lv-anchor">
          <button
            className={`tbtn icon${colsOpen ? ' on' : ''}`}
            aria-label="Columns"
            title="Columns"
            aria-expanded={colsOpen}
            onClick={() => setColsOpen(!colsOpen)}
          >
            <Columns3 size={16} />
          </button>
          {colsOpen && (
            <Popover label="Columns" className="lv-colpop" onClose={() => setColsOpen(false)}>
              <div className="fp-head">Columns</div>
              {chooser.length === 0 && <p className="muted">No columns in this view.</p>}
              {chooser.map((c) => {
                const on = columns.some((x) => x.field === c.field)
                return (
                  <label key={c.field} className="lv-colrow">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => setColOverrides({ ...colOverrides, [c.field]: !on })}
                    />
                    {c.label}
                  </label>
                )
              })}
            </Popover>
          )}
        </span>
        <button
          className={`tbtn icon${showClosed ? ' on' : ''}`}
          aria-pressed={showClosed}
          aria-label="Show closed tasks"
          title={showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
          onClick={() => setClosedOverride(!showClosed)}
        >
          <CircleCheck size={16} />
        </button>
        {listId && firstAddable && (
          <button className="lv-newtask" onClick={() => startAdd(firstAddable)}>
            <Plus size={14} /> <span>Task</span>
          </button>
        )}
      </div>
      <div className="lv-scroll">
        <table className="lv" style={{ minWidth: total }}>
          <colgroup>
            <col className="lv-col-name" style={width(NAME_WIDTH)} />
            {columns.map((c) => (
              <col key={c.field} style={width(c.width)} />
            ))}
            <col />
          </colgroup>
          <thead>
            <tr>
              <th className="lv-name">Name</th>
              {columns.map((c) => (
                <th key={c.field}>{c.label}</th>
              ))}
              <th />
            </tr>
          </thead>
          {groups.map((g) => {
            const folded = isCollapsed(g, touched)
            return (
              <tbody key={g.key}>
                {grouped && renderHeader(g)}
                {!folded && g.roots.flatMap((n) => row(n, 0))}
                {!folded && (listId || columns.some((c) => c.calc)) && addRow(g)}
              </tbody>
            )
          })}
        </table>
        {!groups.length && (
          <div className="lv-empty">
            <CircleCheck size={28} />
            <p>{search ? 'No tasks match.' : 'No open tasks here.'}</p>
            {!showClosed && (
              <button className="btn" onClick={() => setClosedOverride(true)}>
                Show closed tasks
              </button>
            )}
          </div>
        )}
      </div>
      {itemMenu.node}
    </div>
  )
}
