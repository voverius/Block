/**
 * Year views of a list ("By year"): which sessions fall in a month, a year or all time, and the
 * totals above them. A session's date is its due date, else its start date, read in the
 * Settings zone (never shifted through UTC); tracked time comes from entry timestamps.
 */
import { isOwner } from './person'
import { wall, wallToMs } from './zone'
import type { FieldDef, Item, TimeEntry } from './types'

export type YearMode = 'month' | 'year' | 'all'
export type StatusFilter = 'all' | 'complete' | 'cancelled' | 'open'

export interface YearPrefs {
  mode: YearMode
  /** The chosen year of By year; null follows the current year. */
  year: number | null
  status: StatusFilter
}

export const defaultPrefs = (): YearPrefs => ({ mode: 'year', year: null, status: 'all' })

const MODES: YearMode[] = ['month', 'year', 'all']
const STATUSES: StatusFilter[] = ['all', 'complete', 'cancelled', 'open']

/** Stored prefs with every unusable field replaced by its default. */
export function normalizePrefs(raw: unknown): YearPrefs {
  const d = defaultPrefs()
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Record<string, unknown>
  return {
    mode: MODES.includes(r.mode as YearMode) ? (r.mode as YearMode) : d.mode,
    year: typeof r.year === 'number' && Number.isInteger(r.year) ? r.year : d.year,
    status: STATUSES.includes(r.status as StatusFilter) ? (r.status as StatusFilter) : d.status,
  }
}

export const sessionDate = (i: Pick<Item, 'due_at' | 'start_at'>): number | null =>
  i.due_at ?? i.start_at

/** A span of time (`to` exclusive); `all` has no bounds and keeps undated sessions. */
export interface Range {
  mode: YearMode
  from: number
  to: number
  year: number | null
}

export function rangeOf(p: YearPrefs, now: number, tz: string): Range {
  const w = wall(now, tz)
  if (p.mode === 'all') return { mode: 'all', from: -Infinity, to: Infinity, year: null }
  if (p.mode === 'month') {
    return {
      mode: 'month',
      from: wallToMs(w.y, w.m, 1, 0, 0, 0, 0, tz),
      to: wallToMs(w.y, w.m + 1, 1, 0, 0, 0, 0, tz),
      year: null,
    }
  }
  const y = p.year ?? w.y
  return {
    mode: 'year',
    from: wallToMs(y, 0, 1, 0, 0, 0, 0, tz),
    to: wallToMs(y + 1, 0, 1, 0, 0, 0, 0, tz),
    year: y,
  }
}

/** Sessions whose date lies in the range; all time also keeps the undated ones. */
export function sessionsIn(items: Item[], r: Range): Item[] {
  if (r.mode === 'all') return items
  return items.filter((i) => {
    const d = sessionDate(i)
    return d !== null && d >= r.from && d < r.to
  })
}

/** The years that hold sessions, plus the current one, newest first. */
export function yearsIn(items: Item[], now: number, tz: string): number[] {
  const years = new Set<number>([wall(now, tz).y])
  for (const i of items) {
    const d = sessionDate(i)
    if (d !== null) years.add(wall(d, tz).y)
  }
  return [...years].sort((a, b) => b - a)
}

export const matchesStatus = (i: Pick<Item, 'status'>, f: StatusFilter): boolean =>
  f === 'all' ||
  (f === 'complete' && i.status === 'complete') ||
  (f === 'cancelled' && i.status === 'cancelled') ||
  (f === 'open' && i.status !== 'complete' && i.status !== 'cancelled')

export interface Metric {
  id: string
  name: string
  kind: 'sum' | 'count'
  total: number
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}

/** Workout metrics over completed sessions: number fields add up, checkboxes are counted. */
export function metricSums(
  sessions: Item[],
  defs: Map<string, FieldDef>,
  values: Map<string, unknown>,
): Metric[] {
  const done = sessions.filter((i) => i.status === 'complete')
  const out: Metric[] = []
  for (const d of defs.values()) {
    const kind =
      d.type === 'number' || d.type === 'currency' ? 'sum' : d.type === 'checkbox' ? 'count' : null
    if (!kind) continue
    let total = 0
    for (const i of done) {
      const v = values.get(`${i.id}|${d.id}`)
      total += kind === 'sum' ? num(v) : v === true || v === 1 || v === 'true' ? 1 : 0
    }
    if (total !== 0) out.push({ id: d.id, name: d.name, kind, total })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export interface Totals {
  completed: number
  cancelled: number
  trackedMs: number
  metrics: Metric[]
}

/** Time of an entry inside the range (a running entry counts up to now). */
function overlap(e: TimeEntry, r: Range, now: number): number {
  const end = e.end_at ?? (e.duration_ms !== null ? e.start_at + e.duration_ms : now)
  return Math.max(0, Math.min(end, r.to) - Math.max(e.start_at, r.from))
}

/**
 * The totals above a year view. `sessions` are the list's sessions already narrowed to the
 * range; `all` is every session of the list, whose entries count by their own dates.
 */
export function totalsOf(
  sessions: Item[],
  entries: TimeEntry[],
  r: Range,
  defs: Map<string, FieldDef>,
  values: Map<string, unknown>,
  now: number,
  all: Item[] = sessions,
): Totals {
  const ids = new Set(all.map((i) => i.id))
  let trackedMs = 0
  for (const e of entries) {
    if (e.deleted_at !== null || e.item_id === null || !ids.has(e.item_id)) continue
    trackedMs += overlap(e, r, now)
  }
  return {
    completed: sessions.filter((i) => i.status === 'complete').length,
    cancelled: sessions.filter((i) => i.status === 'cancelled').length,
    trackedMs,
    metrics: metricSums(sessions, defs, values),
  }
}

/** The synced setting naming the list whose year views are on by default; '' for none. */
export const YEAR_LIST_KEY = 'year_list'

export const yearListName = (setting: { value: unknown } | undefined): string =>
  typeof setting?.value === 'string' ? setting.value : isOwner ? 'gym' : ''
