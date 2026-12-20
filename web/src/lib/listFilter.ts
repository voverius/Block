import { dropDownOptions, dropDownSelection, labelOptions, toBool, toNumber } from './fields'
import { formatDuration, isoDate } from './format'
import { isClosed, type StatusRow } from './status'
import type { FieldDef, Item } from './types'
import { rowValue, statusNameOf, type Data } from './views'

/** One filter row of a view, in ClickUp's saved shape. */
export interface Filter {
  field: string
  op: string
  values: unknown[]
}

export type FilterKind =
  'status' | 'date' | 'duration' | 'number' | 'text' | 'drop_down' | 'labels' | 'checkbox'

export interface FilterField {
  field: string
  label: string
  kind: FilterKind
  def?: FieldDef
}

/** What an operator needs as its value; `when` is a relative day range or a date. */
export type ValueKind = 'none' | 'one' | 'many' | 'when' | 'range' | 'years'

export interface OpDef {
  op: string
  label: string
  value: ValueKind
}

const SET: OpDef[] = [
  { op: 'IS SET', label: 'is set', value: 'none' },
  { op: 'IS NOT SET', label: 'is not set', value: 'none' },
]

const COMPARE: OpDef[] = [
  { op: 'EQ', label: '=', value: 'one' },
  { op: 'NOT', label: '≠', value: 'one' },
  { op: 'GT', label: '>', value: 'one' },
  { op: 'GTE', label: '≥', value: 'one' },
  { op: 'LT', label: '<', value: 'one' },
  { op: 'LTE', label: '≤', value: 'one' },
  ...SET,
]

/** Operators per field kind (screens §4). Date operators are stored ClickUp style, `EQ [{ op }]`. */
export const OPS: Record<FilterKind, OpDef[]> = {
  status: [
    { op: 'EQ', label: 'is any of', value: 'many' },
    { op: 'NOT', label: 'is none of', value: 'many' },
    ...SET,
  ],
  date: [
    { op: 'is', label: 'is', value: 'when' },
    { op: 'before', label: 'before', value: 'when' },
    { op: 'after', label: 'after', value: 'when' },
    { op: 'ra', label: 'between', value: 'range' },
    ...SET,
  ],
  duration: COMPARE,
  number: COMPARE,
  text: [
    { op: 'CONTAINS', label: 'contains', value: 'one' },
    { op: 'NOT CONTAINS', label: 'does not contain', value: 'one' },
    { op: 'EQ', label: 'is', value: 'one' },
    ...SET,
  ],
  drop_down: [
    { op: 'EQ', label: 'is any of', value: 'many' },
    { op: 'NOT', label: 'is none of', value: 'many' },
    ...SET,
  ],
  labels: [
    { op: 'ANY', label: 'has any of', value: 'many' },
    { op: 'ALL', label: 'has all of', value: 'many' },
    { op: 'NOT', label: 'has none of', value: 'many' },
    ...SET,
  ],
  checkbox: [
    { op: 'CHECKED', label: 'is checked', value: 'none' },
    { op: 'UNCHECKED', label: 'is not checked', value: 'none' },
  ],
}

/** Imported ClickUp date operators the builder has no row for; they keep working as saved. */
export const LEGACY_DATE_OPS: OpDef[] = [
  { op: 'last7', label: 'is in the last 7 days', value: 'none' },
  { op: 'next7', label: 'is in the next 7 days', value: 'none' },
  { op: 'nextXYears', label: 'is in the next', value: 'years' },
]

/** Relative day ranges a date filter can name, in menu order. */
export const DATE_RELS: [string, string][] = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['tomorrow', 'Tomorrow'],
  ['thisweek', 'This week'],
  ['lastweek', 'Last week'],
  ['nextweek', 'Next week'],
  ['thismonth', 'This month'],
  ['lastmonth', 'Last month'],
]
const isRel = (r: unknown): r is string => DATE_RELS.some(([k]) => k === r)

/** Operators of a kind as the builder shows them for `f`, an imported legacy one included. */
export function opsFor(kind: FilterKind, f?: Filter): OpDef[] {
  if (kind !== 'date' || !f) return OPS[kind]
  const legacy = LEGACY_DATE_OPS.find((o) => o.op === uiOp(f, kind))
  return legacy ? [...OPS.date, legacy] : OPS.date
}

