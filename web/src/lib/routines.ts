/**
 * Routines v1 (round 7): weekly progress over durable check-ins. Pure logic, no storage.
 * Days are `YYYY-MM-DD` strings in the Settings zone; weeks run Monday to Sunday.
 * Check-in history only ever holds explicit outcomes (done, skipped, cancelled); missed, pending
 * and off are derived. Only `done` earns credit, and a day earns it once however many
 * check-ins landed on it.
 */
import type { RecurrenceRule } from './recurrence'

export type Ymd = string
export type CheckInState = 'done' | 'skipped' | 'cancelled'
/** What one dot shows: Done, Skipped, Cancelled, Missed, Pending (today/future) or Off/paused. */
export type DayState = CheckInState | 'missed' | 'pending' | 'off'

/** A weekly goal in force from `effective_from` (a Monday). Older versions stay as history. */
export interface TargetVersion {
  effective_from: Ymd
  mode: 'scheduled' | 'weekly'
  /** N days per week (1-7) in `weekly` mode. */
  per_week: number | null
  /** Required days of `scheduled` mode: bit 0 Monday ... bit 6 Sunday. */
  weekdays: number
}
/** Days not expected, `from` and `to` inclusive; `to` null while paused. */
export interface Pause {
  from: Ymd
  to: Ymd | null
}
export interface CheckInLite {
  date: Ymd
  state: CheckInState
}
export interface RoutineData {
  /** First tracked day: earlier days are off and the week it falls in is incomplete. */
  started_on: Ymd
  pauses: Pause[]
  targets: TargetVersion[]
  checkins: CheckInLite[]
}

const DAY = 86_400_000
const ms = (d: Ymd) => Date.parse(`${d}T00:00:00Z`)
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10)

export const addDays = (d: Ymd, n: number): Ymd => ymd(ms(d) + n * DAY)
/** 0 = Monday ... 6 = Sunday. */
export const weekdayIndex = (d: Ymd): number => (new Date(ms(d)).getUTCDay() + 6) % 7
export const weekStart = (d: Ymd): Ymd => addDays(d, -weekdayIndex(d))
export const weekDates = (monday: Ymd): Ymd[] =>
  Array.from({ length: 7 }, (_, i) => addDays(monday, i))
/** The Monday a target change made on `d` takes effect: strictly after `d`. */
export const nextMonday = (d: Ymd): Ymd => addDays(weekStart(d), 7)

/** Sunday-first weekdays (0 = Sunday, as recurrence rules have them) as a Monday-first mask. */
export const maskOfWeekdays = (days: number[]): number =>
  days.reduce((m, d) => m | (1 << ((d + 6) % 7)), 0)

/** The days a recurrence rule lands on, as a mask; null for rules that are not day/week based. */
export function scheduledMask(
  rule: Pick<RecurrenceRule, 'unit' | 'every' | 'weekdays' | 'skipWeekends'>,
) {
  if (rule.every > 1) return null
  if (rule.unit === 'day') return rule.skipWeekends ? 0b0011111 : 0b1111111
  if (rule.unit === 'week' && rule.weekdays.length) return maskOfWeekdays(rule.weekdays)
  return null
}

/** The target version in force the week starting `monday`; null before the first one. */
export function targetFor(targets: TargetVersion[], monday: Ymd): TargetVersion | null {
  let best: TargetVersion | null = null
  for (const t of targets)
    if (t.effective_from <= monday && (!best || t.effective_from > best.effective_from)) best = t
  return best
}

export const pausedOn = (pauses: Pause[], d: Ymd): boolean =>
  pauses.some((p) => p.from <= d && (p.to === null || d <= p.to))

function outcomeOn(checkins: CheckInLite[], d: Ymd): CheckInState | null {
  let found: CheckInState | null = null
  for (const c of checkins) {
    if (c.date !== d) continue
    if (c.state === 'done') return 'done'
    found ??= c.state
  }
  return found
}

/** Whether `d` is a day the routine could expect anything on (tracked, not paused, required). */
function expected(r: RoutineData, d: Ymd): boolean {
  if (d < r.started_on || pausedOn(r.pauses, d)) return false
  const t = targetFor(r.targets, weekStart(d))
  if (!t) return false
  return t.mode === 'weekly' || (t.weekdays & (1 << weekdayIndex(d))) !== 0
}

export function dayState(r: RoutineData, d: Ymd, today: Ymd): DayState {
  const outcome = outcomeOn(r.checkins, d)
  if (outcome) return outcome
  if (!expected(r, d)) return 'off'
  return d >= today ? 'pending' : 'missed'
}

