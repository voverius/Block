import { parseDuration } from './duration'
import { clockText, type Settings } from './settings'
import { zoneAbbr, chipDate } from './trackTime'
import { containerPath } from './tree'
import type { Container, Item, TimeEntry } from './types'
import { wall, wallToMs, zoneDayKey } from './zone'

/** The Timer panel's quick entry: one parsed duration, one end date, never more than a day. */
const HOUR = 3_600_000
const MAX_QUICK = 24 * HOUR

export const QUICK_ERROR = 'Enter a duration, such as 45m or 1h 30m'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** "1 hour 30 minutes", "45 minutes", "30 seconds": the echo under the typed duration. */
export function describeDuration(ms: number): string {
  const total = Math.round(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return [h && plural(h, 'hour'), m && plural(m, 'minute'), s && plural(s, 'second')]
    .filter(Boolean)
    .join(' ')
}

export type QuickParse =
  { ok: true; ms: number; echo: string } | { ok: false; error: string | null }

/** Typed text as a quick duration: bare numbers are minutes; zero, junk and over 24h are errors. */
export function parseQuick(text: string): QuickParse {
  if (!text.trim()) return { ok: false, error: null }
  const ms = parseDuration(text)
  if (ms === null || ms <= 0 || ms > MAX_QUICK) return { ok: false, error: QUICK_ERROR }
  return { ok: true, ms, echo: describeDuration(ms) }
}

/** The text an entry being edited starts with: its duration, seconds for one under a minute. */
export function editText(ms: number, minutes: (ms: number) => string): string {
  return ms >= 60_000 || ms <= 0 ? minutes(ms) : `${Math.max(1, Math.round(ms / 1000))}s`
}

/**
 * The duration of a form editing an entry: while the text is the one it started with, the exact
 * recorded duration (seconds kept, under a minute allowed), so changing only the task or the
 * date moves nothing. Edited text is parsed as a new quick duration.
 */
export function parseEditDuration(
  text: string,
  initial: { text: string; ms: number } | null,
): QuickParse {
  if (initial && text === initial.text && initial.ms > 0) {
    return { ok: true, ms: initial.ms, echo: describeDuration(initial.ms) }
  }
  return parseQuick(text)
}

export type QuickRange =
  { ok: true; start: number; end: number } | { ok: false; reason: 'future' | 'gap' }

/**
 * The entry a duration makes when `dayKey` is its end date: today ends now; a past day ends at
 * the same wall-clock time then. A future day, or a clock time a daylight-saving change skipped
 * on that day, gives no range (the user corrects it; nothing shifts silently).
 */
export function quickRange(ms: number, dayKey: string, now: number): QuickRange {
  const today = zoneDayKey(now)
  if (dayKey > today) return { ok: false, reason: 'future' }
  if (dayKey === today) return { ok: true, start: now - ms, end: now }
  const [y, mo, d] = dayKey.split('-').map(Number) as [number, number, number]
  const w = wall(now)
  const end = wallToMs(y, mo - 1, d, w.h, w.min)
  const back = wall(end)
  if (back.h !== w.h || back.min !== w.min) return { ok: false, reason: 'gap' }
  return { ok: true, start: end - ms, end }
}

/** "Today, 12:50 – 14:20"; both dates across midnight; the zone name only when it changes. */
export function rangeText(
  t: { start: number; end: number },
  now: number,
  format: Settings['timeFormat'],
): string {
  const day = (ms: number) => chipDate(ms, now)
  const from = `${day(t.start)}, ${clockText(t.start, format)}`
  const sameDay = zoneDayKey(t.start) === zoneDayKey(t.end)
  const to = sameDay ? clockText(t.end, format) : `${day(t.end)}, ${clockText(t.end, format)}`
  const zone =
    zoneAbbr(t.start) === zoneAbbr(t.end) ? '' : ` (${zoneAbbr(t.start)} → ${zoneAbbr(t.end)})`
  return `${from} – ${to}${zone}`
}

export interface RecentTask {
  item: Item
  path: string
  last: number
}

/**
 * The last tasks tracked: distinct by name and list (a recurring task's copies are one),
 * newest entry first, live and unarchived only.
 * Closed tasks stay (tracking on one does not reopen it); `skip` leaves out the running task.
 */
export function recentTasks(
  entries: TimeEntry[],
  items: Item[],
  containers: Container[],
  limit = 5,
  skip: string | null = null,
): RecentTask[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  const latest = new Map<string, number>()
  for (const e of entries) {
    if (e.deleted_at !== null || !e.item_id) continue
    latest.set(e.item_id, Math.max(latest.get(e.item_id) ?? 0, e.start_at))
  }
  const names = new Map(containers.map((c) => [c.id, c.name]))
  return [...latest]
    .flatMap(([id, last]) => {
      const item = byId.get(id)
      if (!item || item.deleted_at !== null || item.archived || id === skip) return []
      const path = containerPath(containers, item.container_id)
        .map((c) => names.get(c))
        .filter((n): n is string => !!n)
        .join(' / ')
      return [{ item, path, last }]
    })
    .sort((a, b) => b.last - a.last)
    .filter((r, i, all) => {
      const key = (x: RecentTask) => `${x.item.container_id}|${x.item.name.trim().toLowerCase()}`
      return all.findIndex((o) => key(o) === key(r)) === i
    })
    .slice(0, limit)
}
