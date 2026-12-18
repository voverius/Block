import { pad2 } from './format'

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
  const weekend = dow(today) === 0 ? today : addDays(today, (6 - dow(today) + 7) % 7)
  const nextWeek = addDays(today, (8 - dow(today)) % 7 || 7)
  const nextWeekend = addDays(nextWeek, 5)
  return [
    { key: 'today', label: 'Today', at: today },
    { key: 'later', label: 'Later', at: later.getTime() },
    { key: 'tomorrow', label: 'Tomorrow', at: addDays(today, 1) },
    { key: 'weekend', label: 'This weekend', at: weekend },
    { key: 'nextweek', label: 'Next week', at: nextWeek },
    { key: 'nextweekend', label: 'Next weekend', at: nextWeekend },
    { key: '2weeks', label: '2 weeks', at: addDays(today, 14) },
    { key: '4weeks', label: '4 weeks', at: addDays(today, 28) },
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

/** Whole Monday-first weeks covering the month (month is 0-based). */
export function monthGrid(year: number, month: number): number[] {
  const first = new Date(year, month, 1).getTime()
  const start = addDays(first, -((dow(first) + 6) % 7))
  const last = new Date(year, month + 1, 0).getTime()
  const weeks = Math.ceil(((last - start) / 86_400_000 + 1) / 7 - 0.01)
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
}

export const hhmm = (ms: number) => {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export const hasTime = (ms: number) => hhmm(ms) !== '00:00'

/** "Today, 16:00", "Tomorrow", "Fri, 25 Dec, 09:05"; a midnight time is left out. */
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
          : `${DAY_NAMES[d.getDay()]}, ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`
  return hasTime(ms) ? `${day}, ${hhmm(ms)}` : day
}

export const monthName = (month: number) => MONTH_NAMES[month]!
export const dayName = (ms: number) => DAY_NAMES[dow(ms)]!
