/** Past workouts as the history shows them; all read from what was logged. */
import { addDays } from './food'
import { weekRange } from './home'
import { dayOfWorkout, workoutKcalOn } from './progress'

export { dayOfWorkout }
import {
  exerciseHistory,
  finishedWorkouts,
  improvements,
  loggedPositions,
  setsAt,
  setText,
  type SetValues,
} from './sports'
import { wall, zoneDayKey } from './zone'
import type { Exercise, GarminActivity, GarminDay, Workout, WorkoutSet } from './types'

const DAY = 86_400_000

/** The calendar day at `ms` in the chosen zone, as a UTC date for formatting. */
function dayAt(ms: number): Date {
  const { y, m, d } = wall(ms)
  return new Date(Date.UTC(y, m, d))
}

const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' }).replace(',', '')

/** "Mon 28 Dec"; seen from `now` the year too, once it is nearly a year ago. */
export const shortDay = (ms: number, now = ms) =>
  format(dayAt(ms), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(now - ms > 300 * DAY && { year: 'numeric' }),
  })

/** "14–20 Dec"; the years too once the week is nearly a year old. */
function weekLabel(from: number, now: number): string {
  const first = dayAt(from)
  const last = new Date(first.getTime() + 6 * DAY)
  const old = dayAt(now).getTime() - first.getTime() > 300 * DAY
  const year = old ? ({ year: 'numeric' } as const) : {}
  const end = format(last, { day: 'numeric', month: 'short', ...year })
  if (first.getUTCMonth() === last.getUTCMonth()) return `${first.getUTCDate()}–${end}`
  const acrossYears = first.getUTCFullYear() !== last.getUTCFullYear()
  const start = format(first, {
    day: 'numeric',
    month: 'short',
    ...(acrossYears ? year : {}),
  })
  return `${start}–${end}`
}

/** Workouts, newest first as given, under "This week", "Last week" or the week's dates. */
export function weekGroups(workouts: Workout[], now: number, weekStart: 0 | 1) {
  const current = weekRange(now, weekStart).from
  const previous = weekRange(current - 1, weekStart).from
  const groups: { from: number; label: string; workouts: Workout[] }[] = []
  for (const w of workouts) {
    const { from } = weekRange(w.finished_at!, weekStart)
    let group = groups.at(-1)
    if (group?.from !== from) {
      const label =
        from === current ? 'This week' : from === previous ? 'Last week' : weekLabel(from, now)
      group = { from, label, workouts: [] }
      groups.push(group)
    }
    group.workouts.push(w)
  }
  return groups
}

/** A set in a row of them, where it is plain that it is one. */
const cell = (s: SetValues) =>
  s.seconds === null && s.weight !== null ? `${s.weight} × ${s.reps}` : setText(s)

/** The exercises of a workout in order, each with its sets and what beat the last time. */
export function exerciseRows(
  workoutId: string,
  exercises: Exercise[],
  sets: WorkoutSet[],
  workouts: Workout[],
) {
  const gains = improvements(workoutId, exercises, sets, workouts)
  const workout = workouts.find((w) => w.id === workoutId)
  return loggedPositions(workout, sets).map((position) => {
    const done = setsAt(workoutId, position, sets)
    const names = [...new Set(done.map((s) => s.exercise_id))].map(
      (id) => exercises.find((e) => e.id === id)?.name ?? '',
    )
    return {
      position,
      exerciseId: done[0]!.exercise_id,
      name: names.join(', '),
      sets: done.map(cell),
      gain: gains.find((g) => names.includes(g.name))?.gain ?? null,
    }
  })
}

/** This exercise's live sets and the finished workouts to look for them in, newest first. */
function setsOf(exerciseId: string, workouts: Workout[], sets: WorkoutSet[]) {
  // One exercise's sets first: every workout against every set freezes the page after a year.
  const mine = sets.filter((s) => s.exercise_id === exerciseId && !s.deleted_at)
  return { mine, done: mine.length ? finishedWorkouts(workouts, sets) : [] }
}

/** The heaviest set of this exercise in each finished workout, oldest first. */
export function weightSeries(exerciseId: string, workouts: Workout[], sets: WorkoutSet[]) {
  const { mine, done } = setsOf(exerciseId, workouts, sets)
  return done.reverse().flatMap((w) => {
    const weights = mine.filter((s) => s.workout_id === w.id && s.weight !== null)
    return weights.length
      ? [{ at: w.finished_at!, kg: Math.max(...weights.map((s) => s.weight!)) }]
      : []
  })
}

/** What a lift's line follows: the heaviest set of each workout, else its reps or seconds. */
export function liftSeries(exerciseId: string, workouts: Workout[], sets: WorkoutSet[]) {
  const heavy = weightSeries(exerciseId, workouts, sets)
  if (heavy.length) {
    return { unit: 'kg' as const, points: heavy.map((p) => ({ at: p.at, value: p.kg })) }
  }
  const all = exerciseHistory(exerciseId, workouts, sets)
  const unit = all.some((h) => h.set.reps !== null) ? ('reps' as const) : ('s' as const)
  const points = all.flatMap((h) => {
    const value = unit === 'reps' ? h.set.reps : h.set.seconds
    return value === null ? [] : [{ at: h.at, value }]
  })
  return { unit, points }
}

export type Trend = 'up' | 'same' | 'down'

