/**
 * Which diet each day has, and the rows a change to the plan writes. A stretch keeps the rule it
 * was made with, and nothing here writes a day before today.
 */
import { addDays, daysBetween } from './food'
import { normalizeDiet, type Diet, type DietRule, type Macro } from './targets'
import type { FoodPhase } from './types'

/** A stretch with no end. */
export const OPEN_DAYS = 36500

/** A `food_phases` row; `kind` is the diet's id. */
export type PlanRow = FoodPhase

export interface DayDiet {
  id: string
  name: string
  colour: string
  kcal: number
  rule: DietRule
}

export interface PlanContext {
  today: string
  now: number
  newId: () => string
}

const ruleOf = ({ name, colour, protein, carbs, fat, fibre }: DietRule): DietRule => ({
  name,
  colour,
  protein,
  carbs,
  fat,
  fibre,
})

const live = (rows: PlanRow[]) => rows.filter((r) => r.deleted_at === null)
const endOf = (r: PlanRow) => addDays(r.start_date, r.days)
const covers = (r: PlanRow, date: string) => r.start_date <= date && endOf(r) > date

/** A stored rule is input from outside: read as far as it can be trusted. */
function trusted(rule: unknown): DietRule | null {
  if (!rule || typeof rule !== 'object') return null
  return ruleOf(normalizeDiet({ ...rule, id: 'row' })!)
}

/** A row without a rule or calories counts as no row. src/food.rs matches. */
const usable = (r: PlanRow) => trusted(r.rule) !== null && r.kcal !== null

/** The latest start, then the latest written. */
const rowOn = (rows: PlanRow[], date: string): PlanRow | undefined =>
  live(rows)
    .filter((r) => usable(r) && covers(r, date))
    .sort((a, b) => b.start_date.localeCompare(a.start_date) || b.updated_at - a.updated_at)[0]

/** The diet of a day, as its stretch keeps it; null on a day with no stretch. */
export function dietOn(rows: PlanRow[], date: string): DayDiet | null {
  const row = rowOn(rows, date)
  if (!row) return null
  const rule = trusted(row.rule)!
  return { id: row.kind, name: rule.name, colour: rule.colour, kcal: row.kcal!, rule }
}

export const dietDays = (rows: PlanRow[], today: string, n = 14) =>
  Array.from({ length: n }, (_, i) => {
    const date = addDays(today, i)
    return { date, diet: dietOn(rows, date) }
  })

const MACRO_KEYS = ['protein', 'carbs', 'fat', 'fibre'] as const

/** By value: the server sends a stored rule back with its keys in another order. */
const sameMacro = (a: Macro, b: Macro) =>
  a === b ||
  (!!a && !!b && a !== 'rest' && b !== 'rest' && a.value === b.value && a.unit === b.unit)

const sameMacros = (a: DietRule, b: DietRule) => MACRO_KEYS.every((k) => sameMacro(a[k], b[k]))

/** Whether the day already has exactly this diet's figures. */
function has(rows: PlanRow[], date: string, diet: Diet) {
  const day = dietOn(rows, date)
  return !!day && day.id === diet.id && day.kcal === diet.kcal && sameMacros(day.rule, diet)
}

/** The first day from `from` on which the row is the one that counts; null when it never is. */
function seen(rows: PlanRow[], row: PlanRow, from: string): string | null {
  let date = from > row.start_date ? from : row.start_date
  // A year is further than anything is planned on top of another stretch.
  for (let i = 0; i < 366 && date < endOf(row); i++, date = addDays(date, 1)) {
    if (rowOn(rows, date)?.id === row.id) return date
  }
  return null
}

const gramsOf = (m: Diet['protein']) => (m && m !== 'rest' && m.unit === 'g' ? m.value : null)

/** A diet's figures as a row holds them: the rule, and the grams that need no weight. */
const figures = (diet: Diet) => ({
  kind: diet.id,
  kcal: diet.kcal,
  protein: gramsOf(diet.protein),
  carbs: gramsOf(diet.carbs),
  fat: gramsOf(diet.fat),
  fibre: gramsOf(diet.fibre),
  rule: ruleOf(diet),
})

