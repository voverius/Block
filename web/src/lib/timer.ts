import type { Item, TimeEntry } from './types'
import { formatDuration } from './format'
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

/** Single running timer rule: starting a task stops every other running entry. */
export function planStart(
  entries: TimeEntry[], itemId: string, now: number, newId: string,
): StartPlan {
  const running = runningEntries(entries)
  if (running.some((e) => e.item_id === itemId)) return { stop: [], start: null }
  return {
    stop: running.map((e) => stopEntry(e, now)),
    start: {
      id: newId, item_id: itemId, start_at: now, end_at: null, duration_ms: null,
      description: null, billable: 0, source: 'timer', created_at: now, updated_at: now,
      deleted_at: null,
    },
  }
}

export function remainingLabel(
  item: Pick<Item, 'start_at' | 'due_at'> & { status?: Item['status'] }, now: number,
): string | null {
  if (item.start_at === null || item.due_at === null || (item.status && isClosed(item.status))) return null
  const left = item.due_at - Math.max(now, item.start_at)
  return left >= 0 ? `${formatDuration(left)} left` : `${formatDuration(-left)} over`
}