const opDef = (f: Filter, kind: FilterKind) => opsFor(kind, f).find((o) => o.op === uiOp(f, kind))

/** A date filter value in the builder's terms: `is`/`before`/`after` with a range or a date. */
export function dateValue(v: unknown): { op: string; rel?: string; date?: number } {
  const o = rec(v)
  const op = String(o.op ?? '')
  if (isRel(op)) return { op: 'is', rel: op }
  if (op === 'overdue') return { op: 'before', rel: 'today' }
  if (op === 'on') return { op: 'is', ...(typeof o.date === 'number' ? { date: o.date } : {}) }
  if (op === 'is' || op === 'before' || op === 'after') {
    if (isRel(o.rel)) return { op, rel: o.rel }
    return { op, ...(typeof o.date === 'number' ? { date: o.date } : {}) }
  }
  return { op }
}

const BUILTIN: FilterField[] = [
  { field: 'status', label: 'Status', kind: 'status' },
  { field: 'startDate', label: 'Start date', kind: 'date' },
  { field: 'dueDate', label: 'Due date', kind: 'date' },
  { field: 'dateCreated', label: 'Date created', kind: 'date' },
  { field: 'dateUpdated', label: 'Date updated', kind: 'date' },
  { field: 'dateClosed', label: 'Date closed', kind: 'date' },
  { field: 'dateDone', label: 'Date done', kind: 'date' },
  { field: 'timeLogged', label: 'Time tracked', kind: 'duration' },
  { field: 'name', label: 'Name', kind: 'text' },
]

/** The filter kind of a custom field type; null when it cannot be filtered. */
export function kindOfDef(def: FieldDef): FilterKind | null {
  switch (def.type) {
    case 'drop_down':
      return 'drop_down'
    case 'labels':
      return 'labels'
    case 'number':
    case 'currency':
    case 'formula':
    case 'rating':
    case 'emoji':
      return 'number'
    case 'date':
      return 'date'
    case 'checkbox':
      return 'checkbox'
    case 'short_text':
    case 'text':
    case 'email':
    case 'url':
    case 'phone':
      return 'text'
    default:
      return null
  }
}

/** Fields a view can filter by: the built-in ones, then its custom fields by name. */
export function filterFields(defs: FieldDef[]): FilterField[] {
  const seen = new Set<string>()
  const custom: FilterField[] = []
  for (const def of defs) {
    const kind = kindOfDef(def)
    if (!kind || seen.has(def.id)) continue
    seen.add(def.id)
    custom.push({ field: `cf:${def.id}`, label: def.name, kind, def })
  }
  return [...BUILTIN, ...custom.sort((a, b) => a.label.localeCompare(b.label))]
}

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** The operator the builder shows: a date filter's inner operator, imported ones mapped. */
export function uiOp(f: Filter, kind: FilterKind): string {
  if (kind === 'date' && f.op !== 'IS SET' && f.op !== 'IS NOT SET') {
    return dateValue(f.values[0]).op || 'is'
  }
  return f.op
}

/** A filter for `field` with operator `op`, keeping values that still fit. */
export function withOp(f: Filter, kind: FilterKind, op: string): Filter {
  const def = opsFor(kind, f).find((o) => o.op === op)
  if (kind === 'date') {
    if (op === 'IS SET' || op === 'IS NOT SET') return { field: f.field, op, values: [] }
    const was = rec(f.values[0])
    const cur = dateValue(was)
    const keep =
      def?.value === 'when'
        ? cur.rel
          ? { rel: cur.rel }
          : cur.date !== undefined
            ? { date: cur.date }
            : { rel: 'today' }
        : def?.value === 'range' && was.op === 'ra'
          ? { startDate: was.startDate, dueDate: was.dueDate }
          : def?.value === 'years'
            ? { x: toNumber(was.x) ?? 1 }
            : {}
    return { field: f.field, op: 'EQ', values: [{ op, ...keep }] }
  }
  if (def?.value === 'none') return { field: f.field, op, values: [] }
  const was = OPS[kind].find((o) => o.op === f.op)?.value
  return { field: f.field, op, values: was === def?.value ? f.values : [] }
}

/** A new filter row for a field with its first operator. */
export const newFilter = (field: FilterField): Filter =>
  withOp({ field: field.field, op: '', values: [] }, field.kind, OPS[field.kind][0]!.op)

