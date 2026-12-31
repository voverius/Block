import { describe, expect, it } from 'vitest'
import { dishFigures, dishLines, regram, wholeOf } from './cook'
import type { Food, Recipe, RecipeIngredient } from './types'

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
const food = (id: string, kcal: number, protein: number): Food => ({
  ...stamp,
  id,
  name: id,
  aliases: null,
  aisle: null,
  staple: 0,
  kcal,
  protein,
  carbs: 0,
  fat: 0,
  fibre: 0,
  g_per_piece: null,
  g_per_ml: null,
  imported_at: null,
})
const foods = [food('rice', 360, 7), food('chicken', 110, 23), food('oil', 900, 0)]
const row = (food_id: string, grams: number, at: number): RecipeIngredient => ({
  ...stamp,
  id: `i${at}`,
  recipe_id: 'r1',
  position: at,
  food_id,
  name: food_id,
  amount: grams,
  unit: 'g',
  grams,
  aisle: null,
  staple: 0,
  optional: 0,
})
const rows = [row('rice', 500, 1), row('chicken', 1000, 2), row('oil', 40, 3)]
const lines = dishLines(rows, foods)
const dish = (p: Partial<Recipe> = {}) =>
  ({
    id: 'r1',
    portions: 6,
    kcal: 543,
    protein: 44.2,
    carbs: 0,
    fat: 0,
    fibre: 0,
    figures_basis: 'calculated',
    ...p,
  }) as Recipe

describe('the figures of a dish', () => {
  it('are the ingredients divided by what it makes', () => {
    expect(wholeOf(lines)).toMatchObject({ kcal: 3260, protein: 265 })
    const made = dishFigures(undefined, [], lines, 6)
    expect(made).toMatchObject({ portions: 6, figures_basis: 'calculated' })
    expect(made.kcal).toBeCloseTo(3260 / 6)
    expect(made.protein).toBeCloseTo(265 / 6)
  })

  it('are left alone when nothing changed, a guess included', () => {
    expect(dishFigures(dish({ kcal: 700, figures_basis: 'estimated' }), lines, lines, 6)).toEqual(
      {},
    )
    expect(dishFigures(dish({ portions: null }), [], [], 1)).toEqual({})
  })

  it('follow Makes without summing the ingredients again', () => {
    const got = dishFigures(dish({ kcal: 500, protein: 40 }), lines, lines, 5)
    expect(got).toMatchObject({ portions: 5, kcal: 600, protein: 48 })
  })

  it('only note what it makes where one portion was already known', () => {
    expect(dishFigures(dish({ portions: null }), [], [], 4)).toEqual({ portions: 4 })
  })

  it('follow a changed ingredient', () => {
    const more = [regram(lines[0]!, 600, foods), ...lines.slice(1)]
    expect(dishFigures(dish(), lines, more, 6).kcal).toBeCloseTo(3620 / 6)
  })

  it('keep the stated whole where a line has no figures, moved by the change', () => {
    const some = dishLines([...rows, { ...row('x', 100, 4), food_id: null }], foods)
    const more = [regram(some[0]!, 600, foods), ...some.slice(1)]
    const got = dishFigures(dish({ kcal: 500, figures_basis: 'stated' }), some, more, 6)
    expect(got.kcal).toBeCloseTo((3000 + 360) / 6)
    expect(got.figures_basis).toBe('stated')
  })
})
