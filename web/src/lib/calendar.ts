import { dayWords, monthYearWords, rangeWords } from './dayFormat'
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
  /** ClickUp's "has a time" of each date on imported rows: 0 is a date without a time. */
  start_has_time?: 0 | 1 | null
  due_has_time?: 0 | 1 | null
  /** Null on a task made in Block, whose flags are only the database default. */
  clickup_id?: string | null
}

/**
 * Whether a date has a clock time. An explicit flag of 1 says so, midnight included; an
 * imported date flagged 0 has none (ClickUp keeps such dates at 4:00); otherwise a date has a
 * time unless it is at midnight.
 */
export function dateHasClock(i: Dates, which: 'start' | 'due'): boolean {
  const ms = which === 'start' ? i.start_at : i.due_at
  const flag = which === 'start' ? i.start_has_time : i.due_has_time
  if (ms === null) return false
  if (flag === 1) return true
  if (flag === 0 && i.clickup_id !== null) return false
  return dayStart(ms) !== ms
}

/**
 * The time flags to write with new dates when the writer did not say: a date given a new clock
 * time other than midnight has a time; a day shift, or a move onto midnight, keeps the flag
 * (only the time picker and the All day row say a date has no time). Only rows that carry the
 * flags get them.
 */
export function timeFlags(
  cur: Dates,
  patch: Partial<Dates>,
): Partial<Pick<Dates, 'start_has_time' | 'due_has_time'>> {
  const out: Partial<Pick<Dates, 'start_has_time' | 'due_has_time'>> = {}
  const clock = (ms: number) => ms - dayStart(ms)
  for (const k of ['start', 'due'] as const) {
    const flag = `${k}_has_time` as const
    const v = patch[`${k}_at`]
    const was = cur[`${k}_at`]
    if (cur[flag] === undefined || patch[flag] !== undefined || v === undefined || v === null)
      continue
    if (was !== null && clock(was) === clock(v)) continue
    if (dayStart(v) !== v && cur[flag] !== 1) out[flag] = 1
  }
  return out
}
interface Schedulable extends Dates {
  time_estimate_ms: number | null
}

export interface Span {
  start: number
  end: number
  allDay: boolean
  /**
   * A single timed date (a start or a due date alone, or both at one moment): a marker at that
   * time with no length. The other date stays unset.
   */
  point?: 'start' | 'due'
}

