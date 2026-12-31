import 'fake-indexeddb/auto'
import { liveQuery } from 'dexie'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { createSync, type Sync } from './sync'
import { makeTracking } from './tracking'

type Rows = Record<string, Record<string, unknown>[]>

/** In-memory stand-in for the Block server contract. */
function mockServer() {
  const state = {
    rev: 0,
    dbId: 'db-1' as string | undefined,
    rows: new Map<string, Record<string, unknown>>(),
    online: true,
    posts: [] as Rows[],
    gets: [] as number[],
    onPost: undefined as undefined | (() => Promise<void>),
  }
  const keyOf = (t: string, r: Record<string, unknown>) =>
    `${t}|${r.id ?? `${r.item_id}|${r.tag_id ?? r.field_def_id}`}`
  const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
    if (!state.online) throw new TypeError('offline')
    const u = new URL(String(url), 'http://x')
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as { changes: Rows }
      state.posts.push(body.changes)
      await state.onPost?.()
      for (const [t, rows] of Object.entries(body.changes)) {
        for (const r of rows) {
          expect(r).not.toHaveProperty('rev')
          expect(r).not.toHaveProperty('clickup_id')
          const k = keyOf(t, r)
          const old = state.rows.get(k)
          if (old && (old.updated_at as number) > (r.updated_at as number)) continue
          state.rows.set(k, { ...r, rev: ++state.rev, __t: t })
        }
      }
      return new Response(JSON.stringify({ rev: state.rev, db_id: state.dbId }))
    }
    const since = Number(u.searchParams.get('since'))
    state.gets.push(since)
    const changes: Rows = {}
    for (const r of state.rows.values()) {
      if ((r.rev as number) > since) {
        const { __t, ...row } = r
        ;(changes[__t as string] ??= []).push(row)
      }
    }
    return new Response(JSON.stringify({ rev: state.rev, db_id: state.dbId, changes }))
  }
  const seed = (t: string, row: Record<string, unknown>) =>
    state.rows.set(keyOf(t, row), { ...row, rev: ++state.rev, __t: t })
  return { state, fetchFn, seed }
}

let db: BlockDB
let store: Store
let sync: Sync
let server: ReturnType<typeof mockServer>
let clock = 1000
let n = 0

beforeEach(async () => {
  db = new BlockDB(`test-${n++}`)
  clock = 1000
  store = makeStore(
    db,
    () => clock,
    () => `id-${n++}`,
  )
  server = mockServer()
  sync = createSync({ db, fetch: server.fetchFn as typeof fetch, now: () => clock })
})

const space = (name = 'Work') => store.createContainer({ name, parent_id: null, color: '#12a594' })

describe('local edits', () => {
  it('write the table and the outbox in one go', async () => {
    const c = await space()
    expect(await db.containers.get(c.id)).toMatchObject({ name: 'Work', updated_at: 1000 })
    expect((await db.outbox.toArray()).map((o) => o.k)).toEqual([`containers|${c.id}`])
  })
  it('coalesce repeated edits of one row in the outbox', async () => {
    const c = await space()
    clock = 2000
    await store.update('containers', c.id, { name: 'Job' })
    expect(await db.outbox.count()).toBe(1)
    expect((await db.containers.get(c.id))?.updated_at).toBe(2000)
  })
  it('adds a comment as the owner and queues it', async () => {
    const c = await space()
    const item = await store.createItem({ container_id: c.id, name: 'T' })
    await store.addComment(item.id, '  Looks good  ')
    const rows = await db.comments.where('item_id').equals(item.id).toArray()
    expect(rows).toMatchObject([
      { text: 'Looks good', author: 'You', resolved: 0, deleted_at: null },
    ])
    expect((await db.outbox.toArray()).some((o) => o.k === `comments|${rows[0]!.id}`)).toBe(true)
  })
  it('soft delete sets deleted_at and queues the row', async () => {
    const c = await space()
    await db.outbox.clear()
    clock = 3000
    await store.remove('containers', c.id)
    expect((await db.containers.get(c.id))?.deleted_at).toBe(3000)
    expect(await db.outbox.count()).toBe(1)
  })
})