export interface WeekSummary {
  monday: Ymd
  days: { date: Ymd; state: DayState }[]
  /** Distinct successful days that count towards the target. */
  done: number
  /** Days wanted this week, capped at the days left after pauses; 0 when none. */
  target: number
  /** `2 / 3 this week`, `Paused`, or empty without a target. */
  label: string
  met: boolean
  /** The week is over. */
  complete: boolean
  /** The week tracking started in, when it did not start on a Monday. */
  partial: boolean
  /** Counts towards consistency and weeks on target. */
  eligible: boolean
}

export function weekSummary(r: RoutineData, monday: Ymd, today: Ymd): WeekSummary {
  const dates = weekDates(monday)
  const t = targetFor(r.targets, monday)
  const open = dates.filter((d) => expected(r, d))
  const availability = dates.filter((d) => d >= r.started_on && !pausedOn(r.pauses, d))
  const doneDays = new Set(r.checkins.filter((c) => c.state === 'done').map((c) => c.date))
  let target = 0
  let done = 0
  if (t?.mode === 'weekly') {
    target = Math.min(t.per_week ?? 0, availability.length)
    done = dates.filter((d) => doneDays.has(d)).length
  } else if (t) {
    target = open.length
    done = open.filter((d) => doneDays.has(d)).length
  }
  const complete = addDays(monday, 6) < today
  const partial = weekStart(r.started_on) === monday && r.started_on !== monday
  return {
    monday,
    days: dates.map((date) => ({ date, state: dayState(r, date, today) })),
    done,
    target,
    label: target > 0 ? `${done} / ${target} this week` : t && !availability.length ? 'Paused' : '',
    met: target > 0 && done >= target,
    complete,
    partial,
    eligible: complete && !partial && target > 0,
  }
}

/** Every week from the one tracking started in up to the week of `today`, oldest first. */
function weeksUntil(r: RoutineData, today: Ymd): WeekSummary[] {
  const out: WeekSummary[] = []
  for (let m = weekStart(r.started_on); m <= weekStart(today); m = addDays(m, 7))
    out.push(weekSummary(r, m, today))
  return out
}

export interface Consistency {
  /** Percent of wanted days done over the last four completed eligible weeks; null before any. */
  pct: number | null
  weeks: number
  label: string
}

export function consistency(r: RoutineData, today: Ymd): Consistency {
  const last = weeksUntil(r, today)
    .filter((w) => w.eligible)
    .slice(-4)
  if (!last.length) return { pct: null, weeks: 0, label: 'After your first full week' }
  const wanted = last.reduce((s, w) => s + w.target, 0)
  const got = last.reduce((s, w) => s + Math.min(w.done, w.target), 0)
  const pct = Math.round((100 * got) / wanted)
  return { pct, weeks: last.length, label: `${pct}%` }
}

/**
 * Weeks on target: consecutive eligible weeks that met the target, counting the current week once
 * it is met. A shortfall ends the run (`run` 0) and the run it ended is `previous`.
 */
export function streaks(r: RoutineData, today: Ymd): { run: number; previous: number | null } {
  const current = weekStart(today)
  const met = weeksUntil(r, today)
    .filter((w) => (w.monday === current ? w.met : w.eligible))
    .map((w) => w.met)
  const runs: number[] = []
  let open = 0
  for (const m of met) {
    if (m) open += 1
    else if (open) {
      runs.push(open)
      open = 0
    }
  }
  if (met.length && met[met.length - 1]) return { run: open, previous: runs.at(-1) ?? null }
  if (open) runs.push(open)
  return { run: 0, previous: runs.at(-1) ?? null }
}

const weeks = (n: number) => `${n} week${n === 1 ? '' : 's'}`

export interface RoutineStats {
  week: WeekSummary
  consistency: Consistency
  run: number
  previousRun: number | null
  /** `3 weeks on target`, `Previous run: 3 weeks`, or null; never a red zero. */
  runLabel: string | null
}

export function routineView(r: RoutineData, today: Ymd): RoutineStats {
  const { run, previous } = streaks(r, today)
  return {
    week: weekSummary(r, weekStart(today), today),
    consistency: consistency(r, today),
    run,
    previousRun: previous,
    runLabel:
      run > 0 ? `${weeks(run)} on target` : previous ? `Previous run: ${weeks(previous)}` : null,
  }
}
