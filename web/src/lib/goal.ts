/**
 * The goal: losing, maintaining or building, when the chosen calories get there, and what really
 * holds the weight.
 */
import { addDays, daysBetween } from './food'
import { KCAL_PER_KG, LOOK_BACK, outlook, type forecast, type WeighIn } from './progress'
import { LIMITS, within } from './targets'
import { isOld } from './weights'

export type GoalMode = 'lose' | 'maintain' | 'build'
export interface Goal {
  mode: GoalMode
  kg: number
  /** The wished day, YYYY-MM-DD. */
  by: string | null
  /** Maintain: kg either side that still counts as holding. */
  band: number
  /** The weight when it was set, where the way to it is counted from. */
  start: number | null
  /** Maintain: the way `start` was counted for, so that going back to it keeps the start. */
  from?: 'lose' | 'build'
  /** Maintain: the diet that ran before, which comes back with Lose or Build. */
  before?: string
}

export const GOAL_LIMITS = {
  kg: { min: 30, max: 300 },
  band: { min: 0.2, max: 5 },
}
/** The most body weight a week that a date may ask for. */
const FASTEST = 0.01
/** As far ahead as the forecast is drawn for a goal with no day. */
const A_YEAR = 365

const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))

export function normalizeGoal(raw: unknown): Goal | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const mode = r.mode === 'lose' || r.mode === 'maintain' || r.mode === 'build' ? r.mode : null
  if (!mode || !within(r.kg, GOAL_LIMITS.kg)) return null
  return {
    mode,
    kg: r.kg,
    by: isDay(r.by) ? r.by : null,
    band: within(r.band, GOAL_LIMITS.band) ? r.band : 1,
    start: within(r.start, GOAL_LIMITS.kg) ? r.start : null,
    ...((r.from === 'lose' || r.from === 'build') && { from: r.from }),
    ...(typeof r.before === 'string' && r.before && { before: r.before }),
  }
}

/** Losing or building, as the goal is now or was before it turned to maintaining. */
export const wayOf = (goal: Goal) => (goal.mode === 'maintain' ? goal.from : goal.mode)

/**
 * The start kept while the way stays, maintaining in between included, and the goal lies ahead of
 * it, else the present weight.
 */
export function startFor(
  prev: Goal | null,
  mode: GoalMode,
  goalKg: number,
  nowKg: number | null,
): number | null {
  const kept = prev && (mode === 'maintain' || wayOf(prev) === mode) ? prev.start : null
  return kept !== null && !wrongWay(mode, goalKg, kept) ? kept : nowKg
}

/** The share of the way from the start to the goal, 0 to 1; null where there is no way. */
export function progressTo(start: number | null, now: number | null, goalKg: number) {
  if (start === null || now === null || start === goalKg) return null
  return Math.min(1, Math.max(0, (now - start) / (goalKg - start)))
}

/** A goal on the other side of the weight: losing to more, or building to less. */
export function wrongWay(mode: GoalMode, goalKg: number, nowKg: number | null): boolean {
  if (nowKg === null || mode === 'maintain') return false
  return mode === 'lose' ? goalKg > nowKg : goalKg < nowKg
}

/** The first day the goal can be met at no more than 1 % of body weight a week. */
export function earliestBy(startKg: number, goalKg: number, today: string): string {
  const weeks = Math.abs(startKg - goalKg) / (startKg * FASTEST)
  return addDays(today, Math.ceil(weeks * 7))
}

/**
 * When eating `kcal` a day gets there, by the forecast Prediction uses. `earliest` is set when the
 * wished day is sooner than is realistic.
 */
export function goalOutlook(
  from: NonNullable<ReturnType<typeof forecast>>,
  goal: Goal,
  kcal: number,
  today: string,
) {
  const goalDate = goal.by && goal.by > today ? goal.by : addDays(today, A_YEAR)
  const { reached } = outlook(from, { typed: kcal, today, goalDate, goalKg: goal.kg })
  const soonest = earliestBy(from.path[0]!.kg, goal.kg, today)
  return { reached, earliest: goal.by && goal.by < soonest ? soonest : null }
}

export interface Body {
  height: number
  birthYear: number
  sex: 'male' | 'female'
}

/** Resting calories by Mifflin-St Jeor, times 1.4 for an ordinary day. */
export function bodyBurn({ height, birthYear, sex }: Body, kg: number, today: string): number {
  const age = Number(today.slice(0, 4)) - birthYear
  return (10 * kg + 6.25 * height - 5 * age + (sex === 'male' ? 5 : -161)) * 1.4
}

export interface DayEnergy {
  date: string
  /** Null where the day's food was not logged. */
  eaten: number | null
  /** Null where no total is known. */
  burnt: number | null
}

export interface Maintenance {
  kcal: number
  from: 'measured' | 'burnt' | 'body'
}

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

/** kg a day of the straight line through the weigh-ins. */
function slope(scale: WeighIn[]) {
  const x = scale.map((w) => daysBetween(scale[0]!.date, w.date))
  const mx = mean(x)
  const my = mean(scale.map((w) => w.kg))
  const top = x.reduce((sum, v, i) => sum + (v - mx) * (scale[i]!.kg - my), 0)
  return top / x.reduce((sum, v) => sum + (v - mx) ** 2, 0)
}

const capped = (kcal: number) => Math.min(LIMITS.kcal.max, Math.max(LIMITS.kcal.min, kcal))

const rounded = (kcal: number, from: Maintenance['from']): Maintenance => ({
  kcal: capped(Math.round(kcal / 10) * 10),
  from,
})