describe('push', () => {
  it('sends outbox rows without rev or clickup_id and empties the outbox', async () => {
    const c = await space()
    await db.containers.update(c.id, { rev: 4, clickup_id: 'cu' } as never)
    await sync.push()
    expect(server.state.posts[0]?.containers?.[0]).toMatchObject({ id: c.id, name: 'Work' })
    expect(await db.outbox.count()).toBe(0)
  })
  it('keeps the outbox when offline', async () => {
    await space()
    server.state.online = false
    await expect(sync.sync()).resolves.toMatchObject({ state: 'offline', pending: 1 })
    expect(await db.outbox.count()).toBe(1)
  })
  it('keeps rows edited while the push was in flight', async () => {
    const c = await space()
    server.state.onPost = async () => {
      clock = 5000
      await store.update('containers', c.id, { name: 'Changed' })
    }
    await sync.push()
    expect(await db.outbox.count()).toBe(1)
    server.state.onPost = undefined
    await sync.push()
    expect(await db.outbox.count()).toBe(0)
    expect(server.state.rows.get(`containers|${c.id}`)?.name).toBe('Changed')
  })
  it('pushes junction rows with composite keys', async () => {
    const c = await space()
    const item = await store.createItem({ container_id: c.id, name: 'T' })
    await store.addTag(item.id, 'gym')
    await sync.push()
    expect(server.state.posts[0]?.item_tags).toHaveLength(1)
    expect(server.state.posts[0]?.tags).toHaveLength(1)
  })
})

