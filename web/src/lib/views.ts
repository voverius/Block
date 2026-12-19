import { dropDownOptions, dropDownSelection, labelOptions, toNumber } from './fields'
import { evalFormula } from './formula'
import { isClosed, mapStatus, statusLabel, type StatusRow } from './status'
import type { FieldDef, Item, View } from './types'

/** One column of a ClickUp view, as saved by the importer. */
export interface ViewCol {
  field: string
  hidden: boolean
  width: number
  calc: string | null
}

export interface Grouping {
  field: string
  dir: number
  collapsed: (string | null)[]
}

export interface Sort {
  field: string
  dir: number
}

export interface Filter {
  field: string
  op: string
  values: unknown[]
}

export interface ParsedView {
  id: string
  name: string
  type: View['type']
  position: number
  columns: ViewCol[]
  grouping: Grouping
  sorting: Sort[]
  filters: { fields: Filter[]; op: 'AND' | 'OR'; search: string; showClosed: boolean }
  /** 1 collapsed under the parent, 2 expanded under the parent, 3 as separate tasks. */
  showSubtasks: 1 | 2 | 3
  showClosedSubtasks: boolean
  showEmptyStatuses: boolean
  showTaskLocations: boolean
  showParentNames: boolean
}

/** Priority groups in ascending order; 0 is no priority. */
const PRIORITY_GROUPS = [
  { value: 1, label: 'Urgent', color: '#ff8589' },
  { value: 2, label: 'High', color: '#ffcc4d' },
  { value: 3, label: 'Normal', color: '#6b9cff' },
  { value: 4, label: 'Low', color: '#7b7b7b' },
  { value: 0, label: 'No priority', color: null },
]

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** The saved settings of a view with defaults for anything missing. */
export function parseView(
  v: Pick<View, 'id' | 'name' | 'type' | 'position' | 'settings'>,
): ParsedView {
  const s = rec(v.settings)
  const g = rec(s.grouping)
  const f = rec(s.filters)
  const o = rec(s.settings)
  const sub = o.show_subtasks === 1 || o.show_subtasks === 3 ? o.show_subtasks : 2
  return {
    id: v.id,
    name: v.name,
    type: v.type,
    position: v.position,
    columns: arr(s.columns).map((c) => {
      const x = rec(c)
      return {
        field: String(x.field ?? ''),
        hidden: x.hidden === true,
        width: toNumber(x.width) ?? 100,
        calc: typeof x.calc === 'string' ? x.calc : null,
      }
    }),
    grouping: {
      field: typeof g.field === 'string' ? g.field : 'none',
      dir: g.dir === -1 ? -1 : 1,
      collapsed: arr(g.collapsed).map((c) => (typeof c === 'string' ? c : null)),
    },
    sorting: arr(s.sorting).map((x) => ({
      field: String(rec(x).field ?? ''),
      dir: rec(x).dir === -1 ? -1 : 1,
    })),
    filters: {
      fields: arr(f.fields).map((x) => ({
        field: String(rec(x).field ?? ''),
        op: String(rec(x).op ?? ''),
        values: arr(rec(x).values),
      })),
      op: f.op === 'OR' ? 'OR' : 'AND',
      search: typeof f.search === 'string' ? f.search : '',
      showClosed: f.show_closed === true,
    },
    showSubtasks: sub,
    showClosedSubtasks: o.show_closed_subtasks === true,
    showEmptyStatuses: o.show_empty_statuses === true,
    showTaskLocations: o.show_task_locations === true,
    showParentNames: o.show_subtask_parent_names === true,
  }
}

/** The views a location opens with, in ClickUp order; calendar and overview views are left out. */
export function viewsOf(views: View[], kind: View['location_kind'], id: string | null): View[] {
  return views
    .filter(
      (v) =>
        v.deleted_at === null &&
        v.location_kind === kind &&
        v.location_id === id &&
        (v.type === 'list' || v.type === 'board'),
    )
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
}

/** The view to open: the remembered one if it still exists, else the first by position. */
export function pickView<T extends { id: string }>(list: T[], remembered: string | null): T | null {
  return list.find((v) => v.id === remembered) ?? list[0] ?? null
}

// ---------------------------------------------------------------------------------------------
// Columns

export type ColKind = 'date' | 'number' | 'duration' | 'priority' | 'status' | 'field'

