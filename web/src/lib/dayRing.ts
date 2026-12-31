/** One day's food ring, the same on the Sports screen and on the Food page. */
import { dayBudget } from './dayBudget'
import { dayTargets, type DayData } from './dayTargets'
import { dayTotals, fmt, ringState, sportRoom, yoloOn } from './food'
import { dayOfWorkout, workoutKcalOn } from './progress'
import { cardioName, workoutName } from './sports'
import type { MealType } from './mealTypes'
import type { FoodEntry, GarminActivity, GarminDay, Workout, WorkoutTemplate } from './types'

/** A day's workout calories: the weights and the rest. */
export function sportKcal(
  watch: GarminDay[],
  activities: GarminActivity[],
  date: string,
  workouts: Workout[] = [],
) {
  const watched = watch.find((d) => d.date === date && d.deleted_at === null)
  const { weights, cardio } = workoutKcalOn(watched, activities, date, workouts)
  return weights + cardio
}

export function dayRing(
  data: DayData,
  activities: GarminActivity[],
  date: string,
  workouts: Workout[] = [],
) {
  const targets = dayTargets(data, date)
  const yolo = yoloOn(data.days, date)
  const { logged, total, rest, unknown } = dayTotals(data.entries, date, yolo)
  const budget = dayBudget(targets.kcal, sportKcal(data.watch, activities, date, workouts))
  return { targets, budget, yolo, logged, total, rest, unknown }
}

export interface SportPart {
  id: string
  name: string
  kind: 'weights' | 'cardio'
  minutes: number | null
  kcal: number
}

/** The workouts behind a day's sport calories, each counted by the rule the budget uses. */
export function sportParts(
  watch: GarminDay[],
  activities: GarminActivity[],
  date: string,
  workouts: Workout[],
  templates: WorkoutTemplate[],
): SportPart[] {
  const watched = watch.find((d) => d.date === date && d.deleted_at === null)
  const live = workouts.filter((w) => w.deleted_at === null)
  const parts: (SportPart & { at: string })[] = []
  for (const a of activities) {
    if (a.date !== date) continue
    const { weights, cardio } = workoutKcalOn(watched, [a], date)
    const own = live.find((w) => w.garmin_activity_id === a.id)
    parts.push({
      id: a.id,
      name: own ? workoutName(own, templates) : cardioName(a.type ?? 'workout'),
      kind: weights > 0 ? 'weights' : 'cardio',
      minutes: a.seconds ? Math.round(a.seconds / 60) : null,
      kcal: weights + cardio,
      at: a.start ?? '',
    })
  }
  for (const w of live) {
    const { cardio } = workoutKcalOn(watched, [], date, [w])
    if (cardio <= 0 || dayOfWorkout(w) !== date) continue
    parts.push({
      id: w.id,
      name: workoutName(w, templates),
      kind: 'cardio',
      minutes: w.minutes ?? null,
      kcal: cardio,
      // Typed by hand: after what the watch timed.
      at: '9999',
    })
  }
  return parts
    .filter((p) => p.kcal > 0)
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ id, name, kind, minutes, kcal }) => ({ id, name, kind, minutes, kcal }))
}

/** Why the sport button says so; nothing when sport made no room. */
export function sportWhy(parts: SportPart[]) {
  let sum = 0
  // Rounded as a running total, so the lines add up to what was halved.
  const lines = parts.map((p) => {
    const before = Math.floor(sum)
    sum += p.kcal
    return {
      label: p.minutes ? `${p.name}, ${p.minutes} min` : p.name,
      value: `${fmt(Math.floor(sum) - before)} burnt`,
    }
  })
  const room = sportRoom(sum)
  if (room <= 0) return null
  const half = Math.floor(sum / 20) * 10
  const note = 'Watches are rough, so only half counts.'
  const counted = { label: 'Half counts', value: fmt(half) }
  return half > room
    ? { lines: [...lines, counted], result: { label: 'Most in a day', value: fmt(room) }, note }
    : { lines, result: counted, note }
}

/** Why the calorie ring says so: the diet, what sport added, what was eaten. */
export function caloriesWhy({
  diet,
  base,
  sport,
  eaten,
  yolo,
}: {
  /** Null on a day in no diet. */
  diet: string | null
  base: number | null
  sport: number
  eaten: number
  yolo: boolean
}) {
  const ate = { label: yolo ? 'Eaten, yolo day' : 'Eaten', value: fmt(eaten) }
  const lines = [
    ...(base === null ? [] : [{ label: diet ?? 'Maintenance', value: fmt(base) }]),
    ...(sport > 0 ? [{ label: 'Sport', value: `+${fmt(sport)}` }] : []),
  ]
  // With no target sport adds to nothing: only what was eaten is said.
  if (base === null) return { lines: [], result: ate }
  const left = ringState(eaten, base + sport)
  return {
    lines: [...lines, ate],
    result: { label: left.word === 'over' ? 'Over' : 'Left', value: fmt(left.number) },
  }
}

/** The meal types as a day runs, with the hour each stands for when an entry has none. */
const DAY_RUNS: [MealType, string][] = [
  ['Breakfast', '08:00'],
  ['Lunch', '13:00'],
  ['Snack', '16:00'],
  ['Dinner', '19:00'],
  ['Dessert', '21:00'],
]
const SLOT_TYPE = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' } as const

/** Where an entry stands in its day: by its time, else its slot, then the type of the meal. */
export function dayOrder(entry: Pick<FoodEntry, 'time' | 'slot'>, type: MealType) {
  const slot = entry.slot ? SLOT_TYPE[entry.slot] : type
  const at = entry.time ?? DAY_RUNS.find(([t]) => t === slot)![1]
  return `${at} ${DAY_RUNS.findIndex(([t]) => t === type)}`
}
