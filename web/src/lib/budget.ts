import { formatMoney } from './format'
import { descendantIds, unpickableIds } from './tree'
import type { Build, BudgetSetting, Container, Expense, Item, TimeEntry } from './types'

export const CATEGORIES = ['Hardware', 'Software', 'Labour'] as const
export const MADRID = 'Europe/Madrid'
export const MS_HOUR = 3_600_000

/** An hourly labour rate in cents, in force from `valid_from` (YYYY-MM-DD) on. */
export interface Rate {
  valid_from: string
  rate: number
}
export const DEFAULT_RATES: Rate[] = [{ valid_from: '2020-01-01', rate: 5000 }]
export const RATE_KEY = 'labour_rate'
export const SCOPE_KEY = 'labour_scope'
/** The space whose tracked time counts as labour until the scope is set. */
export const DEFAULT_SCOPE_NAME = 'Sabbath'

/** Tracked hours of a month at one rate. */
export interface RateHours extends Rate {
  hours: number
}
/** A month of tracked labour: exact hours, split by the rate in force on each entry's day. */
export interface MonthTracked {
  hours: number
  rates: RateHours[]
}

export type LabourSource = 'recorded' | 'auto' | 'adjusted'

/** One rate segment of a month: tracked hours, billed whole hours and their cost in cents. */
export interface Segment extends Rate {
  tracked: number
  billed: number
  amount: number
}

export interface LabourMonth {
  /** YYYY-MM */
  month: string
  /** Billed whole hours: the sum of the segments' billed hours. */
  hours: number
  /** Exact hours tracked in the labour scope that month, whatever the source. */
  tracked: number
  /** The tracked hours per rate in force; more than one when the rate changed mid month. */
  rates: RateHours[]
  /** The rate in force at the end of the month. */
  rate: number
  /** What the month cells are made of: their billed hours and amounts add up to the cells. */
  segments: Segment[]
  /** Recorded hours came from amount / rate, not from the import: an estimate. */
  estimated: boolean
  amount: number
  source: LabourSource
  status: 'planned' | 'paid'
  /** The recorded and the adjustment row of the month, when there are any. */
  recordedId: string | null
  adjustId: string | null
  note: string | null
}

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: MADRID,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const fmts = new Map<string, Intl.DateTimeFormat>([[MADRID, fmt]])

/** YYYY-MM-DD of an instant in the time zone `tz`. */
export function dayIn(ms: number, tz: string): string {
  let f = fmts.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
    fmts.set(tz, f)
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}

/** YYYY-MM-DD of an instant in Madrid. */
export const madridDay = (ms: number) => dayIn(ms, MADRID)
export const madridMonth = (ms: number) => madridDay(ms).slice(0, 7)

