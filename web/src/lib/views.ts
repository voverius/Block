import { addDays } from './dates'
import { dropDownOptions, dropDownSelection, labelOptions, toBool, toNumber } from './fields'
import { evalFormula } from './formula'
import { STATUSES, isClosed, mapStatus, statusLabel, type StatusRow } from './status'
import type { FieldDef, Item, View } from './types'
import { matchesAll, type Filter } from './listFilter'
import { matchScore } from './match'

export type { Filter }

/** One column of a ClickUp view, as saved by the importer. */
export interface ViewCol {
  field: string
  hidden: boolean
  width: number
  calc: string | null
  /** Set when the user resized the column: its width wins over fitting. */
  fixed?: boolean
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

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** The saved settings of a view with defaults for anything missing. Block has no priority, so
 * grouping or sorting by it is dropped. */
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
        ...(x.fixed === true ? { fixed: true } : {}),
      }
    }),
    grouping: {
      field: typeof g.field === 'string' && g.field !== 'priority' ? g.field : 'none',
      dir: g.dir === -1 ? -1 : 1,
      collapsed: arr(g.collapsed).map((c) => (typeof c === 'string' ? c : null)),
    },
    sorting: arr(s.sorting)
      .map((x) => ({ field: String(rec(x).field ?? ''), dir: rec(x).dir === -1 ? -1 : 1 }))
      .filter((x) => x.field !== 'priority'),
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

/** The views a location opens with, in ClickUp order; only list views (boards were removed). */
export function viewsOf(views: View[], kind: View['location_kind'], id: string | null): View[] {
  return views
    .filter(
      (v) =>
        v.deleted_at === null &&
        v.location_kind === kind &&
        v.location_id === id &&
        v.type === 'list',
    )
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
}

/** The view to open: the remembered one if it still exists, else the first by position. */
export function pickView<T extends { id: string }>(list: T[], remembered: string | null): T | null {
  return list.find((v) => v.id === remembered) ?? list[0] ?? null
}

// ---------------------------------------------------------------------------------------------
// Columns

export type ColKind = 'date' | 'number' | 'duration' | 'status' | 'field'

export interface Col {
  field: string
  label: string
  kind: ColKind
  width: number
  calc: string | null
  def?: FieldDef
  fixed?: boolean
}

const BUILTIN: Record<string, { label: string; kind: ColKind }> = {
  startDate: { label: 'Start date', kind: 'date' },
  dueDate: { label: 'Due date', kind: 'date' },
  dateCreated: { label: 'Date created', kind: 'date' },
  dateUpdated: { label: 'Date updated', kind: 'date' },
  dateClosed: { label: 'Date closed', kind: 'date' },
  dateDone: { label: 'Date done', kind: 'date' },
  timeLogged: { label: 'Time tracked', kind: 'duration' },
  timeEstimate: { label: 'Time estimated', kind: 'duration' },
  status: { label: 'Status', kind: 'status' },
}

/** Default column widths by type (design-system 7), used until the owner resizes a column. */
const TYPE_WIDTH: Record<string, number> = {
  date: 112,
  duration: 96,
  number: 88,
  currency: 104,
  formula: 104,
  checkbox: 64,
  rating: 112,
  emoji: 112,
  drop_down: 140,
  labels: 160,
  status: 120,
}
const TEXT_WIDTH = 200

/** The default width of a column of `kind` (a custom field's type for fields). */
export const typeWidth = (kind: ColKind, def?: FieldDef): number =>
  kind === 'field' ? (TYPE_WIDTH[def?.type ?? ''] ?? TEXT_WIDTH) : (TYPE_WIDTH[kind] ?? TEXT_WIDTH)

/** Built-in columns every list can show, in ClickUp's Fields order (no time estimates). */
const CHOOSABLE = [
  'status',
  'startDate',
  'dueDate',
  'timeLogged',
  'dateCreated',
  'dateUpdated',
  'dateClosed',
  'dateDone',
]

