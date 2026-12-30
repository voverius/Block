import { useRef, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { liveQuery, type Subscription } from 'dexie'
import { db } from '../data/db'
import type { TableName, TableMap } from './types'

/**
 * One Dexie `liveQuery` subscription per key, kept for the whole session together with its last
 * value, so a view mounted again draws its data on the FIRST render instead of an empty frame.
 */
type Entry = {
  value: unknown
  query: () => unknown
  sub?: Subscription
  listeners: Set<() => void>
}
const entries = new Map<string, Entry>()

function entryOf<T>(key: string, query: () => T | Promise<T>, initial: T): Entry {
  let e = entries.get(key)
  if (!e) {
    const made: Entry = { value: initial, query, listeners: new Set() }
    made.sub = liveQuery(query).subscribe({
      next: (v) => {
        made.value = v
        made.listeners.forEach((l) => l())
      },
      error: () => undefined,
    })
    entries.set(key, made)
    e = made
  }
  return e
}

/** Starts (and keeps) the subscription for `key`, e.g. at app boot. */
export function sharedLive<T>(key: string, query: () => T | Promise<T>, initial: T): void {
  entryOf(key, query, initial)
}

/** The kept value of `key` (the last result, `initial` until the first one arrives). */
export function useShared<T>(key: string, query: () => T | Promise<T>, initial: T): T {
  const e = entryOf(key, query, initial)
  return useSyncExternalStore(
    (fn) => {
      e.listeners.add(fn)
      return () => e.listeners.delete(fn)
    },
    () => e.value as T,
  )
}

/** For tests that reset the database: drops every subscription and kept value. */
export function resetShared(): void {
  for (const e of entries.values()) e.sub?.unsubscribe()
  entries.clear()
}

const last = new Map<string, unknown>()

/**
 * `useLiveQuery` for a query with parameters: the last result per `key` is kept, so a revisit
 * draws at once while the query runs again.
 */
export function useLiveCached<T>(
  key: string,
  query: () => T | Promise<T>,
  deps: unknown[],
  initial: T,
): T {
  const seed = useRef<T>(last.has(key) ? (last.get(key) as T) : initial)
  const keyRef = useRef(key)
  if (keyRef.current !== key) {
    keyRef.current = key
    seed.current = last.has(key) ? (last.get(key) as T) : initial
  }
  const v = useLiveQuery(
    async () => {
      const r = await query()
      last.set(key, r)
      return r
    },
    deps,
    seed.current,
  )
  return v
}

export function resetLiveCache(): void {
  last.clear()
}

/** What `useTable` returns until the database has answered. */
export const NONE: never[] = []

/** Whether `rows` of `useTable` are the table's own: an empty one is then really empty. */
export const isRead = (rows: unknown[]): boolean => rows !== NONE

/** Every row of a synced table, kept for the whole session (see `useShared`). */
export function useTable<T extends TableName>(name: T): TableMap[T][] {
  return useShared<TableMap[T][]>(`t:${name}`, () => db.tbl(name).toArray(), NONE)
}

/** Starts the subscriptions of the main tables, so the first view already finds them loaded. */
export function warmTables(): void {
  for (const n of [
    'containers',
    'items',
    'time_entries',
    'statuses',
    'views',
    'recurrences',
    'budget_settings',
    'field_defs',
    'field_locations',
  ] as const)
    sharedLive(`t:${n}`, () => db.tbl(n).toArray(), NONE as never[])
}
