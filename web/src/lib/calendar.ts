import { wall, zoneAddDays, zoneDayStart } from './zone'

export const QUARTER = 15 * 60_000
const DAY_MS = 86_400_000

export const snap = (ms: number, step = QUARTER) => Math.round(ms / step) * step

/** Midnight of the day of `ms` in the Settings time zone. */
export const dayStart = (ms: number) => zoneDayStart(ms)

/** The same wall-clock time `n` days later in the Settings time zone. */
export const addDays = (ms: number, n: number) => zoneAddDays(ms, n)

/** Days since the epoch of a local calendar date, free of DST shifts. */
const dayNumber = (y: number, m: number, d: number) => Math.floor(Date.UTC(y, m, d) / DAY_MS)
/** 0 = Monday ... 6 = Sunday. */
const mondayIndex = (y: number, m: number, d: number) =>
  (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7

/**
 * Week number counted from 1 January: week 1 is the Monday-start week that contains 1 January
 * (so it may begin in December), and weeks run Monday to Sunday. A week belongs to the year
 * of its Sunday, so the week with 1 January is always week 1 of the new year.
 */
export function weekNumber(date: Date): number {
  const w = wall(date.getTime())
  const y = w.y
  const day = dayNumber(y, w.m, w.d)
  const monday = day - mondayIndex(y, w.m, w.d)
  const year = new Date((monday + 6) * DAY_MS).getUTCFullYear()
  const week1 = dayNumber(year, 0, 1) - mondayIndex(year, 0, 1)
  return (monday - week1) / 7 + 1
}

export const isClosed = (status: string) => status === 'complete' || status === 'cancelled'

interface Dates {
  start_at: number | null
  due_at: number | null
}
interface Schedulable extends Dates {
  time_estimate_ms: number | null
}

export interface Span {
  start: number
  end: number
  allDay: boolean
}

/** Where an item sits on the calendar, or null when it has no dates. */
export function itemSpan(i: Dates): Span | null {
  const { start_at: s, due_at: d } = i
  if (s === null && d === null) return null
  const one = s ?? d!
  if (s === null || d === null || d <= s) {
    return { start: dayStart(one), end: addDays(dayStart(one), 1), allDay: true }
  }
  const aligned = dayStart(s) === s && dayStart(d) === d
  if (aligned || addDays(s, 1) <= d) {
    const end = dayStart(d) === d ? d : addDays(dayStart(d), 1)
    return { start: dayStart(s), end, allDay: true }
  }
  return { start: s, end: d, allDay: false }
}

export interface Change {
  start: number
  end: number | null
  allDay: boolean
}

const defaultLength = (i: Schedulable) =>
  i.time_estimate_ms !== null && i.time_estimate_ms >= QUARTER ? i.time_estimate_ms : 3_600_000

/** New item dates after the calendar moved or resized its block. */
export function applyChange(i: Schedulable, ev: Change, old: Span): Dates {
  if (ev.allDay !== old.allDay) {
    if (ev.allDay) {
      const start = dayStart(ev.start)
      return {
        start_at: start,
        due_at: ev.end !== null && ev.end > start ? ev.end : addDays(start, 1),
      }
    }
    const start = snap(ev.start)
    return { start_at: start, due_at: ev.end !== null ? snap(ev.end) : start + defaultLength(i) }
  }
  const ds = ev.start - old.start
  const de = (ev.end ?? old.end) - old.end
  const fix = (v: number) => (ev.allDay ? v : snap(v))
  return {
    start_at: i.start_at === null ? null : fix(i.start_at + ds),
    due_at: i.due_at === null ? null : fix(i.due_at + de),
  }
}

export function fmtTime(ms: number, h24: boolean): string {
  const d = wall(ms)
  const mm = String(d.min).padStart(2, '0')
  if (h24) return `${d.h}:${mm}`
  return `${d.h % 12 || 12}:${mm} ${d.h < 12 ? 'am' : 'pm'}`
}

export const fmtRange = (a: number, b: number, h24: boolean) =>
  `${fmtTime(a, h24)}–${fmtTime(b, h24)}`

const clock = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`

/** Room above the first visible block, so its hour label is not cut by the grid's top edge. */
export const SCROLL_MARGIN_MIN = 30

/**
 * Initial scroll position: the working start less a margin, so its label shows in full with room
 * above its blocks; when now is past what that window shows, an hour before now instead.
 */
export function scrollTimeFor(
  nowMin: number,
  workStart: number,
  _workEnd: number,
  visibleMin = 600,
): string {
  const top = Math.max(0, workStart - SCROLL_MARGIN_MIN)
  // Now below the window that opens at the working start: follow it, an hour above.
  const at = nowMin > top + visibleMin - 30 ? nowMin - 60 : top
  return clock(Math.max(0, at))
}

/** How much a calendar block can show: by its height in pixels (60px an hour = 1px a minute). */
export type BlockMode = 'tiny' | 'one' | 'two'

export const blockMode = (heightPx: number): BlockMode =>
  heightPx < 28 ? 'tiny' : heightPx <= 44 ? 'one' : 'two'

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
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "Sat 19 Dec" in the Settings time zone. */
export function shortDay(ms: number): string {
  const w = wall(ms)
  return `${DAYS[w.wd]} ${w.d} ${MONTHS[w.m]!.slice(0, 3)}`
}

/**
 * Range label (Settings zone): "December 14 – 20", "December 28 – January 3", "Saturday,
 * December 19" for a day and "December 2026" for a month.
 */
export function calendarTitle(
  view: string,
  start: number,
  end: number,
  now: number = Date.now(),
): string {
  if (view === 'dayGridMonth') {
    const mid = wall(start + (end - start) / 2)
    return `${MONTHS[mid.m]} ${mid.y}`
  }
  const thisYear = wall(now).y
  const a = wall(start)
  if (view === 'timeGridDay') {
    const long = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
    return `${long[a.wd]}, ${MONTHS[a.m]} ${a.d}${a.y === thisYear ? '' : `, ${a.y}`}`
  }
  const b = wall(addDays(end, -1))
  // The year shows outside the current year, on both ends when the range crosses one.
  if (a.y !== b.y) return `${MONTHS[a.m]} ${a.d}, ${a.y} – ${MONTHS[b.m]} ${b.d}, ${b.y}`
  const year = a.y === thisYear ? '' : `, ${a.y}`
  return a.m === b.m
    ? `${MONTHS[a.m]} ${a.d} – ${b.d}${year}`
    : `${MONTHS[a.m]} ${a.d} – ${MONTHS[b.m]} ${b.d}${year}`
}

/** The calendar view a fresh install opens: a day on phones, where a week is unreadable. */
export const defaultCalendarView = (narrow: boolean) =>
  narrow ? ('timeGridDay' as const) : ('timeGridWeek' as const)

/** The focused window of a day: working start − 1h to working end + 1h, in minutes. */
export function workWindow(workStart: number, workEnd: number): { from: number; to: number } {
  return { from: Math.max(0, workStart - 60), to: Math.min(1440, workEnd + 60) }
}

/**
 * One uniform hour height (screens §1): the window fills `px` when that gives at least `min`
 * pixels an hour (at most `max`); otherwise `min` and the window scrolls.
 */
export function hourHeight(px: number, windowMin: number, min = 40, max = 64): number {
  const hours = Math.max(1, windowMin / 60)
  return Math.max(min, Math.min(max, Math.floor(px / hours)))
}

/**
 * A block's time text: `8:30` + `–9:30`, or for a block ending on a later day `14:45` +
 * ` → next day 9:00`; a later day's part of it reads `→ 9:00` (it continues from before).
 */
export function blockTimes(
  start: number,
  end: number,
  isStart: boolean,
  h24: boolean,
): { start: string; end: string; full: string } {
  const a = fmtTime(start, h24)
  const b = fmtTime(end, h24)
  const days = Math.round((dayStart(end - 1) - dayStart(start)) / DAY_MS)
  if (days <= 0) return { start: a, end: `–${b}`, full: `${a}–${b}` }
  const when = days === 1 ? 'next day' : shortDay(end)
  if (!isStart) return { start: `→ ${b}`, end: '', full: `${a} → ${when} ${b}` }
  return { start: a, end: ` → ${when} ${b}`, full: `${a} → ${when} ${b}` }
}