export interface Col {
  field: string
  label: string
  kind: ColKind
  width: number
  calc: string | null
  def?: FieldDef
}

const BUILTIN: Record<string, { label: string; kind: ColKind }> = {
  startDate: { label: 'Start date', kind: 'date' },
  dueDate: { label: 'Due date', kind: 'date' },
  dateCreated: { label: 'Date created', kind: 'date' },
  dateUpdated: { label: 'Date updated', kind: 'date' },
  dateClosed: { label: 'Date closed', kind: 'date' },
  dateDone: { label: 'Date done', kind: 'date' },
  priority: { label: 'Priority', kind: 'priority' },
  timeLogged: { label: 'Time tracked', kind: 'duration' },
  timeEstimate: { label: 'Time estimated', kind: 'duration' },
  status: { label: 'Status', kind: 'status' },
}

/** Every column Block can show for the view, hidden ones included, in the view's order. */
export function allColumns(view: ParsedView, defs: Map<string, FieldDef>): Col[] {
  const out: Col[] = []
  for (const c of view.columns) {
    const b = BUILTIN[c.field]
    if (b) {
      out.push({ field: c.field, label: b.label, kind: b.kind, width: c.width, calc: c.calc })
    } else if (c.field.startsWith('cf:')) {
      const def = defs.get(c.field.slice(3))
      if (def) {
        out.push({
          field: c.field,
          label: def.name,
          kind: 'field',
          width: c.width,
          calc: c.calc,
          def,
        })
      }
    }
  }
  return out
}

/** Columns shown: hidden ones removed unless the user switched them on (`overrides`). */
export function shownColumns(
  view: ParsedView,
  defs: Map<string, FieldDef>,
  overrides: Record<string, boolean> = {},
): Col[] {
  const hidden = new Map(view.columns.map((c) => [c.field, c.hidden]))
  return allColumns(view, defs).filter((c) => overrides[c.field] ?? !(hidden.get(c.field) ?? true))
}

// ---------------------------------------------------------------------------------------------
// Values, filters, sorting

export interface Data {
  values: Map<string, unknown>
  defs: Map<string, FieldDef>
  tracked: Map<string, number>
}

const dateOf = (i: Item, f: string): number | null =>
  f === 'startDate'
    ? i.start_at
    : f === 'dueDate'
      ? i.due_at
      : f === 'dateCreated'
        ? i.created_at
        : f === 'dateUpdated'
          ? i.updated_at
          : f === 'dateClosed'
            ? i.closed_at
            : f === 'dateDone'
              ? i.done_at
              : null

/** The comparable value of an item for a view field; null when empty. */
export function fieldValue(i: Item, field: string, d: Data): number | string | null {
  if (field === 'name') return i.name.toLowerCase()
  if (field === 'priority') return i.priority ?? null
  if (field === 'timeLogged') return d.tracked.get(i.id) ?? null
  if (field === 'timeEstimate') return i.time_estimate_ms
  if (field === 'status') return (i.source_status ?? statusLabel(i.status)).toLowerCase()
  if (field.startsWith('cf:')) {
    const id = field.slice(3)
    const def = d.defs.get(id)
    const raw = d.values.get(`${i.id}|${id}`)
    if (raw === null || raw === undefined || raw === '') return null
    if (def?.type === 'drop_down') return dropDownSelection(def, raw)?.orderindex ?? null
    const n = toNumber(raw)
    if (n !== null && def?.type !== 'short_text' && def?.type !== 'text') return n
    return typeof raw === 'string' ? raw.toLowerCase() : JSON.stringify(raw)
  }
  return dateOf(i, field)
}

const cmp = (a: number | string | null, b: number | string | null, dir: number): number => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  const r =
    typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b))
  return r * dir
}

/** Sort comparator of a view: its sort rules, then the manual order. */
export function comparator(view: ParsedView, d: Data) {
  return (a: Item, b: Item): number => {
    for (const s of view.sorting) {
      const r = cmp(fieldValue(a, s.field, d), fieldValue(b, s.field, d), s.dir)
      if (r) return r
    }
    return a.position - b.position || a.name.localeCompare(b.name)
  }
}

const startOf = (ms: number) => {
  const x = new Date(ms)
  x.setHours(0, 0, 0, 0)
  return x.getTime()
}

