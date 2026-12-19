import { rangeFor, type Range } from './report'
import { pad2 } from './format'

export type Preset = 'today' | 'yesterday' | 'week' | 'lastWeek' | 'month' | 'lastMonth' | 'year'
export type Unit = 'day' | 'week' | 'month'

/** The date chip of a card: a preset, a rolling period back from today, or explicit days. */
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
  { preset: 'today', label: 'Today' },
  { preset: 'yesterday', label: 'Yesterday' },
]
export const LAST_30: DateSpec = { kind: 'rolling', n: 30, unit: 'day' }

const dayStart = (ms: number, add = 0) => {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + add).getTime()
}

/** `YYYY-MM-DD` of a local day. */
export const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** Local midnight of a `YYYY-MM-DD` day, or null when it is not a valid date. */
export function parseDay(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(y, mo - 1, d)
  return t.getMonth() === mo - 1 && t.getDate() === d ? t.getTime() : null
}

/** Milliseconds range [from, to) of a date spec; weeks start on Monday, all in local time. */
export function specRange(spec: DateSpec, now: number): Range {
  if (spec.kind === 'range') {
    const from = parseDay(spec.from) ?? dayStart(now)
    const last = parseDay(spec.to) ?? from
    return { from, to: dayStart(Math.max(from, last), 1) }
  }
  if (spec.kind === 'rolling') {
    const d = new Date(now)
    const n = Math.max(0, Math.floor(spec.n))
    const from =
      spec.unit === 'month'
        ? new Date(d.getFullYear(), d.getMonth() - n, d.getDate()).getTime()
        : dayStart(now, -n * (spec.unit === 'week' ? 7 : 1))
    return { from, to: dayStart(now, 1) }
  }
  const d = new Date(now)
  switch (spec.preset) {
    case 'today':
      return { from: dayStart(now), to: dayStart(now, 1) }
    case 'yesterday':
      return { from: dayStart(now, -1), to: dayStart(now) }
    case 'week':
      return rangeFor('week', now)
    case 'lastWeek':
      return rangeFor('week', dayStart(now, -7))
    case 'month':
      return rangeFor('month', now)
    case 'lastMonth':
      return rangeFor('month', new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime())
    case 'year':
      return rangeFor('year', now)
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

/** Explicit dates shown next to "Range..." and in exports. */
export const rangeText = (r: Range) => `${dayKey(r.from)} - ${dayKey(r.to - 1)}`
