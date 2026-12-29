import type { Range } from './report'
import { pad2 } from './format'
import { getZone, wall, wallToMs } from './zone'

export type Preset =
  'today' | 'yesterday' | 'week' | 'lastWeek' | 'month' | 'lastMonth' | 'year' | 'lastYear'
export type Unit = 'day' | 'week' | 'month'

/** A report period: a preset, a rolling period back from today, or explicit days. */
export type DateSpec =
  | { kind: 'preset'; preset: Preset }
  | { kind: 'rolling'; n: number; unit: Unit }
  | { kind: 'range'; from: string; to: string }

export const PRESETS: { preset: Preset; label: string }[] = [
  { preset: 'week', label: 'This week' },
  { preset: 'lastWeek', label: 'Last week' },
  { preset: 'month', label: 'This month' },
  { preset: 'lastMonth', label: 'Last month' },
  { preset: 'year', label: 'This year' },
  { preset: 'lastYear', label: 'Last year' },
  { preset: 'today', label: 'Today' },
  { preset: 'yesterday', label: 'Yesterday' },
]
export const LAST_30: DateSpec = { kind: 'rolling', n: 30, unit: 'day' }

/** Where period boundaries fall: the Settings time zone and week start (1 = Monday). */
export interface RangeOpts {
  tz?: string
  weekStart?: 0 | 1
}

/** `YYYY-MM-DD` of a moment in the Settings zone. */
export const dayKey = (ms: number, tz = getZone()) => {
  const w = wall(ms, tz)
  return `${w.y}-${pad2(w.m + 1)}-${pad2(w.d)}`
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** Year, month (0-based) and day of a `YYYY-MM-DD` day, or null when it is not a real date. */
function ymd(s: string): [number, number, number] | null {
  const m = DAY.exec(s)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])]
  const t = new Date(Date.UTC(y, mo, d))
  return t.getUTCMonth() === mo && t.getUTCDate() === d ? [y, mo, d] : null
}

/** Midnight of a `YYYY-MM-DD` day in the Settings zone, or null when it is not a valid date. */
export function parseDay(s: string, tz = getZone()): number | null {
  const p = ymd(s)
  return p ? wallToMs(p[0], p[1], p[2], 0, 0, 0, 0, tz) : null
}

/** Milliseconds range [from, to) of a period, in the Settings zone and week start. */
export function specRange(spec: DateSpec, now: number, opts: RangeOpts = {}): Range {
  const tz = opts.tz ?? getZone()
  const weekStart = opts.weekStart ?? 1
  const w = wall(now, tz)
  const at = (y: number, m: number, d: number) => wallToMs(y, m, d, 0, 0, 0, 0, tz)
  const days = (from: number, to: number) => ({
    from: at(w.y, w.m, w.d + from),
    to: at(w.y, w.m, w.d + to),
  })
  if (spec.kind === 'range') {
    const a = ymd(spec.from)
    if (!a) return days(0, 1)
    const b = ymd(spec.to)
    const end = b && at(...b) >= at(...a) ? b : a
    return { from: at(...a), to: at(end[0], end[1], end[2] + 1) }
  }
  if (spec.kind === 'rolling') {
    const n = Math.max(0, Math.floor(spec.n))
    if (spec.unit === 'month') return { from: at(w.y, w.m - n, w.d), to: at(w.y, w.m, w.d + 1) }
    return days(-n * (spec.unit === 'week' ? 7 : 1), 1)
  }
  const back = (w.wd - weekStart + 7) % 7
  switch (spec.preset) {
    case 'today':
      return days(0, 1)
    case 'yesterday':
      return days(-1, 0)
    case 'week':
      return days(-back, 7 - back)
    case 'lastWeek':
      return days(-back - 7, -back)
    case 'month':
      return { from: at(w.y, w.m, 1), to: at(w.y, w.m + 1, 1) }
    case 'lastMonth':
      return { from: at(w.y, w.m - 1, 1), to: at(w.y, w.m, 1) }
    case 'year':
      return { from: at(w.y, 0, 1), to: at(w.y + 1, 0, 1) }
    case 'lastYear':
      return { from: at(w.y - 1, 0, 1), to: at(w.y, 0, 1) }
  }
}

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

export function specLabel(spec: DateSpec): string {
  if (spec.kind === 'preset') return PRESETS.find((p) => p.preset === spec.preset)!.label
  if (spec.kind === 'rolling') {
    return spec.unit === 'day' && spec.n === 30
      ? 'Last 30 days'
      : `Last ${plural(spec.n, spec.unit)}`
  }
  return 'Range...'
}

/** Explicit dates of a range, for exports. */
export const rangeText = (r: Range, tz = getZone()) =>
  `${dayKey(r.from, tz)} - ${dayKey(r.to - 1, tz)}`