/** Whether a date satisfies a ClickUp date filter value; unknown operators let it pass. */
function dateMatches(ms: number | null, v: unknown, now: number): boolean {
  const o = rec(v)
  if (ms === null) return false
  const n = new Date(now)
  switch (o.op) {
    case 'ra':
      return (
        typeof o.startDate === 'number' &&
        typeof o.dueDate === 'number' &&
        ms >= o.startDate &&
        ms <= o.dueDate
      )
    case 'thismonth':
      return (
        ms >= new Date(n.getFullYear(), n.getMonth(), 1).getTime() &&
        ms < new Date(n.getFullYear(), n.getMonth() + 1, 1).getTime()
      )
    case 'nextXYears':
      return (
        ms >= startOf(now) &&
        ms < new Date(n.getFullYear() + (toNumber(o.x) ?? 1), n.getMonth(), n.getDate()).getTime()
      )
    default:
      return true
  }
}

function matches(i: Item, f: Filter, d: Data, now: number): boolean {
  if (f.field === 'status') {
    if (!f.values.length) return true
    const name = (i.source_status ?? statusLabel(i.status)).toLowerCase()
    return f.values.some((v) => {
      if (typeof v === 'string') return v.toLowerCase() === name
      const t = rec(v).type
      return (
        t === 'all' ||
        (t === 'closed' ? isClosed(i.status) : t === 'active' ? !isClosed(i.status) : true)
      )
    })
  }
  if (f.field === 'dueDate' || f.field === 'startDate') {
    return !f.values.length || f.values.some((v) => dateMatches(dateOf(i, f.field), v, now))
  }
  if (f.field === 'timeLogged' && f.op === 'GT') {
    return (d.tracked.get(i.id) ?? 0) > (toNumber(f.values[0]) ?? 0)
  }
  if (f.field.startsWith('cf:') && f.op === 'EQ' && f.values.length) {
    const def = d.defs.get(f.field.slice(3))
    const raw = d.values.get(`${i.id}|${f.field.slice(3)}`)
    if (def?.type === 'drop_down') {
      const sel = dropDownSelection(def, raw)
      return !!sel && f.values.includes(sel.id)
    }
    return f.values.some((v) => String(v) === String(raw))
  }
  return true
}

// ---------------------------------------------------------------------------------------------
// Rows and groups

export interface RowNode {
  item: Item
  children: RowNode[]
  /** Subtasks shown below, at any depth. */
  count: number
}

export interface Group {
  /** Stable key, used for the collapse state. */
  key: string
  label: string
  color: string | null
  /** Tasks of the group, top level first; in separate mode every task is a root. */
  roots: RowNode[]
  /** Group status for the add-task form, when grouped by status. */
  statusName: string | null
  collapsed: boolean
}

export interface BuildOptions {
  view: ParsedView
  data: Data
  statusRows: StatusRow[]
  showClosed: boolean
  search: string
  filtersOn: boolean
  now: number
}

const flat = (n: RowNode): RowNode[] => [n, ...n.children.flatMap(flat)]

/** Nodes of one group and below, for calculations. */
export const groupItems = (g: Group): Item[] => g.roots.flatMap(flat).map((n) => n.item)

/** ClickUp's saved collapse entries look like "<list id>_<status name>" for statuses. */
function savedCollapsed(grouping: Grouping, key: string): boolean {
  return grouping.collapsed.some((c) =>
    c === null
      ? key === ''
      : grouping.field === 'status'
        ? c.replace(/^[^_]*_/, '').toLowerCase() === key
        : c === key,
  )
}

interface Def {
  key: string
  label: string
  color: string | null
  statusName: string | null
}

