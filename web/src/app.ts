import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './data/db'
import { store } from './data/store'
import { createSync, type SyncStatus } from './data/sync'
import { makeStatusColors } from './lib/statusColors'

let status: SyncStatus = { state: 'idle', pending: 0, lastSync: null }
const listeners = new Set<() => void>()

export const syncer = createSync({
  db,
  onStatus: (s) => {
    status = s
    listeners.forEach((l) => l())
  },
})

export const startSync = () => syncer.start(store.subscribe)

export function useSyncStatus(): SyncStatus {
  const s = useSyncExternalStore(
    (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    () => status,
  )
  const pending = useLiveQuery(() => db.outbox.count(), [], s.pending)
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])
  return { ...s, pending, state: !online ? 'offline' : s.state }
}

/** Current time, re-rendering every `ms` while active. */
export function useNow(ms = 1000, active = true): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms, active])
  return now
}

export function useIsMobile(): boolean {
  const q = '(max-width: 767px)'
  return useSyncExternalStore(
    (fn) => {
      const m = window.matchMedia(q)
      m.addEventListener('change', fn)
      return () => m.removeEventListener('change', fn)
    },
    () => window.matchMedia(q).matches,
  )
}

export function usePersisted<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : (JSON.parse(raw) as T)
    } catch {
      return initial
    }
  })
  return [
    v,
    (next: T) => {
      setV(next)
      localStorage.setItem(key, JSON.stringify(next))
    },
  ]
}

export const useContainers = () => useLiveQuery(() => db.containers.toArray(), [], [])
export const useItems = () => useLiveQuery(() => db.items.toArray(), [], [])
export const useEntries = () => useLiveQuery(() => db.time_entries.toArray(), [], [])

/** Status colours of the synced `statuses` table: `colorOf(item)` and `paletteOf(containerId)`. */
export function useStatusColors() {
  const rows = useLiveQuery(() => db.statuses.toArray(), [], [])
  const containers = useContainers()
  return useMemo(() => makeStatusColors(rows, containers), [rows, containers])
}