describe('pull', () => {
  const remoteContainer = (id: string, updated: number, extra = {}) => ({
    id,
    parent_id: null,
    name: 'R',
    color: null,
    position: 0,
    archived: 0,
    source_kind: 'space',
    created_at: 1,
    updated_at: updated,
    deleted_at: null,
    ...extra,
  })
  it('applies remote rows, including soft deleted, and stores the rev', async () => {
    server.seed('containers', remoteContainer('a', 10))
    server.seed('containers', remoteContainer('b', 11, { deleted_at: 11 }))
    await sync.pull()
    expect((await db.containers.toArray()).map((c) => c.id).sort()).toEqual(['a', 'b'])
    expect((await db.containers.get('b'))?.deleted_at).toBe(11)
    expect((await db.meta.get('pulledRev'))?.value).toBe(2)
    await sync.pull()
    expect(server.state.gets).toEqual([0, 2])
  })
  it('keeps a newer pending local edit and replaces an older one', async () => {
    const a = await space('Local newer')
    const b = await space('Local older')
    await db.containers.update(a.id, { updated_at: 9000 })
    server.seed('containers', remoteContainer(a.id, 5000))
    server.seed('containers', remoteContainer(b.id, 5000, { name: 'Remote' }))
    await sync.pull()
    expect((await db.containers.get(a.id))?.name).toBe('Local newer')
    expect((await db.containers.get(b.id))?.name).toBe('Remote')
    expect((await db.outbox.toArray()).map((o) => o.k)).toEqual([`containers|${a.id}`])
  })
  it('rebuilds the mirror when the server rev went back (a reset or restored server)', async () => {
    server.seed('containers', remoteContainer('old', 10))
    await sync.pull()
    await db.setMeta('pulledRev', 500)
    server.state.rows.clear()
    server.state.rev = 0
    server.seed('containers', remoteContainer('fresh', 20))
    await sync.pull()
    expect((await db.containers.toArray()).map((c) => c.id)).toEqual(['fresh'])
    expect((await db.meta.get('pulledRev'))?.value).toBe(1)
  })
  it('mirrors the read-only ClickUp tables: statuses, links and field locations', async () => {
    const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
    server.seed('statuses', { id: 's1', container_id: 'c', name: 'to do', ...stamp })
    server.seed('item_links', { item_id: 'a', other_item_id: 'b', kind: 'depends_on', ...stamp })
    server.seed('field_locations', { field_def_id: 'f', container_id: 'c', ...stamp })
    await sync.pull()
    expect(await db.statuses.toArray()).toHaveLength(1)
    expect(await db.item_links.get(['a', 'b', 'depends_on'])).toMatchObject({ kind: 'depends_on' })
    expect(await db.field_locations.get(['f', 'c'])).toMatchObject({ container_id: 'c' })
  })
  it('mirrors ClickUp views with their settings object', async () => {
    const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
    server.seed('views', {
      id: 'v1',
      clickup_id: 'x-1',
      location_kind: 'list',
      location_id: 'c',
      name: 'Release',
      type: 'list',
      position: 0,
      settings: { grouping: { field: 'status', dir: -1, collapsed: [] } },
      ...stamp,
    })
    await sync.pull()
    expect(await db.views.get('v1')).toMatchObject({ settings: { grouping: { dir: -1 } } })
  })
  it('stores the database id and pulls incrementally while it stays the same', async () => {
    server.seed('containers', remoteContainer('a', 10))
    await sync.pull()
    expect((await db.meta.get('dbId'))?.value).toBe('db-1')
    await sync.pull()
    expect(server.state.gets).toEqual([0, 1])
  })
  it('rebuilds the mirror when the database was replaced, even with a higher rev', async () => {
    server.seed('containers', remoteContainer('old', 10))
    await sync.pull()
    server.state.dbId = 'db-2'
    server.state.rows.clear()
    server.state.rev = 700
    server.seed('containers', remoteContainer('fresh', 20))
    server.state.gets.length = 0
    await sync.pull()
    expect((await db.containers.toArray()).map((c) => c.id)).toEqual(['fresh'])
    expect(server.state.gets).toEqual([1, 0])
    expect((await db.meta.get('dbId'))?.value).toBe('db-2')
    expect((await db.meta.get('pulledRev'))?.value).toBe(701)
  })
  it('resyncs once when a local copy predates the database id', async () => {
    await db.containers.put(remoteContainer('stale', 1) as never)
    await db.setMeta('pulledRev', 5)
    server.seed('containers', remoteContainer('fresh', 20))
    await sync.pull()
    expect((await db.containers.toArray()).map((c) => c.id)).toEqual(['fresh'])
    expect((await db.meta.get('dbId'))?.value).toBe('db-1')
  })
  it('is not moved on by a tab of an older version, which skips tables', async () => {
    server.seed('settings', {
      id: 'timeZone',
      value: 'Asia/Tokyo',
      updated_at: 1,
      deleted_at: null,
    })
    // What that tab leaves after its own pull.
    await db.setMeta('rev', 1)
    await db.setMeta('dbId', 'db-1')
    await db.setMeta('lastSync', 1)
    await sync.pull()
    expect(await db.settings.get('timeZone')).toMatchObject({ value: 'Asia/Tokyo' })
  })
  it('rebuilds after an upgrade when the server was restored meanwhile', async () => {
    // The state after the upgrade: no pull of this version yet, a copy of the database before.
    await db.setMeta('rev', 9)
    await db.setMeta('dbId', 'db-0')
    await db.containers.put(remoteContainer('stale', 1) as never)
    const mine = await space('Unsent')
    server.seed('containers', remoteContainer('fresh', 20))
    await sync.pull()
    expect((await db.containers.toArray()).map((c) => c.id).sort()).toEqual(
      ['fresh', mine.id].sort(),
    )
    expect(await db.outbox.count()).toBe(1)
  })
  it('sends the rest past settings that an older server refuses', async () => {
    const row = { id: 'home', value: 'budget', created_at: 1, updated_at: 1, deleted_at: null }
    await store.put('settings', [row])
    const mine = await space('Unsent')
    let old = true
    const posts: Rows[] = []
    const fetchFn = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as { changes: Rows }).changes : {}
      if (old && body.settings) {
        return new Response('{"error":"table \\"settings\\" is not syncable"}', { status: 400 })
      }
      if (init?.body) posts.push(body)
      return server.fetchFn(url, init)
    }) as typeof fetch
    const s = createSync({ db, fetch: fetchFn, now: () => 1 })
    expect(await s.sync()).toMatchObject({ state: 'synced', pending: 1 })
    expect(posts.map((p) => Object.keys(p))).toEqual([['containers']])
    expect(posts[0]!.containers![0]!.id).toBe(mine.id)
    expect((await db.outbox.toArray()).map((e) => e.k)).toEqual(['settings|home'])
    old = false
    expect(await s.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(posts.at(-1)!.settings).toHaveLength(1)
  })
  it('works against a server that sends no database id', async () => {
    server.state.dbId = undefined
    server.seed('containers', remoteContainer('a', 10))
    await sync.pull()
    await sync.pull()
    expect(server.state.gets).toEqual([0, 1])
    expect(await db.meta.get('dbId')).toBeUndefined()
  })
  it('lets a newer remote soft delete win over an older local row', async () => {
    const a = await space()
    await db.outbox.clear()
    server.seed('containers', remoteContainer(a.id, 5000, { deleted_at: 5000 }))
    await sync.pull()
    expect((await db.containers.get(a.id))?.deleted_at).toBe(5000)
  })
})