/** Group definitions in display order for a grouping field. */
function groupDefs(o: BuildOptions, items: Item[]): Def[] {
  const { grouping } = o.view
  const dir = grouping.dir
  if (grouping.field === 'status') {
    const rows = [...o.statusRows].sort((a, b) => a.position - b.position)
    const defs: Def[] = rows.map((r) => ({
      key: r.name.trim().toLowerCase(),
      label: r.name,
      color: r.color,
      statusName: r.name,
    }))
    for (const i of items) {
      const n = i.source_status ?? statusLabel(i.status)
      if (!defs.some((d) => d.key === n.trim().toLowerCase())) {
        defs.push({ key: n.trim().toLowerCase(), label: n, color: null, statusName: n })
      }
    }
    return dir === -1 ? [...defs].reverse() : defs
  }
  if (grouping.field === 'priority') {
    const defs = PRIORITY_GROUPS.map((p) => ({
      key: String(p.value),
      label: p.label,
      color: p.color,
      statusName: null,
    }))
    return dir === -1 ? [...defs].reverse() : defs
  }
  if (grouping.field.startsWith('cf:')) {
    const def = o.data.defs.get(grouping.field.slice(3))
    if (def?.type === 'drop_down' || def?.type === 'labels') {
      const opts =
        def.type === 'drop_down'
          ? dropDownOptions(def).map((x) => ({ id: x.id, label: x.name, color: x.color ?? null }))
          : labelOptions(def).map((x) => ({ id: x.id, label: x.label, color: x.color ?? null }))
      const defs = opts.map((x) => ({
        key: x.id,
        label: x.label,
        color: x.color,
        statusName: null,
      }))
      return [
        ...(dir === -1 ? defs.reverse() : defs),
        { key: '', label: 'Empty', color: null, statusName: null },
      ]
    }
  }
  return []
}

/** The group keys a task falls in. */
function keysOf(i: Item, o: BuildOptions): string[] {
  const f = o.view.grouping.field
  if (f === 'status') return [(i.source_status ?? statusLabel(i.status)).trim().toLowerCase()]
  if (f === 'priority') return [String(i.priority ?? 0)]
  if (f.startsWith('cf:')) {
    const id = f.slice(3)
    const def = o.data.defs.get(id)
    const raw = o.data.values.get(`${i.id}|${id}`)
    if (raw === null || raw === undefined || raw === '') return ['']
    if (def?.type === 'drop_down') return [dropDownSelection(def, raw)?.id ?? '']
    if (def?.type === 'labels') return arr(raw).length ? arr(raw).map(String) : ['']
    return [typeof raw === 'string' ? raw : JSON.stringify(raw)]
  }
  if (f === 'startDate' || f === 'dueDate') {
    const ms = dateOf(i, f)
    return [ms === null ? '' : new Date(ms).toDateString()]
  }
  return ['all']
}

/**
 * The groups and rows of a list view. A task shows only if every ancestor shows; top level
 * tasks follow "show closed" and subtasks "show closed subtasks". Filters promote matching
 * subtasks of a filtered out parent.
 */
export function buildGroups(items: Item[], o: BuildOptions): Group[] {
  const { view, data } = o
  const ids = new Set(items.map((i) => i.id))
  const kids = new Map<string, Item[]>()
  const tops: Item[] = []
  const separate = view.showSubtasks === 3
  for (const i of items) {
    if (!separate && i.parent_item_id && ids.has(i.parent_item_id)) {
      kids.set(i.parent_item_id, [...(kids.get(i.parent_item_id) ?? []), i])
    } else tops.push(i)
  }
  const order = comparator(view, data)
  const q = o.search.trim().toLowerCase()
  const fs = o.filtersOn ? view.filters.fields : []
  const passes = (i: Item): boolean => {
    if (q && !i.name.toLowerCase().includes(q)) return false
    if (!fs.length) return true
    return view.filters.op === 'OR'
      ? fs.some((f) => matches(i, f, data, o.now))
      : fs.every((f) => matches(i, f, data, o.now))
  }
  const build = (i: Item, top: boolean, depth: number): RowNode[] => {
    const closed = isClosed(i.status)
    if (closed && !(top || separate ? o.showClosed : view.showClosedSubtasks)) return []
    const below =
      depth > 12
        ? []
        : (kids.get(i.id) ?? []).sort(order).flatMap((k) => build(k, false, depth + 1))
    if (!passes(i)) return below
    return [{ item: i, children: below, count: below.reduce((n, c) => n + 1 + c.count, 0) }]
  }
  const roots = tops.sort(order).flatMap((i) => build(i, true, 0))

  const defs = groupDefs(o, items)
  const buckets = new Map<string, RowNode[]>()
  for (const n of roots) {
    for (const k of keysOf(n.item, o)) buckets.set(k, [...(buckets.get(k) ?? []), n])
  }
  if (view.grouping.field === 'none' || (!defs.length && view.grouping.field !== 'status')) {
    // Unknown or no grouping: one group, or groups by value in key order.
    if (view.grouping.field === 'none') {
      return [{ key: 'all', label: '', color: null, roots, statusName: null, collapsed: false }]
    }
    return [...buckets.keys()]
      .sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)) * view.grouping.dir)
      .map((k) => ({
        key: k,
        label: k || 'Empty',
        color: null,
        roots: buckets.get(k)!,
        statusName: null,
        collapsed: savedCollapsed(view.grouping, k),
      }))
  }
  // Statuses: the first open one always shows; empty custom ones only when asked for.
  const natural = groupDefsNatural(o, items)
  const firstOpen = natural.find((d) => !isClosedName(d, o.statusRows))
  const known = new Set(defs.map((d) => d.key))
  const extra = [...buckets.keys()]
    .filter((k) => !known.has(k))
    .map((k) => ({ key: k, label: k || 'Empty', color: null, statusName: null }))
  return [...defs, ...extra]
    .filter((d) => {
      const has = (buckets.get(d.key)?.length ?? 0) > 0
      if (has) return true
      if (view.grouping.field !== 'status') return false
      return view.showEmptyStatuses || d.key === firstOpen?.key
    })
    .map((d) => ({
      key: d.key,
      label: d.label,
      color: d.color,
      roots: buckets.get(d.key) ?? [],
      statusName: d.statusName,
      collapsed: savedCollapsed(view.grouping, d.key),
    }))
}

