import type { Item, TimeEntry } from './types'
import { formatDuration, pad2 } from './format'
import { parseDuration, parseTimeRange, rangeToTimes } from './duration'
import { isClosed } from './status'

export function runningEntries(entries: TimeEntry[]): TimeEntry[] {
  return entries.filter((e) => e.end_at === null && e.deleted_at === null)
}

export function stopEntry(entry: TimeEntry, now: number): TimeEntry {
  return { ...entry, end_at: now, duration_ms: Math.max(0, now - entry.start_at), updated_at: now }
}

export interface StartPlan {
  stop: TimeEntry[]
  start: TimeEntry | null
}

export interface StartOpts {
  description?: string | null
  billable?: 0 | 1
}

/** Single running timer rule: starting a task stops every other running entry. */
export function planStart(
  entries: TimeEntry[],
  itemId: string | null,
  now: number,
  newId: string,
  opts: StartOpts = {},
): StartPlan {
  const running = runningEntries(entries)
  if (running.some((e) => e.item_id === itemId)) return { stop: [], start: null }
  return {
    stop: running.map((e) => stopEntry(e, now)),
    start: {
      id: newId,
      item_id: itemId,
      start_at: now,
      end_at: null,
      duration_ms: null,
      description: opts.description ?? null,
      billable: opts.billable ?? 0,
      source: 'timer',
      created_at: now,
      updated_at: now,
      deleted_at: null,
    },
  }
}

/** The finished entry that ended last. */
export function lastFinished(entries: TimeEntry[]): TimeEntry | undefined {
  return entries
    .filter((e) => e.end_at !== null && e.deleted_at === null)
    .reduce<TimeEntry | undefined>((a, b) => (a && a.end_at! >= b.end_at! ? a : b), undefined)
}

/** Alt+Shift+, : a new timer on the last entry's task, notes and billable flag. */
export function planResume(entries: TimeEntry[], now: number, newId: string): StartPlan {
  const last = lastFinished(entries)
  if (!last) return { stop: [], start: null }
  return planStart(entries, last.item_id, now, newId, {
    description: last.description,
    billable: last.billable,
  })
}

/** Alt+Shift+. : stop the running timer, or start one without a task. */
export function planToggle(entries: TimeEntry[], now: number, newId: string): StartPlan {
  const running = runningEntries(entries)
  if (running.length > 0) return { stop: running.map((e) => stopEntry(e, now)), start: null }
  return planStart(entries, null, now, newId)
}

export function trackedMs(entries: TimeEntry[], now: number): number {
  return entries.reduce((sum, e) => {
    if (e.deleted_at !== null) return sum
    if (e.end_at === null) return sum + Math.max(0, now - e.start_at)
    return sum + (e.duration_ms ?? Math.max(0, e.end_at - e.start_at))
  }, 0)
}

export interface DayGroup {
  key: string
  dayStart: number
  totalMs: number
  entries: TimeEntry[]
}

/** Entries by the local day they started, newest day first, each day newest entry first. */
export function groupByDay(entries: TimeEntry[], now: number): DayGroup[] {
  const days = new Map<string, DayGroup>()
  for (const e of entries) {
    if (e.deleted_at !== null) continue
    const d = new Date(e.start_at)
    const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
    const g = days.get(key) ?? {
      key,
      dayStart: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
      totalMs: 0,
      entries: [],
    }
    g.entries.push(e)
    g.totalMs += trackedMs([e], now)
    days.set(key, g)
  }
  return [...days.values()]
    .sort((a, b) => b.dayStart - a.dayStart)
    .map((g) => ({ ...g, entries: g.entries.sort((a, b) => b.start_at - a.start_at) }))
}

export interface EntryTimes {
  start: number
  end: number
}

/**
 * Typed duration moves the end, or with `endAt` ends there and moves the start (a new entry ends
 * now; an edited one keeps its end, like ClickUp). A typed range sets both ends on the form's day.
 */
export function applyEntryText(
  text: string,
  form: EntryTimes,
  dayStartMs: number,
  dayMs?: number,
  endAt?: number,
): EntryTimes | null {
  const range = parseTimeRange(text)
  if (range) return rangeToTimes(range, dayStartMs)
  // A bare number is hours, as in ClickUp's "Enter time" ("45" is 45h).
  const ms = parseDuration(text, dayMs, 'hours')
  if (ms === null) return null
  // `endAt` (a new entry): the duration ends there, like ClickUp's "1h 30m" ending now.
  return endAt === undefined
    ? { start: form.start, end: form.start + ms }
    : { start: endAt - ms, end: endAt }
}

export function remainingLabel(
  item: Pick<Item, 'start_at' | 'due_at'> & { status?: Item['status'] },
  now: number,
): string | null {
  if (item.start_at === null || item.due_at === null || (item.status && isClosed(item.status)))
    return null
  const left = item.due_at - Math.max(now, item.start_at)
  return left >= 0 ? `${formatDuration(left)} left` : `${formatDuration(-left)} over`
}

interface Node {
  id: string
  parent_item_id: string | null
  deleted_at: number | null
}

/** Ids of every nested subtask under `rootId`. */
export function subtaskIds(items: Node[], rootId: string): Set<string> {
  const out = new Set<string>()
  const queue = [rootId]
  while (queue.length) {
    const cur = queue.pop()!
    for (const i of items) {
      if (i.parent_item_id === cur && i.deleted_at === null && !out.has(i.id)) {
        out.add(i.id)
        queue.push(i.id)
      }
    }
  }
  return out
}

/** Time tracked on the task itself and, rolled up, on all its subtasks. */
export function trackedWithSubtasks(
  entries: TimeEntry[],
  items: Node[],
  itemId: string,
  now: number,
): { own: number; subtasks: number } {
  const subs = subtaskIds(items, itemId)
  return {
    own: trackedMs(
      entries.filter((e) => e.item_id === itemId),
      now,
    ),
    subtasks: trackedMs(
      entries.filter((e) => e.item_id !== null && subs.has(e.item_id)),
      now,
    ),
  }
}

/** Scrolling down tucks the floating button away; scrolling up, or a moment of rest, brings it back. */
export function nextTuck(tucked: boolean, dy: number): boolean {
  if (dy > 4) return true
  if (dy < -4) return false
  return tucked
}