export const TRENDS: Record<Trend, { arrow: string; word: string }> = {
  up: { arrow: '↑', word: 'going up' },
  same: { arrow: '→', word: 'about the same' },
  down: { arrow: '↓', word: 'going down' },
}

/** The days one side of the comparison covers. */
const SPAN = 28

/**
 * Where a lift is going: its best of the last 28 days against its best of the 28 before. With
 * nothing in one of the two, the same from the last day it was trained; still nothing is 'same'.
 * Less than one weight `step` either way is the same; without a step, less than 5 %.
 */
export function liftTrend(
  points: { date: string; value: number }[],
  today: string,
  step: number | null,
): Trend {
  const best = (from: string, to: string) => {
    const values = points.filter((p) => p.date >= from && p.date <= to).map((p) => p.value)
    return values.length ? Math.max(...values) : null
  }
  const compare = (end: string): Trend | null => {
    const now = best(addDays(end, 1 - SPAN), end)
    const before = best(addDays(end, 1 - 2 * SPAN), addDays(end, -SPAN))
    if (now === null || before === null) return null
    const gain = now - before
    const least = step ?? before * 0.05
    if (Math.abs(gain) < least - 1e-9 || gain === 0) return 'same'
    return gain > 0 ? 'up' : 'down'
  }
  const last = points
    .map((p) => p.date)
    .sort()
    .at(-1)
  return compare(today) ?? (last ? compare(last) : null) ?? 'same'
}

/** How many lifts the home screen shows, and how far back "most trained" looks. */
const LIFTS = 10
const TRAINED = 8 * 7 * DAY

/**
 * The lifts that matter, ten at most: the ones marked `top` that have a logged weight, then the
 * main ones trained most in the last eight weeks.
 */
export function topLifts(
  exercises: Exercise[],
  workouts: Workout[],
  sets: WorkoutSet[],
  now: number,
): string[] {
  const rows = exercises
    .filter((e) => e.deleted_at === null)
    .map((e) => {
      const series = weightSeries(e.id, workouts, sets)
      return { e, series, lately: series.filter((p) => p.at >= now - TRAINED).length }
    })
    .filter((r) => r.series.length)
  const marked = rows.filter((r) => r.e.top > 0).sort((a, b) => a.e.top - b.e.top)
  const trained = rows
    .filter((r) => !r.e.top && r.e.level === 'main' && r.lately)
    .sort((a, b) => b.lately - a.lately || a.e.name.localeCompare(b.e.name))
  return [...marked, ...trained].slice(0, LIFTS).map((r) => r.e.id)
}

/** The sets of the latest `count` workouts with an exercise, newest first. */
export function lastSets(
  exerciseId: string,
  workouts: Workout[],
  sets: WorkoutSet[],
  count: number,
) {
  const { mine, done } = setsOf(exerciseId, workouts, sets)
  return done
    .flatMap((w) => {
      const own = mine
        .filter((s) => s.workout_id === w.id)
        .sort((a, b) => a.position - b.position || a.set_no - b.set_no)
      return own.length ? [{ at: w.finished_at!, sets: own.map(setText) }] : []
    })
    .slice(0, count)
}

/**
 * The last `count` weeks as rows of days, oldest first, each under the month most of it lies in.
 */
export function calendarMonths(now: number, weekStart: 0 | 1, count: number) {
  const first = zoneDayKey(weekRange(now, weekStart).from)
  const months: { month: string; weeks: string[][] }[] = []
  for (let n = count - 1; n >= 0; n--) {
    const days = Array.from({ length: 7 }, (_, d) => addDays(first, d - 7 * n))
    const month = days[3]!.slice(0, 7)
    if (months.at(-1)?.month !== month) months.push({ month, weeks: [] })
    months.at(-1)!.weeks.push(days)
  }
  return months
}

/** A day's calories burnt, by where they came from. Null with neither Garmin nor a workout. */
export function burntParts(
  day: GarminDay | undefined,
  activities: GarminActivity[],
  date: string,
  workouts: Workout[] = [],
) {
  const { weights, cardio } = workoutKcalOn(day, activities, date, workouts)
  const active = day?.active_kcal ?? null
  if (active === null && weights + cardio === 0) return null
  const total = Math.max(active ?? 0, weights + cardio)
  return { moving: total - weights - cardio, weights, cardio, total }
}

/** The pop-up's tiles: what is known, a number over its word. */
export function workoutTiles(w: Workout, activity?: GarminActivity) {
  const tile = (label: string, value: string | null) => (value ? [{ label, value }] : [])
  return [
    ...tile('Time', w.minutes == null ? null : `${w.minutes} min`),
    ...tile('Burnt', w.kcal == null ? null : `${Math.round(w.kcal)} kcal`),
    ...tile('Heart rate', activity?.avg_hr ? `${activity.avg_hr} bpm` : null),
    ...tile('Distance', w.distance_m ? `${+(w.distance_m / 1000).toFixed(2)} km` : null),
  ]
}

/** What is known of how a workout went; minutes only when Garmin or a person gave them. */
export function workoutFacts(w: Workout, activity?: GarminActivity): string[] {
  return [
    w.minutes == null ? null : `${w.minutes} min`,
    w.distance_m ? `${+(w.distance_m / 1000).toFixed(2)} km` : null,
    w.kcal == null ? null : `${Math.round(w.kcal)} kcal`,
    activity?.avg_hr ? `${activity.avg_hr} bpm` : null,
  ].filter((f): f is string => f !== null)
}
