import type { BlockDB } from './db'
import type { Written } from './store'
import { takeOldSettings } from './oldSettings'
import { pulledDb, pulledRev, setPulled } from './pulled'
import { mergeRow, pushPayload, rowKey } from '../lib/merge'
import { BUILD_ID } from '../lib/build'
import { personHeaders } from '../lib/person'
import { KEY_COLUMNS, PARENTS, TABLES, type TableName } from '../lib/types'

export interface SyncStatus {
  /** `gated`: a sign-in page stands in front of the server, and this device's visit ran out. */
  state: 'idle' | 'syncing' | 'synced' | 'offline' | 'error' | 'signed-out' | 'gated'
  pending: number
  lastSync: number | null
  error?: string
  /** Where to sign in, while the state is 'signed-out'. */
  loginUrl?: string
}

/** A redirect left unfollowed. Block itself never sends one: a sign-in page took the request. */
export const isGated = (res: Response) => res.type === 'opaqueredirect'

export const LOGIN_URL = '/api/auth/login'
/** The sign-in address the server names; anything that is not a web address is ignored. */
export const webUrl = (url: unknown): string =>
  typeof url === 'string' && /^https?:\/\//.test(url) ? url : LOGIN_URL

/** The sign-in address of a 401 answer. */
export async function loginUrlOf(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { login_url?: unknown } | null
  return webUrl(body?.login_url)
}