export const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`
export const monthStart = (month: string) => `${month}-01`

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
export const monthLabel = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1] ?? month
export const yearOf = (date: string) => Number(date.slice(0, 4))

// --- money ----------------------------------------------------------------------------------

/**
 * "1234", "1234.5", "1,234.50", "1.234,50", "€15,190" to cents; null when it is not an amount.
 * A lone separator followed by exactly three digits (and a 1 to 3 digit head) is grouping, as
 * the app prints it; a repeated separator is always grouping.
 */
export function parseMoney(text: string): number | null {
  let t = text.replace(/[\s€]/g, '')
  if (!/^-?[\d.,]+$/.test(t) || !/\d/.test(t)) return null
  const dot = t.lastIndexOf('.')
  const comma = t.lastIndexOf(',')
  if (dot >= 0 && comma >= 0) {
    const dec = comma > dot ? ',' : '.'
    const thou = dec === ',' ? '.' : ','
    t = t.split(thou).join('').replace(dec, '.')
  } else if (dot >= 0 || comma >= 0) {
    const sep = dot >= 0 ? '.' : ','
    const parts = t.split(sep)
    const grouped =
      parts.length > 2 || (/^-?[1-9]\d{0,2}$/.test(parts[0]!) && /^\d{3}$/.test(parts[1]!))
    t = grouped ? parts.join('') : parts.join('.')
  }
  const n = Number(t)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}

// --- settings -------------------------------------------------------------------------------

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

export const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const t = new Date(`${v}T00:00:00Z`).getTime()
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v
}

/** Stored rates, oldest first. Entries without a real date or a rate above zero are dropped. */
export function parseRates(setting: BudgetSetting | undefined): Rate[] {
  const v = setting && setting.deleted_at === null ? setting.value : null
  const byDay = new Map<string, Rate>()
  for (const r of Array.isArray(v) ? v : []) {
    const day: unknown = r?.valid_from
    const rate: unknown = r?.rate
    if (isDay(day) && typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
      byDay.set(day, { valid_from: day, rate })
    }
  }
  const rates = [...byDay.values()].sort((a, b) => a.valid_from.localeCompare(b.valid_from))
  return rates.length ? rates : DEFAULT_RATES
}

/** Rate in force on `date`; before the first rate, the first one applies. */
export function rateFor(rates: Rate[], date: string): Rate {
  let found = rates[0] ?? DEFAULT_RATES[0]!
  for (const r of rates) if (r.valid_from <= date) found = r
  return found
}
export const rateAt = (rates: Rate[], date: string): number => rateFor(rates, date).rate

/** Container ids chosen in the settings; null means nothing was chosen yet (the default). */
export function parseScope(setting: BudgetSetting | undefined): string[] | null {
  const v = setting && setting.deleted_at === null ? setting.value : null
  const ids = (v as { container_ids?: unknown } | null)?.container_ids
  return Array.isArray(ids) ? ids.filter((i): i is string => typeof i === 'string') : null
}

/** Ids of the scope containers and everything below them; null chosen is the Sabbath space. */
export function scopeContainers(containers: Container[], chosen: string[] | null): Set<string> {
  const known = new Set(containers.filter((c) => c.deleted_at === null).map((c) => c.id))
  const roots = chosen
    ? chosen.filter((id) => known.has(id))
    : containers
        .filter((c) => c.parent_id === null && c.name === DEFAULT_SCOPE_NAME && known.has(c.id))
        .map((c) => c.id)
  const out = new Set<string>()
  for (const id of roots) {
    out.add(id)
    for (const d of descendantIds(containers, id)) out.add(d)
  }
  return out
}

// --- labour scope tree ------------------------------------------------------------------------

export interface ScopeNode {
  id: string
  name: string
  kind: 'space' | 'folder' | 'list'
  children: ScopeNode[]
}
export type CheckState = 'on' | 'off' | 'some'

/** Live containers as a Space / Folder / List tree; hidden, archived and their descendants never show. */
export function scopeTree(containers: Container[]): ScopeNode[] {
  const gone = unpickableIds(containers)
  const live = containers.filter((c) => c.deleted_at === null && !gone.has(c.id))
  const kids = new Map<string | null, Container[]>()
  for (const c of live) kids.set(c.parent_id, [...(kids.get(c.parent_id) ?? []), c])
  const build = (parent: string | null): ScopeNode[] =>
    (kids.get(parent) ?? [])
      .flatMap((c): ScopeNode[] => {
        const children = build(c.id)
        const folder = c.source_kind === 'folder' || children.length > 0
        const kind = c.parent_id === null ? 'space' : folder ? 'folder' : 'list'
        return [{ id: c.id, name: c.name, kind, children }]
      })
      .sort((a, b) => Number(b.children.length > 0) - Number(a.children.length > 0))
  return build(null)
}

/** On when the node (and everything below it) counts, some when only part of it does. */
export function checkState(node: ScopeNode, scope: Set<string>): CheckState {
  if (!node.children.length) return scope.has(node.id) ? 'on' : 'off'
  const states = node.children.map((c) => checkState(c, scope))
  if (states.every((s) => s === 'on')) return 'on'
  return states.every((s) => s === 'off') ? 'off' : 'some'
}

const subtree = (n: ScopeNode): string[] => [n.id, ...n.children.flatMap(subtree)]

/** The scope after clicking `node`: everything below it on, or, when it was on, off. */
export function toggleScope(tree: ScopeNode[], scope: Set<string>, node: ScopeNode): Set<string> {
  const turnOn = checkState(node, scope) !== 'on'
  const next = new Set(scope)
  for (const id of subtree(node)) {
    if (turnOn) next.add(id)
    else next.delete(id)
  }
  const fix = (n: ScopeNode) => {
    n.children.forEach(fix)
    if (!n.children.length) return
    if (checkState(n, next) === 'on') next.add(n.id)
    else next.delete(n.id)
  }
  tree.forEach(fix)
  return next
}

/** The shortest id list that gives `scope` back: nodes that are on whose parent is not. */
export function scopeRoots(tree: ScopeNode[], scope: Set<string>): string[] {
  const out: string[] = []
  const walk = (n: ScopeNode) => {
    if (checkState(n, scope) === 'on') out.push(n.id)
    else n.children.forEach(walk)
  }
  tree.forEach(walk)
  return out
}

const leaves = (n: ScopeNode): ScopeNode[] => (n.children.length ? n.children.flatMap(leaves) : [n])

/** "Sabbath (all lists)", "Sabbath (3 of 8 lists), Work (all lists)", or "No lists selected". */
export function scopeSummary(tree: ScopeNode[], scope: Set<string>): string {
  const parts: string[] = []
  for (const n of tree) {
    const state = checkState(n, scope)
    if (state === 'off') continue
    const all = leaves(n)
    if (state === 'on') parts.push(n.children.length ? `${n.name} (all lists)` : n.name)
    else {
      const on = all.filter((l) => scope.has(l.id)).length
      parts.push(`${n.name} (${on} of ${all.length} lists)`)
    }
  }
  return parts.join(', ') || 'No lists selected'
}

// --- labour ---------------------------------------------------------------------------------

const EPS = 1e-9
/** Whole hours billed for a month of tracked time: any started hour counts. */
export const billedHours = (exact: number) => Math.max(0, Math.ceil(exact - EPS))

/**
 * Tracked hours per month (by start, in the time zone `tz`) of entries on items inside `scope`.
 * Each entry is put on the rate in force on its own day, so a rate change on the 15th starts a
 * new segment on the 15th.
 */
export function trackedHours(
  entries: TimeEntry[],
  items: Item[],
  scope: Set<string>,
  now: number,
  rates: Rate[] = DEFAULT_RATES,
  tz = MADRID,
): Map<string, MonthTracked> {
  const inScope = new Set(items.filter((i) => scope.has(i.container_id)).map((i) => i.id))
  const out = new Map<string, MonthTracked>()
  for (const e of entries) {
    if (e.deleted_at !== null || !e.item_id || !inScope.has(e.item_id)) continue
    const ms = e.end_at === null ? now - e.start_at : (e.duration_ms ?? e.end_at - e.start_at)
    const hours = Math.max(0, ms) / MS_HOUR
    const day = dayIn(e.start_at, tz)
    const month = day.slice(0, 7)
    const r = rateFor(rates, day)
    const cur = out.get(month) ?? { hours: 0, rates: [] }
    cur.hours += hours
    const seg = cur.rates.find((x) => x.valid_from === r.valid_from)
    if (seg) seg.hours += hours
    else cur.rates.push({ ...r, hours })
    out.set(month, cur)
  }
  for (const m of out.values()) m.rates.sort((a, b) => a.valid_from.localeCompare(b.valid_from))
  return out
}

/**
 * Cost of a month of tracked time: each rate segment's tracked time is rounded up to whole
 * hours once and costed at its own rate; the month is the sum of its segments.
 */
export function autoCost(m: MonthTracked): { hours: number; amount: number; segments: Segment[] } {
  const segments = m.rates
    .filter((r) => r.hours > 0)
    .map((r) => {
      const billed = billedHours(r.hours)
      return {
        valid_from: r.valid_from,
        rate: r.rate,
        tracked: r.hours,
        billed,
        amount: billed * r.rate,
      }
    })
  return {
    hours: segments.reduce((s, x) => s + x.billed, 0),
    amount: segments.reduce((s, x) => s + x.amount, 0),
    segments,
  }
}

/** A recorded or adjusted month as one segment: whole billed hours and the amount as stored. */
const fixedSegment = (rate: Rate, tracked: number, hours: number, amount: number): Segment[] =>
  hours > 0 || amount !== 0
    ? [
        {
          valid_from: rate.valid_from,
          rate: rate.rate,
          tracked,
          billed: billedHours(hours),
          amount,
        },
      ]
    : []

export interface LabourInput {
  expenses: Expense[]
  tracked: Map<string, MonthTracked>
  rates: Rate[]
}

/**
 * The 12 months of `year`. An adjustment wins, then the amount recorded in ClickUp (hours and
 * amount exactly as recorded), otherwise the cost is the billed whole hours of the tracked
 * time times the rate in force (see `autoCost`).
 */
export function labourMonths(year: number, input: LabourInput): LabourMonth[] {
  const rows = live(input.expenses).filter((e) => e.kind !== 'expense')
  const out: LabourMonth[] = []
  for (let m = 1; m <= 12; m++) {
    const month = monthKey(year, m)
    const inForce = rateFor(input.rates, `${month}-31`)
    const rate = inForce.rate
    const t = input.tracked.get(month) ?? { hours: 0, rates: [] }
    const inMonth = rows.filter((e) => e.date.startsWith(month))
    const adjust = inMonth
      .filter((e) => e.kind === 'labour_adjust')
      .sort((a, b) => b.updated_at - a.updated_at)[0]
    const recorded = inMonth.filter((e) => e.kind === 'labour_recorded')
    const base = { month, tracked: t.hours, rates: t.rates, rate, estimated: false }
    const ids = {
      recordedId: recorded[0]?.id ?? null,
      adjustId: adjust?.id ?? null,
    }
    if (adjust) {
      const hours = adjust.hours ?? adjust.amount / rate
      out.push({
        ...base,
        ...ids,
        hours: billedHours(hours),
        segments: fixedSegment(inForce, 0, hours, adjust.amount),
        estimated: adjust.hours === null,
        amount: adjust.amount,
        source: 'adjusted',
        status: adjust.status,
        note: adjust.notes,
      })
    } else if (recorded.length) {
      const amount = recorded.reduce((s, e) => s + e.amount, 0)
      const exact = recorded.every((e) => e.hours !== null)
      const hours = exact ? recorded.reduce((s, e) => s + (e.hours ?? 0), 0) : amount / rate
      out.push({
        ...base,
        ...ids,
        hours: billedHours(hours),
        segments: fixedSegment(inForce, 0, hours, amount),
        estimated: !exact,
        amount,
        source: 'recorded',
        status: recorded.every((e) => e.status === 'paid') ? 'paid' : 'planned',
        note: null,
      })
    } else {
      out.push({
        ...base,
        ...ids,
        ...autoCost(t),
        source: 'auto',
        status: 'planned',
        note: null,
      })
    }
  }
  return out
}

// --- totals ---------------------------------------------------------------------------------

export type Totals = Record<string, number>

/** Cents per category of a year, euros only; labour comes from the labour months. */
export function yearTotals(year: number, expenses: Expense[], labour: LabourMonth[]): Totals {
  const out: Totals = {}
  for (const e of live(expenses)) {
    if (e.kind !== 'expense' || yearOf(e.date) !== year || e.currency !== 'EUR') continue
    out[e.category] = (out[e.category] ?? 0) + e.amount
  }
  const labourSum = labour.reduce((s, m) => s + m.amount, 0)
  if (labourSum) out.Labour = (out.Labour ?? 0) + labourSum
  return out
}

/** Cents of a year in every currency but euro, which the euro totals leave out. */
export function otherCurrencies(year: number, expenses: Expense[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const e of live(expenses)) {
    if (e.kind !== 'expense' || yearOf(e.date) !== year || e.currency === 'EUR') continue
    out[e.currency] = (out[e.currency] ?? 0) + e.amount
  }
  return out
}

export const totalOf = (t: Totals) => Object.values(t).reduce((s, v) => s + v, 0)

/** Every year with data, plus `thisYear`, oldest first. */
export function yearsWithData(
  expenses: Expense[],
  tracked: Map<string, MonthTracked>,
  thisYear: number,
  shown?: number,
) {
  const years = new Set<number>([thisYear])
  if (shown !== undefined) years.add(shown)
  for (const e of live(expenses)) years.add(yearOf(e.date))
  for (const [month, t] of tracked) if (t.hours > 0) years.add(Number(month.slice(0, 4)))
  return [...years].sort((a, b) => a - b)
}

// --- ledger ---------------------------------------------------------------------------------

/** A ledger line: a build with its parts, or one expense on its own (`build` null). */
export interface LedgerGroup {
  build: Build | null
  rows: Expense[]
  subtotal: number
}

/** Builds hold hardware parts only; a part of another category is listed on its own. */
export const BUILD_CATEGORY = 'Hardware'

/**
 * Expenses of a year, the parts of a build grouped under it; newest group first. A build has
 * no amount: its subtotal is the sum of its parts in that year, so ledger, filters, CSV and
 * the KPI totals count every part exactly once. A build shows only in the years of its parts,
 * always with its own date.
 */
export function ledger(
  expenses: Expense[],
  builds: Build[],
  year: number,
  category: string,
): LedgerGroup[] {
  const all = live(expenses).filter((e) => e.kind === 'expense')
  const byId = new Map(live(builds).map((b) => [b.id, b]))
  const keep = (e: Expense) =>
    yearOf(e.date) === year && (category === 'All' || e.category === category)
  const buildOf = (e: Expense) =>
    e.build_id && e.category === BUILD_CATEGORY ? byId.get(e.build_id) : undefined
  const parts = new Map<string, Expense[]>()
  const groups: LedgerGroup[] = []
  for (const e of all) {
    const b = buildOf(e)
    if (b) parts.set(b.id, [...(parts.get(b.id) ?? []), e])
    else if (keep(e)) groups.push({ build: null, rows: [e], subtotal: e.amount })
  }
  const byDate = (a: Expense, b: Expense) =>
    b.date.localeCompare(a.date) || a.name.localeCompare(b.name)
  const showsBuilds = category === 'All' || category === BUILD_CATEGORY
  for (const b of byId.values()) {
    const mine = parts.get(b.id) ?? []
    const rows = mine.filter(keep).sort(byDate)
    if (!showsBuilds || !rows.length) continue
    const subtotal = rows.filter((r) => r.currency === 'EUR').reduce((s, r) => s + r.amount, 0)
    groups.push({ build: b, rows, subtotal })
  }
  const date = (g: LedgerGroup) => g.build?.date ?? g.rows[0]!.date
  return groups.sort((a, b) => date(b).localeCompare(date(a)) || b.subtotal - a.subtotal)
}

/** The Build picker: live builds once each as `Name · year`, newest first. */
export function buildOptions(builds: Build[]): { value: string; label: string }[] {
  return live(builds)
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name))
    .map((b) => ({ value: b.id, label: `${b.name} · ${yearOf(b.date)}` }))
}

// --- renewals -------------------------------------------------------------------------------

export function addPeriod(date: string, repeat: 'monthly' | 'yearly'): string {
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7)) - 1
  const d = Number(date.slice(8, 10))
  const total = m + (repeat === 'yearly' ? 12 : 1)
  const ny = y + Math.floor(total / 12)
  const nm = total % 12
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`
}

