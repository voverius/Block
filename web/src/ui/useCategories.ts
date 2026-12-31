import { useMemo } from 'react'
import { useTable } from '../lib/sharedLive'
import { CATEGORY_KEY, categoriesOf } from '../lib/budget'
import { parseSeries } from '../lib/budgetSeries'

/** The expense categories of this person, with any already in use. */
export function useCategories(): string[] {
  const settings = useTable('budget_settings')
  const expenses = useTable('expenses')
  const builds = useTable('builds')
  return useMemo(
    () =>
      categoriesOf(
        settings.find((s) => s.id === CATEGORY_KEY),
        // A series counts before its payments are stored: they are projected from it.
        [...expenses, ...parseSeries(settings)],
        builds.some((b) => b.deleted_at === null),
      ),
    [settings, expenses, builds],
  )
}
