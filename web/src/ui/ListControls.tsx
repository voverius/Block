import { useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { GripVertical } from 'lucide-react'
import {
  dropDownOptions,
  dropDownSelection,
  encodeDropDown,
  labelOptions,
  toggleLabel,
  toNumber,
} from '../lib/fields'
import { rankMatches } from '../lib/match'
import type { FieldDef, Status } from '../lib/types'
import { formatDuration, fromDateInput, isoDate } from '../lib/format'
import { parseDuration } from '../lib/duration'
import {
  DATE_RELS,
  dateValue,
  describe,
  GROUP,
  isComplete,
  newFilter,
  opsFor,
  uiOp,
  withOp,
  type Filter,
  type FilterField,
} from '../lib/listFilter'
import type { StatusRow } from '../lib/status'
import { calcMenuLabel, calcOps, type Col } from '../lib/views'
import { DateInput, Menu, Popover as AnchoredPopover, Select, type MenuItem } from './controls'
import { Popover } from './Popover'
import { DatePicker } from './DatePicker'
import { ListPick } from './SlashPickers'
import { Check, Plus, StatusIcon, X } from './icons'

/** A fixed element as a menu or popover anchor. */
export const refOf = (el: HTMLElement | null): RefObject<HTMLElement | null> => ({ current: el })

/** The Calculate choices of a column, the current one checked, then None. */
export function calcItems(col: Col, onCalc: (op: string | null) => void): MenuItem[] {
  return [
    ...calcOps(col).map((op) => ({
      label: calcMenuLabel(op, col.kind),
      check: col.calc === op,
      onClick: () => onCalc(op),
    })),
    { label: 'None', check: !col.calc, sep: true, onClick: () => onCalc(null) },
  ]
}

/**
 * Header menu of a column (screens §4): Sort ascending, Sort descending, Clear sort, Calculate
 * (a submenu beside the menu), Hide column, Move to start, Move to end. Name only sorts.
 */
export function ColumnMenu({
  anchor,
  col,
  label,
  sortDir,
  onSort,
  onCalc,
  onHide,
  onMove,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  /** Null for the Name column. */
  col: Col | null
  label: string
  sortDir: number
  onSort: (dir: number) => void
  onCalc: (op: string | null) => void
  onHide: () => void
  onMove: (to: 'start' | 'end') => void
  onClose: () => void
}) {
  const items: MenuItem[] = [
    { label: 'Sort ascending', check: sortDir === 1, onClick: () => onSort(1) },
    { label: 'Sort descending', check: sortDir === -1, onClick: () => onSort(-1) },
    ...(sortDir !== 0 ? [{ label: 'Clear sort', onClick: () => onSort(0) }] : []),
    ...(col
      ? [
          { label: 'Calculate', sep: true, children: calcItems(col, onCalc) },
          { label: 'Hide column', onClick: onHide },
          { label: 'Move to start', onClick: () => onMove('start') },
          { label: 'Move to end', onClick: () => onMove('end') },
        ]
      : []),
  ]
  return <Menu anchor={anchor} items={items} label={`${label} column`} onClose={onClose} />
}

/**
 * Reordering by drag within one list: the grip starts it, rows carrying `data-reorder` are the
 * targets, and the row moves before the one under the pointer. Escape cancels.
 */
export function useReorder(onMove: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const grip = (i: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      let to = i
      setDrag({ from: i, to })
      const move = (ev: PointerEvent) => {
        const row = document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest<HTMLElement>('[data-reorder]')
        if (!row) return
        const r = row.getBoundingClientRect()
        const at = Number(row.dataset.reorder)
        to = ev.clientY > r.top + r.height / 2 ? at + 1 : at
        setDrag({ from: i, to })
      }
      const end = (commit: boolean) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('keydown', key, true)
        setDrag(null)
        const dest = to > i ? to - 1 : to
        if (commit && dest !== i) onMove(i, dest)
      }
      const up = () => end(true)
      const key = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return
        ev.stopPropagation()
        end(false)
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('keydown', key, true)
    },
  })
  /** Class of row `i` while dragging: the insertion line above or below it. */
  const mark = (i: number, count: number) =>
    !drag || drag.to === drag.from || drag.to === drag.from + 1
      ? ''
      : drag.to === i
        ? ' drop-before'
        : drag.to === count && i === count - 1
          ? ' drop-after'
          : ''
  return { grip, mark, dragging: drag !== null }
}

/** Moves entry `from` of a list to index `to`. */
export const moved = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list]
  const [x] = next.splice(from, 1)
  next.splice(to, 0, x!)
  return next
}

