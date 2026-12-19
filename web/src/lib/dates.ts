import { pad2 } from './format'
import { clockText, type TimeFormat } from './settings'

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

export const startOfDay = (ms: number) => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}
const addDays = (ms: number, n: number) => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime()
}
const dow = (ms: number) => new Date(ms).getDay()

export interface QuickPick {
  key: string
  label: string
  at: number
}

/** The quick list of ClickUp's date picker. Only "Later" carries a time of day. */
export function quickPicks(now: number): QuickPick[] {
  const today = startOfDay(now)
  const later = new Date(now + 2 * 3_600_000)
  later.setMinutes(Math.round(later.getMinutes() / 5) * 5, 0, 0)
  const weekend = addDays(today, (6 - dow(today) + 7) % 7)
  const nextWeek = addDays(today, (8 - dow(today)) % 7 || 7)
  const nextWeekend = addDays(nextWeek, 5)
  const weekendStarted = dow(today) === 0 || dow(today) === 6
  return [
    { key: 'today', label: 'Today', at: today },
    { key: 'later', label: 'Later', at: later.getTime() },
    { key: 'tomorrow', label: 'Tomorrow', at: addDays(today, 1) },
    ...(weekendStarted ? [] : [{ key: 'weekend', label: 'This weekend', at: weekend }]),
    { key: 'nextweek', label: 'Next week', at: nextWeek },
    { key: 'nextweekend', label: 'Next weekend', at: nextWeekend },
    { key: '2weeks', label: '2 weeks', at: addDays(today, 14) },
    { key: '4weeks', label: '4 weeks', at: addDays(today, 28) },
    { key: '8weeks', label: '8 weeks', at: addDays(today, 56) },
  ]
}

/** `day` (any time that day) combined with the time of day of `current`, midnight if none. */
export function withDay(current: number | null, day: number): number {
  const d = new Date(day)
  const t = current === null ? null : new Date(current)
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    t?.getHours() ?? 0,
    t?.getMinutes() ?? 0,
  ).getTime()
}

export function withTime(day: number, minutes: number): number {
  const d = new Date(day)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minutes).getTime()
}

/** Whole weeks covering the month (month is 0-based), Monday-first unless `weekStart` is 0. */
export function monthGrid(year: number, month: number, weekStart: 0 | 1 = 1): number[] {
  const first = new Date(year, month, 1).getTime()
  const start = addDays(first, -((dow(first) + 7 - weekStart) % 7))
  const last = new Date(year, month + 1, 0).getTime()
  const weeks = Math.ceil(((last - start) / 86_400_000 + 1) / 7 - 0.01)
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
}