/** Whether a filter row has what its operator needs; incomplete rows filter nothing. */
export function isComplete(f: Filter, kind: FilterKind | null): boolean {
  if (f.field === GROUP) return arr(f.values).length > 0
  if (!kind) return f.values.length > 0
  const op = opDef(f, kind)
  if (!op) return f.values.length > 0
  if (op.value === 'none') return true
  const v = rec(f.values[0])
  if (op.value === 'when') {
    const d = dateValue(v)
    return d.rel !== undefined || d.date !== undefined
  }
  if (op.value === 'range') return typeof v.startDate === 'number' && typeof v.dueDate === 'number'
  if (op.value === 'years') return (toNumber(v.x) ?? 0) > 0
  if (op.value === 'one') return f.values.length > 0 && f.values[0] !== ''
  return f.values.length > 0
}

/** The field name of a nested filter group: its op is AND or OR, its values the rows. */
export const GROUP = '__group'

const startOfDay = (ms: number) => {
  const x = new Date(ms)
  x.setHours(0, 0, 0, 0)
  return x.getTime()
}
const addDays = (ms: number, n: number) => {
  const x = new Date(ms)
  x.setDate(x.getDate() + n)
  return x.getTime()
}

/** [from, to) of a relative day range: a day, a week from `weekStart`, or a month. */
export function relRange(rel: string, now: number, weekStart: 0 | 1 = 1): [number, number] {
  const today = startOfDay(now)
  const n = new Date(now)
  const week = addDays(today, -((n.getDay() + 7 - weekStart) % 7))
  const month = (k: number) => new Date(n.getFullYear(), n.getMonth() + k, 1).getTime()
  switch (rel) {
    case 'yesterday':
      return [addDays(today, -1), today]
    case 'tomorrow':
      return [addDays(today, 1), addDays(today, 2)]
    case 'thisweek':
      return [week, addDays(week, 7)]
    case 'lastweek':
      return [addDays(week, -7), week]
    case 'nextweek':
      return [addDays(week, 7), addDays(week, 14)]
    case 'thismonth':
      return [month(0), month(1)]
    case 'lastmonth':
      return [month(-1), month(0)]
    default:
      return [today, addDays(today, 1)]
  }
}

/**
 * Whether a date satisfies a date filter value; unknown operators let it pass. Days end at the
 * next local midnight; "This week" starts on `weekStart` (1 Monday, 0 Sunday).
 */
export function dateMatches(
  ms: number | null,
  v: unknown,
  now: number,
  weekStart: 0 | 1 = 1,
): boolean {
  const o = rec(v)
  if (ms === null) return false
  const today = startOfDay(now)
  const n = new Date(now)
  const within = (from: number, to: number) => ms >= from && ms < to
  if (o.op === 'is' || o.op === 'before' || o.op === 'after') {
    const d = dateValue(o)
    const r: [number, number] | null = d.rel
      ? relRange(d.rel, now, weekStart)
      : d.date !== undefined
        ? [startOfDay(d.date), addDays(startOfDay(d.date), 1)]
        : null
    if (!r) return true
    return o.op === 'is' ? within(r[0], r[1]) : o.op === 'before' ? ms < r[0] : ms >= r[1]
  }
  switch (o.op) {
    case 'ra': {
      // ClickUp saves whole-day bounds as midnights; the last day counts in full.
      if (typeof o.startDate !== 'number' || typeof o.dueDate !== 'number') return false
      const from = o.startDateTime ? o.startDate : startOfDay(o.startDate)
      return o.dueDateTime
        ? ms >= from && ms <= o.dueDate
        : within(from, addDays(startOfDay(o.dueDate), 1))
    }
    case 'today':
      return within(today, addDays(today, 1))
    case 'yesterday':
      return within(addDays(today, -1), today)
    case 'tomorrow':
      return within(addDays(today, 1), addDays(today, 2))
    case 'thisweek': {
      const first = addDays(today, -((n.getDay() + 7 - weekStart) % 7))
      return within(first, addDays(first, 7))
    }
    case 'last7':
      return within(addDays(today, -6), addDays(today, 1))
    case 'next7':
      return within(today, addDays(today, 7))
    case 'thismonth':
      return within(
        new Date(n.getFullYear(), n.getMonth(), 1).getTime(),
        new Date(n.getFullYear(), n.getMonth() + 1, 1).getTime(),
      )
    case 'nextXYears':
      return within(
        today,
        new Date(n.getFullYear() + (toNumber(o.x) ?? 1), n.getMonth(), n.getDate()).getTime(),
      )
    case 'overdue':
      return ms < today
    case 'before':
      return typeof o.date === 'number' && ms < startOfDay(o.date)
    case 'after':
      return typeof o.date === 'number' && ms >= addDays(startOfDay(o.date), 1)
    case 'on':
      return (
        typeof o.date === 'number' && within(startOfDay(o.date), addDays(startOfDay(o.date), 1))
      )
    default:
      return true
  }
}