/** An on/off switch, for the Fields panel. */
function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`lv-switch${on ? ' on' : ''}`}
      onClick={onChange}
    >
      <span />
    </button>
  )
}

/**
 * Fields panel (screens §4): word-prefix search, Shown fields in column order with drag handles
 * and switches, then Hidden fields. Name is always first and cannot be hidden.
 */
export function FieldsPanel({
  anchor,
  all,
  shown,
  onToggle,
  onOrder,
  onManage,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  all: Col[]
  shown: Col[]
  onToggle: (field: string, show: boolean) => void
  /** The shown fields in their new order. */
  onOrder: (fields: string[]) => void
  onManage?: () => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const order = shown.map((c) => c.field)
  const { grip, mark } = useReorder((from, to) => onOrder(moved(order, from, to)))
  const match = (list: Col[]) => (q.trim() ? rankMatches(q, list, (c) => c.label) : list)
  const hidden = all.filter((c) => !order.includes(c.field))
  const searching = q.trim() !== ''
  return (
    <AnchoredPopover label="Fields" anchor={anchor} className="lv-fields" onClose={onClose}>
      <input
        className="ui-input lv-fields-q"
        aria-label="Search fields"
        placeholder="Search fields"
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="lv-fields-h">Shown</div>
      {/* Name is always first; while searching it shows only when it matches. */}
      {(!searching || rankMatches(q, ['Name'], (x) => x).length > 0) && (
        <div className="lv-fields-row locked">
          <span className="lv-fields-grip" />
          <span className="lv-fields-l">Name</span>
        </div>
      )}
      {match(shown).map((c) => {
        const i = order.indexOf(c.field)
        return (
          <div
            key={c.field}
            className={`lv-fields-row${mark(i, order.length)}`}
            data-reorder={searching ? undefined : i}
          >
            {searching ? (
              <span className="lv-fields-grip" />
            ) : (
              <span
                className="lv-fields-grip"
                role="button"
                aria-label={`Drag ${c.label}`}
                title={`Drag ${c.label}`}
                {...grip(i)}
              >
                <GripVertical size={14} />
              </span>
            )}
            <span className="lv-fields-l">{c.label}</span>
            <Switch on label={`Show ${c.label}`} onChange={() => onToggle(c.field, false)} />
          </div>
        )
      })}
      {hidden.length > 0 && <div className="lv-fields-h">Hidden</div>}
      {match(hidden).map((c) => (
        <div key={c.field} className="lv-fields-row">
          <span className="lv-fields-grip" />
          <span className="lv-fields-l">{c.label}</span>
          <Switch on={false} label={`Show ${c.label}`} onChange={() => onToggle(c.field, true)} />
        </div>
      ))}
      {searching && !match(shown).length && !match(hidden).length && (
        <p className="lv-fempty">No fields match.</p>
      )}
      {onManage && (
        <button type="button" className="lv-linkbtn lv-fadd" onClick={onManage}>
          Manage custom fields
        </button>
      )}
    </AnchoredPopover>
  )
}

/** The value editor of a filter row, by what its operator needs. */
function FilterValue({
  f,
  field,
  statusRows,
  onChange,
}: {
  f: Filter
  field: FilterField
  statusRows: StatusRow[]
  onChange: (f: Filter) => void
}) {
  const [open, setOpen] = useState(false)
  const op = opsFor(field.kind, f).find((o) => o.op === uiOp(f, field.kind))
  const [text, setText] = useState(() =>
    field.kind === 'duration' && f.values.length ? formatDuration(Number(f.values[0])) : '',
  )
  if (!op || op.value === 'none') return null
  if (op.value === 'when') {
    const v = dateValue(f.values[0])
    const set = (x: { rel?: string; date?: number }) =>
      onChange({ ...f, op: 'EQ', values: [{ op: op.op, ...x }] })
    return (
      <span className="lv-frange">
        <Select
          label="Date"
          hideLabel
          value={v.rel ?? 'date'}
          options={[
            ...DATE_RELS.map(([value, label]) => ({ value, label })),
            { value: 'date', label: 'Exact date' },
          ]}
          onChange={(x) =>
            set(x === 'date' ? { date: v.date ?? fromDateInput(isoDate(Date.now()))! } : { rel: x })
          }
        />
        {!v.rel && (
          <DateInput
            label="Exact date"
            hideLabel
            value={v.date !== undefined ? isoDate(v.date) : null}
            onChange={(day) => set(day ? { date: fromDateInput(day)! } : {})}
          />
        )}
      </span>
    )
  }
  if (op.value === 'range') {
    const v = (f.values[0] ?? {}) as { startDate?: number; dueDate?: number }
    const set = (k: 'startDate' | 'dueDate', day: string | null) => {
      const date = day ? fromDateInput(day) : null
      const next: Record<string, unknown> = { ...v, op: 'ra' }
      if (date === null) delete next[k]
      else next[k] = date
      onChange({ ...f, values: [{ ...next, startDateTime: false, dueDateTime: false }] })
    }
    return (
      <span className="lv-frange">
        {(['startDate', 'dueDate'] as const).map((k) => (
          <DateInput
            key={k}
            label={k === 'startDate' ? 'From' : 'To'}
            hideLabel
            value={typeof v[k] === 'number' ? isoDate(v[k]) : null}
            onChange={(day) => set(k, day)}
          />
        ))}
      </span>
    )
  }
  if (op.value === 'years') {
    const x = (f.values[0] as { x?: unknown } | undefined)?.x
    return (
      <span className="lv-frange">
        <input
          type="number"
          min={1}
          className="ui-input lv-fval"
          aria-label="Years"
          value={typeof x === 'number' ? x : ''}
          onChange={(e) =>
            onChange({
              ...f,
              values: [{ op: op.op, x: e.target.value === '' ? null : Number(e.target.value) }],
            })
          }
        />
        <span className="lv-funit">years</span>
      </span>
    )
  }
  if (op.value === 'one') {
    if (field.kind === 'duration') {
      return (
        <input
          className="ui-input lv-fval"
          aria-label="Duration"
          placeholder="1h 30m"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            const ms = parseDuration(e.target.value)
            onChange({ ...f, values: ms === null ? [] : [ms, e.target.value.trim()] })
          }}
        />
      )
    }
    return (
      <input
        className="ui-input lv-fval"
        aria-label="Value"
        type={field.kind === 'number' ? 'number' : 'text'}
        placeholder="Value"
        value={f.values[0] === undefined ? '' : String(f.values[0])}
        onChange={(e) => {
          const v = e.target.value
          onChange({
            ...f,
            values: v === '' ? [] : [field.kind === 'number' ? Number(v) : v],
          })
        }}
      />
    )
  }
  const choices =
    field.kind === 'status'
      ? [...statusRows]
          .sort((a, b) => a.position - b.position)
          .map((r) => ({ id: r.name, label: r.name, color: r.color }))
      : field.kind === 'drop_down' && field.def
        ? dropDownOptions(field.def).map((o) => ({ id: o.id, label: o.name, color: o.color }))
        : field.def
          ? labelOptions(field.def).map((o) => ({ id: o.id, label: o.label, color: o.color }))
          : []
  const key = (v: unknown) =>
    field.kind === 'status' && typeof v === 'string' ? v.toLowerCase() : v
  const chosen = new Set(f.values.map(key))
  const has = (id: string) => chosen.has(key(id))
  const names = choices.filter((c) => has(c.id)).map((c) => c.label)
  return (
    <span className="lv-fmulti">
      <button
        type="button"
        className="ui-input lv-fval lv-fpick"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{names.length ? names.join(', ') : 'Select…'}</span>
      </button>
      {open && (
        <span className="lv-fopts" role="listbox" aria-multiselectable="true">
          {choices.map((c) => (
            <label key={c.id} className="lv-fopt">
              <input
                type="checkbox"
                checked={has(c.id)}
                onChange={() => {
                  const rest = f.values.filter((v) => key(v) !== key(c.id))
                  onChange({ ...f, values: has(c.id) ? rest : [...rest, c.id] })
                }}
              />
              {c.color && <span className="dot" style={{ background: c.color }} />}
              <span className="lv-fopt-l">{c.label}</span>
            </label>
          ))}
          {!choices.length && <span className="lv-fempty">No options</span>}
        </span>
      )}
    </span>
  )
}

