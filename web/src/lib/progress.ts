/**
 * Progress rules: what workouts burnt and the weight to expect,
 * from the logged food and the Garmin figures.
 */
import { addDays, dayTotals, daysBetween, yoloOn } from './food'
import { gramsOn, LOW_CARBS } from './targets'
import type {
  FoodDay,
  FoodEntry,
  FoodPhase,
  GarminActivity,
  GarminDay,
  WeighInRow,
  Workout,
} from './types'
import { isOld, weights } from './weights'
import { zoneDayKey } from './zone'

export const KCAL_PER_KG = 7700
/** How much less a day burns for every kg lost. */
const BURN_PER_KG = 24
/** A day with less logged than this was not logged, unless it is a yolo day. */
const LOGGED_KCAL = 1000
/** The days the forecast looks back on, and the longer stretch it reads the scale over. */
export const LOOK_BACK = 28
const SCALE_BACK = 42
/**
 * What the scale's line has to outweigh, in squared days: seven weekly weigh-ins (1,372) get a
 * fifth of the say, one a day for six weeks (about 6,200) more than half.
 */
const DOUBT = 5000

export interface WeighIn {
  date: string
  kg: number
}

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

/** The first of the `n` days ending today. */
export const windowStart = (today: string, n: number) => addDays(today, 1 - n)

/** What an activity burnt above resting; recorded walks count as moving. */
function workoutKcal(a: GarminActivity, day: GarminDay | undefined) {
  if (a.kcal === null || a.type?.includes('walking')) return 0
  const resting = a.bmr_kcal ?? ((day?.resting_kcal ?? 0) * (a.seconds ?? 0)) / 86_400
  return Math.max(0, a.kcal - resting)
}

/** The calendar day a workout counts on. */
export const dayOfWorkout = (w: Workout) => w.day ?? zoneDayKey(w.finished_at!)

/**
 * What a day's workouts burnt, for Burnt and for the food room alike: Garmin's activities, plus
 * the cardio typed by hand that no activity covers.
 */
export function workoutKcalOn(
  day: GarminDay | undefined,
  activities: GarminActivity[],
  date: string,
  workouts: Workout[] = [],
) {
  let weights = 0
  let cardio = 0
  for (const a of live(activities)) {
    if (a.date !== date) continue
    if (a.type?.includes('strength')) weights += workoutKcal(a, day)
    else cardio += workoutKcal(a, day)
  }
  for (const w of live(workouts)) {
    if (w.type === 'weights' || w.garmin_activity_id !== null || w.kcal === null) continue
    if (dayOfWorkout(w) === date) cardio += w.kcal
  }
  return { weights, cardio }
}

/**
 * Where the forecast starts, so one odd weigh-in does not move it: every weigh-in of the last 42
 * days brought up to today at the expected loss, then averaged. Else the last one.
 */
function startWeight(scale: WeighIn[], lossPerDay: number, today: string): number {
  const recent = scale.filter((w) => w.date >= windowStart(today, SCALE_BACK))
  if (!recent.length) return scale.at(-1)!.kg
  return mean(recent.map((w) => w.kg - lossPerDay * daysBetween(w.date, today)))
}

/** What a day's food came to; null when the day was not logged. */
export function countedTotal(entries: FoodEntry[], days: FoodDay[], date: string): number | null {
  const yolo = yoloOn(days, date)
  const { logged, total } = dayTotals(entries, date, yolo)
  return yolo !== null || logged.kcal >= LOGGED_KCAL ? total : null
}

/** What was eaten on each finished day of the window that was logged; others are left out. */
function counted(entries: FoodEntry[], days: FoodDay[], today: string, n: number): number[] {
  const out: number[] = []
  for (let i = 1; i < n; i++) {
    const total = countedTotal(entries, days, addDays(today, -i))
    if (total !== null) out.push(total)
  }
  return out
}

/**
 * The scale's way into a window: from its left edge, on the line from the weigh-in before it to
 * the first one inside. Empty when there is no such pair, when the one before is an old one, or
 * when a weigh-in sits on the edge.
 */
export function leadIn(scale: WeighIn[], from: string): WeighIn[] {
  const before = scale.filter((w) => w.date < from && !isOld(w.date, from)).at(-1)
  const first = scale.find((w) => w.date >= from)
  if (!before || !first || first.date === from) return []
  const part = daysBetween(before.date, from) / daysBetween(before.date, first.date)
  return [{ date: from, kg: before.kg + (first.kg - before.kg) * part }, first]
}

/**
 * What the scale should have done, from what was burnt and eaten: it leaves from the last
 * weigh-in at or before `from`, else the first after it, and runs to today without ever
 * anchoring again. A day without logged food or a Garmin total takes the average of the others.
 * It never starts before the first day that has both: an average carried over months without
 * data would draw a fall nobody ate for.
 */
