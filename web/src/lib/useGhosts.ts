import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking, type Ghost } from '../data/tracking'
import { applyGhostDurations, type RecurrenceRule } from './recurrence'

/** Future (not yet created) occurrences of recurring tasks that fall inside [from, to). */
export function useGhosts(from: number, to: number): Ghost[] {
  const [out, setOut] = useState<Ghost[]>([])
  // Re-plan whenever a rule, a head task or an occurrence changes.
  const stamp = useLiveQuery(
    async () => {
      const [r, i] = await Promise.all([db.recurrences.toArray(), db.items.toArray()])
      const revs = r.map((x) => x.rev ?? x.updated_at).join()
      return `${revs}|${i.length}|${Math.max(0, ...i.map((x) => x.updated_at))}`
    },
    [],
    '',
  )
  useEffect(() => {
    let live = true
    void (async () => {
      const g = await tracking.ghosts(from, to)
      const rules = new Map<string, RecurrenceRule>()
      for (const r of await db.recurrences.toArray()) {
        if (r.deleted_at === null) rules.set(r.id, tracking.readRule(r))
      }
      if (live) setOut(applyGhostDurations(g, rules))
    })()
    return () => {
      live = false
    }
  }, [from, to, stamp])
  return out
}
