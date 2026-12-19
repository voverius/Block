import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftToLine, ArrowRightToLine, EyeOff, Pencil } from 'lucide-react'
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
  describe,
  isComplete,
  newFilter,
  OPS,
  uiOp,
  withOp,
  type Filter,
  type FilterField,
} from '../lib/listFilter'
import type { StatusRow } from '../lib/status'
import { calcLabel, calcOps, type Col } from '../lib/views'
import { Popover } from './Popover'
import { DatePicker } from './DatePicker'
import { ListPick } from './SlashPickers'
import { ArrowDown, ArrowUp, Check, Plus, StatusIcon, Trash2, X } from './icons'

/** Header menu of a column: sort, calculation, hide and move. */
export function ColumnMenu({
  col,
  label,
  sortDir,
  onSort,
  onCalc,
  onHide,
  onMove,
  onRename,
  onClose,
}: {
  /** Null for the Name column, which only sorts. */
  col: Col | null
  label: string
  sortDir: number
  onSort: (dir: number) => void
  onCalc: (op: string | null) => void
  onHide: () => void
  onMove: (to: 'start' | 'end') => void
  /** Renames the custom field behind the column; absent for built-in columns. */
  onRename?: (name: string) => void
  onClose: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(label)
  const act = (fn: () => void) => () => {
    onClose()
    fn()
  }
  if (renaming && onRename) {
    return (
      <Popover label={`Rename ${label}`} className="lv-menu" onClose={onClose}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onClose()
            onRename(name)
          }}
        >
          <input
            autoFocus
            className="lv-fval"
            aria-label="Field name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
          />
        </form>
      </Popover>
    )
  }
  return (
    <Popover label={`${label} column`} className="lv-menu" onClose={onClose}>
      <button className={`pop-row${sortDir === 1 ? ' on' : ''}`} onClick={act(() => onSort(1))}>
        <ArrowUp size={14} /> <span>Sort ascending</span>
        {sortDir === 1 && <Check size={14} className="check" />}
      </button>
      <button className={`pop-row${sortDir === -1 ? ' on' : ''}`} onClick={act(() => onSort(-1))}>
        <ArrowDown size={14} /> <span>Sort descending</span>
        {sortDir === -1 && <Check size={14} className="check" />}
      </button>
      {sortDir !== 0 && (
        <button className="pop-row" onClick={act(() => onSort(0))}>
          <X size={14} /> <span>Clear sort</span>
        </button>
      )}
      {col && (
        <>
          <div className="lv-menu-sep" />
          <div className="pop-title">Calculate</div>
          <div className="lv-calcpick">
            {calcOps(col).map((op) => (
              <button
                key={op}
                className={`lv-calcopt${col.calc === op ? ' on' : ''}`}
                aria-pressed={col.calc === op}
                onClick={act(() => onCalc(op))}
              >
                {calcLabel(op, col.kind)}
              </button>
            ))}
            <button
              className={`lv-calcopt${col.calc ? '' : ' on'}`}
              aria-pressed={!col.calc}
              onClick={act(() => onCalc(null))}
            >
              None
            </button>
          </div>
          <div className="lv-menu-sep" />
          {onRename && (
            <button className="pop-row" onClick={() => setRenaming(true)}>
              <Pencil size={14} /> <span>Rename</span>
            </button>
          )}
          <button className="pop-row" onClick={act(onHide)}>
            <EyeOff size={14} /> <span>Hide column</span>
          </button>
          <button className="pop-row" onClick={act(() => onMove('start'))}>
            <ArrowLeftToLine size={14} /> <span>Move to start</span>
          </button>
          <button className="pop-row" onClick={act(() => onMove('end'))}>
            <ArrowRightToLine size={14} /> <span>Move to end</span>
          </button>
        </>
      )}
    </Popover>
  )
}

