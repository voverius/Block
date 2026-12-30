import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BlockDB } from './db'
import { makeStore } from './store'
import { createSync } from './sync'

/** A server of one person's database that checks the person and database headers. */
function server(person: string) {
  type Row = Record<string, unknown>
  const state = { dbId: 'db-1', rev: 0, rows: [] as Row[], items: [] as Row[] }
  const sent: { method: string; headers: Record<string, string>; keepalive: boolean }[] = []
  const save = (into: Row[], rows: Row[] = []) => {
    for (const row of rows) {
      const at = into.findIndex((r) => r.id === row.id)
      if (at < 0) into.push(row)
      else into[at] = row
    }
  }
  const fetchFn = vi.fn(async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string>
    const method = init.method ?? 'GET'
    sent.push({ method, headers, keepalive: !!init.keepalive })
    const refuse = (error: string, status = 409) =>
      new Response(JSON.stringify({ error }), { status })
    if (headers['X-Block-Person'] !== person) return refuse('person')
    if (method === 'POST') {
      if (headers['X-Block-Db'] && headers['X-Block-Db'] !== state.dbId) return refuse('database')
      const { changes } = JSON.parse(init.body as string) as { changes: Record<string, Row[]> }
      // As the server: a parent neither stored nor in the batch refuses the whole push.
      const spaces = [...state.rows, ...(changes.containers ?? [])]
      const has = (id: unknown) => id == null || spaces.some((r) => r.id === id)
      if (
        !(changes.containers ?? []).every((r) => has(r.parent_id)) ||
        !(changes.items ?? []).every((r) => has(r.container_id))
      )
        return refuse('foreign key', 400)
      save(state.rows, changes.containers)
      save(state.items, changes.items)
      state.rev += 1
    }
    const since = Number(new URL(String(url), 'http://x').searchParams.get('since') ?? 0)
    const newer = since < state.rev
    const changes = { containers: newer ? state.rows : [], items: newer ? state.items : [] }
    return new Response(JSON.stringify({ rev: state.rev, db_id: state.dbId, changes }))
  })
  return { state, sent, fetchFn: fetchFn as typeof fetch }
}

let db: BlockDB
beforeEach(() => {
  db = new BlockDB(`p${Math.random()}`)
})
afterEach(async () => db.delete())

const add = (name: string, parent: string | null = null, updated = 1) =>
  makeStore(db).put('containers', [
    { id: name, parent_id: parent, name, position: 1, created_at: 1, updated_at: updated } as never,
  ])

const names = (rows: readonly object[]) => rows.map((r) => (r as { name?: string }).name).sort()

/** A device that has sent `rows`, on a server whose database is then lost. */
async function synced(...rows: [string, (string | null)?][]) {
  const s = server('sam')
  const sync = createSync({ db, fetch: s.fetchFn, person: 'sam' })
  for (const [name, parent] of rows) await add(name, parent)
  await sync.sync()
  return { s, sync }
}
const replaced = { dbId: 'db-2', rev: 1, rows: [], items: [] }

describe('sync for one person', () => {
  it('names the person on every request, and the database on a push', async () => {
    const s = server('sam')
    const sync = createSync({ db, fetch: s.fetchFn, person: 'sam' })
    await sync.sync()
    await add('a')
    await sync.sync()
    await add('b')
    await sync.flush()
    expect(s.sent.every((r) => r.headers['X-Block-Person'] === 'sam')).toBe(true)
    const pushes = s.sent.filter((r) => r.method === 'POST')
    expect(pushes.map((r) => r.keepalive)).toEqual([false, true])
    expect(pushes.every((r) => r.headers['X-Block-Db'] === 'db-1')).toBe(true)
  })

  it('sends neither header on a single-person install before a database is known', async () => {
    const s = server(undefined as never)
    await add('a')
    await createSync({ db, fetch: s.fetchFn }).sync()
    expect(s.sent[0]!.headers['X-Block-Person']).toBeUndefined()
    expect(s.sent[0]!.headers['X-Block-Db']).toBeUndefined()
  })

  it('stops and keeps the queue when the person is refused', async () => {
    const s = server('alex')
    const onWrongPerson = vi.fn()
    const sync = createSync({ db, fetch: s.fetchFn, person: 'sam', onWrongPerson })
    await add('a')
    const status = await sync.sync()
    expect(status.state).toBe('error')
    expect(onWrongPerson).toHaveBeenCalled()
    expect(await db.outbox.count()).toBe(1)
    expect(s.sent).toHaveLength(1)
    await sync.flush()
    expect(s.sent).toHaveLength(1)
  })

  it('sends a queue left behind by a switch when its person returns', async () => {
    const s = server('sam')
    await add('a')
    const again = new BlockDB(db.name)
    await createSync({ db: again, fetch: s.fetchFn, person: 'sam' }).sync()
    expect(s.state.rows.map((r) => r.name)).toEqual(['a'])
    again.close()
  })

  it('rebuilds from a replaced database, then sends only the queued edits', async () => {
    const s = server('sam')
    const sync = createSync({ db, fetch: s.fetchFn, person: 'sam' })
    await add('old')
    await sync.sync()
    await add('queued')
    Object.assign(s.state, { dbId: 'db-2', rev: 1, rows: [] })
    s.sent.length = 0
    const status = await sync.sync()
    expect(status.state).toBe('synced')
    expect(s.sent.map((r) => r.method)).toEqual(['POST', 'GET', 'GET', 'POST', 'GET'])
    expect(s.sent[3]!.headers['X-Block-Db']).toBe('db-2')
    expect(s.state.rows.map((r) => r.name)).toEqual(['queued'])
    expect((await db.containers.toArray()).map((c) => c.name)).toEqual(['queued'])
    expect(await db.outbox.count()).toBe(0)
  })

  it('reaches a synced, empty copy for someone new', async () => {
    const s = server('sam')
    const status = await createSync({ db, fetch: s.fetchFn, person: 'sam' }).sync()
    expect(status).toMatchObject({ state: 'synced', pending: 0 })
    expect(status.lastSync).not.toBeNull()
    expect(await db.containers.count()).toBe(0)
  })
})

