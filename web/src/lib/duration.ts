import { wall, wallToMs } from './zone'

const MIN = 60_000
const HOUR = 3_600_000
const DEFAULT_DAY = 8 * HOUR

const UNITS: [RegExp, number | 'day'][] = [
  [/^(?:d|days?)$/, 'day'],
  [/^(?:h|hrs?|hours?)$/, HOUR],
  [/^(?:m|mins?|minutes?)$/, MIN],
  [/^(?:s|secs?|seconds?)$/, 1000],
]

/**
 * Parses "3h 20m", "2h, 10m, 30s", "2 hours 10 minutes", "2:10:30", "2:10" (h:mm), "1.5h",
 * "1d 4h" (a day is `dayMs`, 8h by default) and a bare number (minutes, or hours when `bare` says
 * so as in ClickUp's time entry). Null when invalid.
 */
export function parseDuration(
  text: string,
  dayMs = DEFAULT_DAY,
  bare: 'minutes' | 'hours' = 'minutes',
): number | null {
  // "1,5h" is 1.5h; a comma after a unit ("2h, 10m") is a separator and stays one.
  const t = text
    .trim()
    .toLowerCase()
    .replace(/(\d),(\d)/g, '$1.$2')
  if (!t) return null
  const clock = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(t)
  if (clock) {
    const m = Number(clock[2])
    const s = Number(clock[3] ?? 0)
    if (m > 59 || s > 59) return null
    return Number(clock[1]) * HOUR + m * MIN + s * 1000
  }
  if (/^\d+(?:\.\d+)?$/.test(t)) return Math.round(Number(t) * (bare === 'hours' ? HOUR : MIN))
  const token = /(\d+(?:\.\d+)?)\s*([a-z]+)\s*,?\s*/y
  let total = 0
  let pos = 0
  let tokens = 0
  let last: number | 'day' = 0
  while (pos < t.length) {
    token.lastIndex = pos
    const m = token.exec(t)
    if (!m) {
      // "1h30" is 1h 30m and "2m30" is 2m 30s: one unit, then a bare whole number.
      const tail = /^\d+$/.exec(t.slice(pos))
      if (!tail || tokens !== 1 || (last !== HOUR && last !== MIN)) return null
      return Math.round(total + Number(tail[0]) * (last === HOUR ? MIN : 1000))
    }
    const unit = UNITS.find(([re]) => re.test(m[2]!))
    if (!unit) return null
    total += Number(m[1]) * (unit[1] === 'day' ? dayMs : unit[1])
    last = unit[1]
    tokens++
    pos = token.lastIndex
  }
  return Math.round(total)
}

export interface TimeRange {
  /** Minutes after midnight of the entry's day on the Settings zone clock. */
  startMin: number
  /** Always after `startMin`; above 1440 when the range runs past midnight. */
  endMin: number
}

interface Clock {
  hour: number
  min: number
  meridiem: 'am' | 'pm' | null
}

function parseClock(text: string): Clock | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text.trim())
  if (!m) return null
  const hour = Number(m[1])
  const min = Number(m[2] ?? 0)
  const meridiem = (m[3] as 'am' | 'pm' | undefined) ?? null
  if (min > 59) return null
  if (meridiem ? hour < 1 || hour > 12 : hour > 23) return null
  return { hour, min, meridiem }
}

function toMinutes(c: Clock, meridiem: 'am' | 'pm' | null): number {
  const h = meridiem ? (c.hour % 12) + (meridiem === 'pm' ? 12 : 0) : c.hour
  return h * 60 + c.min
}

/** "3pm", "15:30", "9:05 am" as minutes after midnight, or null. */
export function parseTimeOfDay(text: string): number | null {
  const c = parseClock(text.trim().toLowerCase())
  return c ? toMinutes(c, c.meridiem) : null
}

/** "3:30pm-5pm", "15:30-17:00", "9 to 11", "11-1pm"; a range that does not advance wraps a day. */
export function parseTimeRange(text: string): TimeRange | null {
  const parts = text
    .trim()
    .toLowerCase()
    .split(/\s*(?:-|–|—|\bto\b)\s*/)
  if (parts.length !== 2) return null
  const a = parseClock(parts[0]!)
  const b = parseClock(parts[1]!)
  if (!a || !b) return null
  let startMin: number
  let endMin: number
  if (a.meridiem && !b.meridiem && b.hour <= 12) {
    startMin = toMinutes(a, a.meridiem)
    endMin = toMinutes(b, a.meridiem)
  } else if (!a.meridiem && b.meridiem && a.hour >= 1 && a.hour <= 12) {
    endMin = toMinutes(b, b.meridiem)
    startMin = toMinutes(a, b.meridiem)
    if (startMin >= endMin) startMin = toMinutes(a, b.meridiem === 'pm' ? 'am' : 'pm')
  } else {
    startMin = toMinutes(a, a.meridiem)
    endMin = toMinutes(b, b.meridiem)
  }
  while (endMin <= startMin) endMin += 24 * 60
  return { startMin, endMin }
}

/** Anchors a range to the day starting at `dayStartMs`, in the Settings time zone (DST-safe). */
export function rangeToTimes(r: TimeRange, dayStartMs: number): { start: number; end: number } {
  const { y, m, d } = wall(dayStartMs)
  const at = (min: number) => wallToMs(y, m, d, 0, min)
  return { start: at(r.startMin), end: at(r.endMin) }
}