/** Group by: a field and a direction (statuses follow their sequence). */
export function GroupByPopover({
  field,
  dir,
  options,
  onChange,
  onClose,
}: {
  field: string
  dir: number
  options: { field: string; label: string }[]
  onChange: (field: string, dir: number) => void
  onClose: () => void
}) {
  return (
    <Popover label="Group by" className="lv-gpop" onClose={onClose}>
      <div className="lv-pop-head">Group by</div>
      <div className="lv-gpop-row">
        <select
          className="lv-fsel"
          aria-label="Group by field"
          value={field}
          onChange={(e) => onChange(e.target.value, dir)}
        >
          {options.map((o) => (
            <option key={o.field} value={o.field}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          className="lv-fsel"
          aria-label="Group direction"
          value={dir}
          disabled={field === 'none'}
          onChange={(e) => onChange(field, Number(e.target.value))}
        >
          <option value={1}>Ascending</option>
          <option value={-1}>Descending</option>
        </select>
      </div>
    </Popover>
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
  const op = OPS[field.kind].find((o) => o.op === uiOp(f, field.kind))
  const [text, setText] = useState(() =>
    field.kind === 'duration' && f.values.length ? formatDuration(Number(f.values[0])) : '',
  )
  if (!op || op.value === 'none') return null
  if (op.value === 'date') {
    const ms = (f.values[0] as { date?: number } | undefined)?.date
    return (
      <input
        type="date"
        className="lv-fval"
        aria-label="Date"
        value={typeof ms === 'number' ? isoDate(ms) : ''}
        onChange={(e) => {
          const date = fromDateInput(e.target.value)
          onChange({
            ...f,
            values: [date === null ? { op: op.op } : { op: op.op, date }],
          })
        }}
      />
    )
  }
  if (op.value === 'range') {
    const v = (f.values[0] ?? {}) as { startDate?: number; dueDate?: number }
    const set = (k: 'startDate' | 'dueDate', s: string) => {
      const date = fromDateInput(s)
      const next: Record<string, unknown> = { ...v, op: 'ra' }
      if (date === null) delete next[k]
      else next[k] = date
      onChange({ ...f, values: [{ ...next, startDateTime: false, dueDateTime: false }] })
    }
    return (
      <span className="lv-frange">
        {(['startDate', 'dueDate'] as const).map((k) => (
          <input
            key={k}
            type="date"
            className="lv-fval"
            aria-label={k === 'startDate' ? 'From' : 'To'}
            value={typeof v[k] === 'number' ? isoDate(v[k]) : ''}
            onChange={(e) => set(k, e.target.value)}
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
          className="lv-fval"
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
          className="lv-fval"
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
        className="lv-fval"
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
        className="lv-fval lv-fpick"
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
          {!choices.length && <span className="muted small">No options</span>}
        </span>
      )}
    </span>
  )
}

/** The filter builder: Field | Operator | Value rows, all of which must match. */
export function FilterBuilder({
  filters,
  fields,
  statusRows,
  onChange,
  onClose,
}: {
  filters: Filter[]
  fields: FilterField[]
  statusRows: StatusRow[]
  onChange: (filters: Filter[]) => void
  onClose: () => void
}) {
  const fieldOf = (f: string) => fields.find((x) => x.field === f)
  const set = (i: number, f: Filter) => onChange(filters.map((x, n) => (n === i ? f : x)))
  return (
    <Popover label="Filters" className="lv-fpop" onClose={onClose}>
      <div className="lv-pop-head">
        Filters
        {filters.length > 0 && (
          <button className="lv-linkbtn" onClick={() => onChange([])}>
            Clear all
          </button>
        )}
      </div>
      {filters.length === 0 && <p className="lv-fempty">No filters. Add one to narrow the list.</p>}
      {filters.map((f, i) => {
        const field = fieldOf(f.field)
        return (
          <div className="lv-frow" key={i}>
            <span className="lv-fjoin">{i === 0 ? 'Where' : 'and'}</span>
            {field ? (
              <>
                <select
                  className="lv-fsel lv-ffield"
                  aria-label="Field"
                  value={f.field}
                  onChange={(e) => {
                    const next = fieldOf(e.target.value)
                    if (next) set(i, newFilter(next))
                  }}
                >
                  {fields.map((x) => (
                    <option key={x.field} value={x.field}>
                      {x.label}
                    </option>
                  ))}
                </select>
                <select
                  className="lv-fsel lv-fop"
                  aria-label="Operator"
                  value={uiOp(f, field.kind)}
                  onChange={(e) => set(i, withOp(f, field.kind, e.target.value))}
                >
                  {OPS[field.kind].map((o) => (
                    <option key={o.op} value={o.op}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <span className="lv-fcell">
                  <FilterValue
                    key={`${f.field}|${uiOp(f, field.kind)}`}
                    f={f}
                    field={field}
                    statusRows={statusRows}
                    onChange={(x) => set(i, x)}
                  />
                </span>
              </>
            ) : (
              <span className="lv-funknown">{describe(f, undefined)} (from ClickUp)</span>
            )}
            <button
              className="lv-fdel"
              aria-label="Remove filter"
              title="Remove filter"
              onClick={() => onChange(filters.filter((_, n) => n !== i))}
            >
              <Trash2 size={14} />
            </button>
            {field && !isComplete(f, field.kind) && <span className="lv-fhint">Needs a value</span>}
          </div>
        )
      })}
      <button
        className="lv-linkbtn lv-fadd"
        onClick={() => onChange([...filters, newFilter(fields[0]!)])}
      >
        <Plus size={14} /> Add filter
      </button>
    </Popover>
  )
}

/** Active filters as removable chips under the toolbar. */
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
  const shown = filters
    .map((f, i) => ({ f, i, field: fields.find((x) => x.field === f.field) }))
    .filter((x) => x.field && isComplete(x.f, x.field.kind))
  if (!shown.length) return null
  return (
    <div className="lv-fchips">
      {shown.map(({ f, i, field }) => (
        <span key={i} className="lv-fchip">
          <button className="lv-fchip-l" onClick={onOpen} title="Edit filters">
            {describe(f, field)}
          </button>
          <button
            className="lv-fchip-x"
            aria-label={`Remove filter ${describe(f, field)}`}
            onClick={() => onRemove(i)}
          >
            <X size={12} />
          </button>
        </span>
      ))}
    </div>
  )
}

/** Sort rules: field and direction per row, applied in order; Clear returns to manual order. */
export function SortPopover({
  sorting,
  options,
  onChange,
  onClose,
}: {
  sorting: { field: string; dir: number }[]
  options: { field: string; label: string }[]
  onChange: (sorting: { field: string; dir: number }[]) => void
  onClose: () => void
}) {
  const set = (i: number, s: { field: string; dir: number }) =>
    onChange(sorting.map((x, n) => (n === i ? s : x)))
  const free = options.filter((o) => !sorting.some((s) => s.field === o.field))
  return (
    <Popover label="Sort" className="lv-fpop lv-spop" onClose={onClose}>
      <div className="lv-pop-head">
        Sort
        {sorting.length > 0 && (
          <button className="lv-linkbtn" onClick={() => onChange([])}>
            Clear all
          </button>
        )}
      </div>
      {sorting.length === 0 && <p className="lv-fempty">Manual order. Add a sort to order rows.</p>}
      {sorting.map((s, i) => (
        <div className="lv-frow" key={s.field}>
          <span className="lv-fjoin">{i === 0 ? 'Sort by' : 'then'}</span>
          <select
            className="lv-fsel lv-ffield"
            aria-label={`Sort field ${i + 1}`}
            value={s.field}
            onChange={(e) => set(i, { field: e.target.value, dir: s.dir })}
          >
            {options
              .filter((o) => o.field === s.field || !sorting.some((x) => x.field === o.field))
              .map((o) => (
                <option key={o.field} value={o.field}>
                  {o.label}
                </option>
              ))}
          </select>
          <select
            className="lv-fsel lv-fop"
            aria-label={`Sort direction ${i + 1}`}
            value={s.dir}
            onChange={(e) => set(i, { field: s.field, dir: Number(e.target.value) })}
          >
            <option value={1}>Ascending</option>
            <option value={-1}>Descending</option>
          </select>
          <button
            className="lv-fdel"
            aria-label="Remove sort"
            title="Remove sort"
            onClick={() => onChange(sorting.filter((_, n) => n !== i))}
          >
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      {free.length > 0 && (
        <button
          className="lv-linkbtn lv-fadd"
          onClick={() => onChange([...sorting, { field: free[0]!.field, dir: 1 }])}
        >
          <Plus size={14} /> Add sort
        </button>
      )}
    </Popover>
  )
}

export interface ViewOptions {
  showSubtasks: 1 | 2 | 3
  showClosedSubtasks: boolean
  showEmptyStatuses: boolean
  showTaskLocations: boolean
  showParentNames: boolean
}

/** Customize view: ClickUp's subtask mode and display toggles, saved with the view. */
export function CustomizePopover({
  options,
  board,
  onChange,
  onClose,
}: {
  options: ViewOptions
  board?: boolean
  onChange: (patch: Record<string, unknown>) => void
  onClose: () => void
}) {
  const toggle = (label: string, key: string, on: boolean) => (
    <label className="lv-colrow">
      <input type="checkbox" checked={on} onChange={() => onChange({ [key]: !on })} />
      {label}
    </label>
  )
  return (
    <Popover label="Customize view" className="lv-colpop lv-custpop" onClose={onClose}>
      <div className="lv-pop-head">Customize view</div>
      {!board && (
        <>
          <div className="pop-title">Subtasks</div>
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
                role="radio"
                aria-checked={options.showSubtasks === v}
                className={`lv-calcopt${options.showSubtasks === v ? ' on' : ''}`}
                onClick={() => onChange({ show_subtasks: v })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="lv-menu-sep" />
        </>
      )}
      {toggle('Show empty statuses', 'show_empty_statuses', options.showEmptyStatuses)}
      {!board && toggle('Show closed subtasks', 'show_closed_subtasks', options.showClosedSubtasks)}
      {toggle('Show task locations', 'show_task_locations', options.showTaskLocations)}
      {toggle('Show subtask parent names', 'show_subtask_parent_names', options.showParentNames)}
    </Popover>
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
              className={`pop-row${on ? ' on' : ''}`}
              onClick={() => {
                onClose()
                if (!on) onPick(r.name)
              }}
            >
              <StatusIcon status={r.status} color={r.color} size={14} />
              <span>{r.name.toUpperCase()}</span>
              {on && <Check size={14} className="check" />}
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
            className={`pop-row${i === at ? ' on' : ''}`}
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
            {isOn(o.id) && <Check size={14} className="check" />}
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
          type={def.type === 'date' ? 'date' : numeric ? 'number' : 'text'}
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