/** Why nothing syncs for now, as the status to show. */
export type Hold = Pick<SyncStatus, 'error' | 'loginUrl'> & {
  state: 'offline' | 'error' | 'signed-out' | 'gated'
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
  /** Whose database this is, sent with every request: the person of the page unless given. */
  person?: string
  /** The server refused that person. Queued edits stay queued. */
  onWrongPerson?: () => void
  /** Asked before every run; nothing is sent or fetched until it gives null. */
  confirm?: () => Promise<Hold | null>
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
  person,
  onWrongPerson,
  confirm,
}: Opts) {
  const doFetch: typeof fetch = (...a) => (fetchFn ?? fetch)(...a)
  let running: Promise<SyncStatus> | null = null
  let again = false
  /**
   * Set while the last answer was 401: nothing is retried or sent by itself until the page is
   * shown again, the connection returns or a sync is asked for. Queued edits stay queued.
   */
  let locked: string | null = null
  /** Set while the server refuses the person: the page-hide send stays quiet. */
  let refusedPerson = false
  /** The last answer of `confirm`: the page-hide send has no time to ask. */
  let confirmed = !confirm
  /** The database the queued rows were written for, as last pulled. */
  let dbId: string | undefined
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
    constructor(
      readonly status: number,
      /** The `error` of a 400 or 409: what was refused. */
      readonly reason?: unknown,
    ) {
      super(`HTTP ${status}`)
    }
  }

  /** See `isGated`. */
  class GatedError extends Error {}

  /**
   * A push that wrote nothing and that sending again will not mend: meant for another database,
   * or holding a row the server cannot take or whose name is taken. The pull must still run.
   */
  const isRefusedPush = (e: unknown) =>
    e instanceof HttpError && (e.status === 400 || (e.status === 409 && e.reason !== 'person'))

  /** Every request carries the build number (also the beacon, which has no other chance). */
  const withBuild = (headers: Record<string, string> = {}) => ({
    ...headers,
    ...personHeaders(person),
    'X-Block-Build': String(build),
  })

  const pushHeaders = () => ({
    'Content-Type': 'application/json',
    ...(dbId ? { 'X-Block-Db': dbId } : {}),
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
      if (isGated(res)) throw new GatedError('Sign-in needed')
      if (res.status === 426) onStale?.()
      if (res.status === 401) locked = await loginUrlOf(res)
      if (!res.ok) {
        const reason =
          res.status === 409 || res.status === 400
            ? ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error
            : undefined
        if (reason === 'person') {
          refusedPerson = true
          onWrongPerson?.()
        }
        throw new HttpError(res.status, reason)
      }
      refusedPerson = false
      return (await res.json()) as { rev: number; db_id?: string; changes?: Changes }
    } catch (e) {
      if (ctl.signal.aborted) throw new Error('Timed out', { cause: e })
      throw e
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * The server is from before settings had a table, and refuses a push that holds any: they wait
   * for a newer one, asked about once in every run.
   */
  let withheld = false
  const waiting = async () =>
    withheld ? db.outbox.filter((e) => e.table !== 'settings').count() : db.outbox.count()

  /** The queued rows as a push body, and what was sent (rows gone from the table are dropped). */
  async function payload() {
    await takeOldSettings(db)
    const queued = await db.outbox.toArray()
    const entries = withheld ? queued.filter((e) => e.table !== 'settings') : queued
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
    dbId = await pulledDb(db)
    try {
      await request('/api/sync', {
        method: 'POST',
        headers: pushHeaders(),
        body,
      })
    } catch (e) {
      const reason = e instanceof HttpError && e.status === 400 ? String(e.reason) : ''
      if (withheld || !reason.includes('"settings" is not syncable')) throw e
      withheld = true
      return push()
    }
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
    dbId = await pulledDb(db)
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
    if (locked || refusedPerson || !confirmed) return
    const send = (body: string) => {
      if (body.length >= 60_000) return
      void doFetch('/api/sync', {
        method: 'POST',
        headers: withBuild(pushHeaders()),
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

  /** Brings the mirror up to date; true when it was replaced by the server's database. */
  async function pull(): Promise<boolean> {
    const since = (await pulledRev(db)) ?? 0
    const res = await request(`/api/sync?since=${since}`)
    const known = await pulledDb(db)
    // A different database id (or a copy from before ids existed) means the mirror may belong to
    // another database, whatever its rev says; the rev check also catches an older server.
    const replaced = !!res.db_id && res.db_id !== known && (since > 0 || known !== undefined)
    const rewound = res.rev < since
    if (replaced || rewound) await rebuild(since === 0 ? res : undefined)
    else await apply(res, since)
    dbId = res.db_id ?? dbId
    return replaced || rewound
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
      await setPulled(db, Math.max(since, res.rev), res.db_id)
      await db.setMeta('lastSync', now())
    })
  }

  /**
   * The queued rows, plus every row above them that the download lacks, which is queued too: the
   * server refuses a whole push that names a parent it does not have.
   */
  async function keptRows(res: Pulled) {
    type Row = { updated_at: number } & Record<string, unknown>
    type Kept = { table: TableName; key: string; row: Row }
    const downloaded = new Map<TableName, Map<string, Row>>()
    const remote = (table: TableName, key: string) => {
      let rows = downloaded.get(table)
      if (!rows) {
        const got = (res.changes?.[table] ?? []) as Row[]
        downloaded.set(table, (rows = new Map(got.map((r) => [rowKey(table, r), r]))))
      }
      return rows.get(key)
    }
    const kept = new Map<string, Kept>()
    for (const e of await db.outbox.toArray()) {
      const row = (await findRow(e.table, e.key)) as Row | undefined
      if (row) kept.set(e.k, { table: e.table, key: e.key, row })
    }
    // An edit the download overtakes is dropped, so nothing is needed above it.
    const todo = [...kept.values()].filter((k) => {
      const theirs = remote(k.table, k.key)
      return !theirs || !mergeRow(k.row, theirs).remoteWon
    })
    for (let next = todo.pop(); next; next = todo.pop()) {
      for (const [column, table] of PARENTS[next.table] ?? []) {
        const key = next.row[column]
        if (typeof key !== 'string' || remote(table, key) || kept.has(`${table}|${key}`)) continue
        const row = (await findRow(table, key)) as Row | undefined
        if (!row) continue
        const parent = { table, key, row }
        kept.set(`${table}|${key}`, parent)
        todo.push(parent)
        await db.outbox.put({ k: `${table}|${key}`, table, key })
      }
    }
    return [...kept.values()]
  }

  /**
   * Replaces the whole mirror. The new rows are downloaded first and swapped in within one
   * transaction, so the old data stays on screen until the new data is there. Queued edits are
   * kept, and go out with the next push.
   */
  async function rebuild(all?: Pulled): Promise<void> {
    const res = all ?? (await request('/api/sync?since=0'))
    await apply(res, 0, async () => {
      const kept = await keptRows(res)
      for (const t of TABLES) await db.table(t).clear()
      for (const k of kept) await db.table(k.table).put(k.row)
    })
    dbId = res.db_id ?? dbId
  }

  /** 'syncing', except while signed out: asking again must not make the Sign in control blink. */
  const busy = () => (locked ? set({}) : set({ state: 'syncing' }))

  const done = () => {
    locked = null
    return set({ state: 'synced', error: undefined, loginUrl: undefined })
  }

  const signedOut = () =>
    set({ state: 'signed-out', error: undefined, loginUrl: locked ?? undefined })

  /** The status to stay in when `confirm` holds everything back; null to go ahead. */
  async function held(): Promise<SyncStatus | null> {
    const hold = confirm ? await confirm() : null
    confirmed = !hold
    if (!hold) return null
    locked = hold.state === 'signed-out' ? (hold.loginUrl ?? LOGIN_URL) : null
    return locked ? signedOut() : set({ error: undefined, loginUrl: undefined, ...hold })
  }

  async function cycle(): Promise<SyncStatus> {
    await busy()
    const hold = await held()
    if (hold) return hold
    try {
      try {
        await push()
      } catch (e) {
        if (!isRefusedPush(e)) throw e
        // A replaced or restored database shows in the pull, which rebuilds and can mend it.
        if (!(await pull())) throw e
        return await done()
      }
      await pull()
      return await done()
    } catch (e) {
      return await fail(e)
    }
  }

  function fail(e: unknown) {
    if (e instanceof HttpError && e.status === 401) return signedOut()
    // Any other failure is retried as usual; a further 401 locks again.
    locked = null
    return set({
      state: e instanceof GatedError ? 'gated' : e instanceof HttpError ? 'error' : 'offline',
      error: e instanceof Error ? e.message : String(e),
      loginUrl: undefined,
    })
  }

  /** A call made outside this engine was answered 401. */
  async function refused(res: Response): Promise<void> {
    locked = await loginUrlOf(res)
    await signedOut()
  }

  /** One sync at a time; a request during a run queues exactly one more run. */
  function sync(): Promise<SyncStatus> {
    if (running) {
      again = true
      return running
    }
    withheld = false
    running = (async () => {
      let out = await cycle()
      // Rows edited during a run are still queued: go round again until the outbox is empty,
      // rather than trusting that every edit managed to raise the `again` flag in time.
      for (let pass = 0; pass < 5 && out.state === 'synced'; pass++) {
        if (!again && !(await waiting())) break
        again = false
        out = await cycle()
      }
      again = false
      return out
    })().finally(() => {
      running = null
      // A failed run keeps its changes queued: try again soon, not only at the next 30 s tick.
      void db.outbox.count().then((n) => {
        if (n > 0 && !locked && !refusedPerson && status.state !== 'synced') schedule(retryMs)
      })
    })
    return running
  }

  /**
   * Drop the mirror and rebuild it from the server. Aborts if local rows cannot be sent, unless
   * the server refused them: then they go out again after the rebuild.
   */
  async function fullResync(): Promise<SyncStatus> {
    await busy()
    const hold = await held()
    if (hold) return hold
    try {
      let refusedRows = false
      try {
        await push()
      } catch (e) {
        if (!isRefusedPush(e)) throw e
        refusedRows = true
      }
      await rebuild()
      if (refusedRows) await push()
      return await done()
    } catch (e) {
      return await fail(e)
    }
  }

  let debounce: ReturnType<typeof setTimeout> | undefined
  /** Set once the page is about to change person: a run that ends later plans no other. */
  let halted = false
  function schedule(ms = 1500) {
    clearTimeout(debounce)
    if (halted) return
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
      if (!navigator.onLine) void set({ state: 'offline' })
      else if (!locked) void sync()
    }
    const timer = setInterval(tick, 30_000)
    const onOnline = () => void sync()
    const onOffline = () => void set({ state: 'offline' })
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    // A tab or PWA closed right after an edit must not lose the server push.
    const onHide = () => {
      if (document.visibilityState === 'hidden') beacon()
      else if (locked && navigator.onLine) void sync()
    }
    const onPageHide = () => beacon()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onPageHide)
    const unsub = subscribe((rows) => {
      note(rows)
      void set({})
      void prepare()
      if (!locked) schedule()
    })
    halted = false
    tick()
    return () => {
      halted = true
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
    refused,
    start,
    schedule,
    status: () => status,
    refresh: () => set({}),
  }
}