/**
 * The calories that hold the weight. Measured over 28 days: what was eaten on the logged days
 * between the first and last weigh-in, less what the scale's line says, when there are 14 such
 * days. Else the typed or the average burnt figure, else the body's, else unknown.
 */
export function maintenance(input: {
  days: DayEnergy[]
  scale: WeighIn[]
  today: string
  typed?: number | null
  body?: Body | null
  /** A figure the owner chose to count by; it rules over the measured one. */
  picked?: 'typed' | 'body' | null
}): Maintenance | null {
  const { days, scale, today, typed, body, picked } = input
  const kg = [...scale].sort((a, b) => a.date.localeCompare(b.date)).at(-1)?.kg
  const ofBody = () =>
    body && kg !== undefined ? rounded(bodyBurn(body, kg, today), 'body') : null
  if (picked === 'typed' && typed) return { kcal: capped(typed), from: 'burnt' }
  if (picked === 'body') return ofBody()
  const start = addDays(today, -LOOK_BACK)
  const recent = days.filter((d) => d.date >= start && d.date < today)
  const weighed = scale
    .filter((w) => w.date >= start && w.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date))
  if (weighed.length >= 2) {
    const [first, last] = [weighed[0]!.date, weighed.at(-1)!.date]
    const eaten = recent
      .filter((d) => d.date >= first && d.date <= last && d.eaten !== null)
      .map((d) => d.eaten!)
    if (eaten.length >= 14) {
      return rounded(mean(eaten) - slope(weighed) * KCAL_PER_KG, 'measured')
    }
  }
  if (typed) return rounded(typed, 'burnt')
  const burnt = recent.filter((d) => d.burnt !== null).map((d) => d.burnt!)
  if (burnt.length) return rounded(mean(burnt), 'burnt')
  return ofBody()
}

/** The last three weigh-ins of six weeks, so one odd one decides nothing. */
const latest = (scale: WeighIn[], today: string) =>
  scale
    .filter((w) => w.date <= today && !isOld(w.date, today))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-3)
    .map((w) => w.kg)

/** The middle of three; with fewer, the one nearest the goal. Null without a recent weigh-in. */
export function steadyKg(scale: WeighIn[], today: string, goalKg: number): number | null {
  const kg = latest(scale, today)
  if (kg.length === 3) return kg.sort((a, b) => a - b)[1]!
  return kg.sort((a, b) => Math.abs(a - goalKg) - Math.abs(b - goalKg))[0] ?? null
}

export interface Holding {
  state: 'holding' | 'above' | 'below'
  /** The steadied weight it was judged on. */
  kg: number
  /** kg past the edge of the band. */
  off: number
  /** Calories a day to eat less (above) or more (below): the way back in four weeks. */
  step: number
  /** What to eat then; null while the maintenance calories are unknown. */
  kcal: number | null
}

export function maintainState(
  goal: Goal,
  scale: WeighIn[],
  today: string,
  holds: number | null,
): Holding | null {
  const kg = steadyKg(scale, today, goal.kg)
  if (kg === null) return null
  const off = Math.round((Math.abs(kg - goal.kg) - goal.band) * 10) / 10
  if (off <= 0) return { state: 'holding', kg, off: 0, step: 0, kcal: holds }
  const state = kg > goal.kg ? 'above' : 'below'
  const step = Math.min(500, Math.max(100, Math.round((off * KCAL_PER_KG) / 28 / 50) * 50))
  const kcal = holds === null ? null : capped(holds + (state === 'above' ? -step : step))
  return { state, kg, off, step, kcal }
}

/**
 * What starting to maintain eats: what holds the weight, with the step back already in it where the
 * weight is off the band. Null while the maintenance calories are unknown.
 */
export function keepKcal(goal: Goal, scale: WeighIn[], today: string, holds: number | null) {
  if (holds === null) return null
  return maintainState(goal, scale, today, holds)?.kcal ?? capped(holds)
}

/** Two of the last three weigh-ins at or past the goal weight. */
export function isReached(goal: Goal, scale: WeighIn[], today: string): boolean {
  if (goal.mode === 'maintain') return false
  const there = (kg: number) => (goal.mode === 'lose' ? kg <= goal.kg : kg >= goal.kg)
  return latest(scale, today).filter(there).length >= 2
}

/** Where "burns about" comes from: the watch, the body's figures or a typed number. */
export interface Burn {
  source: 'garmin' | 'body' | 'typed'
  height: number | null
  birthYear: number | null
  sex: Body['sex'] | null
  typed: number | null
}

export const BURN_LIMITS = {
  height: { min: 100, max: 250 },
  birthYear: { min: 1900, max: 2100 },
  typed: LIMITS.kcal,
}

export function normalizeBurn(raw: unknown): Burn {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const whole = (v: unknown, limits: { min: number; max: number }) =>
    within(v, limits) ? Math.round(v) : null
  return {
    source: r.source === 'body' || r.source === 'typed' ? r.source : 'garmin',
    height: whole(r.height, BURN_LIMITS.height),
    birthYear: whole(r.birthYear, BURN_LIMITS.birthYear),
    sex: r.sex === 'male' || r.sex === 'female' ? r.sex : null,
    typed: whole(r.typed, BURN_LIMITS.typed),
  }
}

/** The body's figures, when all three are there. */
export const bodyOf = ({ height, birthYear, sex }: Burn): Body | null =>
  height && birthYear && sex ? { height, birthYear, sex } : null
