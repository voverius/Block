export const QUARTER = 15 * 60_000
const DAY_MIN = 1440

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

/** Dates for an item dropped from a list onto the grid or the all day row. */
export function scheduleRange(i: Schedulable, at: number, allDay: boolean): Dates {
  if (allDay) {
    const start = dayStart(at)
    return { start_at: start, due_at: addDays(start, 1) }
  }
  const own = i.start_at !== null && i.due_at !== null ? i.due_at - i.start_at : 0
  const len = own >= QUARTER && own < 86_400_000 ? own : defaultLength(i)
  const start = snap(at)
  return { start_at: start, due_at: start + len }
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

/** Initial scroll position: 07:40 unless that hides the current time. */
export function scrollTimeFor(nowMin: number, visibleMin: number): string {
  const top = 460
  if (nowMin <= top + visibleMin - 30) return clock(top)
  const shifted = nowMin - Math.floor((visibleMin * 2) / 3)
  return clock(Math.max(0, Math.min(shifted, DAY_MIN - visibleMin)))
}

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