describe('sync loop', () => {
  it('pushes then pulls and reports status', async () => {
    await space()
    server.seed('containers', {
      id: 'r',
      parent_id: null,
      name: 'Remote',
      color: null,
      position: 0,
      archived: 0,
      source_kind: null,
      created_at: 1,
      updated_at: 1,
      deleted_at: null,
    })
    const st = await sync.sync()
    expect(st).toMatchObject({ state: 'synced', pending: 0, lastSync: 1000 })
    expect(await db.containers.count()).toBe(2)
  })
  it('full resync pushes first, then rebuilds the mirror from the server', async () => {
    await space('Mine')
    await sync.fullResync()
    expect(await db.containers.count()).toBe(1)
    await db.containers.clear()
    await sync.fullResync()
    expect((await db.containers.toArray())[0]?.name).toBe('Mine')
  })
  it('keeps the old rows until the new ones are there, and edits made meanwhile', async () => {
    const mine = await space('Mine')
    await sync.sync()
    const seen: number[] = []
    const sub = liveQuery(() => db.containers.count()).subscribe((n) => void seen.push(n))
    await vi.waitFor(() => expect(seen).toEqual([1]))
    const run = sync.fullResync()
    clock += 10
    await store.put('containers', [{ ...mine, name: 'Renamed', updated_at: clock }])
    await run
    await new Promise((r) => setTimeout(r, 20))
    sub.unsubscribe()
    expect(seen).not.toContain(0)
    expect((await db.containers.get(mine.id))?.name).toBe('Renamed')
  })
  it('full resync aborts without touching local data when the push fails', async () => {
    await space('Mine')
    server.state.online = false
    await sync.fullResync()
    expect(await db.containers.count()).toBe(1)
    expect(await db.outbox.count()).toBe(1)
  })
})

describe('timer through the store', () => {
  it('keeps a single running timer, offline-safe', async () => {
    const c = await space()
    const a = await store.createItem({ container_id: c.id, name: 'A' })
    const b = await store.createItem({ container_id: c.id, name: 'B' })
    clock = 2000
    await store.startTimer(a.id)
    clock = 4000
    await store.startTimer(b.id)
    const entries = await db.time_entries.toArray()
    expect(entries.filter((e) => e.end_at === null).map((e) => e.item_id)).toEqual([b.id])
    expect(entries.find((e) => e.item_id === a.id)).toMatchObject({
      end_at: 4000,
      duration_ms: 2000,
    })
    clock = 9000
    await store.stopTimer()
    expect((await db.time_entries.where('item_id').equals(b.id).first())?.duration_ms).toBe(5000)
  })
})

describe('draining the outbox', () => {
  it('sends edits made while a run is in flight before it settles', async () => {
    const c = await space()
    let edited = false
    server.state.onPost = async () => {
      if (edited) return
      edited = true
      clock = 2000
      await store.update('containers', c.id, { name: 'Edited mid-run' })
    }
    const out = await sync.sync()
    expect(out).toMatchObject({ state: 'synced', pending: 0 })
    expect(await db.outbox.count()).toBe(0)
    expect(server.state.posts).toHaveLength(2)
  })
  it('does not hang on a request that never answers, and retries after', async () => {
    await space()
    let hang = true
    const slow = (async (url: string, init?: RequestInit) => {
      if (hang)
        return new Promise<Response>((_, rej) =>
          init?.signal?.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))),
        )
      return server.fetchFn(url, init)
    }) as unknown as typeof fetch
    const s2 = createSync({ db, fetch: slow, now: () => clock, timeoutMs: 20, retryMs: 10 })
    const first = await s2.sync()
    expect(first).toMatchObject({ state: 'offline', error: 'Timed out', pending: 1 })
    hang = false
    await new Promise((r) => setTimeout(r, 120))
    expect(s2.status()).toMatchObject({ state: 'synced', pending: 0 })
  })
})

describe('closing the page', () => {
  it('flushes queued edits at once with a request that outlives the page', async () => {
    const inits: (RequestInit | undefined)[] = []
    const f = server.fetchFn
    sync = createSync({
      db,
      fetch: (async (u: string, init?: RequestInit) => {
        inits.push(init)
        return f(u, init)
      }) as typeof fetch,
      now: () => clock,
    })
    const c = await space('Closing')
    await sync.flush()
    expect(server.state.posts.at(-1)?.containers?.map((r) => r.id)).toEqual([c.id])
    expect(inits.at(-1)?.keepalive).toBe(true)
  })
  it('sends the prepared edits synchronously while the page unloads', async () => {
    const inits: (RequestInit | undefined)[] = []
    sync = createSync({
      db,
      fetch: (async (_u: string, init?: RequestInit) => {
        inits.push(init)
        return new Response('{}')
      }) as typeof fetch,
      now: () => clock,
    })
    const c = await space('Unload')
    await sync.prepare()
    sync.beacon()
    expect(inits).toHaveLength(1)
    expect(inits[0]?.keepalive).toBe(true)
    expect(String(inits[0]?.body)).toContain(c.id)
  })
  it('sends an edit written just before unload, before IndexedDB can be read again', async () => {
    const inits: (RequestInit | undefined)[] = []
    sync = createSync({
      db,
      fetch: (async (_u: string, init?: RequestInit) => {
        inits.push(init)
        return new Response('{}')
      }) as typeof fetch,
      now: () => clock,
    })
    const unsub = store.subscribe((w) => sync.note(w))
    const c = await space('Late')
    unsub()
    sync.beacon()
    expect(inits).toHaveLength(1)
    expect(String(inits[0]?.body)).toContain(c.id)
  })
})