const builtinDate = (i: Item, f: string): number | null =>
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

const isEmpty = (raw: unknown) =>
  raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0)

/** The kind of a filter's field; null for fields Block does not know (they pass). */
export function kindOf(field: string, d: Data): FilterKind | null {
  const b = BUILTIN.find((x) => x.field === field)
  if (b) return b.kind
  if (!field.startsWith('cf:')) return null
  const def = d.defs.get(field.slice(3))
  return def ? kindOfDef(def) : null
}

function compare(n: number, x: number, op: string): boolean {
  switch (op) {
    case 'NOT':
      return n !== x
    case 'GT':
      return n > x
    case 'LT':
      return n < x
    case 'GTE':
      return n >= x
    case 'LTE':
      return n <= x
    default:
      return n === x
  }
}

/** Filter rows that filter something (complete rows; a group counts its complete rows). */
export function activeCount(rows: Filter[], d: Data): number {
  return rows.reduce(
    (n, f) =>
      n +
      (f.field === GROUP
        ? activeCount(arr(f.values) as Filter[], d)
        : isComplete(f, kindOf(f.field, d))
          ? 1
          : 0),
    0,
  )
}

/** Whether a task passes filter rows joined by And or Or; nested groups join their own rows. */
export function matchesAll(
  i: Item,
  rows: Filter[],
  op: 'AND' | 'OR',
  d: Data,
  o: { now: number; statusRows: StatusRow[]; weekStart?: 0 | 1 },
): boolean {
  // Incomplete rows filter nothing, so they never decide an Or either.
  const live = rows.filter((f) => isComplete(f, f.field === GROUP ? null : kindOf(f.field, d)))
  if (!live.length) return true
  return op === 'OR'
    ? live.some((f) => matches(i, f, d, o))
    : live.every((f) => matches(i, f, d, o))
}

