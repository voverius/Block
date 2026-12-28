/**
 * The one day-first words style of the app: "Sun 27 Dec 2026", "27 December", "December 2026",
 * "21 – 27 Dec 2026", "28 Dec 2026 – 3 Jan 2027". Never a month before its day, never a comma
 * between the weekday and the day. Every date the app words out goes through here.
 */

export const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const LONG_DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
]
export const SHORT_MONTHS = [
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
export const LONG_MONTHS = [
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

/** A calendar day: month 0-based, `wd` 0 = Sunday (what `wall()` returns). */
export interface DayParts {
  y: number
  m: number
  d: number
  wd: number
}

export type NameStyle = 'short' | 'long'
const monthName = (m: number, style: NameStyle) =>
  (style === 'long' ? LONG_MONTHS : SHORT_MONTHS)[m]!

/** The day of a Date in its own (local) zone. */
export const partsOfDate = (d: Date): DayParts => ({
  y: d.getFullYear(),
  m: d.getMonth(),
  d: d.getDate(),
  wd: d.getDay(),
})

/**
 * "Sun 27 Dec 2026". `year`: a number = the current year, left out when it is the day's; `true`
 * always; `false` never. `weekday` false leaves the weekday out.
 */
export function dayWords(
  w: DayParts,
  o: { weekday?: NameStyle | false; month?: NameStyle; year?: number | boolean } = {},
): string {
  const wd = o.weekday === undefined ? 'short' : o.weekday
  const year = o.year === true || (typeof o.year === 'number' && o.year !== w.y) ? ` ${w.y}` : ''
  const day = `${w.d} ${monthName(w.m, o.month ?? 'short')}${year}`
  return wd ? `${(wd === 'long' ? LONG_DAYS : SHORT_DAYS)[w.wd]} ${day}` : day
}

/** "December 2026". */
export const monthYearWords = (y: number, m: number, style: NameStyle = 'long') =>
  `${monthName(m, style)} ${y}`

/**
 * "21 – 27 Dec 2026", "28 Dec – 3 Jan 2027", "28 Dec 2026 – 3 Jan 2027". `year`: a number = the
 * current year, left out when the range is wholly in it; `true` always; `false` never.
 */
export function rangeWords(
  a: DayParts,
  b: DayParts,
  o: { month?: NameStyle; year?: number | boolean } = {},
): string {
  const mon = (m: number) => monthName(m, o.month ?? 'short')
  const show = o.year === true || (typeof o.year === 'number' && (a.y !== o.year || b.y !== o.year))
  if (a.y !== b.y && show) return `${a.d} ${mon(a.m)} ${a.y} – ${b.d} ${mon(b.m)} ${b.y}`
  const year = show ? ` ${b.y}` : ''
  return a.m === b.m
    ? `${a.d} – ${b.d} ${mon(b.m)}${year}`
    : `${a.d} ${mon(a.m)} – ${b.d} ${mon(b.m)}${year}`
}