describe('build id and the update-required refusal', () => {
  const calls = () => {
    const seen: { method: string; build: string | null }[] = []
    const real = server.fetchFn
    const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
      const h = new Headers(init?.headers)
      seen.push({ method: init?.method ?? 'GET', build: h.get('x-block-build') })
      return real(url, init)
    }
    return { seen, fetchFn }
  }
  it('sends its build number with every request', async () => {
    const { seen, fetchFn } = calls()
    const s = createSync({ db, fetch: fetchFn as typeof fetch, now: () => clock, build: 1234 })
    await space()
    await s.sync()
    expect(seen.length).toBeGreaterThan(1)
    expect(seen.every((c) => c.build === '1234')).toBe(true)
  })
  it('tells an expired sign-in in front of the server from a lost connection', async () => {
    const modes: unknown[] = []
    const gate = async (_u: string | URL | Request, init?: RequestInit) => {
      modes.push(init?.redirect)
      return { type: 'opaqueredirect', status: 0, ok: false } as Response
    }
    const s = createSync({ db, fetch: gate as typeof fetch, now: () => clock })
    await space()
    expect(await s.sync()).toMatchObject({ state: 'gated', pending: 1 })
    expect(modes).toEqual(['manual'])
  })
  it('on 426 keeps every queued edit, reports it once per run and asks for an update', async () => {
    const stale: string[] = []
    const refuse = async (_u: string | URL | Request, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ error: 'update required' }), { status: 426 })
        : server.fetchFn(_u, init)
    const s = createSync({
      db,
      fetch: refuse as typeof fetch,
      now: () => clock,
      onStale: () => stale.push('stale'),
    })
    const c = await space()
    const out = await s.sync()
    expect(stale).toEqual(['stale'])
    expect(out).toMatchObject({ state: 'error', error: 'HTTP 426', pending: 1 })
    expect((await db.outbox.toArray()).map((o) => o.k)).toEqual([`containers|${c.id}`])
    expect(server.state.rows.size).toBe(0)
  })
})

describe('a push refused over a unique name', () => {
  const refusing = async (url: string | URL | Request, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Response('{"error":"UNIQUE constraint failed: tags.name"}', { status: 409 })
      : server.fetchFn(url, init)
  const remote = { id: 'theirs', name: 'Theirs', updated_at: 10, deleted_at: null }

  it.each(['sync', 'fullResync'] as const)('still downloads on %s', async (run) => {
    await space()
    server.seed('containers', remote)
    const refused = createSync({ db, fetch: refusing as typeof fetch })
    await expect(refused[run]()).resolves.toMatchObject({ state: 'error', pending: 1 })
    expect(await db.containers.get('theirs')).toMatchObject({ name: 'Theirs' })
  })
})

describe('the same new tag from two devices', () => {
  it('ends as the one the server kept, still on the entry', async () => {
    const tracking = makeTracking(store, () => 'tag-mine')
    await tracking.setEntryTags('entry', ['deep'])
    const [link] = await db.time_entry_tags.toArray()
    const theirs = { id: 'tag-theirs', name: 'deep', updated_at: clock, deleted_at: null }
    const gone = { deleted_at: clock, updated_at: clock }
    // What the server answers after such a push: see tests/sync.rs.
    server.seed('tags', theirs)
    const answering = async (url: string | URL | Request, init?: RequestInit) => {
      const res = await server.fetchFn(url, init)
      if (init?.method !== 'POST') return res
      server.seed('tags', { id: 'tag-mine', name: '\u001ftag-theirs\u001ftag-mine', ...gone })
      server.seed('time_entry_tags', { ...link, ...gone })
      server.seed('time_entry_tags', { ...link, tag_id: 'tag-theirs' })
      return res
    }
    const s = createSync({ db, fetch: answering as typeof fetch, now: () => clock })
    await expect(s.sync()).resolves.toMatchObject({ state: 'synced', pending: 0 })
    expect(await tracking.entryTags('entry')).toEqual(['deep'])
    expect((await db.tags.where('name').equals('deep').toArray()).map((t) => t.id)).toEqual([
      'tag-theirs',
    ])
    await tracking.setEntryTags('entry', ['deep'])
    expect(await db.tags.count()).toBe(2)
    expect(await db.outbox.count()).toBe(0)
  })
})
