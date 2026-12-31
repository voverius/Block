import { useRows } from './rows'
import { useNow } from '../app'
import { zoneDayKey } from '../lib/zone'

/** Today in the Settings zone; it moves on at midnight while the screen stays open. */
export const useToday = () => zoneDayKey(useNow(60_000))

export const useFoodData = () => ({
  foods: useRows('foods'),
  recipes: useRows('recipes'),
  ingredients: useRows('recipe_ingredients'),
  phases: useRows('food_phases'),
  entries: useRows('food_entries'),
  days: useRows('food_days'),
  watch: useRows('garmin_days'),
  weighIns: useRows('weigh_ins'),
})
export type FoodData = ReturnType<typeof useFoodData>
