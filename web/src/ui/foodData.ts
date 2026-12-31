import { useMemo } from 'react'
import { useAccount, useNow } from '../app'
import { creatorOf, withRecipeMarks } from '../lib/food'
import type { Person } from '../lib/person'
import type { Recipe } from '../lib/types'
import { useRows } from './rows'
import { zoneDayKey } from '../lib/zone'

/** Today in the Settings zone; it moves on at midnight while the screen stays open. */
export const useToday = () => zoneDayKey(useNow(60_000))

/** The recipes as this person has them: one they deleted reads as deleted. */
function useRecipes() {
  const rows = useRows('recipes')
  const marks = useRows('recipe_marks')
  return useMemo(() => withRecipeMarks(rows, marks), [rows, marks])
}

/** Whoever else added a meal, with their colour and picture where this browser knows them. */
export function useCreator(meal: Recipe): Person | null {
  const { person, people, names } = useAccount()
  const by = creatorOf(meal, person?.id, names)
  return by && (people.find((p) => p.id === by.id) ?? { ...by, owner: false })
}

export const useFoodData = () => ({
  foods: useRows('foods'),
  recipes: useRecipes(),
  ingredients: useRows('recipe_ingredients'),
  phases: useRows('food_phases'),
  entries: useRows('food_entries'),
  days: useRows('food_days'),
  watch: useRows('garmin_days'),
  weighIns: useRows('weigh_ins'),
})
export type FoodData = ReturnType<typeof useFoodData>