const groupDefsNatural = (o: BuildOptions, items: Item[]): Def[] => {
  const natural = { ...o, view: { ...o.view, grouping: { ...o.view.grouping, dir: 1 } } }
  return groupDefs(natural, items)
}

const isClosedName = (d: Def, rows: StatusRow[]): boolean => {
  const r = rows.find((x) => x.name.trim().toLowerCase() === d.key)
  return r ? isClosed(mapStatus(r.name, r.type)) : isClosed(mapStatus(d.label, null))
}

/** The state of a group: the user's choice once made, else what the view saved. */
export const isCollapsed = (g: Group, touched: Record<string, boolean>): boolean =>
  touched[g.key] ?? g.collapsed

// ---------------------------------------------------------------------------------------------
// Calculations

export const CALC_LABELS: Record<string, string> = {
  sum: 'Sum',
  avg: 'Average',
  min: 'Earliest',
  max: 'Latest',
  range: 'Range',
  median: 'Median',
  count: 'Count',
  count_empty: 'Empty',
  count_filled: 'Filled',
}

/**
 * The value a column calculation takes of a task. ClickUp's formula cells of a parent can
 * include its subtasks' time, but its footer sums each row's own value, so a formula this
 * file can evaluate is recomputed from the row's own tracked time.
 */
function calcValue(i: Item, field: string, d: Data): number | string | null {
  if (field.startsWith('cf:')) {
    const def = d.defs.get(field.slice(3))
    const cfg = def?.type === 'formula' ? (def.config as { formula?: unknown } | null) : null
    if (typeof cfg?.formula === 'string') {
      const own = evalFormula(cfg.formula, (d.tracked.get(i.id) ?? 0) / 3_600_000)
      if (own !== null) return own
    }
  }
  return fieldValue(i, field, d)
}

/** The value of a column calculation over items, or null when it does not apply. */
export function calculate(op: string, col: Col, items: Item[], d: Data): number | null {
  const vals = items.map((i) => calcValue(i, col.field, d))
  const nums = vals.filter((v): v is number => typeof v === 'number')
  const filled = vals.filter((v) => v !== null).length
  switch (op) {
    case 'count':
      return items.length
    case 'count_filled':
      return filled
    case 'count_empty':
      return items.length - filled
  }
  if (!nums.length) return null
  const sum = nums.reduce((a, b) => a + b, 0)
  switch (op) {
    case 'sum':
      return sum
    case 'avg':
      return sum / nums.length
    case 'min':
      return Math.min(...nums)
    case 'max':
      return Math.max(...nums)
    case 'range':
      return Math.max(...nums) - Math.min(...nums)
    case 'median': {
      const s = [...nums].sort((a, b) => a - b)
      const m = s.length >> 1
      return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2
    }
    default:
      return null
  }
}