export interface Renewal {
  name: string
  category: string
  repeat: 'monthly' | 'yearly'
  amount: number
  currency: string
  /** The latest occurrence, the one to mark paid or to renew. */
  last: Expense
  /** The due date: the latest occurrence while it is unpaid, else the next period. */
  due: string
  /** True when the latest occurrence is still planned, so the action is "Mark paid". */
  unpaid: boolean
  overdue: boolean
}

/** Days after the due date a subscription still counts as running, per repeat. */
const GRACE_DAYS = { yearly: 45, monthly: 10 }

function addDays(date: string, days: number): string {
  const t = Date.UTC(yearOf(date), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
  return new Date(t + days * 86_400_000).toISOString().slice(0, 10)
}

export type RenewalMode = 'pay' | 'schedule'

export type RenewalPlan =
  | { type: 'mark-paid'; id: string; date: string; due: string }
  | {
      type: 'add'
      draft: Pick<
        Expense,
        'date' | 'amount' | 'currency' | 'category' | 'name' | 'status' | 'repeat'
      > & { due?: string }
    }
  | null

/**
 * What a renewal action does. A payment is booked on the day it is made (`today`), so its
 * money counts in that year, and notes the due date it pays (`due`), so the next due date is
 * one cycle after that date whether it was paid early or late: a planned latest occurrence is
 * marked paid and moved to today, otherwise "pay" adds a paid occurrence today.
 * "schedule" adds the next occurrence as planned on its due date (`due`, from `renewals`).
 */
export function planRenewal(
  last: Expense,
  mode: RenewalMode,
  today: string,
  due = addPeriod(last.date, last.repeat === 'monthly' ? 'monthly' : 'yearly'),
): RenewalPlan {
  if (last.status === 'planned') {
    return mode === 'pay' ? { type: 'mark-paid', id: last.id, date: today, due: last.date } : null
  }
  if (last.repeat === 'none') return null
  return {
    type: 'add',
    draft: {
      date: mode === 'pay' ? today : due,
      ...(mode === 'pay' ? { due } : {}),
      amount: last.amount,
      currency: last.currency,
      category: last.category,
      name: last.name,
      status: mode === 'pay' ? 'paid' : 'planned',
      repeat: last.repeat,
    },
  }
}

/** Whole days from `from` to `to` (YYYY-MM-DD), negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const t = (d: string) => Date.UTC(yearOf(d), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)))
  return Math.round((t(to) - t(from)) / 86_400_000)
}

/** "today", "tomorrow", "yesterday", "in 12 days" or "5 days ago". */
export function relativeDue(due: string, today: string): string {
  const n = daysBetween(today, due)
  if (n === 0) return 'today'
  if (n === 1) return 'tomorrow'
  if (n === -1) return 'yesterday'
  return n > 1 ? `in ${n} days` : `${-n} days ago`
}

/**
 * Subscriptions with their next renewal, soonest first. A subscription is a name that has a
 * repeating occurrence; it stops when its latest occurrence no longer repeats.
 */
export function renewals(expenses: Expense[], today: string): Renewal[] {
  const latest = new Map<string, Expense>()
  const repeating = new Set<string>()
  for (const e of live(expenses)) {
    if (e.kind !== 'expense') continue
    const key = `${e.category}|${e.name.toLowerCase()}`
    if (e.repeat !== 'none') repeating.add(key)
    const cur = latest.get(key)
    if (!cur || e.date > cur.date || (e.date === cur.date && e.updated_at > cur.updated_at)) {
      latest.set(key, e)
    }
  }
  const out: Renewal[] = []
  for (const [key, last] of latest) {
    if (!repeating.has(key) || last.repeat === 'none') continue
    const repeat = last.repeat as 'monthly' | 'yearly'
    const unpaid = last.status === 'planned'
    // A payment made early or late notes the due date it paid: the schedule keeps its day.
    const due = unpaid ? last.date : addPeriod(last.due ?? last.date, repeat)
    if (addDays(due, GRACE_DAYS[repeat]) < today) continue
    out.push({
      name: last.name,
      category: last.category,
      repeat,
      amount: last.amount,
      currency: last.currency,
      last,
      due,
      unpaid,
      overdue: due < today,
    })
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name))
}