/**
 * Every column Block can show for the view, hidden ones included: the view's own columns in its
 * order, then the other built-in ones, then `extra` custom fields of the location (hidden until
 * shown). Time estimates were removed from Block, so their column never shows.
 */
export function allColumns(
  view: ParsedView,
  defs: Map<string, FieldDef>,
  extra: FieldDef[] = [],
): Col[] {
  const out: Col[] = []
  // A saved width counts only once the owner resized the column; imported widths do not.
  const add = (field: string, width: number | null, calc: string | null) => {
    if (field === 'timeEstimate' || out.some((c) => c.field === field)) return
    const b = BUILTIN[field]
    const more = width !== null ? { fixed: true } : {}
    if (b) {
      const w = width ?? typeWidth(b.kind)
      out.push({ field, label: b.label, kind: b.kind, width: w, calc, ...more })
    } else if (field.startsWith('cf:')) {
      const def = defs.get(field.slice(3))
      const w = width ?? typeWidth('field', def)
      if (def) out.push({ field, label: def.name, kind: 'field', width: w, calc, def, ...more })
    }
  }
  for (const c of view.columns) add(c.field, c.fixed ? c.width : null, c.calc)
  for (const f of CHOOSABLE) add(f, null, null)
  for (const d of [...extra].sort((a, b) => a.name.localeCompare(b.name))) {
    if (defs.has(d.id)) add(`cf:${d.id}`, null, null)
  }
  return out
}

/** Columns shown: the view's columns without the hidden ones. */
export function shownColumns(view: ParsedView, defs: Map<string, FieldDef>): Col[] {
  const hidden = new Map(view.columns.map((c) => [c.field, c.hidden]))
  return allColumns(view, defs).filter((c) => !(hidden.get(c.field) ?? true))
}

/** Fields a view can group by: none, status, dates, then its drop down and label fields. */
export function groupChoices(cols: Col[]): { field: string; label: string }[] {
  return [
    { field: 'none', label: 'None' },
    { field: 'status', label: 'Status' },
    { field: 'dueDate', label: 'Due date' },
    { field: 'startDate', label: 'Start date' },
    ...cols
      .filter((c) => c.def?.type === 'drop_down' || c.def?.type === 'labels')
      .map((c) => ({ field: c.field, label: c.label })),
  ]
}

/** Fields a view can sort by: Name, then every column it can show. */
export const sortChoices = (cols: Col[]): { field: string; label: string }[] => [
  { field: 'name', label: 'Task name' },
  ...cols.map((c) => ({ field: c.field, label: c.label })),
]

/** Name absorbs the room the other columns leave, between these widths (design-system 7). */
export const NAME_MIN = 240
const NAME_MAX = 480
/** The widest the owner can drag Name. */
const NAME_LIMIT = 1600
/** Room kept beside a wide Name: it is sticky, so the other columns scroll into view here. */
const NAME_STRIP = 200
/** Below this table width (phones) Name stays narrow and cannot be resized. */
export const NAME_NARROW = 768

/** The widest Name may be in a table `room` pixels wide. */
export const nameLimit = (room: number): number =>
  Math.min(NAME_LIMIT, Math.max(NAME_MIN, room - NAME_STRIP))

/** The width the owner gave Name. Imported views carry a name entry whose width means nothing. */
export const savedNameWidth = (columns: ViewCol[]): number | null =>
  columns.find((c) => c.field === 'name' && c.fixed)?.width ?? null

/**
 * The Name column of a table `room` wide whose other columns take `others`: the owner's width
 * (`own`), else what is left up to 480px. Narrow tables keep it sticky at 140–169px unless the
 * other columns leave more.
 */
export function nameWidth({
  room,
  others,
  viewport,
  own,
}: {
  room: number
  others: number
  viewport: number
  own: number | null
}): number {
  if (room < NAME_NARROW) {
    return Math.max(Math.round(Math.max(140, Math.min(169, viewport * 0.45))), room - others)
  }
  if (own !== null) return Math.min(Math.max(own, NAME_MIN), nameLimit(room))
  return Math.max(NAME_MIN, Math.min(NAME_MAX, room - others))
}

