import { useTable } from '../lib/sharedLive'
import { useNow } from '../app'
import { trackedWithSubtasks } from '../lib/timer'

/** A task's tracked time with subtasks, for formulas of tracked time. */
export function useTrackedMs(itemId: string): number {
  const entries = useTable('time_entries')
  const items = useTable('items')
  const running = entries.some((e) => e.item_id === itemId && e.end_at === null && !e.deleted_at)
  const now = useNow(running ? 1000 : 60_000)
  const t = trackedWithSubtasks(entries, items, itemId, now)
  return t.own + t.subtasks
}
