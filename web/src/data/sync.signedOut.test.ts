import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { createSync } from './sync'

const LOGIN = 'https://block.example.com/api/auth/login'

/** A server that wants a sign-in: 401 until `signedIn`, unreachable when not `online`. */
function server() {
  const state = { signedIn: false, online: true, calls: [] as string[] }
  const fetchFn = async (url: string | URL | Request, init?: RequestInit) => {
    if (!state.online) throw new TypeError('offline')
    state.calls.push(`${init?.method ?? 'GET'} ${String(url)}`)
    if (!state.signedIn) {
      const body = { error: 'sign in required', login_url: LOGIN }
      return new Response(JSON.stringify(body), { status: 401 })
    }
    return new Response(JSON.stringify({ rev: 1, db_id: 'db-1', changes: {} }))
  }
  return { state, fetchFn: fetchFn as typeof fetch }
}

let db: BlockDB
let store: Store
let n = 0

beforeEach(() => {
  db = new BlockDB(`signed-out-${n++}`)
  store = makeStore(
    db,
    () => 1000,
    () => `id-${n++}`,
  )
})
afterEach(() => vi.useRealTimers())

const space = () => store.createContainer({ name: 'Work', parent_id: null, color: '#12a594' })

describe('signed out (401)', () => {
  it('is its own state, keeps the queue and offers the login address', async () => {
    const s = server()
    const sync = createSync({ db, fetch: s.fetchFn })
    await space()
    const out = await sync.sync()
    expect(out).toMatchObject({ state: 'signed-out', loginUrl: LOGIN, pending: 1 })
    expect(out.error).toBeUndefined()
    expect(await db.containers.count()).toBe(1)
  })

  it('does not retry by itself, and edits and page hiding send nothing', async () => {
    const s = server()
    const sync = createSync({ db, fetch: s.fetchFn, retryMs: 5 })
    let edited = () => {}
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('window', new EventTarget())
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    await space()
    const stop = sync.start((fn) => {
      edited = fn
      return () => {}
    })
    await vi.waitFor(() => expect(sync.status().state).toBe('signed-out'))
    const calls = s.state.calls.length
    edited()
    await sync.flush()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(s.state.calls.length).toBe(calls)

    // Coming back to the page asks again (the user may have signed in elsewhere).
    s.state.signedIn = true
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(sync.status().state).toBe('synced'))
    expect(sync.status().loginUrl).toBeUndefined()
    stop()
    vi.unstubAllGlobals()
  })

  it('pushes the queued edit after signing in (a fresh page load)', async () => {
    const s = server()
    await space()
    await createSync({ db, fetch: s.fetchFn }).sync()
    s.state.signedIn = true
    s.state.calls = []
    const out = await createSync({ db, fetch: s.fetchFn }).sync()
    expect(s.state.calls[0]).toBe('POST /api/sync')
    expect(out).toMatchObject({ state: 'synced', pending: 0 })
  })

  it('still reads a network failure as offline', async () => {
    const s = server()
    const sync = createSync({ db, fetch: s.fetchFn })
    await sync.sync()
    s.state.online = false
    expect((await sync.sync()).state).toBe('offline')
  })

  it('takes a 401 from a call made elsewhere, with a safe fallback address', async () => {
    const sync = createSync({ db, fetch: server().fetchFn })
    await sync.refused(new Response('{"login_url":"javascript:alert(1)"}', { status: 401 }))
    expect(sync.status()).toMatchObject({ state: 'signed-out', loginUrl: '/api/auth/login' })
    await sync.refused(new Response('not json', { status: 401 }))
    expect(sync.status().loginUrl).toBe('/api/auth/login')
  })
})
