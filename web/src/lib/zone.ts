/**
 * The Settings time zone (design-system 5): every day boundary, working hours, recurrence,
 * Today and report periods use it, not the browser's zone. The active zone starts as the
 * browser's and follows the synced setting once it is read (data/settings.ts calls `setZone`).
 */

export const browserZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** The Settings zone once known; until then the browser's, read live so tests can set TZ. */
let chosen: string | null = null
const listeners = new Set<() => void>()

/** True when `tz` is an IANA zone this browser knows. */
export function isZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export const getZone = (): string => chosen ?? browserZone()

/** Switches the active zone; views listening with `onZone` re-render. */
export function setZone(tz: string | null) {
  if (tz !== null && !isZone(tz)) return
  if (tz === chosen) return
  chosen = tz
  listeners.forEach((l) => l())
}

export function onZone(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

const formats = new Map<string, Intl.DateTimeFormat>()
function formatOf(tz: string): Intl.DateTimeFormat {
  let f = formats.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    formats.set(tz, f)
  }
  return f
}

export interface WallClock {
  y: number
  /** 0 = January. */
  m: number
  d: number
  h: number
  min: number
  s: number
  ms: number
  /** 0 = Sunday ... 6 = Saturday. */
  wd: number
}

const SLOT = 900_000
/** Offsets already read, per zone and quarter hour: zones only change on a quarter. */
const offsets = new Map<string, Map<number, number>>()

/**
 * Offset of `tz` from UTC at a moment, in ms (Madrid in winter: +3 600 000). NaN for a moment
 * `Date` cannot hold, where Intl would throw.
 */
export function zoneOffset(ms: number, tz: string = getZone()): number {
  if (!(Math.abs(ms) < 8.64e15)) return NaN
  let known = offsets.get(tz)
  if (!known) offsets.set(tz, (known = new Map()))
  const slot = Math.floor(ms / SLOT)
  const hit = known.get(slot)
  if (hit !== undefined) return hit
  // Intl costs ~50 us a call and a page asks tens of thousands of times: ask once per quarter.
  const p: Record<string, number> = {}
  const at = slot * SLOT
  for (const x of formatOf(tz).formatToParts(new Date(at))) {
    if (x.type !== 'literal') p[x.type] = Number(x.value)
  }
  const offset = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!) - at
  if (Number.isFinite(offset)) known.set(slot, offset)
  return offset
}

/** The wall clock of a moment in `tz` (the Settings zone by default). */
export function wall(ms: number, tz: string = getZone()): WallClock {
  const t = new Date(ms + zoneOffset(ms, tz))
  return {
    y: t.getUTCFullYear(),
    m: t.getUTCMonth(),
    d: t.getUTCDate(),
    h: t.getUTCHours(),
    min: t.getUTCMinutes(),
    s: t.getUTCSeconds(),
    ms: t.getUTCMilliseconds(),
    wd: t.getUTCDay(),
  }
}

/**
 * The moment a wall-clock time happens in `tz`. Fields overflow like `new Date(y, m, d, ...)`
 * (day 32 is the next month). A time skipped by a DST change moves forward by the gap; a
 * repeated one takes its first occurrence.
 */
export function wallToMs(
  y: number,
  m: number,
  d: number,
  h = 0,
  min = 0,
  s = 0,
  msec = 0,
  tz: string = getZone(),
): number {
  const utc = Date.UTC(y, m, d, h, min, s, msec)
  // Two passes settle the offset next to a DST change.
  let t = utc - zoneOffset(utc, tz)
  t = utc - zoneOffset(t, tz)
  const earlier = utc - zoneOffset(t - 3_600_000, tz)
  if (earlier < t && zoneOffset(earlier, tz) === utc - earlier) return earlier
  return t
}

/** Midnight of the day of `ms` in the Settings zone. */
export function zoneDayStart(ms: number, tz: string = getZone()): number {
  const w = wall(ms, tz)
  return wallToMs(w.y, w.m, w.d, 0, 0, 0, 0, tz)
}

/** The same wall-clock time `n` days later (DST-safe). */
export function zoneAddDays(ms: number, n: number, tz: string = getZone()): number {
  const w = wall(ms, tz)
  return wallToMs(w.y, w.m, w.d + n, w.h, w.min, w.s, w.ms, tz)
}

/** Minutes after midnight of a moment in the Settings zone. */
export function zoneMinuteOfDay(ms: number, tz: string = getZone()): number {
  const w = wall(ms, tz)
  return w.h * 60 + w.min
}

/** YYYY-MM-DD of a moment in the Settings zone. */
export function zoneDayKey(ms: number, tz: string = getZone()): string {
  const w = wall(ms, tz)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${w.y}-${p(w.m + 1)}-${p(w.d)}`
}

/** Midnight (Settings zone) of a YYYY-MM-DD day; null when it is not one. */
export function zoneMsOfDay(day: string, tz: string = getZone()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return null
  const t = wallToMs(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0, tz)
  return zoneDayKey(t, tz) === day ? t : null
}

/**
 * The zones offered in Settings: the browser's list, or a short fallback, and always the one in
 * use, which another browser may have named.
 */
export function zoneNames(current: string): string[] {
  const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
  const all = intl.supportedValuesOf?.('timeZone') ?? []
  const base = all.length
    ? all
    : ['UTC', 'Europe/London', 'Europe/Madrid', 'America/New_York', 'Asia/Tokyo']
  return [...new Set([current, ...base])].sort()
}