/** Where an item sits on the calendar, or null when it has no dates. */
export function itemSpan(i: Dates): Span | null {
  const { start_at: s, due_at: d } = i
  if (s === null && d === null) return null
  const one = d ?? s!
  const single = s === null || d === null || d === s
  // ClickUp shows a task with one timed date at its time on the hourly grid.
  if (single && dateHasClock(i, d !== null ? 'due' : 'start')) {
    return { start: one, end: one, allDay: false, point: d === null ? 'start' : 'due' }
  }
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

/**
 * New item dates after the calendar moved or resized its block, with what the drop says about
 * their clock: on the hourly grid each set date has a time, on the All day row none.
 */
export function applyChange(i: Schedulable, ev: Change, old: Span): Dates {
  const flags = (d: { start_at: number | null; due_at: number | null }, timed: boolean): Dates => ({
    ...d,
    ...(d.start_at !== null ? { start_has_time: timed ? 1 : 0 } : {}),
    ...(d.due_at !== null ? { due_has_time: timed ? 1 : 0 } : {}),
  })
  if (old.point && !ev.allDay && ev.start === old.start && ev.end !== null) {
    // Pulling a marker's bottom edge gives it a length: it starts at its moment, due at the edge.
    const due = Math.max(snap(ev.end), old.start + QUARTER)
    return flags({ start_at: old.start, due_at: due }, true)
  }
  if (old.point) {
    // A marker moves its own date (to its day on the all day row); an unset date stays unset.
    const at = ev.allDay ? dayStart(ev.start) : snap(ev.start)
    const d = { start_at: i.start_at === null ? null : at, due_at: i.due_at === null ? null : at }
    return flags(d, !ev.allDay)
  }
  if (ev.allDay !== old.allDay) {
    if (ev.allDay) {
      const start = dayStart(ev.start)
      return flags(
        { start_at: start, due_at: ev.end !== null && ev.end > start ? ev.end : addDays(start, 1) },
        false,
      )
    }
    const start = snap(ev.start)
    const due = ev.end !== null ? snap(ev.end) : start + defaultLength(i)
    return flags({ start_at: start, due_at: due }, true)
  }
  const ds = ev.start - old.start
  const de = (ev.end ?? old.end) - old.end
  const fix = (v: number) => (ev.allDay ? v : snap(v))
  const d = {
    start_at: i.start_at === null ? null : fix(i.start_at + ds),
    due_at: i.due_at === null ? null : fix(i.due_at + de),
  }
  // A move along the All day row keeps each date's own clock and flag.
  return ev.allDay ? d : flags(d, true)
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

/** "Sat 19 Dec" in the Settings time zone. */
export function shortDay(ms: number): string {
  return dayWords(wall(ms), { year: false })
}

/**
 * Range label (Settings zone): "14 – 20 December", "28 December – 3 January", "Saturday 19
 * December" for a day and "December 2026" for a month; the year shows outside the current one.
 */
export function calendarTitle(
  view: string,
  start: number,
  end: number,
  now: number = Date.now(),
): string {
  const thisYear = wall(now).y
  if (view === 'dayGridMonth') {
    const mid = wall(start + (end - start) / 2)
    return monthYearWords(mid.y, mid.m)
  }
  const a = wall(start)
  if (view === 'timeGridDay') return dayWords(a, { weekday: 'long', month: 'long', year: thisYear })
  return rangeWords(a, wall(addDays(end, -1)), { month: 'long', year: thisYear })
}

/**
 * The period on the TimeNav date button (design-r8 B): `Sunday 27 December`, `21 – 27
 * December 2026`, `December 2026`; `short` for phones: `Sun 27 Dec`, `21 – 27 Dec`.
 * `end` is exclusive; a day outside the current year names it.
 */
export function periodLabel(
  view: string,
  start: number,
  end: number,
  now: number = Date.now(),
  short = false,
): string {
  const month = short ? 'short' : 'long'
  if (view === 'dayGridMonth') {
    const mid = wall(start + (end - start) / 2)
    return monthYearWords(mid.y, mid.m, month)
  }
  const a = wall(start)
  if (view === 'timeGridDay')
    return dayWords(a, {
      weekday: short ? 'short' : 'long',
      month,
      year: short ? false : wall(now).y,
    })
  return rangeWords(a, wall(addDays(end, -1)), { month, year: short ? false : true })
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
 * A zoom level: the whole day in the grid, Fit (100%), or another percentage of the Fit height
 * in steps of 10. All are relative to the screen, so the order holds on any screen.
 */
export type CalZoom = 'day' | 'fit' | number
const ZOOM_STEP = 10
const ZOOM_MAX = 300
/** The levels stored before the 10% steps: multiples of Fit, and older half hour heights (px). */
const OLD_ZOOMS = new Map<unknown, CalZoom>([
  [0.75, 80],
  [1.25, 130],
  [1.5, 150],
  [2, 200],
  [3, 300],
  [48, 130],
  [64, 150],
  [96, 200],
])

/** A stored value as a zoom level; anything unknown is `fit`. */
export function parseZoom(v: unknown): CalZoom {
  if (v === 'day') return v
  const step = typeof v === 'number' && v > 0 && v <= ZOOM_MAX && v !== 100 && v % ZOOM_STEP === 0
  return step ? v : (OLD_ZOOMS.get(v) ?? 'fit')
}

export interface ZoomLevel {
  zoom: CalZoom
  /** The hour height, a half hour in whole layout units (1/64px) so rows do not drift. */
  px: number
}

const layoutHour = (px: number) => Math.floor(px * 32) / 32

/**
 * The levels of this screen, smallest first. `dayPx` is the hour that puts all 24 in the grid:
 * the whole day shows only under Fit, and the steps start above the percentage it reads.
 */
export function zoomLevels(fitPx: number, dayPx: number): ZoomLevel[] {
  const fit = layoutHour(fitPx)
  const day = layoutHour(dayPx)
  const below = day < fit
  const levels: ZoomLevel[] = below ? [{ zoom: 'day', px: day }] : []
  for (let p = below ? zoomPercent(day, fit) + ZOOM_STEP : 100; p <= ZOOM_MAX; p += ZOOM_STEP)
    levels.push(p === 100 ? { zoom: 'fit', px: fit } : { zoom: p, px: layoutHour((p * fit) / 100) })
  return levels
}

/** The level shown for a stored one: a level this screen lacks gives way to its neighbour. */
export function zoomLevel(zoom: CalZoom, levels: ZoomLevel[]): ZoomLevel {
  const find = (z: CalZoom) => levels.find((l) => l.zoom === z)
  const small = typeof zoom === 'number' && zoom < 100
  return find(zoom) ?? (small ? find('day') : undefined) ?? find('fit')!
}

/** The next zoom level in (+1) or out (-1); the ends stay put. */
export function stepZoom(zoom: CalZoom, dir: 1 | -1, levels: ZoomLevel[]): CalZoom {
  const i = levels.indexOf(zoomLevel(zoom, levels)) + dir
  return levels[Math.max(0, Math.min(levels.length - 1, i))]!.zoom
}

export interface Shown {
  /** The calendar's own date: a picked day, or today, not the start of its period. */
  date: number
  /** The period held today. */
  here: boolean
  /** Midnight of that today. */
  today: number
}
/** A new day has started under a period that held the old one. */
export const dayTurned = (s: Shown, now: number): boolean => s.here && s.today !== dayStart(now)
/** The date to open again; undefined is today: a new day never keeps showing the old one. */
export const reopenDate = (s: Shown, now: number): number | undefined =>
  dayTurned(s, now) ? undefined : s.date

/** A day picked on the Overview, and the today it was picked on. */
export interface Picked {
  day: number
  on: number
}
/** The picked day; null is today. A day picked ahead is today's once today reaches it. */
export const pickedDay = (p: Picked | null, today: number): number | null =>
  !p || (p.day > p.on && today >= p.day) ? null : p.day

/** A day header's colour: a public holiday is red like Sunday, on a Saturday too. */
export const dayKind = (weekday: number, holiday: boolean): 'holiday' | 'sat' | 'sun' | '' =>
  holiday ? 'holiday' : weekday === 6 ? 'sat' : weekday === 0 ? 'sun' : ''

/**
 * The range a click on the grid creates: the 30-minute slot under the pointer, exactly what the
 * hover highlight shows, or the whole day on the all day band (design-r8 C10).
 */
export function slotRange(
  start: number,
  allDay: boolean,
): { start: number; end: number; allDay: boolean } {
  return { start, end: start + (allDay ? 86_400_000 : 1_800_000), allDay }
}

/**
 * The zoom as a percentage of the Fit height on this screen (`hourPx` is the zoomed hour,
 * `fitPx` the Fit hour), rounded to 10%; only Fit itself reads 100%.
 */
export function zoomPercent(hourPx: number, fitPx: number): number {
  const pct = Math.round(((hourPx / Math.max(1, fitPx)) * 100) / ZOOM_STEP) * ZOOM_STEP
  return hourPx < fitPx ? Math.max(ZOOM_STEP, Math.min(100 - ZOOM_STEP, pct)) : pct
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

/** Where a marker's drawn block ends: a quarter hour on, within its own day. */
export const markerEnd = (at: number) => Math.min(at + QUARTER, addDays(dayStart(at), 1))

/** A single timed date's text: its time on the block, "Due 9:00" or "Starts 9:00" in full. */
export function markerTimes(
  at: number,
  point: 'start' | 'due',
  h24: boolean,
): { start: string; end: string; full: string } {
  const t = fmtTime(at, h24)
  return { start: t, end: '', full: `${point === 'due' ? 'Due' : 'Starts'} ${t}` }
}

/** The hours a day opens on, in minutes: 6:00 to 20:00. The working hours only shade the grid. */
export const DAY_VIEW = { from: 6 * 60, to: 20 * 60 }

/** The Fit hour height: the window fills the scroller exactly; below 20px an hour it scrolls. */
export const fitHourPx = (clientHeight: number, from: number, to: number) =>
  Math.max(20, clientHeight / (Math.max(30, to - from) / 60))

/**
 * A calendar block's layout by its drawn height (design A): one line under 40px, then title
 * over range. A block of 30 minutes or less always reads as one line ("Gym 7:00").
 */
export const blockLayout = (heightPx: number, durationMin: number): BlockMode =>
  heightPx < 22 ? 'tiny' : heightPx < 40 || durationMin <= 30 ? 'one' : 'two'

interface Extent {
  top: number
  bottom: number
}

/** Least visible height (px) for a block to count as in view; less and it is past the fold. */
const FOLD_MIN_PX = 12

/** The blocks of a column past the fold of the view `viewTop`..`viewBottom` (px). */
export function foldOf<T extends Extent>(
  blocks: T[],
  viewTop: number,
  viewBottom: number,
): { above: T[]; below: T[] } {
  const above: T[] = []
  const below: T[] = []
  for (const b of blocks) {
    const seen = Math.min(b.bottom, viewBottom) - Math.max(b.top, viewTop)
    if (seen >= FOLD_MIN_PX) continue
    if (b.top < viewTop) above.push(b)
    else below.push(b)
  }
  return { above, below }
}

/** The scroll position that brings the nearest hidden block 28px inside the edge. */
export function foldTarget(hidden: Extent[], side: 'above' | 'below', viewHeight: number): number {
  if (side === 'above') return Math.max(...hidden.map((b) => b.top)) - 28
  const near = hidden.reduce((a, b) => (b.top < a.top ? b : a))
  return Math.min(near.bottom + 28 - viewHeight, near.top - 28)
}