/** A click on a column header: that column alone, ascending first, then the other way round. */
export const headerSort = (sorting: Sort[], field: string): Sort[] => [
  { field, dir: sorting[0]?.field === field && sorting[0].dir === 1 ? -1 : 1 },
]

// ---------------------------------------------------------------------------------------------
// Values, roll-ups, sorting

export interface Data {
  values: Map<string, unknown>
  defs: Map<string, FieldDef>
  /** Own tracked time per task. */
  tracked: Map<string, number>
  /** Subtasks per task among all tasks of the view; set by `withRollups` in tree mode. */
  kids?: Map<string, Item[]>
  /** Tracked time of each task with all its subtasks; set by `withRollups`. */
  treeTracked?: Map<string, number>
}

/**
 * Data whose parent rows roll up like ClickUp's: time tracked and formulas of it take every
 * subtask, whatever is expanded, filtered or hidden. Separate-task views skip this.
 */
export function withRollups(d: Data, items: Item[]): Data {
  const ids = new Set(items.map((i) => i.id))
  const kids = new Map<string, Item[]>()
  for (const i of items) {
    if (i.parent_item_id && ids.has(i.parent_item_id)) {
      kids.set(i.parent_item_id, [...(kids.get(i.parent_item_id) ?? []), i])
    }
  }
  const treeTracked = new Map<string, number>()
  const total = (i: Item, seen: Set<string>): number => {
    const done = treeTracked.get(i.id)
    if (done !== undefined) return done
    if (seen.has(i.id)) return 0
    seen.add(i.id)
    const t = (kids.get(i.id) ?? []).reduce((a, k) => a + total(k, seen), d.tracked.get(i.id) ?? 0)
    treeTracked.set(i.id, t)
    return t
  }
  for (const i of items) total(i, new Set())
  return { ...d, kids, treeTracked }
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

/** The formula of a field when it is one Block evaluates from tracked time. */
function timeFormula(field: string, d: Data): string | null {
  if (!field.startsWith('cf:')) return null
  const def = d.defs.get(field.slice(3))
  const f = def?.type === 'formula' ? (def.config as { formula?: unknown } | null)?.formula : null
  return typeof f === 'string' && /TASK_TIME_TRACKED_HOURS/i.test(f) && evalFormula(f, 0) !== null
    ? f
    : null
}

/** Whether a parent row of the field shows its whole subtree (time tracked and its formulas). */
export const isRolled = (field: string, d: Data): boolean =>
  field === 'timeLogged' || timeFormula(field, d) !== null

/** A value of the task alone: its own tracked time, or a formula of it. */
function ownValue(i: Item, field: string, d: Data): number | null {
  const ms = d.tracked.get(i.id) ?? 0
  if (field === 'timeLogged') return ms || null
  const f = timeFormula(field, d)
  return f === null ? null : evalFormula(f, ms / 3_600_000)
}

/** Tracked time and formula values of a row; parents include their subtasks in tree mode. */
function rolledValue(i: Item, field: string, d: Data): number | null {
  if (!d.treeTracked) return ownValue(i, field, d)
  const ms = d.treeTracked.get(i.id) ?? 0
  if (field === 'timeLogged') return ms || null
  return evalFormula(timeFormula(field, d)!, ms / 3_600_000)
}

/** Own and total (with subtasks) value of a rolled-up cell, for its breakdown. */
export function breakdown(i: Item, field: string, d: Data): { own: number; total: number } {
  return { own: ownValue(i, field, d) ?? 0, total: rolledValue(i, field, d) ?? 0 }
}

/** The value a row shows for a view field, also used to sort and filter; null when empty. */
export function rowValue(i: Item, field: string, d: Data): number | string | null {
  if (isRolled(field, d)) return rolledValue(i, field, d)
  if (field === 'name') return i.name
  if (field === 'timeEstimate') return i.time_estimate_ms
  if (field === 'status') return statusLabel(i.status)
  if (field.startsWith('cf:')) {
    const id = field.slice(3)
    const def = d.defs.get(id)
    const raw = d.values.get(`${i.id}|${id}`)
    if (raw === null || raw === undefined || raw === '') return null
    if (def?.type === 'drop_down') return dropDownSelection(def, raw)?.orderindex ?? null
    if (def?.type === 'labels') {
      const names = labelOptions(def)
        .filter((o) => arr(raw).map(String).includes(o.id))
        .map((o) => o.label)
      return names.length ? names.join(', ') : null
    }
    if (def?.type === 'checkbox') return toBool(raw) ? 1 : 0
    const n = toNumber(raw)
    if (n !== null && def?.type !== 'short_text' && def?.type !== 'text') return n
    return typeof raw === 'string' ? raw : JSON.stringify(raw)
  }
  return dateOf(i, field)
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The status name a task shows in a location: its ClickUp status while that still maps to its
 * Block status, else the location's status of that kind (a closed one for complete).
 */
export function statusNameOf(i: Pick<Item, 'status' | 'source_status'>, rows: StatusRow[]): string {
  if (i.source_status) {
    const r = rows.find((x) => sameName(x.name, i.source_status!))
    if (mapStatus(r?.name ?? i.source_status, r ? r.type : null) === i.status) {
      return r?.name ?? i.source_status
    }
  }
  const label = statusLabel(i.status)
  const kind = [...rows]
    .sort((a, b) => a.position - b.position)
    .filter((r) => mapStatus(r.name, r.type) === i.status)
  const named = kind.find((r) => sameName(r.name, label))
  const closed = i.status === 'complete' ? kind.find((r) => r.type === 'closed') : undefined
  return (named ?? closed ?? kind[0])?.name ?? label
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

const cmp = (a: number | string | null, b: number | string | null, dir: number): number => {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  const r =
    typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(`${a}`, `${b}`)
  return r * dir
}

/** Sort comparator of a view: its sort rules (statuses by their sequence), then manual order. */
export function comparator(view: ParsedView, d: Data, statusRows: StatusRow[] = []) {
  const seq = locationStatuses(statusRows)
  const statusAt = (i: Item) => {
    const n = seq.findIndex((r) => sameName(r.name, statusNameOf(i, seq)))
    return n < 0 ? seq.length : n
  }
  const value = (i: Item, field: string) =>
    field === 'status' && seq.length ? statusAt(i) : rowValue(i, field, d)
  return (a: Item, b: Item): number => {
    for (const s of view.sorting) {
      const r = cmp(value(a, s.field), value(b, s.field), s.dir)
      if (r) return r
    }
    return a.position - b.position || a.name.localeCompare(b.name)
  }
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
  /** First day of "This week" in date filters: 1 Monday (default), 0 Sunday. */
  weekStart?: 0 | 1
  /** Keep empty option groups of a drop down (board lanes), unless a search or filter narrows. */
  emptyGroups?: boolean
}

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
    const rows = locationStatuses(o.statusRows)
    const defs: Def[] = rows.map((r) => ({
      key: r.name.trim().toLowerCase(),
      label: r.name,
      color: r.color,
      statusName: r.name,
    }))
    for (const i of items) {
      const n = statusNameOf(i, o.statusRows)
      if (!defs.some((d) => d.key === n.trim().toLowerCase())) {
        defs.push({ key: n.trim().toLowerCase(), label: n, color: null, statusName: n })
      }
    }
    return dir === -1 ? [...defs].reverse() : defs
  }
  if (grouping.field === 'dueDate' || grouping.field === 'startDate') {
    const defs = DATE_GROUPS.map(([key, label]) => ({
      key,
      label: key === 'past' && grouping.field === 'dueDate' ? 'Overdue' : label,
      color: null,
      statusName: null,
    }))
    const none = {
      key: '',
      label: grouping.field === 'dueDate' ? 'No due date' : 'No start date',
      color: null,
      statusName: null,
    }
    return [...(dir === -1 ? defs.reverse() : defs), none]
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
  if (f === 'status') return [statusNameOf(i, o.statusRows).trim().toLowerCase()]
  if (f.startsWith('cf:')) {
    const id = f.slice(3)
    const def = o.data.defs.get(id)
    const raw = o.data.values.get(`${i.id}|${id}`)
    if (raw === null || raw === undefined || raw === '') return ['']
    if (def?.type === 'drop_down') return [dropDownSelection(def, raw)?.id ?? '']
    if (def?.type === 'labels') return arr(raw).length ? arr(raw).map(String) : ['']
    return [typeof raw === 'string' ? raw : JSON.stringify(raw)]
  }
  if (f === 'startDate' || f === 'dueDate') return [dateGroup(dateOf(i, f), o.now)]
  return ['all']
}

/** Date groups in time order; past ones read "Overdue" for due dates. */
const DATE_GROUPS: [string, string][] = [
  ['past', 'Earlier'],
  ['today', 'Today'],
  ['tomorrow', 'Tomorrow'],
  ['next7', 'Next 7 days'],
  ['later', 'Later'],
]

/** The date group of a task date: before today, today, tomorrow, the next week, or later. */
export function dateGroup(ms: number | null, now: number): string {
  if (ms === null) return ''
  const at = (n: number) => addDays(now, n)
  if (ms < at(0)) return 'past'
  if (ms < at(1)) return 'today'
  if (ms < at(2)) return 'tomorrow'
  return ms < at(8) ? 'next7' : 'later'
}

/**
 * The statuses of a location in sequence; a list without imported statuses uses Block's own
 * (TO DO, IN PROGRESS, CANCELLED, COMPLETE), so a new list still shows its first status group.
 */
export function locationStatuses(rows: StatusRow[]): StatusRow[] {
  if (rows.length) return [...rows].sort((a, b) => a.position - b.position)
  return STATUSES.map((x, position) => ({
    container_id: '',
    name: x.label,
    color: null,
    type: x.closed ? 'closed' : position === 0 ? 'open' : 'custom',
    position,
    deleted_at: null,
  }))
}

/**
 * The groups and rows of a list view. A task shows only if every ancestor shows. Closed top
 * level tasks follow "show closed"; closed subtasks show with it or with "show closed
 * subtasks". Filters promote matching subtasks of a filtered out parent.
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
  const order = comparator(view, data, o.statusRows)
  const q = o.search.trim()
  const fs = o.filtersOn ? view.filters.fields : []
  const found = (i: Item) => !q || matchScore(q, i.name) !== null
  const filtered = (i: Item) => matchesAll(i, fs, view.filters.op, data, o)
  const build = (i: Item, top: boolean, depth: number): RowNode[] => {
    const closed = isClosed(i.status)
    const subtasks = o.showClosed || view.showClosedSubtasks
    const isSubtask = separate ? !!i.parent_item_id : !top
    if (closed && !(isSubtask ? subtasks : o.showClosed)) return []
    const below =
      depth > 12
        ? []
        : (kids.get(i.id) ?? []).sort(order).flatMap((k) => build(k, false, depth + 1))
    // A search lifts matching subtasks out of a parent that does not match.
    if (!found(i)) return below
    // A filter keeps a parent when it or a subtask matches; other subtasks stay hidden.
    if (!filtered(i) && !below.length) return []
    return [{ item: i, children: below, count: below.reduce((n, c) => n + 1 + c.count, 0) }]
  }
  const built = tops.sort(order).flatMap((i) => build(i, true, 0))
  // Search ranks name-prefix matches first unless the view has its own sort.
  const score = (n: RowNode) => matchScore(q, n.item.name) ?? 3
  const roots = q && !view.sorting.length ? built.sort((a, b) => score(a) - score(b)) : built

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
      // While a search or filter narrows the list, empty groups only add noise.
      if (q || fs.length) return false
      if (view.grouping.field !== 'status') return !!o.emptyGroups && d.key !== ''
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
  const r = locationStatuses(rows).find((x) => x.name.trim().toLowerCase() === d.key)
  return r ? isClosed(mapStatus(r.name, r.type)) : isClosed(mapStatus(d.label, null))
}

/** The state of a group: the user's choice once made, else what the view saved. */
export const isCollapsed = (g: Group, touched: Record<string, boolean>): boolean =>
  touched[g.key] ?? g.collapsed

// ---------------------------------------------------------------------------------------------
// Calculations

/** Footer labels of the calculations (one short word; dates read Earliest and Latest). */
export const CALC_LABELS: Record<string, string> = {
  sum: 'Sum',
  avg: 'Average',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  range: 'Range',
  count: 'Count',
  count_filled: 'Values',
  count_unique: 'Unique',
  count_empty: 'Empty',
  percent_empty: 'Empty',
  percent_filled: 'Filled',
  count_checked: 'Checked',
  percent_checked: 'Checked',
}

/** Menu names of the calculations, ClickUp's wording. */
const CALC_MENU: Record<string, string> = {
  count_filled: 'Count values',
  count_unique: 'Count unique',
  count_empty: 'Count empty',
  percent_empty: 'Percent empty',
  percent_filled: 'Percent not empty',
  count_checked: 'Count checked',
  percent_checked: 'Percent checked',
}

/** The footer label of a calculation; dates read Earliest and Latest. */
export const calcLabel = (op: string, kind: ColKind): string =>
  kind === 'date' && op === 'min'
    ? 'Earliest'
    : kind === 'date' && op === 'max'
      ? 'Latest'
      : (CALC_LABELS[op] ?? op)

/** The name of a calculation in the Calculate menu. */
export const calcMenuLabel = (op: string, kind: ColKind): string =>
  CALC_MENU[op] ?? calcLabel(op, kind)

/** Whether a calculation's result is a percentage or a count rather than a column value. */
export const calcUnit = (op: string): 'percent' | 'count' | 'value' =>
  op.startsWith('percent') ? 'percent' : op.startsWith('count') ? 'count' : 'value'

const ANY_CALCS = ['count_filled', 'count_unique', 'count_empty', 'percent_empty', 'percent_filled']

/** The calculations offered for a column, in menu order (screens §4 Footer). */
export function calcOps(col: Col): string[] {
  const t = col.def?.type
  if (col.kind === 'date' || t === 'date') return ['min', 'max', 'range', ...ANY_CALCS]
  if (t === 'checkbox') return ['count_checked', 'percent_checked', ...ANY_CALCS]
  if (
    col.kind === 'duration' ||
    col.kind === 'number' ||
    t === 'number' ||
    t === 'currency' ||
    t === 'formula' ||
    t === 'rating' ||
    t === 'emoji'
  ) {
    return ['sum', 'avg', 'median', 'min', 'max', 'range', ...ANY_CALCS]
  }
  return ANY_CALCS
}

/**
 * The value of a column calculation over a group's visible top level rows (their rolled-up
 * values), or null when it does not apply. Expanding or hiding subtasks never changes it.
 */
export function calculate(
  op: string,
  col: Col,
  roots: Item[],
  d: Data,
  /** How a row shows a number (e.g. whole euros), so the footer adds what the rows show. */
  round?: (n: number) => number,
): number | null {
  const items = roots
  const vals = items.map((i) => {
    const v = rowValue(i, col.field, d)
    return round && typeof v === 'number' ? round(v) : v
  })
  const nums = vals.filter((v): v is number => typeof v === 'number')
  const filled = vals.filter((v) => v !== null).length
  const pct = (n: number) => (items.length ? (n / items.length) * 100 : 0)
  const checked = vals.filter((v) => v === 1).length
  switch (op) {
    case 'count':
      return items.length
    case 'count_filled':
      return filled
    case 'count_unique':
      return new Set(vals.filter((v) => v !== null)).size
    case 'count_empty':
      return items.length - filled
    case 'percent_empty':
      return pct(items.length - filled)
    case 'percent_filled':
      return pct(filled)
    case 'count_checked':
      return checked
    case 'percent_checked':
      return pct(checked)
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