export function expectedSince(input: {
  scale: WeighIn[]
  entries: FoodEntry[]
  days: FoodDay[]
  watch: GarminDay[]
  from: string
  today: string
}): WeighIn[] {
  const { scale, entries, days, watch, from, today } = input
  const totals = new Map(live(watch).map((d) => [d.date, d.total_kcal]))
  let first = today
  for (const [date, total] of totals) {
    if (total !== null && date < first && countedTotal(entries, days, date) !== null) first = date
  }
  const known = scale.filter((w) => w.date >= first && w.date <= today)
  const anchor = known.filter((w) => w.date <= from).at(-1) ?? known.find((w) => w.date > from)
  if (!anchor) return []
  const walked = Array.from({ length: daysBetween(anchor.date, today) }, (_, i) => {
    const date = addDays(anchor.date, i)
    const eaten = countedTotal(entries, days, date)
    const spent = totals.get(date) ?? null
    return eaten === null || spent === null ? null : spent - eaten
  })
  const usable = walked.filter((v) => v !== null)
  if (walked.length && !usable.length) return []
  const usual = usable.length ? mean(usable) : 0
  let kg = anchor.kg
  const path = [anchor]
  walked.forEach((net, i) => {
    kg -= (net ?? usual) / KCAL_PER_KG
    path.push({ date: addDays(anchor.date, i + 1), kg })
  })
  return path.filter((p) => p.date >= from)
}

const burnt = (watch: GarminDay[], today: string, n: number) =>
  live(watch)
    .filter((d) => d.date >= windowStart(today, n) && d.date < today && d.total_kcal !== null)
    .map((d) => d.total_kcal!)

const atLeast = (values: number[], n: number) => (values.length >= n ? mean(values) : null)

/** The weight on each day from `from` to `to`, eating the same every day. */
export function expectedPath(
  weight: number,
  eaten: number,
  burn: number,
  from: string,
  to: string,
): WeighIn[] {
  const path = [{ date: from, kg: weight }]
  let kg = weight
  for (let i = 1; i <= daysBetween(from, to); i++) {
    kg -= (burn - BURN_PER_KG * (weight - kg) - eaten) / KCAL_PER_KG
    path.push({ date: addDays(from, i), kg })
  }
  return path
}

/** As far ahead as a goal is looked for. */
const FIVE_YEARS = 5 * 365

/**
 * What eating `kcal` every day would do: the weight by the date, and the day the goal is
 * reached; null when that rate never gets there.
 */
export function predict(input: {
  start: number
  kcal: number
  burn: number
  today: string
  goalDate: string
  goalKg: number
}) {
  const { start, kcal, burn, today, goalDate, goalKg } = input
  const path = expectedPath(start, kcal, burn, today, goalDate)
  const there = (kg: number) => (goalKg <= start ? kg <= goalKg : kg >= goalKg)
  const long = expectedPath(start, kcal, burn, today, addDays(today, FIVE_YEARS))
  const reached = long.find((p) => there(p.kg))?.date ?? null
  return { path, kg: path.at(-1)!.kg, reached }
}

/** The straight line through the weigh-ins: kg a day, and how far apart their days lie. */
function fit(scale: WeighIn[]) {
  const x = scale.map((w) => daysBetween(scale[0]!.date, w.date))
  const mx = mean(x)
  const my = mean(scale.map((w) => w.kg))
  const top = x.reduce((sum, v, i) => sum + (v - mx) * (scale[i]!.kg - my), 0)
  const spread = x.reduce((sum, v) => sum + (v - mx) ** 2, 0)
  return { perDay: top / spread, spread }
}

/** Carbs low or open move water on the scale, not fat. */
function swingsWater(p: FoodPhase, scale: WeighIn[]) {
  if (!p.rule || p.kcal === null) return false
  const { carbs } = gramsOn({ ...p.rule, kcal: p.kcal }, scale, p.start_date)
  return carbs === null || carbs <= LOW_CARBS
}

/**
 * The watch's burn, moved towards the burn that explains what the scale did over the last 42
 * days (read as at most 400 kcal from the watch). The scale counts for more the longer and the
 * denser it has been read, so one weigh-in cannot swing it. The watch alone when low-carb or
 * carbs-open days, or the week after them, are in those days.
 */
export function correctedBurn(
  eaten: number,
  watchBurn: number,
  scale: WeighIn[],
  phases: FoodPhase[],
  today: string,
): number {
  const from = windowStart(today, SCALE_BACK)
  const recent = scale.filter((w) => w.date >= from && w.date <= today)
  const disturbed = live(phases).some(
    (p) =>
      p.start_date <= today &&
      addDays(p.start_date, p.days - 1 + 7) >= from &&
      swingsWater(p, scale),
  )
  if (recent.length < 2 || disturbed) return watchBurn
  const { perDay, spread } = fit(recent)
  const read = eaten - perDay * KCAL_PER_KG
  const off = Math.max(-400, Math.min(400, read - watchBurn))
  return watchBurn + off * (spread / (spread + DOUBT))
}

/** The day a forecast is drawn to: the goal date, or a year ahead once that has passed. */
export const drawnDate = (goalDate: string, today: string) =>
  goalDate > today ? goalDate : addDays(today, 365)

