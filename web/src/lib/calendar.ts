export const QUARTER = 15 * 60_000
const DAY_MS = 86_400_000

export const snap = (ms: number, step = QUARTER) => Math.round(ms / step) * step

export const dayStart = (ms: number) => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

export const addDays = (ms: number, n: number) => {
  const d = new Date(ms)
  return new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate() + n,
    d.getHours(),
    d.getMinutes(),
    d.getSeconds(),
    d.getMilliseconds(),
  ).getTime()
}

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
  const y = date.getFullYear()
  const day = dayNumber(y, date.getMonth(), date.getDate())
  const monday = day - mondayIndex(y, date.getMonth(), date.getDate())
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
  const d = new Date(ms)
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (h24) return `${d.getHours()}:${mm}`
  const h = d.getHours() % 12 || 12
  return `${h}:${mm}${d.getHours() < 12 ? 'am' : 'pm'}`
}

export const fmtRange = (a: number, b: number, h24: boolean) =>
  `${fmtTime(a, h24)}-${fmtTime(b, h24)}`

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

const long = (ms: number, o: Intl.DateTimeFormatOptions) =>
  new Date(ms).toLocaleDateString('en-US', o)

/** Toolbar title: "December 14 - December 20", "Friday, December 18" or "December 2026". */
export function calendarTitle(view: string, start: number, end: number): string {
  if (view === 'dayGridMonth') {
    const mid = start + (end - start) / 2
    return long(mid, { month: 'long', year: 'numeric' })
  }
  if (view === 'timeGridDay') return long(start, { weekday: 'long', month: 'long', day: 'numeric' })
  const md = { month: 'long', day: 'numeric' } as const
  return `${long(start, md)} - ${long(addDays(end, -1), md)}`
}

/** The calendar view a fresh install opens: a day on phones, where a week is unreadable. */
export const defaultCalendarView = (narrow: boolean) =>
  narrow ? ('timeGridDay' as const) : ('timeGridWeek' as const)
