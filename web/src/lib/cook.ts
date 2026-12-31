/** A dish from its ingredients: their figures, the whole, and one portion of it. */
import { figuresOf, gramsOf, scale } from './food'
import type { Figures, Food, Recipe, RecipeIngredient } from './types'

/** An ingredient as it weighs in the whole dish. */
export type Line = Figures & { food_id: string | null; name: string; grams: number | null }

const ZERO: Figures = { kcal: 0, protein: 0, carbs: 0, fat: 0, fibre: 0 }
const KEYS = ['kcal', 'protein', 'carbs', 'fat', 'fibre'] as const

/** A food's figures for an amount of it. */
export const lineOf = (food: Food, grams: number): Line => ({
  food_id: food.id,
  name: food.name,
  grams,
  ...scale(food, grams / 100),
})

/** A dish's row as a line. What is needed but not known stays unknown. */
function fromRow(row: RecipeIngredient, foods: Food[]): Line {
  const food = foods.find((f) => f.id === row.food_id)
  const grams = gramsOf(row, food)
  const figures =
    row.amount === 0
      ? ZERO
      : food && food.kcal !== null && grams !== null
        ? scale(food, grams / 100)
        : row.staple || row.optional
          ? ZERO
          : { kcal: null, protein: null, carbs: null, fat: null, fibre: null }
  return { food_id: row.food_id, name: food?.name ?? row.name, grams, ...figuresOf(figures) }
}

/** The lines of one dish's rows, in their order. */
export const dishLines = (rows: RecipeIngredient[], foods: Food[]): Line[] =>
  rows
    .filter((r) => r.deleted_at === null)
    .sort((a, b) => a.position - b.position)
    .map((r) => fromRow(r, foods))

/** The same ingredient at a new weight. */
export function regram(i: Line, grams: number | null, foods: Food[]): Line {
  const food = foods.find((f) => f.id === i.food_id)
  if (grams === null) return { ...i, grams }
  if (food && food.kcal !== null) return { ...i, grams, ...scale(food, grams / 100) }
  if (i.grams) return { ...i, grams, ...scale(i, grams / i.grams) }
  return { ...i, grams }
}

/** The whole dish by its ingredients; null without a list or with calories missing. */
export function wholeOf(lines: Line[]): Figures | null {
  if (!lines.length) return null
  const sum = { ...ZERO }
  for (const i of lines) {
    for (const k of KEYS) {
      const a = sum[k]
      const b = i[k]
      sum[k] = a === null || b === null ? null : a + b
    }
  }
  return sum.kcal === null ? null : sum
}

const known = (lines: Line[], k: (typeof KEYS)[number]) =>
  lines.reduce((sum, i) => sum + (i[k] ?? 0), 0)

const same = (i: Line) => `${i.food_id} ${i.name} ${i.grams}`

/**
 * The whole dish as the list stands now. A list with calories missing keeps the figures it
 * started with, moved by what was changed among the lines that are known.
 */
function wholeNow(now: Line[], start: { whole: Figures | null; lines: Line[] }): Figures | null {
  const summed = wholeOf(now)
  if (summed || !now.length || !start.whole || !start.lines.length) return summed
  // A line without figures is inside the starting ones only as it was then.
  const rest = start.lines.map(same)
  const fresh = now.filter((i) => {
    const at = rest.indexOf(same(i))
    if (at >= 0) rest.splice(at, 1)
    return at < 0
  })
  const moved = { ...start.whole }
  for (const k of KEYS) {
    const was = moved[k]
    if (fresh.some((i) => i[k] === null)) moved[k] = null
    else if (was !== null) moved[k] = Math.max(0, was + known(now, k) - known(start.lines, k))
  }
  return moved.kcal === null ? null : moved
}

/**
 * What saving a dish writes about its figures for one portion: nothing where neither the list
 * nor what it makes was changed, so a stated or guessed figure stays as it is.
 */
export function dishFigures(
  old: Recipe | undefined,
  opened: Line[],
  now: Line[],
  makes: number,
): Partial<Recipe> {
  const before = old?.portions ?? 1
  const changed = opened.map(same).join('|') !== now.map(same).join('|')
  if (changed) {
    const stated = old && old.kcal !== null ? scale(old, before) : wholeOf(opened)
    const whole = old ? wholeNow(now, { whole: stated, lines: opened }) : wholeOf(now)
    if (whole) {
      const figures_basis = wholeOf(now) ? 'calculated' : (old?.figures_basis ?? 'unknown')
      return { portions: makes, ...scale(whole, 1 / makes), figures_basis }
    }
  }
  if (old && makes === before) return {}
  // A dish that never said what it makes has its figures for one portion already.
  if (old && old.portions === null && old.kcal !== null) return { portions: makes }
  if (old && old.kcal !== null) return { portions: makes, ...scale(old, before / makes) }
  const whole = wholeOf(now)
  return whole ? { portions: makes, ...scale(whole, 1 / makes) } : { portions: makes }
}
