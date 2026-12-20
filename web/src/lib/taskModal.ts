import { formatDuration, formatMoney } from './format'
import { evalFormula } from './formula'
import { formulaFormat, toNumber } from './fields'
import { afterCompletionText, describeRule, type RecurrenceRule } from './recurrence'
import { weekdaysLabel } from './recurrenceInfer'
import { clockLabel, type TimeFormat } from './settings'
import type { TimeEntry } from './types'

/** The task modal's one primary action (screens 2, Codex Q12). */
export type TimerAction =
  | { kind: 'start' }
  | { kind: 'stop'; since: number }
  | { kind: 'switch'; otherId: string; since: number }

type Running = Pick<TimeEntry, 'item_id' | 'start_at' | 'end_at' | 'deleted_at'>

/** Start, Stop (this task runs) or Switch (another task runs, named by `otherId`). */
export function timerAction(entries: readonly Running[], itemId: string): TimerAction {
  const run = entries.find((e) => e.end_at === null && e.deleted_at === null)
  if (!run) return { kind: 'start' }
  if (run.item_id === itemId) return { kind: 'stop', since: run.start_at }
  return { kind: 'switch', otherId: run.item_id ?? '', since: run.start_at }
}

interface FormulaDef {
  name: string
  type: string
  config: unknown
}

const configOf = (def: FormulaDef) => (def.config ?? {}) as Record<string, unknown>

/**
 * A formula field's read-only text: formulas of tracked time are evaluated on `trackedMs`,
 * others show their stored value, in the field's format (lib/fields): `€2,025`, `94%`, `1h 30m`
 * or a grouped number; empty `–`.
 */
export function formulaText(def: FormulaDef, stored: unknown, trackedMs: number): string {
  const f = configOf(def).formula
  const live =
    typeof f === 'string' && /TASK_TIME_TRACKED_HOURS/i.test(f) && evalFormula(f, 0) !== null
  const n = live ? (trackedMs > 0 ? evalFormula(f, trackedMs / 3_600_000) : null) : toNumber(stored)
  if (n === null) return '–'
  const format = formulaFormat(def)
  if (format === 'currency') return formatMoney(Math.round(n * 100))
  if (format === 'percent') return `${Math.round(n)}%`
  if (format === 'duration') return formatDuration(n * 3_600_000)
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

const clock = (min: number, format: TimeFormat) =>
  format === '12h'
    ? clockLabel(min, format)
    : `${Math.floor(min / 60) % 24}:${String(min % 60).padStart(2, '0')}`

/**
 * The Repeat property: `Mon–Sat 7:00`, `Daily`, `… · inferred` for a series Block found on its
 * own, `–` without one.
 */
export function repeatText(
  series: { rule: RecurrenceRule; inferred?: boolean } | null,
  format: TimeFormat,
): string {
  if (!series) return '–'
  const r = series.rule
  const days =
    r.trigger === 'complete'
      ? afterCompletionText(r)
      : r.unit === 'day' && r.every === 1
        ? 'Daily'
        : r.unit === 'week' && r.every === 1 && r.weekdays.length > 0
          ? weekdaysLabel(r.weekdays).replace(/^daily$/, 'Daily')
          : describeRule({ ...r, timeMin: null }).replace(/^Repeats /, '')
  const time = r.trigger === 'complete' || r.timeMin === null ? '' : ` ${clock(r.timeMin, format)}`
  return `${days}${time}${series.inferred ? ' · inferred' : ''}`
}

/** The phone's one-line Dates summary: the human range without weekday names. */
export const compactRange = (range: string): string =>
  range.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?=\d)/g, '')