const make = (diet: Diet, start: string, days: number, ctx: PlanContext): PlanRow => ({
  ...figures(diet),
  id: ctx.newId(),
  start_date: start,
  days,
  created_at: ctx.now,
  updated_at: ctx.now,
  deleted_at: null,
})

/** The length left of a stretch from `start` to its old end; an open one stays open. */
const left = (row: PlanRow, start: string) =>
  row.days >= OPEN_DAYS ? OPEN_DAYS : daysBetween(start, endOf(row))

/** One day on another diet; the stretch around it keeps its rule. */
export function setOnlyDay(rows: PlanRow[], date: string, diet: Diet, ctx: PlanContext): PlanRow[] {
  if (date < ctx.today || has(rows, date, diet)) return []
  const day = make(diet, date, 1, ctx)
  const row = rowOn(rows, date)
  if (!row) return [day]
  const before = daysBetween(row.start_date, date)
  // Where the stretch shows again: another may start on top of it.
  const next = seen(rows, row, addDays(date, 1))
  const after = next ? left(row, next) : 0
  const at = { updated_at: ctx.now }
  const out: PlanRow[] = [day]
  if (before) {
    out.push({ ...row, ...at, days: before })
    if (after) out.push({ ...row, ...at, id: ctx.newId(), start_date: next!, days: after })
  } else {
    out.push(
      after
        ? { ...row, ...at, start_date: next!, days: after }
        : { ...row, ...at, deleted_at: ctx.now },
    )
  }
  return out
}

/** This diet from the day on; what was planned later goes. */
export function setFromHere(
  rows: PlanRow[],
  date: string,
  diet: Diet,
  ctx: PlanContext,
): PlanRow[] {
  if (date < ctx.today) return []
  const later = live(rows).filter((r) => r.start_date >= date)
  const row = rowOn(rows, date)
  const same = has(rows, date, diet)
  if (same && !later.some((r) => r.id !== row?.id)) {
    if (row && row.days >= OPEN_DAYS) return []
  }
  const out: PlanRow[] = later.map((r) => ({ ...r, deleted_at: ctx.now, updated_at: ctx.now }))
  // Every stretch still reaching the day ends before it.
  for (const r of live(rows).filter((r) => r.start_date < date && endOf(r) > date)) {
    out.push({ ...r, days: daysBetween(r.start_date, date), updated_at: ctx.now })
  }
  out.push(make(diet, date, OPEN_DAYS, ctx))
  return out
}

/** Gives every stretch of `id` from today on the figures of `diet`, splitting the running one. */
function replace(rows: PlanRow[], id: string, diet: Diet, ctx: PlanContext): PlanRow[] {
  const { today, now } = ctx
  const out: PlanRow[] = []
  const to = figures(diet)
  const planned = live(rows)
    .filter((r) => usable(r) && r.kind === id && endOf(r) > today)
    .sort((a, b) => a.start_date.localeCompare(b.start_date))
  for (const r of planned) {
    const day = dietOn([r], r.start_date)!
    if (r.kind === diet.id && day.kcal === diet.kcal && sameMacros(day.rule, diet)) {
      if (day.name === diet.name && day.colour === diet.colour) continue
    }
    // Written where it shows, so that it cannot come out above what lies on top of it.
    const from = seen(rows, r, today)
    if (!from) continue
    if (from === r.start_date) {
      out.push({ ...r, ...to, updated_at: now })
    } else {
      out.push({ ...r, days: daysBetween(r.start_date, from), updated_at: now })
      const rest = { id: ctx.newId(), start_date: from, days: left(r, from), updated_at: now }
      out.push({ ...r, ...to, ...rest })
    }
  }
  return out
}

/** A changed diet counts from today; past days keep what they were made with. */
export const saveDiet = (rows: PlanRow[], diet: Diet, ctx: PlanContext) =>
  replace(rows, diet.id, diet, ctx)

/** From today the stretches of a deleted diet take `instead`. */
export const removeDiet = (rows: PlanRow[], id: string, instead: Diet, ctx: PlanContext) =>
  replace(rows, id, instead, ctx)
