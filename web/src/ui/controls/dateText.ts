import { parseNaturalDate } from '../../lib/dates'
import { dayWords, partsOfDate } from '../../lib/dayFormat'
import { pad2 } from '../../lib/format'
import {
  clockLabel,
  dayText,
  parseClockText,
  parseDayText,
  type DateFormat,
  type TimeFormat,
} from '../../lib/settings'

/** "yyyy-mm-dd", "dd/mm/yyyy"...: the typing pattern of a Settings date format. */
export const datePattern = (format: DateFormat): string =>
  dayText('1999-11-22', format).replace('1999', 'yyyy').replace('11', 'mm').replace('22', 'dd')

/** The local calendar day of a moment as YYYY-MM-DD. */
export function dayOfMs(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** Local midnight of a YYYY-MM-DD day; null when it is not one. */
export function msOfDay(day: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return dayOfMs(d.getTime()) === day ? d.getTime() : null
}

/** Whether a day is after the latest allowed one (`max`, YYYY-MM-DD; none = no limit). */
export const afterMax = (day: string, max?: string | null): boolean => !!max && day > max

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A day as the date field shows it at rest (design-r8 A): `Sun 27 Dec 2026`. */
export function fieldDateText(day: string): string {
  const ms = msOfDay(day)
  if (ms === null) return day
  return dayWords(partsOfDate(new Date(ms)), { year: true })
}

/** `Sun 27 Dec 2026`, `Sun, 27 Dec 2026` (still read), `27 December 2026`: a day with its month named and the year. */
function parseLongDay(t: string): string | null {
  const m = /^(?:[a-z]{2,9}\.?,?\s+)?(\d{1,2})\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i.exec(t)
  if (!m) return null
  const month = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase())
  if (month < 0) return null
  return msOfDay(`${m[3]}-${pad2(month + 1)}-${pad2(Number(m[1]))}`) === null
    ? null
    : `${m[3]}-${pad2(month + 1)}-${pad2(Number(m[1]))}`
}

/**
 * The YYYY-MM-DD day typed into a DateInput, or null: a full date, ISO (dashes or
 * slashes), a short day and month, day first ("3/1"), and the natural words of
 * lib/dates ("today", "tomorrow", "yesterday", "fri", "25 dec", "in 3 days").
 */
export function parseDateInput(text: string, now: number): string | null {
  const t = text.trim()
  if (!t) return null
  const exact = parseDayText(t) ?? parseLongDay(t)
  if (exact) return exact
  const short = /^(\d{1,2})[/.](\d{1,2})$/.exec(t)
  const natural = short
    ? parseNaturalDate(`${short[1]}/${short[2]}`, now)
    : parseNaturalDate(t, now)
  return natural ? dayOfMs(natural.at) : null
}

/**
 * The minute of the day typed into a TimeInput, or null: "1430", "930", "14:30", "14.30",
 * "2:30p", "2:30 pm", "7am", "9". The end of the day (24:00) is not a time of day.
 */
export function parseTimeInput(text: string): number | null {
  const t = text.trim().toLowerCase().replace('.', ':')
  const compact = /^(\d{1,2})(\d{2})\s*(am|pm|a|p)?$/.exec(t)
  const min = parseClockText(compact ? `${compact[1]}:${compact[2]}${compact[3] ?? ''}` : t)
  return min === null || min >= 1440 ? null : min
}

/** A minute of the day as design-system 5 shows it: `7:00`, `14:30`, or `2:30 pm`. */
export function timeText(min: number, format: TimeFormat): string {
  if (format === '12h') return clockLabel(min, format)
  return `${Math.floor(min / 60) % 24}:${pad2(min % 60)}`
}

/** The TimeInput list: the day in `step`-minute steps, an off-step current value in its place. */
export function timeOptions(current: number | null = null, step = 15): number[] {
  const out = Array.from({ length: Math.ceil(1440 / step) }, (_, i) => i * step)
  if (current !== null && current >= 0 && current < 1440 && !out.includes(current)) {
    out.splice(
      out.findIndex((m) => m > current),
      0,
      current,
    )
  }
  return out
}

/**
 * The day a key moves to in the calendar grid (local midnights): arrows by day and week, Page
 * keys by month (clamped to the month's length), Home and End to the week's ends. Else null.
 */
export function moveDay(day: number, key: string, weekStart: 0 | 1): number | null {
  const d = new Date(day)
  const [y, m, n] = [d.getFullYear(), d.getMonth(), d.getDate()]
  const at = (dd: number) => new Date(y, m, dd).getTime()
  const month = (k: number) => {
    const last = new Date(y, m + k + 1, 0).getDate()
    return new Date(y, m + k, Math.min(n, last)).getTime()
  }
  const offset = (d.getDay() - weekStart + 7) % 7
  switch (key) {
    case 'ArrowLeft':
      return at(n - 1)
    case 'ArrowRight':
      return at(n + 1)
    case 'ArrowUp':
      return at(n - 7)
    case 'ArrowDown':
      return at(n + 7)
    case 'PageUp':
      return month(-1)
    case 'PageDown':
      return month(1)
    case 'Home':
      return at(n - offset)
    case 'End':
      return at(n + 6 - offset)
    default:
      return null
  }
}
