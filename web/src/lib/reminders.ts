import { parseDuration, parseTimeOfDay } from './duration'
import type { Item, Reminder } from './types'

export type { Reminder } from './types'
export type ReminderItem = Pick<
  Item,
  'id' | 'name' | 'start_at' | 'due_at' | 'status' | 'deleted_at'
>

const DEFAULT_HOUR = 9 * 60

function dayAt(now: number, plusDays: number, min: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plusDays, 0, min).getTime()
}

/**
 * "in 10m", "tomorrow 9am", "today 18:00", "at 16:00", "9am" (next time it occurs) and
 * "2027-01-05 08:15". A bare "tomorrow" means 09:00. Null when it is not understood.
 */
export function parseReminderWhen(text: string, now: number): number | null {
  const t = text.trim().toLowerCase()
  if (!t) return null
  const rel = /^in\s+(.+)$/.exec(t)
  if (rel) {
    const ms = parseDuration(rel[1]!)
    return ms === null || ms === 0 ? null : now + ms
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:\s+(.+))?$/.exec(t)
  if (iso) {
    const min = iso[4] === undefined ? DEFAULT_HOUR : parseTimeOfDay(iso[4])
    if (min === null) return null
    return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 0, min).getTime()
  }
  const day = /^(today|tomorrow)(?:\s+(?:at\s+)?(.+))?$/.exec(t)
  if (day) {
    const min = day[2] === undefined ? DEFAULT_HOUR : parseTimeOfDay(day[2])
    return min === null ? null : dayAt(now, day[1] === 'tomorrow' ? 1 : 0, min)
  }
  const clock = /^(?:at\s+)?(.+)$/.exec(t)
  const min = clock ? parseTimeOfDay(clock[1]!) : null
  if (min === null) return null
  const today = dayAt(now, 0, min)
  return today > now ? today : dayAt(now, 1, min)
}

/** When the reminder should fire, or null while the task it hangs on has no such date. */
export function triggerTime(r: Reminder, item: ReminderItem | undefined): number | null {
  if (r.kind === 'at') return r.at_ms
  const base = item ? (r.kind === 'before_start' ? item.start_at : item.due_at) : null
  return base === null ? null : base - r.offset_ms
}

export function dueReminders(
  list: Reminder[],
  items: Map<string, ReminderItem>,
  now: number,
): Reminder[] {
  return list.filter((r) => {
    if (r.deleted_at !== null || r.fired_at !== null) return false
    const item = r.item_id ? items.get(r.item_id) : undefined
    if (r.kind !== 'at' && (!item || item.deleted_at !== null || item.status === 'complete')) {
      return false
    }
    const t = triggerTime(r, item)
    return t !== null && t <= now
  })
}

export interface ReminderSpec {
  title?: string
  kind?: Reminder['kind']
  /** Absolute time for kind `at`. */
  at?: number
  /** Milliseconds before the task start or due date. */
  offset?: number
}

/**
 * Calendar context menu entry point: `remindMe(itemId, { at })` or
 * `remindMe(itemId, { kind: 'before_start', offset: 600_000 })`.
 */
export async function remindMe(itemId: string | null, spec: ReminderSpec): Promise<Reminder> {
  const { createReminder } = await import('../data/tracking')
  return createReminder(itemId, spec)
}

/** Presets for a "Remind me" menu. */
export const REMIND_PRESETS: { label: string; spec: (now: number) => ReminderSpec }[] = [
  { label: 'In 15 minutes', spec: (now) => ({ at: now + 15 * 60_000 }) },
  { label: 'In 1 hour', spec: (now) => ({ at: now + 3_600_000 }) },
  { label: 'Tomorrow 9:00', spec: (now) => ({ at: parseReminderWhen('tomorrow', now)! }) },
  { label: 'At start', spec: () => ({ kind: 'before_start', offset: 0 }) },
  { label: '10 minutes before start', spec: () => ({ kind: 'before_start', offset: 600_000 }) },
  { label: 'At due time', spec: () => ({ kind: 'before_due', offset: 0 }) },
]