type Join = 'AND' | 'OR'

/** One Field | Operator | Value | × row. */
function FilterRow({
  f,
  fields,
  statusRows,
  onChange,
  onRemove,
}: {
  f: Filter
  fields: FilterField[]
  statusRows: StatusRow[]
  onChange: (f: Filter) => void
  onRemove: () => void
}) {
  const field = fields.find((x) => x.field === f.field)
  return (
    <>
      {field ? (
        <>
          <Select
            label="Field"
            hideLabel
            className="lv-ffield"
            value={f.field}
            options={fields.map((x) => ({ value: x.field, label: x.label }))}
            onChange={(v) => {
              const next = fields.find((x) => x.field === v)
              if (next) onChange(newFilter(next))
            }}
          />
          <Select
            label="Operator"
            hideLabel
            className="lv-fop"
            value={uiOp(f, field.kind)}
            options={opsFor(field.kind, f).map((o) => ({ value: o.op, label: o.label }))}
            onChange={(v) => onChange(withOp(f, field.kind, v))}
          />
          <span className="lv-fcell">
            <FilterValue
              key={`${f.field}|${uiOp(f, field.kind)}`}
              f={f}
              field={field}
              statusRows={statusRows}
              onChange={onChange}
            />
          </span>
        </>
      ) : (
        <span className="lv-funknown">{describe(f, undefined)} (from ClickUp)</span>
      )}
      <button
        type="button"
        className="lv-fdel"
        aria-label="Remove filter"
        title="Remove filter"
        onClick={onRemove}
      >
        <X size={14} />
      </button>
    </>
  )
}

