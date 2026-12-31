import { makeGarmin } from './data/garmin'
import { BUILD_ID } from './lib/build'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { isRead, sharedLive, useShared, useTable, warmTables } from './lib/sharedLive'
import { afterFirstSync, warmSettings } from './data/settings'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from './data/db'
import { store } from './data/store'
import { pulledRev } from './data/pulled'
import { signOut } from './data/auth'
import { showToast } from './ui/controls/toastStore'
import { createSync, type SyncStatus } from './data/sync'
import { readStored, writeStored } from './lib/persist'
import { PENDING_QUIET_MS, shownState } from './lib/syncAlert'
import { dataState, type DataState } from './lib/dataLoad'
import { makeStatusColors } from './lib/statusColors'
import { leavePush, setOnPushSignedOut } from './lib/push'
import { getAccount, isOwner, isServed, onAccount, personHeaders, type Person } from './lib/person'
import { catchUp, confirmPerson, recheck, sessionEnded, switchTo } from './data/session'

let status: SyncStatus = { state: 'idle', pending: 0, lastSync: null }
const listeners = new Set<() => void>()

let onStale: (() => void) | undefined
/** What to do when the server refuses this build (set once by main.tsx). */
export const setOnStale = (fn: () => void) => (onStale = fn)

export const syncer = createSync({
  db,
  onStale: () => onStale?.(),
  onWrongPerson: () => void recheck(),
  confirm: isOwner ? undefined : () => confirmPerson(),
  onStatus: (s) => {
    const before = status.state
    status = s
    listeners.forEach((l) => l())
    const refused = s.state === 'signed-out' || s.state === 'gated'
    if (refused && s.state !== before) void sessionEnded()
    if (s.state !== 'synced') return
    catchUp()
    // One that fails is made up for after the next sync.
    afterFirstSync().catch(() => undefined)
  },
})

/** This person's Garmin account; what it brings is pulled at once. */
export const garmin = makeGarmin(() => syncer.schedule(0))

/** Temporary (until ClickUp is retired): the server takes in what is new there, then we pull it. */
export async function syncClickUp(): Promise<string> {
  if (!isServed()) throw new Error('ClickUp sync failed')
  const res = await fetch('/api/clickup/sync', {
    method: 'POST',
    headers: { 'X-Block-Build': String(BUILD_ID), ...personHeaders() },
  }).catch(() => null)
  if (!res) throw new Error('Block is offline')
  if (res.status === 401) {
    await syncer.refused(res)
    throw new Error('Sign in first')
  }
  if (res.status === 409) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null
    if (body?.error !== 'person') throw new Error('A sync is already running')
    void recheck()
    throw new Error('ClickUp sync failed')
  }
  if (res.status === 503) throw new Error('No ClickUp key on the server')
  if (!res.ok) throw new Error('ClickUp sync failed')
  const n = (await res.json()) as {
    tasks_added: number
    tasks_updated: number
    entries_added: number
    entries_updated: number
  }
  await syncer.sync()
  const tasks = n.tasks_added + n.tasks_updated
  const entries = n.entries_added + n.entries_updated
  if (!tasks && !entries) return 'Already up to date'
  const count = (k: number, one: string, many: string) =>
    k ? [`${k} ${k === 1 ? one : many}`] : []
  return `Synced ${[...count(tasks, 'task', 'tasks'), ...count(entries, 'time entry', 'time entries')].join(', ')}`
}

setOnPushSignedOut((res) => void syncer.refused(res))

const hasPulled = async () => (await pulledRev(db)) !== undefined
const PULLED_KEY = 'block.pulled'

let halt: (() => void) | undefined

export const startSync = () => {
  warmTables()
  warmSettings()
  sharedLive('pulled', hasPulled, undefined)
  halt = syncer.start(store.subscribe)
}

/** No timer or page-hide send runs any more: the page is about to change person. */
export const stopSync = () => halt?.()

export const LEAVE_MS = 3000
/**
 * Switch: what was not sent goes first, and this browser stops reminding of the old person's
 * things. Neither holds the switch up for longer than `waitMs`; unsent edits stay queued.
 */
export async function leaveFor(next: Person, waitMs = LEAVE_MS): Promise<void> {
  const online = navigator.onLine
  const send = async () => {
    if (online && (await db.outbox.count())) await syncer.sync()
  }
  const enough = new Promise((r) => setTimeout(r, online ? waitMs : 300))
  await Promise.race([Promise.allSettled([send(), leavePush()]), enough])
  switchTo(next)
}

