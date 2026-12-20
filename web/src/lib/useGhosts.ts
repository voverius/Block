import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking, type Ghost } from '../data/tracking'
import { applyGhostDurations, type RecurrenceRule } from './recurrence'

/** The last plan per range, so a view mounted again paints its ghosts at once. */
const cache = new Map<string, Ghost[]>()

/**
 * Future (not yet created) occurrences of recurring tasks that fall inside [from, to). Every
 * finished plan is shown unless a newer one already is, so ghosts appear as soon as the data
 * is there rather than once syncing has gone quiet.
 */
export function useGhosts(from: number, to: number): Ghost[] {
  const key = `${from}|${to}`
  const [out, setOut] = useState<Ghost[]>(() => cache.get(key) ?? [])
  const applied = useRef(0)
  const runs = useRef(0)
  // Re-plan whenever a rule, a head task or an occurrence changes.
  const stamp = useLiveQuery(
    async () => {
      const [r, i] = await Promise.all([db.recurrences.toArray(), db.items.toArray()])
      const revs = r.map((x) => `${x.id}:${x.updated_at}:${x.deleted_at}`).join()
      let last = 0
      for (const x of i) if (x.updated_at > last) last = x.updated_at
      return `${revs}|${i.length}|${last}`
    },
    [],
    '',
  )
  useEffect(() => {
    const run = ++runs.current
    void (async () => {
      const g = await tracking.ghosts(from, to)
      const rules = new Map<string, RecurrenceRule>()
      for (const r of await db.recurrences.toArray()) {
        if (r.deleted_at === null) rules.set(r.id, tracking.readRule(r))
      }
      // An older plan that finishes late never replaces a newer one.
      if (run < applied.current) return
      applied.current = run
      const next = applyGhostDurations(g, rules)
      cache.set(key, next)
      setOut(next)
    })()
  }, [from, to, key, stamp])
  return out
}