/** The joiner column: Where, then an And/Or toggle on the second row, then the same word. */
function Joiner({ i, op, onOp }: { i: number; op: Join; onOp: (op: Join) => void }) {
  if (i === 0) return <span className="lv-fjoin">Where</span>
  if (i > 1) return <span className="lv-fjoin">{op === 'OR' ? 'or' : 'and'}</span>
  return (
    <button
      type="button"
      className="lv-fjoin lv-fjoin-btn"
      aria-label={`Rows join with ${op === 'OR' ? 'Or' : 'And'}; switch`}
      title="Switch between And and Or"
      onClick={() => onOp(op === 'OR' ? 'AND' : 'OR')}
    >
      {op === 'OR' ? 'Or' : 'And'}
    </button>
  )
}

/**
 * The filter builder (screens §4): rows `Field | Operator | Value | ×`, an And/Or toggle for the
 * whole group on the second row, one nested group with its own And/Or, and Clear all.
 */
export function FilterBuilder({
  anchor,
  filters,
  op,
  fields,
  statusRows,
  onChange,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  filters: Filter[]
  op: Join
  fields: FilterField[]
  statusRows: StatusRow[]
  onChange: (filters: Filter[], op: Join) => void
  onClose: () => void
}) {
  const set = (i: number, f: Filter) =>
    onChange(
      filters.map((x, n) => (n === i ? f : x)),
      op,
    )
  const drop = (i: number) =>
    onChange(
      filters.filter((_, n) => n !== i),
      op,
    )
  const hasGroup = filters.some((f) => f.field === GROUP)
  const first = fields[0]!
  return (
    <AnchoredPopover label="Filters" anchor={anchor} className="lv-fpop" onClose={onClose}>
      <div className="lv-pop-head">
        {/* A phone sheet names itself; the heading shows in the floating panel only. */}
        <span className="lv-pop-title">Filters</span>
        {filters.length > 0 && (
          <button type="button" className="lv-linkbtn" onClick={() => onChange([], op)}>
            Clear all
          </button>
        )}
      </div>
      {filters.map((f, i) => {
        if (f.field !== GROUP) {
          return (
            <div className="lv-frow" key={i}>
              <Joiner i={i} op={op} onOp={(o) => onChange(filters, o)} />
              <FilterRow
                f={f}
                fields={fields}
                statusRows={statusRows}
                onChange={(x) => set(i, x)}
                onRemove={() => drop(i)}
              />
            </div>
          )
        }
        const rows = f.values as Filter[]
        const gop: Join = f.op === 'OR' ? 'OR' : 'AND'
        const setGroup = (next: Filter[], o: Join = gop) =>
          next.length ? set(i, { field: GROUP, op: o, values: next }) : drop(i)
        return (
          <div className="lv-frow lv-fgroup-row" key={i}>
            <Joiner i={i} op={op} onOp={(o) => onChange(filters, o)} />
            <div className="lv-fgroup">
              {rows.map((g, n) => (
                <div className="lv-frow" key={n}>
                  <Joiner i={n} op={gop} onOp={(o) => setGroup(rows, o)} />
                  <FilterRow
                    f={g}
                    fields={fields}
                    statusRows={statusRows}
                    onChange={(x) => setGroup(rows.map((y, k) => (k === n ? x : y)))}
                    onRemove={() => setGroup(rows.filter((_, k) => k !== n))}
                  />
                </div>
              ))}
              <button
                type="button"
                className="lv-linkbtn lv-fadd"
                onClick={() => setGroup([...rows, newFilter(first)])}
              >
                <Plus size={14} /> Add filter
              </button>
            </div>
          </div>
        )
      })}
      <div className="lv-ffoot">
        <button
          type="button"
          className="lv-linkbtn lv-fadd"
          onClick={() => onChange([...filters, newFilter(first)], op)}
        >
          <Plus size={14} /> Add filter
        </button>
        {!hasGroup && (
          <button
            type="button"
            className="lv-linkbtn lv-fadd"
            onClick={() =>
              onChange([...filters, { field: GROUP, op: 'AND', values: [newFilter(first)] }], op)
            }
          >
            <Plus size={14} /> Add filter group
          </button>
        )}
      </div>
    </AnchoredPopover>
  )
}

