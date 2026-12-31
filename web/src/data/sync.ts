import type { BlockDB } from './db'
import type { Written } from './store'
import { mergeRow, pushPayload, rowKey } from '../lib/merge'
import { BUILD_ID } from '../lib/build'
import { KEY_COLUMNS, TABLES, type TableName } from '../lib/types'

export interface SyncStatus {
  /** `gated`: a sign-in page stands in front of the server, and this device's visit ran out. */
  state: 'idle' | 'syncing' | 'synced' | 'offline' | 'error' | 'gated'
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
  /** This build's number, sent with every request; the server refuses writes from old builds. */
  build?: number
  /** The server answered 426: this build is too old to write. Queued edits stay queued. */
  onStale?: () => void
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
  build = BUILD_ID,
  onStale,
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

  class HttpError extends Error {
    constructor(readonly status: number) {
      super(`HTTP ${status}`)
    }
  }

  /** The answer was a redirect, which Block itself never sends: a sign-in page took it. */
  class GatedError extends Error {}

  /** Every request carries the build number (also the beacon, which has no other chance). */
  const withBuild = (headers: Record<string, string> = {}) => ({
    ...headers,
    'X-Block-Build': String(build),
  })

  async function request(url: string, init?: RequestInit) {
    // A stalled connection must not hold the single run slot forever.
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      const res = await doFetch(url, {
        ...init,
        headers: withBuild(init?.headers as Record<string, string> | undefined),
        signal: ctl.signal,
        // Followed, it would only fail like a lost connection, and the old app would stay for good.
        redirect: 'manual',
      })
      if (res.type === 'opaqueredirect') throw new GatedError('Sign-in needed')
      if (res.status === 426) onStale?.()
      if (!res.ok) throw new HttpError(res.status)
      return (await res.json()) as { rev: number; db_id?: string; changes?: Changes }
    } catch (e) {
      if (ctl.signal.aborted) throw new Error('Timed out', { cause: e })
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  /** The queued rows as a push body, and what was sent (rows gone from the table are dropped). */
  async function payload() {
    const entries = await db.outbox.toArray()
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
    return { body: sent.length ? JSON.stringify({ changes }) : null, sent }
  }

  /** Send every queued row; rows edited during the request stay queued. */
  async function push(): Promise<void> {
    const { body, sent } = await payload()
    if (!body) return
    await request('/api/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    })
    await db.transaction('rw', db.allTables(), async () => {
      for (const s of sent) {
        const now = await findRow(s.table, s.key)
        if (!now || now.updated_at === s.updated_at) await db.outbox.delete(s.k)
      }
    })
    for (const s of sent) {
      if (fresh.get(s.k)?.row.updated_at === s.updated_at) fresh.delete(s.k)
    }
    await prepare()
  }

  /**
   * The queued edits ready to send while the page unloads, when there is no time left to read
   * IndexedDB: refreshed after every local write and every push.
   */
  let ready: string | null = null
  async function prepare(): Promise<void> {
    ready = (await payload()).body
  }

  /** Rows written locally that no push has confirmed yet, readable without IndexedDB. */
  const fresh = new Map<string, Written>()
  function note(rows: readonly Written[] = []): void {
    for (const w of rows) fresh.set(`${w.table}|${w.key}`, w)
  }

  /**
   * Sends the prepared edits at once with a request that outlives the page (browsers cap such
   * bodies at 64 KB). The rows stay queued: the next sync sends them again, which is harmless.
   */
  function beacon(): void {
    const send = (body: string) => {
      if (body.length >= 60_000) return
      void doFetch('/api/sync', {
        method: 'POST',
        headers: withBuild({ 'Content-Type': 'application/json' }),
        body,
        keepalive: true,
      }).catch(() => undefined)
    }
    if (ready) send(ready)
    if (fresh.size) {
      const changes: Changes = {}
      for (const w of fresh.values()) (changes[w.table] ??= []).push(pushPayload(w.row))
      send(JSON.stringify({ changes }))
    }
  }

  async function findRow(table: TableName, key: string) {
    const parts = key.split('|')
    const t = db.table(table)
    const row = parts.length === 1 ? await t.get(parts[0]!) : await t.get(parts)
    return row as Record<string, unknown> | undefined
  }

  async function pull(): Promise<void> {
    const since = (await db.getMeta<number>('rev')) ?? 0
    const res = await request(`/api/sync?since=${since}`)
    const known = await db.getMeta<string>('dbId')
    // A different database id (or a copy from before ids existed) means the mirror may belong to
    // another database, whatever its rev says; the rev check also catches an older server.
    const replaced = !!res.db_id && since > 0 && res.db_id !== known
    const rewound = res.rev < since && !(await db.outbox.count())
    if (replaced || rewound) await rebuild(false)
    else await apply(res, since)
  }

  type Pulled = Awaited<ReturnType<typeof request>>

  /** Saves pulled rows a whole table at a time: row by row, a first sync took 7 s. */
  function apply(res: Pulled, since: number, before?: () => Promise<void>): Promise<void> {
    return db.transaction('rw', db.allTables(), async () => {
      await before?.()
      const queued = new Set((await db.outbox.toCollection().primaryKeys()) as string[])
      for (const table of TABLES) {
        const rows = res.changes?.[table] as ({ updated_at: number } & Record<string, unknown>)[]
        if (!rows?.length) continue
        const t = db.table(table)
        const keys = rows.map((r) => rowKey(table, r))
        const local = (await t.count())
          ? await t.bulkGet(keys.map((k) => (KEY_COLUMNS[table].length > 1 ? k.split('|') : k)))
          : []
        const won = rows.map((r, i) => mergeRow(local[i], r).remoteWon)
        await t.bulkPut(rows.filter((_, i) => won[i]))
        const sent = keys.map((k) => `${table}|${k}`).filter((k, i) => won[i] && queued.has(k))
        if (sent.length) await db.outbox.bulkDelete(sent)
      }
      await db.setMeta('rev', Math.max(since, res.rev))
      if (res.db_id) await db.setMeta('dbId', res.db_id)
      await db.setMeta('lastSync', now())
    })
  }

  /**
   * Replaces the whole mirror. The new rows are downloaded first and swapped in within one
   * transaction, so the old data stays on screen until the new data is there. `keepQueued` keeps
   * edits made during the download.
   */
  async function rebuild(keepQueued: boolean): Promise<void> {
    const res = await request('/api/sync?since=0')
    await apply(res, 0, async () => {
      const kept: { table: TableName; row: Record<string, unknown> }[] = []
      if (keepQueued) {
        for (const e of await db.outbox.toArray()) {
          const row = await findRow(e.table, e.key)
          if (row) kept.push({ table: e.table, row })
        }
      } else await db.outbox.clear()
      for (const t of TABLES) await db.table(t).clear()
      for (const k of kept) await db.table(k.table).put(k.row)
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
    set({
      state: e instanceof GatedError ? 'gated' : e instanceof HttpError ? 'error' : 'offline',
      error: e instanceof Error ? e.message : String(e),
    })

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
      await rebuild(true)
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

  /** Sends queued edits now, skipping the debounce: the page is being hidden or closed. */
  async function flush(): Promise<void> {
    clearTimeout(debounce)
    await prepare()
    beacon()
  }

  /** Browser wiring: on start, every 30 s, on `online`, after edits and when the page hides. */
  function start(subscribe: (fn: (rows?: Written[]) => void) => () => void): () => void {
    const tick = () => {
      if (navigator.onLine) void sync()
      else void set({ state: 'offline' })
    }
    const timer = setInterval(tick, 30_000)
    const onOnline = () => void sync()
    const onOffline = () => void set({ state: 'offline' })
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    // A tab or PWA closed right after an edit must not lose the server push.
    const onHide = () => {
      if (document.visibilityState === 'hidden') beacon()
    }
    const onPageHide = () => beacon()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onPageHide)
    const unsub = subscribe((rows) => {
      note(rows)
      void set({})
      void prepare()
      schedule()
    })
    tick()
    return () => {
      clearInterval(timer)
      clearTimeout(debounce)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onPageHide)
      unsub()
    }
  }

  return {
    sync,
    push,
    flush,
    prepare,
    beacon,
    note,
    pull,
    fullResync,
    start,
    schedule,
    status: () => status,
    refresh: () => set({}),
  }
}
