import { overlapMs } from './report'
import { containerPath } from './tree'
import { timerColor } from './timer'
import type { Container, Item, TimeEntry } from './types'
import { wall, wallToMs, zoneAddDays, zoneDayKey, zoneDayStart } from './zone'

/** "Work / Client / List": where a task lives. */
export function pathOf(containers: Container[], containerId: string): string {
  const names = new Map(containers.map((c) => [c.id, c.name]))
  return containerPath(containers, containerId)
    .map((id) => names.get(id))
    .filter((n): n is string => !!n)
    .join(' / ')
}

export const listName = (containers: Container[], id: string): string =>
  containers.find((c) => c.id === id)?.name ?? ''

export interface HistoryRow {
  entry: TimeEntry
  name: string
  path: string
  /** The name of the task's list. */
  list: string
  /** The colour of the task's list or space, as on the calendar; null without a task. */
  color: string | null
  /** The part of the entry inside this day, as Reports counts it. */
  ms: number
  running: boolean
}

export interface HistoryDay {
  key: string
  dayStart: number
  totalMs: number
  rows: HistoryRow[]
}

/**
 * The Timer panel's History: live entries by Settings-zone day, newest day first. A day takes
 * the part of each entry inside it (Reports' rule: overlap with the day), so an entry across
 * midnight shows in both days and the totals match Reports. A running entry counts to `now`.
 */
export function historyDays(
  entries: TimeEntry[],
  items: Item[],
  containers: Container[],
  now: number,
): HistoryDay[] {
  const byItem = new Map(items.map((i) => [i.id, i]))
  const days = new Map<string, HistoryDay>()
  for (const e of entries) {
    if (e.deleted_at !== null) continue
    const end = e.end_at ?? now
    let day = zoneDayStart(e.start_at)
    do {
      const next = zoneAddDays(day, 1)
      const ms = overlapMs(e.start_at, end, day, next)
      if (ms > 0 || (e.start_at === end && day === zoneDayStart(e.start_at))) {
        const key = zoneDayKey(day)
        const g = days.get(key) ?? { key, dayStart: day, totalMs: 0, rows: [] }
        const item = e.item_id ? byItem.get(e.item_id) : undefined
        g.rows.push({
          entry: e,
          name: item ? item.name : 'No task',
          path: item ? pathOf(containers, item.container_id) : '',
          list: item ? listName(containers, item.container_id) : '',
          color: item ? timerColor(containers, item.container_id) : null,
          ms,
          running: e.end_at === null,
        })
        g.totalMs += ms
        days.set(key, g)
      }
      day = next
    } while (day < end)
  }
  return [...days.values()]
    .sort((a, b) => b.dayStart - a.dayStart)
    .map((g) => ({ ...g, rows: g.rows.sort((a, b) => b.entry.start_at - a.entry.start_at) }))
}

const STEP = 7

/** The last seven days with entries; scrolling to the end adds seven more. */
export function visibleDays<T>(days: T[], extra: number): { shown: T[]; more: boolean } {
  const n = STEP * (1 + extra)
  return { shown: days.slice(0, n), more: days.length > n }
}

export interface TaskHit {
  item: Item
  path: string
}

/** Typed text finds any live task by name or path: name starts first, then name, then path. */
export function searchTasks(
  text: string,
  items: Item[],
  containers: Container[],
  entries: TimeEntry[],
  limit = 30,
): TaskHit[] {
  const q = text.trim().toLowerCase()
  if (!q) return []
  const last = new Map<string, number>()
  for (const e of entries) {
    if (e.deleted_at === null && e.item_id)
      last.set(e.item_id, Math.max(last.get(e.item_id) ?? 0, e.start_at))
  }
  const rank = (name: string, path: string) =>
    name.startsWith(q) ? 0 : name.includes(q) ? 1 : path.includes(q) ? 2 : -1
  return items
    .filter((i) => i.deleted_at === null && !i.archived)
    .flatMap((item) => {
      const path = pathOf(containers, item.container_id)
      const r = rank(item.name.toLowerCase(), path.toLowerCase())
      return r < 0 ? [] : [{ item, path, r, at: last.get(item.id) ?? 0 }]
    })
    .sort((a, b) => a.r - b.r || b.at - a.at || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map(({ item, path }) => ({ item, path }))
}

export type EditRange =
  { ok: true; start: number; end: number } | { ok: false; reason: 'future' | 'gap' }

/**
 * An entry loaded into the form, saved with a duration and an end date: the end keeps its
 * clock time (on the same day, the entry's own end); the start is the duration before it.
 * A future end, or a clock time a daylight-saving change skipped, gives no range.
 */
export function editRange(entry: TimeEntry, ms: number, dayKey: string, now: number): EditRange {
  const own = entry.end_at ?? now
  let end = own
  if (zoneDayKey(own) !== dayKey) {
    const [y, mo, d] = dayKey.split('-').map(Number) as [number, number, number]
    const w = wall(own)
    end = wallToMs(y, mo - 1, d, w.h, w.min)
    const back = wall(end)
    if (back.h !== w.h || back.min !== w.min) return { ok: false, reason: 'gap' }
  }
  if (end > now) return { ok: false, reason: 'future' }
  return { ok: true, start: end - ms, end }
}