/** Active filters as removable chips under the toolbar; a group reads as one chip. */
export function FilterChips({
  filters,
  fields,
  onRemove,
  onOpen,
}: {
  filters: Filter[]
  fields: FilterField[]
  onRemove: (i: number) => void
  onOpen: () => void
}) {
  const text = (f: Filter): string | null => {
    if (f.field === GROUP) {
      const rows = (f.values as Filter[]).map(text).filter((x): x is string => !!x)
      return rows.length ? `(${rows.join(f.op === 'OR' ? ' or ' : ' and ')})` : null
    }
    const field = fields.find((x) => x.field === f.field)
    return field && isComplete(f, field.kind) ? describe(f, field) : null
  }
  const shown = filters
    .map((f, i) => ({ i, t: text(f) }))
    .filter((x): x is { i: number; t: string } => !!x.t)
  if (!shown.length) return null
  return (
    <div className="lv-fchips">
      {shown.map(({ i, t }) => (
        <span key={i} className="lv-fchip">
          <button type="button" className="lv-fchip-l" onClick={onOpen} title="Edit filters">
            {t}
          </button>
          <button
            type="button"
            className="lv-fchip-x"
            aria-label={`Remove filter ${t}`}
            title={`Remove filter ${t}`}
            onClick={() => onRemove(i)}
          >
            <X size={12} />
          </button>
        </span>
      ))}
    </div>
  )
}

/**
 * Sort panel (screens §4): rules in precedence order, each `field · direction · ×`, dragged to
 * reorder precedence; `+ Add sort` and `Clear sort`.
 */