/**
 * Sign out, which is also how one changes person where people sign in: what was not sent goes first, as far as
 * it can within `waitMs`, then Block closes and asks who is next. The copy of the data stays on
 * the device for whoever it belongs to.
 */
export async function leaveAccount(waitMs = LEAVE_MS): Promise<void> {
  const send = async () => {
    if (await db.outbox.count()) await syncer.sync()
  }
  await Promise.race([send().catch(() => undefined), new Promise((r) => setTimeout(r, waitMs))])
  try {
    await signOut()
  } catch {
    showToast({ text: 'Could not sign out. Check the connection.', tone: 'error' })
    return
  }
  await sessionEnded()
}

/** The person of this page, the people here and the account signed in, as last heard. */
export const useAccount = () => useSyncExternalStore(onAccount, getAccount)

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
  return {
    ...s,
    pending,
    state: !online ? 'offline' : (shownState(s.state, pending) as SyncStatus['state']),
  }
}

export const READY_KEY = 'block.dataReady'

/**
 * Whether this device holds the server's data yet. A fresh device is empty until its first sync
 * finishes (about 10 s), so pages show a loading state instead of zeros and empty texts. A flag
 * kept in localStorage answers at once on later visits, until the database itself is read.
 *
 * `full`: whether this version of Block has pulled everything once. A device that an older version
 * filled lacks what that one did not know, such as rates that were built in before.
 */
export function useDataState(full = false): DataState {
  const { state } = useSyncStatus()
  const last = useLiveQuery(
    async () => (await db.getMeta<number>('lastSync')) ?? null,
    [],
    undefined,
  )
  const known = last !== undefined
  useEffect(() => {
    if (known) writeStored(READY_KEY, !!last)
  }, [known, last])
  const lastSync = known ? last : readStored(READY_KEY, false) ? 1 : null
  const pulled = useShared<boolean | undefined>('pulled', hasPulled, undefined)
  useEffect(() => {
    if (pulled !== undefined) writeStored(PULLED_KEY, pulled)
  }, [pulled])
  if (full) return dataState((pulled ?? readStored(PULLED_KEY, false)) ? 1 : null, state)
  return dataState(lastSync, state)
}

/**
 * How long changes have been waiting to sync (0 while none are); re-renders once they pass
 * `PENDING_QUIET_MS`, so the pending chip appears only for a queue that is actually stuck.
 */
export function usePendingFor(pending: number): number {
  const [since, setSince] = useState<number | null>(null)
  const [, wake] = useState(0)
  const waiting = pending > 0
  useEffect(() => {
    if (!waiting) {
      setSince(null)
      return
    }
    const start = Date.now()
    setSince(start)
    const t = setTimeout(() => wake((n) => n + 1), PENDING_QUIET_MS + 50)
    return () => clearTimeout(t)
  }, [waiting])
  return since === null ? 0 : Date.now() - since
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

/** State kept in localStorage; it is read again when `key` changes (per location state). */
export function usePersisted<T>(key: string, initial: T): [T, (v: T) => void] {
  const [s, setS] = useState(() => ({ key, v: readStored(key, initial) }))
  let cur = s
  if (s.key !== key) {
    cur = { key, v: readStored(key, initial) }
    setS(cur)
  }
  // A view shown again takes what another view stored meanwhile (its effects run anew).
  useEffect(() => {
    const v = readStored(key, initial)
    setS((old) => (JSON.stringify(old.v) === JSON.stringify(v) ? old : { key, v }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return [
    cur.v,
    (next: T) => {
      setS({ key, v: next })
      writeStored(key, next)
    },
  ]
}

export const useContainers = () => useTable('containers')
export const useItems = () => useTable('items')
export const useEntries = () => useTable('time_entries')

/** The containers once this device has its data, else null: nothing is yet known to be empty. */
export function useKnownContainers() {
  const containers = useContainers()
  const ready = useDataState() === 'ready'
  return ready && isRead(containers) ? containers : null
}

/** Status colours of the synced `statuses` table: `colorOf(item)` and `paletteOf(containerId)`. */
export function useStatusColors() {
  const rows = useTable('statuses')
  const containers = useContainers()
  return useMemo(() => makeStatusColors(rows, containers), [rows, containers])
}