describe('queued rows whose parent the server has lost', () => {
  it('sends the whole chain above them to a replaced database', async () => {
    const { s, sync } = await synced(['top'], ['mid', 'top'], ['other'])
    await add('leaf', 'mid')
    Object.assign(s.state, structuredClone(replaced))
    expect(await sync.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(names(s.state.rows)).toEqual(['leaf', 'mid', 'top'])
    expect(names(await db.containers.toArray())).toEqual(['leaf', 'mid', 'top'])
  })

  it('follows a parent into another table', async () => {
    const { s, sync } = await synced(['list'])
    await makeStore(db).put('items', [
      { id: 'task', container_id: 'list', name: 'task', created_at: 1, updated_at: 1 } as never,
    ])
    Object.assign(s.state, structuredClone(replaced))
    expect(await sync.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(names(s.state.rows)).toEqual(['list'])
    expect(names(s.state.items)).toEqual(['task'])
  })

  it('recovers from an older backup, which keeps its database id', async () => {
    const { s, sync } = await synced(['old'])
    await add('list')
    await sync.sync()
    await add('leaf', 'list')
    Object.assign(s.state, { rev: 1, rows: s.state.rows.filter((r) => r.id === 'old') })
    await sync.sync()
    expect(await sync.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(names(s.state.rows)).toEqual(['leaf', 'list', 'old'])
  })

  it('does not bring back the parent of an edit the server has overtaken', async () => {
    const { s, sync } = await synced(['gone'])
    await add('moved', 'gone', 2)
    const theirs = { id: 'moved', parent_id: null, name: 'theirs', created_at: 1, updated_at: 9 }
    Object.assign(s.state, structuredClone(replaced), { rows: [theirs] })
    expect(await sync.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(names(s.state.rows)).toEqual(['theirs'])
  })

  it('still pulls when a push is refused for good', async () => {
    const { s, sync } = await synced()
    await add('orphan', 'nowhere')
    const theirs = { id: 'theirs', parent_id: null, name: 'theirs', created_at: 1, updated_at: 1 }
    Object.assign(s.state, { rev: 1, rows: [theirs] })
    const status = await sync.sync()
    expect(status).toMatchObject({ state: 'error', error: 'HTTP 400', pending: 1 })
    expect(names(await db.containers.toArray())).toEqual(['orphan', 'theirs'])
  })

  it('is mended by a full resync too', async () => {
    const { s, sync } = await synced(['top'])
    await add('leaf', 'top')
    Object.assign(s.state, structuredClone(replaced))
    expect(await sync.fullResync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(names(s.state.rows)).toEqual(['leaf', 'top'])
  })
})

describe("a person's server copy that cannot be opened (503)", () => {
  it('keeps the queue and the person, and sends it later', async () => {
    const s = server('sam')
    let damaged = true
    const fetchFn: typeof fetch = async (url, init) =>
      damaged
        ? new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 })
        : s.fetchFn(url, init)
    const onWrongPerson = vi.fn()
    const sync = createSync({ db, fetch: fetchFn, person: 'sam', onWrongPerson })
    await add('a')
    expect(await sync.sync()).toMatchObject({ state: 'error', pending: 1 })
    expect(onWrongPerson).not.toHaveBeenCalled()
    damaged = false
    expect(await sync.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(names(s.state.rows)).toEqual(['a'])
  })
})