export function SortPanel({
  anchor,
  sorting,
  options,
  onChange,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  sorting: { field: string; dir: number }[]
  options: { field: string; label: string }[]
  onChange: (sorting: { field: string; dir: number }[]) => void
  onClose: () => void
}) {
  const set = (i: number, s: { field: string; dir: number }) =>
    onChange(sorting.map((x, n) => (n === i ? s : x)))
  const free = options.filter((o) => !sorting.some((s) => s.field === o.field))
  const { grip, mark } = useReorder((from, to) => onChange(moved(sorting, from, to)))
  return (
    <AnchoredPopover label="Sort" anchor={anchor} className="lv-fpop lv-spop" onClose={onClose}>
      <div className="lv-pop-head">
        <span className="lv-pop-title">Sort</span>
        {sorting.length > 0 && (
          <button type="button" className="lv-linkbtn" onClick={() => onChange([])}>
            Clear sort
          </button>
        )}
      </div>
      {sorting.length === 0 && <p className="lv-fempty">Rows are in manual order.</p>}
      {sorting.map((s, i) => (
        <div className={`lv-frow${mark(i, sorting.length)}`} key={s.field} data-reorder={i}>
          {sorting.length > 1 ? (
            <span
              className="lv-fields-grip"
              role="button"
              aria-label={`Drag sort rule ${i + 1}`}
              title={`Drag sort rule ${i + 1}`}
              {...grip(i)}
            >
              <GripVertical size={14} />
            </span>
          ) : (
            <span className="lv-fields-grip" />
          )}
          <Select
            label={`Sort field ${i + 1}`}
            hideLabel
            className="lv-ffield"
            value={s.field}
            options={options
              .filter((o) => o.field === s.field || !sorting.some((x) => x.field === o.field))
              .map((o) => ({ value: o.field, label: o.label }))}
            onChange={(v) => set(i, { field: v, dir: s.dir })}
          />
          <Select
            label={`Sort direction ${i + 1}`}
            hideLabel
            className="lv-fop"
            value={String(s.dir)}
            options={[
              { value: '1', label: 'Ascending' },
              { value: '-1', label: 'Descending' },
            ]}
            onChange={(v) => set(i, { field: s.field, dir: Number(v) })}
          />
          <button
            type="button"
            className="lv-fdel"
            aria-label="Remove sort"
            title="Remove sort"
            onClick={() => onChange(sorting.filter((_, n) => n !== i))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      {free.length > 0 && (
        <button
          type="button"
          className="lv-linkbtn lv-fadd"
          onClick={() => onChange([...sorting, { field: free[0]!.field, dir: 1 }])}
        >
          <Plus size={14} /> Add sort
        </button>
      )}
    </AnchoredPopover>
  )
}

export interface ViewOptions {
  showSubtasks: 1 | 2 | 3
  showClosedSubtasks: boolean
  /** Closed tasks are on screen, and their subtasks with them. */
  showClosed: boolean
  showEmptyStatuses: boolean
  showTaskLocations: boolean
  showParentNames: boolean
}

/** View options: ClickUp's subtask mode and display toggles, saved with the view. */
export function CustomizePopover({
  anchor,
  options,
  onChange,
  onAddView,
  onClose,
}: {
  anchor: RefObject<HTMLElement | null>
  options: ViewOptions
  onChange: (patch: Record<string, unknown>) => void
  /** Offered while the location has one view, so its tab row stays hidden. */
  onAddView?: () => void
  onClose: () => void
}) {
  const toggle = (label: string, key: string, on: boolean) => (
    <div className="lv-fields-row">
      <span className="lv-fields-l">{label}</span>
      <Switch on={on} label={label} onChange={() => onChange({ [key]: !on })} />
    </div>
  )
  return (
    <AnchoredPopover
      label="View options"
      anchor={anchor}
      className="lv-fields lv-custpop"
      onClose={onClose}
    >
      <div className="lv-fields-h">Subtasks</div>
      <div className="lv-calcpick" role="radiogroup" aria-label="Subtasks">
        {(
          [
            [1, 'Collapsed'],
            [2, 'Expanded'],
            [3, 'As separate tasks'],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={options.showSubtasks === v}
            className={`lv-calcopt${options.showSubtasks === v ? ' on' : ''}`}
            onClick={() => onChange({ show_subtasks: v })}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="lv-fields-h">Show</div>
      {toggle('Empty statuses', 'show_empty_statuses', options.showEmptyStatuses)}
      {!options.showClosed &&
        toggle('Closed subtasks', 'show_closed_subtasks', options.showClosedSubtasks)}
      {toggle('Task locations', 'show_task_locations', options.showTaskLocations)}
      {toggle('Subtask parent names', 'show_subtask_parent_names', options.showParentNames)}
      {onAddView && (
        <button
          type="button"
          className="lv-linkbtn lv-fadd"
          onClick={() => {
            onClose()
            onAddView()
          }}
        >
          <Plus size={14} /> Add view
        </button>
      )}
    </AnchoredPopover>
  )
}

/** A location's statuses for a status picker: open ones, then the closed ones. */
export function StatusMenu({
  rows,
  current,
  onPick,
  onClose,
}: {
  rows: { name: string; color: string; status: Status; closed: boolean }[]
  current: string
  onPick: (name: string) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const shown = rankMatches(q, rows, (r) => r.name)
  const group = (closed: boolean, title: string) => {
    const list = shown.filter((r) => r.closed === closed)
    if (!list.length) return null
    return (
      <>
        <div className="pop-title">{title}</div>
        {list.map((r) => {
          const on = r.name.toLowerCase() === current.toLowerCase()
          return (
            <button
              key={r.name}
              type="button"
              role="option"
              aria-selected={on}
              className={`pop-row${on ? ' cur' : ''}`}
              onClick={() => {
                onClose()
                if (!on) onPick(r.name)
              }}
            >
              <StatusIcon status={r.status} color={r.color} size={14} />
              <span>{r.name.toUpperCase()}</span>
            </button>
          )
        })}
      </>
    )
  }
  return (
    <Popover label="Change status" className="lv-menu lv-statuspop" onClose={onClose}>
      <input
        autoFocus
        className="lv-fval lv-statusq"
        aria-label="Search statuses"
        placeholder="Search…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && shown[0]) {
            onClose()
            onPick(shown[0].name)
          }
        }}
      />
      <div role="listbox" aria-label="Statuses">
        {group(false, 'Statuses')}
        {group(true, 'Closed')}
        {!shown.length && <p className="lv-fempty">No statuses match.</p>}
      </div>
    </Popover>
  )
}

/**
 * The options of a drop down or labels cell: a search field takes the keyboard, arrows move,
 * Enter picks (labels stay open to pick more), Escape closes.
 */
function OptionsPicker({
  name,
  options,
  isOn,
  multi = false,
  onPick,
  onClose,
}: {
  name: string
  options: { id: string; name: string; color: string | null | undefined }[]
  isOn: (id: string) => boolean
  multi?: boolean
  onPick: (id: string) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const shown = q ? rankMatches(q, options, (o) => o.name) : options
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      shown.findIndex((o) => isOn(o.id)),
    ),
  )
  const at = Math.min(active, shown.length - 1)
  return (
    <Popover label={`Choose ${name}`} className="lv-menu" onClose={onClose}>
      <input
        className="lv-fval lv-statusq"
        aria-label={`Search ${name}`}
        placeholder="Search…"
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const step = e.key === 'ArrowDown' ? 1 : -1
            setActive(Math.max(0, Math.min(shown.length - 1, at + step)))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const o = shown[at]
            if (o) onPick(o.id)
          }
        }}
      />
      <div role="listbox" aria-label={name} aria-multiselectable={multi || undefined}>
        {shown.map((o, i) => (
          <button
            key={o.id || '-'}
            type="button"
            className={`pop-row${i === at ? ' on' : ''}${!multi && isOn(o.id) ? ' cur' : ''}`}
            role="option"
            aria-selected={isOn(o.id)}
            onMouseEnter={() => setActive(i)}
            onClick={() => onPick(o.id)}
          >
            {o.id ? (
              <span
                className={`chip label${multi ? '' : ' wide'}`}
                style={o.color ? { background: o.color } : undefined}
              >
                {o.name}
              </span>
            ) : (
              <span className="muted">{o.name}</span>
            )}
            {multi && isOn(o.id) && <Check size={14} className="check" />}
          </button>
        ))}
        {!shown.length && <p className="lv-fempty">No options match.</p>}
      </div>
    </Popover>
  )
}

/** Inline editor of a custom field cell: options, a number, a date or text. */
export function CellEditor({
  def,
  value,
  onChange,
  onClose,
}: {
  def: FieldDef
  value: unknown
  onChange: (v: unknown) => void
  onClose: () => void
}) {
  const [text, setText] = useState(() => {
    if (def.type === 'date') {
      const n = toNumber(value)
      return n === null ? '' : isoDate(n)
    }
    return value === null || value === undefined ? '' : String(value)
  })
  const numeric = ['number', 'currency', 'rating', 'emoji'].includes(def.type)
  const commit = () => {
    const t = text.trim()
    const next =
      def.type === 'date'
        ? fromDateInput(t)
        : numeric
          ? t === '' || Number.isNaN(Number(t))
            ? null
            : Number(t)
          : t || null
    const was = value === undefined || value === '' ? null : value
    if (next !== was && String(next) !== String(was)) onChange(next)
  }
  if (def.type === 'drop_down') {
    const sel = dropDownSelection(def, value)
    return (
      <OptionsPicker
        name={def.name}
        options={[
          { id: '', name: '–', color: null },
          ...dropDownOptions(def).map((o) => ({ id: o.id, name: o.name, color: o.color })),
        ]}
        isOn={(id) => (sel?.id ?? '') === id}
        onPick={(id) => {
          onClose()
          onChange(id ? encodeDropDown(def, id) : null)
        }}
        onClose={onClose}
      />
    )
  }
  if (def.type === 'labels') {
    const sel = new Set(Array.isArray(value) ? value.map(String) : [])
    return (
      <OptionsPicker
        name={def.name}
        multi
        options={labelOptions(def).map((o) => ({ id: o.id, name: o.label, color: o.color }))}
        isOn={(id) => sel.has(id)}
        onPick={(id) => {
          const next = toggleLabel(value, id)
          onChange(next.length ? next : null)
        }}
        onClose={onClose}
      />
    )
  }
  if (def.type === 'date') {
    const n = toNumber(value)
    return (
      <Popover label={`Edit ${def.name}`} className="lv-menu lv-cellpop" onClose={onClose}>
        <DateInput
          label={def.name}
          hideLabel
          optional
          value={n === null ? null : isoDate(n)}
          onChange={(day) => {
            const next = day ? fromDateInput(day) : null
            if (next !== n) onChange(next)
          }}
        />
      </Popover>
    )
  }
  return (
    <Popover label={`Edit ${def.name}`} className="lv-menu lv-cellpop" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          commit()
          onClose()
        }}
      >
        <input
          autoFocus
          className="lv-fval"
          aria-label={def.name}
          type={numeric ? 'number' : 'text'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
        />
      </form>
    </Popover>
  )
}

