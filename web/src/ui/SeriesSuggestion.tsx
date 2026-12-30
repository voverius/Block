import { useTable } from '../lib/sharedLive'
import { useMemo } from 'react'
import { useContainers, useItems } from '../app'
import { saveSettings, useSettings } from '../data/settings'
import { tracking } from '../data/tracking'
import { suggestSeries, type SeriesSuggestion } from '../lib/recurrenceInfer'
import { unpickableIds } from '../lib/tree'

/**
 * Patterns Block noticed in the tasks (the ClickUp API hides repeat rules, so "Gym" arrives as
 * separate tasks). They are only offered, in the Dates picker ("Repeat daily at 7:00?"): never
 * applied on their own. Dismissed suggestions stay away.
 */
export function useSeriesSuggestions() {
  const items = useItems()
  const containers = useContainers()
  const recurrences = useTable('recurrences')
  const { dismissedSeries: dismissed } = useSettings()
  const all = useMemo(
    () => suggestSeries(items, recurrences, Date.now(), unpickableIds(containers)),
    [items, recurrences, containers],
  )
  const list = useMemo(() => all.filter((s) => !dismissed.includes(s.key)), [all, dismissed])
  return {
    list,
    all,
    dismiss: (s: SeriesSuggestion) =>
      void saveSettings((now) => ({ dismissedSeries: [...now.dismissedSeries, s.key] })),
    /** Puts the rule on the latest task of the pattern, linked to the tasks that formed it. */
    accept: (s: SeriesSuggestion, rule = s.rule) =>
      tracking.setRecurrence(s.headId, { ...rule, key: s.key, members: s.itemIds }),
  }
}
