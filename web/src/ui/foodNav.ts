/** The ways between the food pages. */
import { router, type FoodPage } from '../lib/route'

export const openFood = (
  foodPage: FoodPage | null = null,
  foodId: string | null = null,
  replace = false,
) => {
  const to = { dest: 'food', foodPage, foodId } as const
  // from a pop-up the page takes over its history entry, so one Back returns
  if (replace) router.go(to, true)
  else router.goFromPopup(to)
}

export const toFood = () => router.go({ dest: 'food' }, true)

/** Back to the day shown before a detail page. */
export const toDay = (date: string | null, today: string) =>
  router.go(
    date && date !== today ? { dest: 'food', foodPage: 'day', foodId: date } : { dest: 'food' },
    true,
  )