/** The weight to expect on the goal date, from the last 28 days. */
export function forecast(input: {
  entries: FoodEntry[]
  days: FoodDay[]
  phases: FoodPhase[]
  watch: GarminDay[]
  weighIns?: WeighInRow[]
  today: string
  goalDate: string
  /** What today's diet allows: eaten where too little was logged. */
  target: number | null
  /** The burn of a person who counts by the body or typed it, instead of the watch. */
  fixedBurn?: number | null
  /** What held the weight, for a watch without figures. */
  holds?: number | null
  /** Maintaining: from today the diet is eaten, not what was eaten before it. */
  keeps?: boolean
  /** Maintaining: the lowest and highest kg that count as holding. */
  band?: readonly [number, number]
}) {
  const { entries, days, phases, watch, today, goalDate } = input
  const { target, fixedBurn = null, holds = null, keeps = false } = input
  const scale = weights(watch, input.weighIns ?? []).filter((w) => w.date <= today)
  const logged = atLeast(counted(entries, days, today, LOOK_BACK), 7)
  const watchBurn = atLeast(burnt(watch, today, LOOK_BACK), 1)
  // The correction reads the food and the watch over the same days as the scale.
  const longEaten = atLeast(counted(entries, days, today, SCALE_BACK), 7)
  const longBurn = atLeast(burnt(watch, today, SCALE_BACK), 1)
  const burn =
    fixedBurn ??
    (longEaten === null || longBurn === null
      ? (watchBurn ?? holds)
      : correctedBurn(longEaten, longBurn, scale, phases, today))
  if (!scale.length || burn === null) return null
  const usual = logged ?? target ?? burn
  const start = startWeight(scale, (burn - usual) / KCAL_PER_KG, today)
  // ahead, maintaining, it is the diet against what held the weight, which it is set from
  const eaten = keeps ? (target ?? usual) : usual
  const spent = keeps ? (holds ?? burn) : burn
  const { band } = input
  const path = heldAt(expectedPath(start, eaten, spent, today, goalDate), band)
  const now = scale.at(-1)!.kg
  return { scale, now, eaten, usual, burn: spent, ...(band && { band }), path, kg: path.at(-1)!.kg }
}

/** A path that stops at the band's edge and is flat from there. */
function heldAt(path: WeighIn[], band: readonly [number, number] | undefined) {
  if (!band || !path.length) return path
  const [low, high] = band
  const start = path[0]!.kg
  const floor = start < low ? -Infinity : start > high ? high : low
  const roof = start > high ? Infinity : start < low ? low : high
  return path.map((p) => ({ ...p, kg: Math.min(roof, Math.max(floor, p.kg)) }))
}

/**
 * The forecast as Prediction shows it. Without a typed figure it eats what the forecast does,
 * unrounded, so there is one weight for one day.
 */
export function outlook(
  from: NonNullable<ReturnType<typeof forecast>>,
  input: { typed: number | null; today: string; goalDate: string; goalKg: number },
) {
  const { typed, today, goalDate, goalKg } = input
  const start = from.path[0]!.kg
  const kcal = typed ?? from.eaten
  const out = predict({ start, kcal, burn: from.burn, today, goalDate, goalKg })
  // the band stops the diet being kept; other calories are a what-if and go on
  if (kcal !== from.eaten) return out
  const path = heldAt(out.path, from.band)
  return { ...out, path, kg: path.at(-1)!.kg }
}

/**
 * The expected line as drawn: it leaves from the last weigh-in and meets the forecast, which
 * starts from what the last six weeks' weigh-ins say, four weeks on.
 */
export function fromLast(path: { date: string; kg: number }[], last: WeighIn | undefined) {
  if (!last || !path.length) return path
  const gap = last.kg - path[0]!.kg
  const span = Math.min(28, path.length - 1)
  const rest = path
    .slice(1)
    .map((p, i) => ({ ...p, kg: p.kg + gap * Math.max(0, 1 - (i + 1) / span) }))
  return [{ ...path[0]!, date: last.date, kg: last.kg }, ...rest]
}

/** How far ahead the weight card looks; the Prediction tab goes on to the goal. */
export const CARD_AHEAD = 14

/**
 * The card's dotted line: the start of the Prediction line, so both give a day the same weight.
 * Its last point is the date and weight the card names.
 */
export const cardLine = (path: WeighIn[], last: WeighIn | undefined) =>
  fromLast(path, last).slice(0, CARD_AHEAD + 1)

/** The first of every month after `from` up to `to`, with its initial. */
export function monthTicks(from: string, to: string) {
  const out: { date: string; label: string }[] = []
  const at = new Date(`${from.slice(0, 7)}-01T00:00:00Z`)
  for (;;) {
    at.setUTCMonth(at.getUTCMonth() + 1)
    const date = at.toISOString().slice(0, 10)
    if (date > to) return out
    out.push({ date, label: 'JFMAMJJASOND'.charAt(at.getUTCMonth()) })
  }
}