/** Whether a task passes one filter. Incomplete filters and unknown fields let it pass. */
export function matches(
  i: Item,
  f: Filter,
  d: Data,
  o: { now: number; statusRows: StatusRow[]; weekStart?: 0 | 1 },
): boolean {
  if (f.field === GROUP) {
    const rows = arr(f.values) as Filter[]
    return matchesAll(i, rows, f.op === 'OR' ? 'OR' : 'AND', d, o)
  }
  const kind = kindOf(f.field, d)
  if (!kind || !isComplete(f, kind)) return true
  const raw = f.field.startsWith('cf:')
    ? d.values.get(`${i.id}|${f.field.slice(3)}`)
    : f.field === 'name'
      ? i.name
      : undefined
  // ClickUp's status groups go by status type: "done" statuses (cancelled) are not closed.
  const closedType = (x: Item) => {
    const n = statusNameOf(x, o.statusRows).trim().toLowerCase()
    const r = o.statusRows.find((s) => s.name.trim().toLowerCase() === n)
    return r?.type ? r.type === 'closed' : isClosed(x.status)
  }
  switch (kind) {
    case 'status': {
      const name = statusNameOf(i, o.statusRows).toLowerCase()
      const hit = f.values.some((v) => {
        if (typeof v === 'string') return v.toLowerCase() === name
        const t = rec(v).type
        return t === 'closed' ? closedType(i) : t === 'active' ? !closedType(i) : true
      })
      return f.op === 'NOT' ? !hit : hit
    }
    case 'date': {
      const ms = f.field.startsWith('cf:') ? toNumber(raw) : builtinDate(i, f.field)
      if (f.op === 'IS SET') return ms !== null
      if (f.op === 'IS NOT SET') return ms === null
      return f.values.some((v) => dateMatches(ms, v, o.now, o.weekStart))
    }
    case 'duration': {
      const ms = Number(rowValue(i, f.field, d) ?? 0)
      const limit = toNumber(f.values[0]) ?? 0
      if (f.op === 'IS SET') return ms > 0
      if (f.op === 'IS NOT SET') return ms === 0
      return compare(ms, limit, f.op)
    }
    case 'number': {
      const v = rowValue(i, f.field, d)
      if (f.op === 'IS SET') return v !== null
      if (f.op === 'IS NOT SET') return v === null
      const n = typeof v === 'number' ? v : null
      const x = toNumber(f.values[0])
      if (n === null || x === null) return f.op === 'NOT'
      return compare(n, x, f.op)
    }
    case 'text': {
      if (f.op === 'IS SET') return !isEmpty(raw)
      if (f.op === 'IS NOT SET') return isEmpty(raw)
      const s = isEmpty(raw) ? '' : String(raw).toLowerCase()
      const q = String(f.values[0]).toLowerCase()
      if (f.op === 'NOT CONTAINS') return !s.includes(q)
      return f.op === 'EQ' ? s === q : s.includes(q)
    }
    case 'drop_down': {
      if (f.op === 'IS SET') return !isEmpty(raw)
      if (f.op === 'IS NOT SET') return isEmpty(raw)
      const def = d.defs.get(f.field.slice(3))!
      const sel = isEmpty(raw) ? null : dropDownSelection(def, raw)
      const hit = !!sel && f.values.map(String).includes(sel.id)
      return f.op === 'NOT' ? !hit : hit
    }
    case 'labels': {
      if (f.op === 'IS SET') return !isEmpty(raw)
      if (f.op === 'IS NOT SET') return isEmpty(raw)
      const have = new Set(arr(raw).map(String))
      const want = f.values.map(String)
      if (f.op === 'ALL') return want.every((w) => have.has(w))
      if (f.op === 'NOT') return !want.some((w) => have.has(w))
      return want.some((w) => have.has(w))
    }
    case 'checkbox':
      return f.op === 'UNCHECKED' ? !toBool(raw) : toBool(raw)
  }
}

/** ClickUp's saved status groups, as chips name them. */
const STATUS_GROUPS: Record<string, string> = { closed: 'closed', active: 'active', all: 'any' }

/** Names of a filter's chosen values, for chips. */
export function valueText(f: Filter, field: FilterField | undefined): string {
  if (!field) return f.values.map((v) => (typeof v === 'string' ? v : '')).join(', ')
  const op = opDef(f, field.kind)
  if (!op || op.value === 'none') return ''
  const v = rec(f.values[0])
  if (op.value === 'when') {
    const w = dateValue(v)
    if (w.rel) return DATE_RELS.find(([k]) => k === w.rel)?.[1] ?? ''
    return w.date !== undefined ? isoDate(w.date) : ''
  }
  if (op.value === 'range') {
    return typeof v.startDate === 'number' && typeof v.dueDate === 'number'
      ? `${isoDate(v.startDate)} and ${isoDate(v.dueDate)}`
      : ''
  }
  if (op.value === 'years') {
    const x = toNumber(v.x) ?? 1
    return `${x} year${x === 1 ? '' : 's'}`
  }
  if (field.kind === 'duration') return formatDuration(toNumber(f.values[0]) ?? 0)
  if (field.kind === 'status') {
    return f.values
      .map((v) => (typeof v === 'string' ? v : (STATUS_GROUPS[String(rec(v).type)] ?? 'any')))
      .join(', ')
  }
  if (field.kind === 'drop_down' && field.def) {
    const opts = dropDownOptions(field.def)
    return f.values.map((v) => opts.find((x) => x.id === String(v))?.name ?? '?').join(', ')
  }
  if (field.kind === 'labels' && field.def) {
    const opts = labelOptions(field.def)
    return f.values.map((v) => opts.find((x) => x.id === String(v))?.label ?? '?').join(', ')
  }
  return String(f.values[0] ?? '')
}

/** "Due date is today", "Status is in progress, review": a chip's text. */
export function describe(f: Filter, field: FilterField | undefined): string {
  if (!field) return f.field
  const op = opDef(f, field.kind)
  return [field.label, op?.label ?? f.op, valueText(f, field)].filter(Boolean).join(' ')
}