export const hhmm = (ms: number) => {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export const hasTime = (ms: number) => hhmm(ms) !== '00:00'

/** "Today 16:00", "Tomorrow", "Fri 25 Dec 09:05": one compact line; a midnight time is left out. */
export function formatChip(ms: number | null, now: number): string {
  if (ms === null) return ''
  const diff = Math.round((startOfDay(ms) - startOfDay(now)) / 86_400_000)
  const d = new Date(ms)
  const day =
    diff === 0
      ? 'Today'
      : diff === 1
        ? 'Tomorrow'
        : diff === -1
          ? 'Yesterday'
          : `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`
  return hasTime(ms) ? `${day} ${hhmm(ms)}` : day
}

export const monthName = (month: number) => MONTH_NAMES[month]!
export const dayName = (ms: number) => DAY_NAMES[dow(ms)]!

/** "Today", "Tomorrow", "Yesterday", else "Tue 15 Dec", with the year when it is not this one. */
export function dayLabel(ms: number, now: number): string {
  const diff = Math.round((startOfDay(ms) - startOfDay(now)) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  const d = new Date(ms)
  const year = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}${year}`
}

/**
 * A task's dates on one line: "Today 10:30–11:30" within a day, else
 * "Tue 15 Dec 14:45 → Wed 16 Dec 09:00", the clock as set in Settings. A midnight time counts
 * as a date without a time. Empty when there are no dates.
 */
export function formatDateRange(
  start: number | null,
  due: number | null,
  now: number,
  timeFormat: TimeFormat = '24h',
): string {
  const clock = (ms: number) => clockText(ms, timeFormat)
  const part = (ms: number) =>
    hasTime(ms) ? `${dayLabel(ms, now)} ${clock(ms)}` : dayLabel(ms, now)
  if (start === null) return due === null ? '' : part(due)
  if (due === null) return `Starts ${part(start)}`
  if (startOfDay(start) !== startOfDay(due)) return `${part(start)} → ${part(due)}`
  if (start === due || (!hasTime(start) && !hasTime(due))) return part(due)
  return `${dayLabel(start, now)} ${clock(start)}–${clock(due)}`
}

export interface NaturalDate {
  at: number
  /** False when only a day was typed: the caller keeps the field's own time of day. */
  hasTime: boolean
}

const WEEKDAY_WORDS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const monthIndex = (w: string) => {
  const i = MONTH_NAMES.findIndex((m) => w.startsWith(m.toLowerCase()))
  return i >= 0 && w.length >= 3 ? i : -1
}
const weekdayIndex = (w: string) => {
  const i = WEEKDAY_WORDS.findIndex((d) => w.startsWith(d))
  return i >= 0 && w.length >= 3 ? i : -1
}

/** Minutes after midnight of "3pm", "15:00", "9:30 am", "noon", "midnight"; else null. */
function clockOf(text: string): number | null {
  if (text === 'noon') return 720
  if (text === 'midnight') return 0
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(text)
  if (!m || (!m[2] && !m[3])) return null
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  if (min > 59) return null
  if (m[3]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (m[3].startsWith('p') ? 12 : 0)
  }
  return h > 23 ? null : h * 60 + min
}

const validDay = (y: number, m: number, d: number) => {
  const t = new Date(y, m, d)
  return t.getMonth() === m && t.getDate() === d ? t.getTime() : null
}

/** The day part of typed text, or null. Month-day dates are the next such date, today included. */
function dayOf(text: string, now: number): { day: number; at?: number } | null {
  const today = startOfDay(now)
  const n = new Date(today)
  if (text === '' || text === 'today' || text === 'tod') return { day: today }
  if (['tomorrow', 'tmr', 'tom', 'tmrw'].includes(text)) return { day: addDays(today, 1) }
  if (text === 'yesterday') return { day: addDays(today, -1) }
  if (text === 'next week') return { day: addDays(today, (8 - dow(today)) % 7 || 7) }
  if (text === 'next month')
    return { day: new Date(n.getFullYear(), n.getMonth() + 1, n.getDate()).getTime() }
  const rel = /^(?:in\s+)?(\d+)\s*(d|days?|w|weeks?|m|months?|h|hrs?|hours?)$/.exec(text)
  if (rel && (text.startsWith('in') || /^\d+[dwm]$/.test(text))) {
    const k = Number(rel[1])
    const u = rel[2]![0]
    if (u === 'h') return { day: today, at: Math.floor(now / 60_000) * 60_000 + k * 3_600_000 }
    if (u === 'd') return { day: addDays(today, k) }
    if (u === 'w') return { day: addDays(today, 7 * k) }
    return { day: new Date(n.getFullYear(), n.getMonth() + k, n.getDate()).getTime() }
  }
  const wd = /^(next\s+)?([a-z]+)$/.exec(text)
  if (wd && weekdayIndex(wd[2]!) >= 0) {
    const ahead = (weekdayIndex(wd[2]!) - dow(today) + 7) % 7
    return { day: addDays(today, wd[1] ? ahead || 7 : ahead) }
  }
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  if (iso) {
    const d = validDay(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
    return d === null ? null : { day: d }
  }
  let day: number | null = null
  let month = -1
  let year: number | null = null
  const dm = /^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?(?:\s+(\d{4}))?$/.exec(text)
  const md = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?$/.exec(text)
  const slash = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(text)
  if (dm) [day, month, year] = [Number(dm[1]), monthIndex(dm[2]!), dm[3] ? Number(dm[3]) : null]
  else if (md)
    [day, month, year] = [Number(md[2]), monthIndex(md[1]!), md[3] ? Number(md[3]) : null]
  else if (slash) {
    ;[day, month, year] = [
      Number(slash[1]),
      Number(slash[2]) - 1,
      slash[3] ? Number(slash[3]) : null,
    ]
  }
  if (day === null || month < 0 || month > 11) return null
  if (year !== null) {
    const d = validDay(year, month, day)
    return d === null ? null : { day: d }
  }
  for (let y = n.getFullYear(); y <= n.getFullYear() + 4; y++) {
    const d = validDay(y, month, day)
    if (d !== null && d >= today) return { day: d }
  }
  return null
}

/**
 * A date typed into a Start or Due field, read like ClickUp: "tomorrow 3pm", "in 3 days 5pm",
 * "fri", "next fri", "25 dec", "dec 25 14:30", "2w", "3pm" (today). Null when unreadable.
 */
export function parseNaturalDate(text: string, now: number): NaturalDate | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ')
  if (!t) return null
  const whole = dayOf(t, now)
  if (whole)
    return whole.at === undefined
      ? { at: whole.day, hasTime: false }
      : { at: whole.at, hasTime: true }
  const m = /^(.*?)(?:\s+at)?\s*(noon|midnight|\d{1,2}(?::\d{2})?\s*(?:am|pm|a|p)?)$/.exec(t)
  if (!m) return null
  const min = clockOf(m[2]!.trim())
  const d = dayOf(m[1]!.replace(/\s+at$/, '').trim(), now)
  if (min === null || !d || d.at !== undefined) return null
  return { at: withTime(d.day, min), hasTime: true }
}

/** "Tomorrow at 15:00" or "Fri 25 Dec": the suggestion shown under a typed date. */
export function describeNaturalDate(
  d: NaturalDate,
  now: number,
  timeFormat: TimeFormat = '24h',
): string {
  return d.hasTime
    ? `${dayLabel(d.at, now)} at ${clockText(d.at, timeFormat)}`
    : dayLabel(d.at, now)
}

/**
 * A date change that keeps Start before Due the way ClickUp does: a start past the due date
 * clears the due date, and a due date before the start clears the start.
 */
export function orderDates(
  cur: { start_at: number | null; due_at: number | null },
  patch: { start_at?: number | null; due_at?: number | null },
): { start_at?: number | null; due_at?: number | null } {
  const start = patch.start_at === undefined ? cur.start_at : patch.start_at
  const due = patch.due_at === undefined ? cur.due_at : patch.due_at
  if (start === null || due === null || start <= due) return patch
  if (patch.start_at !== undefined && patch.due_at === undefined) return { ...patch, due_at: null }
  if (patch.due_at !== undefined && patch.start_at === undefined)
    return { ...patch, start_at: null }
  return patch
}