// --- export ---------------------------------------------------------------------------------

/** CSV of the shown ledger groups (year and category applied) and the labour months. */
export function budgetCsv(
  category: string,
  groups: LedgerGroup[],
  labour: LabourMonth[],
): (string | number)[][] {
  const rows: (string | number)[][] = [
    ['Date', 'Name', 'Category', 'Amount', 'Currency', 'Status', 'Build', 'Repeat', 'Notes'],
  ]
  for (const g of groups) {
    for (const e of g.rows) {
      rows.push([
        e.date,
        e.name,
        e.category,
        formatMoney(e.amount, e.currency),
        e.currency,
        e.status,
        g.build?.name ?? '',
        e.repeat,
        e.notes ?? '',
      ])
    }
  }
  if (category === 'All' || category === 'Labour') {
    for (const m of labour) {
      if (!m.amount) continue
      rows.push([
        monthStart(m.month),
        `Labour ${monthLabel(m.month)} (${m.hours}h)`,
        'Labour',
        formatMoney(m.amount),
        'EUR',
        m.status,
        '',
        'none',
        m.note ?? '',
      ])
    }
  }
  return rows
}

// --- category colours -----------------------------------------------------------------------

/** Class suffix of a category's colour: labour teal, software purple, hardware blue. */
export const categoryClass = (c: string) => {
  const k = c.toLowerCase().replace(/\W+/g, '')
  return k === 'labour' || k === 'software' || k === 'hardware' ? `c-${k}` : 'c-other'
}
