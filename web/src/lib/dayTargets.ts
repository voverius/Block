/**
 * What a day aims at, one answer for every screen: the diet its stretch was made with, else the
 * calories that held the weight then. src/food.rs matches.
 */
import { dietOn } from './dietDays'
import { addDays, type Targets } from './food'
import { bodyBurn, bodyOf, maintenance, type Burn } from './goal'
import { countedTotal, forecast, LOOK_BACK } from './progress'
import { gramsOn, weightAt } from './targets'
import type { FoodDay, FoodEntry, FoodPhase, GarminDay, WeighInRow } from './types'
import { weights } from './weights'

/** Protein for a day with no diet, in g per kg of body weight. */
const PROTEIN_PER_KG = 1.6

export interface DayData {
  phases: FoodPhase[]
  entries: FoodEntry[]
  days: FoodDay[]
  watch: GarminDay[]
  weighIns: WeighInRow[]
  burn: Burn
}

/** The calories that held the weight going into a day; later days never move it. */
export function maintenanceOn(data: DayData, date: string) {
  const { source, typed } = data.burn
  const scale = weights(data.watch, data.weighIns).filter((w) => w.date <= date)
  const watched = source === 'garmin' ? data.watch.filter((d) => d.deleted_at === null) : []
  const total = new Map(watched.map((d) => [d.date, d.total_kcal]))
  const days = Array.from({ length: LOOK_BACK }, (_, i) => {
    const day = addDays(date, i - LOOK_BACK)
    return {
      date: day,
      eaten: countedTotal(data.entries, data.days, day),
      burnt: total.get(day) ?? null,
    }
  })
  return maintenance({
    days,
    scale,
    today: date,
    typed: source === 'typed' ? typed : null,
    body: source === 'typed' ? null : bodyOf(data.burn),
    picked: source === 'garmin' ? null : source,
  })
}

export function dayTargets(data: DayData, date: string): Targets {
  const scale = weights(data.watch, data.weighIns)
  const diet = dietOn(data.phases, date)
  if (diet) return gramsOn({ ...diet.rule, kcal: diet.kcal }, scale, date)
  const kg = weightAt(scale, date)
  return {
    kcal: maintenanceOn(data, date)?.kcal ?? null,
    protein: kg === null ? null : Math.round(PROTEIN_PER_KG * kg),
    carbs: null,
    fat: null,
    fibre: null,
  }
}

/** The forecast from a person's days; null without a weigh-in or any idea of what they burn. */
export function forecastFor(
  data: DayData,
  today: string,
  goalDate: string,
  /** The goal while maintaining. */
  keep: { kg: number; band: number } | null = null,
) {
  const { source, typed } = data.burn
  const body = bodyOf(data.burn)
  const kg = weights(data.watch, data.weighIns)
    .filter((w) => w.date <= today)
    .at(-1)?.kg
  const fixed =
    source === 'typed'
      ? typed
      : source === 'body' && body && kg !== undefined
        ? Math.round(bodyBurn(body, kg, today))
        : null
  return forecast({
    ...data,
    today,
    goalDate,
    keeps: !!keep,
    ...(keep && { band: [keep.kg - keep.band, keep.kg + keep.band] as const }),
    target: dayTargets(data, today).kcal,
    fixedBurn: fixed,
    holds: maintenanceOn(data, today)?.kcal ?? null,
  })
}
export type Forecast = NonNullable<ReturnType<typeof forecastFor>>