/** Manual time for a task, as ClickUp's "Add time": a duration that ends now. */
export function TimePopover({
  total,
  split,
  onAdd,
  onClose,
}: {
  total: string
  split: string
  onAdd: (ms: number) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const ms = parseDuration(text)
  return (
    <Popover label="Track time" className="lv-menu lv-cellpop" onClose={onClose}>
      <div className="lv-pop-head">
        Time tracked <span className="muted">{total}</span>
      </div>
      {split && <p className="lv-fempty">{split}</p>}
      <form
        className="lv-timeform"
        onSubmit={(e) => {
          e.preventDefault()
          if (ms === null || ms <= 0) return
          onClose()
          onAdd(ms)
        }}
      >
        <input
          autoFocus
          className="lv-fval"
          aria-label="Time to add"
          placeholder="Enter time (ex: 3h 20m)"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn save" type="submit" disabled={ms === null || ms <= 0}>
          Save
        </button>
      </form>
    </Popover>
  )
}

/** Actions on the selected rows: status, dates, move, archive, delete; Escape clears. */
export function BulkBar({
  items,
  statuses,
  now,
  onStatus,
  onMove,
  onDates,
  onArchive,
  onDelete,
  onClear,
}: {
  items: { id: string; start_at: number | null; due_at: number | null; container_id: string }[]
  statuses: { name: string; color: string; status: Status; closed: boolean }[]
  now: number
  onStatus: (name: string) => void
  onMove: (containerId: string) => void
  onDates: (patch: { start_at?: number | null; due_at?: number | null }) => void
  onArchive: () => void
  onDelete: () => void
  onClear: () => void
}) {
  const [open, setOpenState] = useState<{
    kind: 'status' | 'dates' | 'move'
    rect: DOMRect
  } | null>(null)
  const setOpen = (kind: 'status' | 'dates' | 'move' | null, el?: Element) =>
    setOpenState(kind && el ? { kind, rect: el.getBoundingClientRect() } : null)
  const toggle = (kind: 'status' | 'dates' | 'move') => (e: { currentTarget: Element }) =>
    setOpen(open?.kind === kind ? null : kind, e.currentTarget)
  const same = <T,>(f: (i: (typeof items)[number]) => T): T | null => {
    const v = items.map(f)
    return v.every((x) => x === v[0]) ? (v[0] ?? null) : null
  }
  const dates = { start_at: same((i) => i.start_at), due_at: same((i) => i.due_at) }
  return (
    <div className="lv-bulk" role="toolbar" aria-label="Selected tasks">
      <span className="lv-bulk-n">
        {items.length} selected
        <button className="lv-bulk-x" aria-label="Clear selection" title="Clear" onClick={onClear}>
          <X size={14} />
        </button>
      </span>
      <span className="lv-anchor">
        <button className="lv-bulk-btn" onClick={toggle('status')}>
          Status
        </button>
        {open?.kind === 'status' && (
          <Anchored rect={open.rect}>
            <StatusMenu
              rows={statuses}
              current=""
              onPick={onStatus}
              onClose={() => setOpen(null)}
            />
          </Anchored>
        )}
      </span>
      <span className="lv-anchor lv-bulk-dates">
        <button className="lv-bulk-btn" onClick={toggle('dates')}>
          Dates
        </button>
        {open?.kind === 'dates' && (
          <Anchored rect={open.rect} className="lv-datecell-pop">
            <DatePicker
              value={dates}
              onChange={onDates}
              open
              onOpenChange={(o) => !o && setOpen(null)}
              now={now}
            />
          </Anchored>
        )}
      </span>
      <span className="lv-anchor">
        <button className="lv-bulk-btn" onClick={toggle('move')}>
          Move
        </button>
        {open?.kind === 'move' && (
          <Anchored rect={open.rect}>
            <ListPick
              label="Move tasks"
              current={same((i) => i.container_id) ?? undefined}
              onClose={() => setOpen(null)}
              onPick={(id) => {
                setOpen(null)
                onMove(id)
              }}
            />
          </Anchored>
        )}
      </span>
      <button className="lv-bulk-btn" onClick={onArchive}>
        Archive
      </button>
      <button className="lv-bulk-btn danger" onClick={onDelete}>
        Delete
      </button>
    </div>
  )
}

/**
 * Floats a cell's popover from the page at the cell's place, so sticky table cells and later
 * rows never paint over it.
 */
export function Anchored({
  rect,
  className = '',
  children,
}: {
  rect: { left: number; top: number; width: number; height: number }
  className?: string
  children: ReactNode
}) {
  return createPortal(
    <span
      className={`lv-pick-anchor lv-cell-anchor ${className}`}
      style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
    >
      {children}
    </span>,
    document.body,
  )
}
