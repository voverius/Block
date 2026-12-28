import { useEffect, useRef, useState } from 'react'
import { useShared } from './sharedLive'
import { db } from '../data/db'
import { tracking, type Ghost } from '../data/tracking'

/** The last plan per range, so a view mounted again paints its ghosts at once. */
const cache = new Map<string, Ghost[]>()

/**
 * Previews of recurring tasks' coming occurrences inside [from, to) (read-only). Every
 * finished plan is shown unless a newer one already is, so ghosts appear as soon as the data
 * is there rather than once syncing has gone quiet.
 */
export function useGhosts(from: number, to: number): Ghost[] {
  const key = `${from}|${to}`
  const [out, setOut] = useState<Ghost[]>(() => cache.get(key) ?? [])
  const applied = useRef(0)
  const runs = useRef(0)
  // Re-plan whenever a rule, a head task or an occurrence changes.
  const stamp = useShared(
    'ghost-stamp',
    async () => {
      const [r, i] = await Promise.all([db.recurrences.toArray(), db.items.toArray()])
      const revs = r.map((x) => `${x.id}:${x.updated_at}:${x.deleted_at}`).join()
      let last = 0
      for (const x of i) if (x.updated_at > last) last = x.updated_at
      return `${revs}|${i.length}|${last}`
    },
    '',
  )
  useEffect(() => {
    const run = ++runs.current
    void (async () => {
      const next = await tracking.ghosts(from, to)
      // An older plan that finishes late never replaces a newer one.
      if (run < applied.current) return
      applied.current = run
      cache.set(key, next)
      setOut(next)
    })()
  }, [from, to, key, stamp])
  return out
}
