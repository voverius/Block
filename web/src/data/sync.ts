import type { BlockDB } from './db'
import { mergeRow, pushPayload, rowKey } from '../lib/merge'
import { TABLES, type TableName } from '../lib/types'

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'synced' | 'offline' | 'error'
  pending: number
  lastSync: number | null
  error?: string
}

interface Opts {
  db: BlockDB
  fetch?: typeof fetch
  now?: () => number
  onStatus?: (s: SyncStatus) => void
  /** A request that takes longer is abandoned (the next run retries it). */
  timeoutMs?: number
  /** Wait before retrying after a failed run that left changes queued. */
  retryMs?: number
}

type Changes = Record<string, Record<string, unknown>[]>

export type Sync = ReturnType<typeof createSync>

export function createSync({
  db,
  fetch: fetchFn,
  now = Date.now,
  onStatus,
  timeoutMs = 20_000,
  retryMs = 8_000,
}: Opts) {
  const doFetch: typeof fetch = (...a) => (fetchFn ?? fetch)(...a)
  let running: Promise<SyncStatus> | null = null
  let again = false
  let status: SyncStatus = { state: 'idle', pending: 0, lastSync: null }

  const set = async (patch: Partial<SyncStatus>) => {
    status = {
      ...status,
      ...patch,
      pending: await db.outbox.count(),
      lastSync: (await db.getMeta<number>('lastSync')) ?? null,
    }
    onStatus?.(status)
    return status
  }

  class HttpError extends Error {}

  async function request(url: string, init?: RequestInit) {
    // A stalled connection must not hold the single run slot forever.
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      const res = await doFetch(url, { ...init, signal: ctl.signal })
      if (!res.ok) throw new HttpError(`HTTP ${res.status}`)
      return (await res.json()) as { rev: number; db_id?: string; changes?: Changes }
    } catch (e) {
      if (ctl.signal.aborted) throw new Error('Timed out', { cause: e })
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  /** Send every queued row; rows edited during the request stay queued. */
  async function push(): Promise<void> {
    const entries = await db.outbox.toArray()
    if (!entries.length) return
    const changes: Changes = {}
    const sent: { k: string; updated_at: unknown; table: TableName; key: string }[] = []
    for (const e of entries) {
      const row = await findRow(e.table, e.key)
      if (!row) {
        await db.outbox.delete(e.k)
        continue
      }
      ;(changes[e.table] ??= []).push(pushPayload(row))
      sent.push({ k: e.k, table: e.table, key: e.key, updated_at: row.updated_at })
    }
    if (!sent.length) return
    await request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ changes }),
    })
    await db.transaction('rw', db.allTables(), async () => {
      for (const s of sent) {
        const now = await findRow(s.table, s.key)
        if (!now || now.updated_at === s.updated_at) await db.outbox.delete(s.k)
      }
    })
  }

  async function findRow(table: TableName, key: string) {
    const parts = key.split('|')
    const t = db.table(table)
    const row = parts.length === 1 ? await t.get(parts[0]!) : await t.get(parts)
    return row as Record<string, unknown> | undefined
  }

  async function pull(): Promise<void> {
    let since = (await db.getMeta<number>('rev')) ?? 0
    let res = await request(`/api/sync?since=${since}`)
    const known = await db.getMeta<string>('dbId')
    // A different database id (or a copy from before ids existed) means the mirror may belong to
    // another database, whatever its rev says; the rev check also catches an older server.
    const replaced = !!res.db_id && since > 0 && res.db_id !== known
    const rewound = res.rev < since && !(await db.outbox.count())
    if (replaced || rewound) {
      await clearMirror()
      since = 0
      res = await request('/api/sync?since=0')
    }
    await db.transaction('rw', db.allTables(), async () => {
      for (const table of TABLES) {
        const rows = res.changes?.[table]
        if (!rows?.length) continue
        for (const remote of rows) {
          const key = rowKey(table, remote)
          const local = (await findRow(table, key)) as { updated_at: number } | undefined
          const merged = mergeRow(local, remote as { updated_at: number })
          if (merged.remoteWon) {
            await db.table(table).put(merged.row)
            await db.outbox.delete(`${table}|${key}`)
          }
        }
      }
      await db.setMeta('rev', Math.max(since, res.rev))
      if (res.db_id) await db.setMeta('dbId', res.db_id)
      await db.setMeta('lastSync', now())
    })
  }

  function clearMirror() {
    return db.transaction('rw', db.allTables(), async () => {
      for (const t of TABLES) await db.table(t).clear()
      await db.outbox.clear()
      await db.setMeta('rev', 0)
    })
  }

  async function cycle(): Promise<SyncStatus> {
    await set({ state: 'syncing' })
    try {
      await push()
      await pull()
      return await set({ state: 'synced', error: undefined })
    } catch (e) {
      return await fail(e)
    }
  }

  const fail = (e: unknown) =>
    e instanceof HttpError
      ? set({ state: 'error', error: e.message })
      : set({ state: 'offline', error: e instanceof Error ? e.message : String(e) })

  /** One sync at a time; a request during a run queues exactly one more run. */
  function sync(): Promise<SyncStatus> {
    if (running) {
      again = true
      return running
    }
    running = (async () => {
      let out = await cycle()
      // Rows edited during a run are still queued: go round again until the outbox is empty,
      // rather than trusting that every edit managed to raise the `again` flag in time.
      for (let pass = 0; pass < 5 && out.state === 'synced'; pass++) {
        if (!again && !(await db.outbox.count())) break
        again = false
        out = await cycle()
      }
      again = false
      return out
    })().finally(() => {
      running = null
      // A failed run keeps its changes queued: try again soon, not only at the next 30 s tick.
      void db.outbox.count().then((n) => {
        if (n > 0 && status.state !== 'synced') schedule(retryMs)
      })
    })
    return running
  }

  /** Drop the mirror and rebuild it from the server. Aborts if local rows cannot be pushed. */
  async function fullResync(): Promise<SyncStatus> {
    await set({ state: 'syncing' })
    try {
      await push()
      await clearMirror()
      await pull()
      return await set({ state: 'synced', error: undefined })
    } catch (e) {
      return await fail(e)
    }
  }

  let debounce: ReturnType<typeof setTimeout> | undefined
  function schedule(ms = 1500) {
    clearTimeout(debounce)
    debounce = setTimeout(() => void sync(), ms)
  }

  /** Browser wiring: on start, every 30 s, on `online` and after edits. */
  function start(subscribe: (fn: () => void) => () => void): () => void {
    const tick = () => {
      if (navigator.onLine) void sync()
      else void set({ state: 'offline' })
    }
    const timer = setInterval(tick, 30_000)
    const onOnline = () => void sync()
    const onOffline = () => void set({ state: 'offline' })
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    const unsub = subscribe(() => {
      void set({})
      schedule()
    })
    tick()
    return () => {
      clearInterval(timer)
      clearTimeout(debounce)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      unsub()
    }
  }

  return {
    sync,
    push,
    pull,
    fullResync,
    start,
    schedule,
    status: () => status,
    refresh: () => set({}),
  }
}
