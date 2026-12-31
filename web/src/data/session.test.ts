import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'

const alex = { id: 'alex', name: 'Alex', owner: true, color: 'blue' }
const sam = { id: 'sam', name: 'Sam', owner: false, color: 'violet' }

function memory() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

async function page(stored?: unknown) {
  const storage = memory()
  if (stored !== undefined) storage.setItem('block.person', JSON.stringify(stored))
  vi.stubGlobal('localStorage', storage)
  const reload = vi.fn()
  vi.stubGlobal('location', { reload })
  vi.resetModules()
  const session = await import('./session')
  return { storage, reload, session, live: await import('../lib/person') }
}

const answers = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))
const unreachable = () => vi.fn(async () => Promise.reject(new TypeError('offline')))
const kept = (s: ReturnType<typeof memory>) => JSON.parse(s.map.get('block.person') ?? 'null')
const home = (people: unknown[]) => ({ login: false, person: null, people })

afterEach(() => vi.unstubAllGlobals())

/**
 * The owner's device while a second person is added: it named nobody so far, is refused for it,
 * asks who is there and goes on as the owner with the same local data and unsent edits.
 */
it('keeps the data and unsent edits of the owner when a second person is added', async () => {
  const p = await page('single')
  const load = async () => {
    vi.resetModules()
    const { db } = await import('./db')
    const { createSync } = await import('./sync')
    const { makeStore } = await import('./store')
    return { db, createSync, store: makeStore(db), session: await import('./session') }
  }
  const sent: { person: string | null; body: string }[] = []
  let people = [alex]
  const server = vi.fn(async (url: unknown, init?: RequestInit) => {
    if (String(url) === '/api/auth/session') return new Response(JSON.stringify(home(people)))
    const person = new Headers(init?.headers).get('X-Block-Person')
    if (people.length > 1 && !person) {
      return new Response('{"error":"person"}', { status: 409 })
    }
    if (init?.method === 'POST') sent.push({ person, body: String(init.body) })
    return new Response(JSON.stringify({ rev: 1, db_id: 'a', changes: {} }))
  }) as unknown as typeof fetch

  const before = await load()
  const { id } = await before.store.createContainer({ name: 'Unsent', parent_id: null })
  people = [alex, sam]
  const asked: unknown[] = []
  before.session.onSession({
    stop: vi.fn(),
    choose: (all) => asked.push(all),
    lock: vi.fn(),
  })
  const refused = before.createSync({
    db: before.db,
    fetch: server,
    onWrongPerson: () => void before.session.recheck(server),
  })
  expect(await refused.sync()).toMatchObject({ pending: 1 })
  await vi.waitFor(() => expect(asked).toEqual([[alex, sam]]))
  before.session.switchTo(alex)
  expect(p.reload).toHaveBeenCalled()
  before.db.close()

  const after = await load()
  expect(await after.db.containers.get(id)).toMatchObject({ name: 'Unsent' })
  expect(await after.createSync({ db: after.db, fetch: server }).sync()).toMatchObject({
    pending: 0,
  })
  expect(sent).toHaveLength(1)
  expect(sent[0]!.person).toBe('alex')
  expect(sent[0]!.body).toContain('Unsent')
})

describe('who is using this', () => {
  it('asks when several people share a home address and none is stored', async () => {
    const p = await page()
    expect(await p.session.recheck(answers(home([alex, sam])))).toBe('choose')
    expect(kept(p.storage)).toBeNull()
  })

  it('keeps the stored choice', async () => {
    const p = await page(sam)
    expect(await p.session.recheck(answers(home([alex, sam])))).toBe('stay')
  })

  it('takes the signed-in person, without a choice', async () => {
    const p = await page(alex)
    const body = { login: true, signed_in: true, person: sam, people: [sam] }
    expect(await p.session.recheck(answers(body))).toBe('reload')
    expect(kept(p.storage)).toEqual(sam)
  })

  it('leaves a single-person install as it was', async () => {
    const p = await page()
    expect(await p.session.recheck(answers({ login: false }))).toBe('stay')
    expect(kept(p.storage)).toBe('single')
  })

  const offline = unreachable()
  const signedOut = answers({ login: true, signed_in: false })

  it.each([
    ['offline', offline, 'unknown'],
    ['a server error', answers({}, 502), 'unknown'],
    ['signed out', signedOut, 'locked'],
  ])('changes nothing when %s', async (_, fetcher, verdict) => {
    const p = await page(sam)
    expect(await p.session.recheck(fetcher as typeof fetch)).toBe(verdict)
    expect(kept(p.storage)).toEqual(sam)
  })

  it('asks again when the stored person is gone', async () => {
    const p = await page({ id: 'gone', name: 'Gone', owner: false })
    expect(await p.session.recheck(answers(home([alex, sam])))).toBe('choose')
  })

  it('asks the server once before showing the choice', async () => {
    const p = await page()
    const choose = vi.fn()
    p.session.onSession({ stop: vi.fn(), choose, lock: vi.fn() })
    const once = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(home([alex, sam]))))
      .mockRejectedValue(new TypeError('offline'))
    expect(await p.session.recheck(once)).toBe('choose')
    expect(choose).toHaveBeenCalledWith([alex, sam])
    expect(once).toHaveBeenCalledTimes(1)
  })

  it('never opens the data of whoever is left for someone who is gone', async () => {
    for (const left of [[alex], []]) {
      const p = await page(sam)
      const hooks = { stop: vi.fn(), choose: vi.fn(), lock: vi.fn() }
      p.session.onSession(hooks)
      expect(await p.session.recheck(answers(home(left)))).toBe('choose')
      expect(hooks.choose).toHaveBeenCalledWith(left)
      expect(kept(p.storage)).toEqual(sam)
      expect(p.reload).not.toHaveBeenCalled()
      // Picking the one who is left works, also while that one has no name yet.
      p.session.switchTo(left[0] ?? 'single')
      expect(kept(p.storage)).toEqual(left[0] ?? 'single')
      expect(p.reload).toHaveBeenCalled()
    }
  })

  // After going back to the copy made before an upgrade, the owner has a new id, or no name.
  it.each([
    ['a new id', [{ ...alex, id: 'new' }], { ...alex, id: 'new' }],
    ['no name', [], 'single'],
  ])('follows the owner without asking under %s', async (_, people, then) => {
    const p = await page(alex)
    expect(await p.session.recheck(answers(home(people)))).toBe('reload')
    expect(kept(p.storage)).toEqual(then)
    vi.resetModules()
    expect((await import('../lib/person')).dbName).toBe('block')
  })

  it('takes the only person where one person was all there was', async () => {
    for (const stored of [undefined, 'single']) {
      const p = await page(stored)
      expect(await p.session.recheck(answers(home([alex])))).toBe('stay')
      expect(kept(p.storage)).toEqual(alex)
      expect(p.live.person).toEqual(alex)
      expect(p.live.personHeaders()).toEqual({ 'X-Block-Person': 'alex' })
      expect(p.reload).not.toHaveBeenCalled()
    }
  })

  it('holds a never-synced device back until the server says whose it is', async () => {
    const p = await page()
    expect(await p.session.firstOpen(false, offline as typeof fetch)).toBe('wait')
    expect(await p.session.firstOpen(true, offline as typeof fetch)).toBe('start')
    expect(await p.session.firstOpen(false, answers(home([alex, sam])))).toBe('done')
  })

  it('leaves a newer choice alone when an answer arrives late', async () => {
    const p = await page(alex)
    const late = vi.fn(async () => {
      p.storage.setItem('block.person', JSON.stringify(sam))
      return new Response(JSON.stringify(home([alex, sam])))
    })
    expect(await p.session.recheck(late)).toBe('stay')
    expect(kept(p.storage)).toEqual(sam)
  })

  it('reloads a first open when another tab chose while it was asking', async () => {
    const p = await page()
    const late = vi.fn(async () => {
      p.storage.setItem('block.person', JSON.stringify(sam))
      return new Response(JSON.stringify(home([alex, sam])))
    })
    expect(await p.session.firstOpen(false, late)).toBe('done')
    expect(p.reload).toHaveBeenCalled()
    expect(kept(p.storage)).toEqual(sam)
  })

  it.each([undefined, 'single', alex, sam])(
    'opens nothing to a signed-out device, whatever it holds (%o)',
    async (stored) => {
      const p = await page(stored)
      const hooks = { stop: vi.fn(), choose: vi.fn(), lock: vi.fn() }
      p.session.onSession(hooks)
      expect(await p.session.firstOpen(true, signedOut)).toBe('done')
      expect(hooks.lock).toHaveBeenCalledWith('/api/auth/login')
      expect(hooks.stop).toHaveBeenCalled()
      // Nor later without a connection, until someone signs in.
      expect(await p.session.firstOpen(true, offline as typeof fetch)).toBe('locked')
      const alexIn = answers({ login: true, signed_in: true, people: [alex] })
      await p.session.firstOpen(true, alexIn)
      expect(p.storage.map.has('block.locked')).toBe(false)
    },
  )

  it('goes to the sign-in page the server names, which may be on another host', async () => {
    const p = await page(alex)
    const lock = vi.fn()
    p.session.onSession({ stop: vi.fn(), choose: vi.fn(), lock })
    const login_url = 'https://block.example.com/api/auth/login'
    await p.session.firstOpen(true, answers({ login: true, signed_in: false, login_url }))
    expect(lock).toHaveBeenLastCalledWith(login_url)
    const odd = answers({ login: true, signed_in: false, login_url: 'javascript:alert(1)' })
    await p.session.firstOpen(true, odd)
    expect(lock).toHaveBeenLastCalledWith('/api/auth/login')
  })

  it('closes behind a sign-in page in front of the server', async () => {
    const p = await page(alex)
    const lock = vi.fn()
    p.session.onSession({ stop: vi.fn(), choose: vi.fn(), lock })
    const gate = vi.fn(async () => ({ type: 'opaqueredirect' }) as Response)
    expect(await p.session.firstOpen(true, gate)).toBe('done')
    expect(lock).toHaveBeenCalledWith('gate')
  })

  it('opens the copy of a known person without a connection', async () => {
    const p = await page(sam)
    expect(await p.session.firstOpen(true, offline as typeof fetch)).toBe('start')
    vi.stubGlobal('navigator', { onLine: false })
    const asked = vi.fn()
    expect(await p.session.firstOpen(true, asked)).toBe('start')
    expect(asked).not.toHaveBeenCalled()
  })

  it('closes after a refusal, unless the server says that someone is signed in', async () => {
    const p = await page(alex)
    const lock = vi.fn()
    p.session.onSession({ stop: vi.fn(), choose: vi.fn(), lock })
    await p.session.sessionEnded(answers({ login: true, signed_in: true, people: [alex] }))
    expect(lock).not.toHaveBeenCalled()
    await p.session.sessionEnded(offline as typeof fetch)
    expect(lock).toHaveBeenCalledTimes(1)
  })

  it('stops, stores and reloads on a switch', async () => {
    const p = await page(alex)
    const stop = vi.fn()
    p.session.onSession({ stop, choose: vi.fn(), lock: vi.fn() })
    p.session.switchTo(sam)
    expect(stop).toHaveBeenCalled()
    expect(kept(p.storage)).toEqual(sam)
    expect(p.reload).toHaveBeenCalled()
  })

  it('asks after a refused person', async () => {
    const p = await page(sam)
    const hooks = { stop: vi.fn(), choose: vi.fn(), lock: vi.fn() }
    p.session.onSession(hooks)
    await p.session.recheck(answers(home([alex, sam])))
    expect(p.reload).not.toHaveBeenCalled()
    await p.session.recheck(answers(home([alex, { ...sam, id: 'kim' }])))
    expect(hooks.stop).toHaveBeenCalled()
    expect(hooks.choose).toHaveBeenCalledWith([alex, { ...sam, id: 'kim' }])
  })

  it('does not reload a page that opened closed, however often it is shown', async () => {
    const p = await page(alex)
    p.storage.setItem('block.locked', 'true')
    vi.resetModules()
    const { watchOtherTabs } = await import('./session')
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', { addEventListener: (t: string, f: () => void) => (listeners[t] = f) })
    vi.stubGlobal('document', { addEventListener: () => undefined })
    watchOtherTabs()
    listeners.pageshow!()
    listeners.storage!()
    expect(p.reload).not.toHaveBeenCalled()
  })

  it('reloads a tab that another tab switched or signed out', async () => {
    const p = await page(alex)
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', { addEventListener: (t: string, f: () => void) => (listeners[t] = f) })
    vi.stubGlobal('document', { addEventListener: () => undefined })
    p.session.watchOtherTabs()
    listeners.storage!()
    expect(p.reload).not.toHaveBeenCalled()
    p.storage.setItem('block.locked', 'true')
    listeners.storage!()
    expect(p.reload).toHaveBeenCalledTimes(1)
    p.storage.map.delete('block.locked')
    listeners.pageshow!()
    expect(p.reload).toHaveBeenCalledTimes(1)
    p.storage.setItem('block.person', JSON.stringify(sam))
    listeners.storage!()
    expect(p.reload).toHaveBeenCalledTimes(2)
  })
})

describe('the name and colour of a person', () => {
  const samB = { ...sam, name: 'Sam B', color: 'teal' }
  const said = (person: unknown) => answers({ person })

  it('follow every check without a reload', async () => {
    const p = await page({ id: 'sam', name: 'Sam', owner: false })
    const heard = vi.fn()
    p.live.onAccount(heard)
    expect(await p.session.recheck(answers(home([alex, samB])))).toBe('stay')
    expect(p.live.person).toEqual(samB)
    expect(p.live.getAccount()).toMatchObject({
      person: samB,
      people: [alex, samB],
      signedIn: false,
      email: null,
    })
    expect(kept(p.storage)).toEqual(samB)
    expect(heard).toHaveBeenCalledTimes(1)
    await p.session.recheck(answers(home([alex, samB])))
    expect(heard).toHaveBeenCalledTimes(1)
    expect(p.reload).not.toHaveBeenCalled()
  })

  it('come with how they sign in, until the session ends', async () => {
    const p = await page(samB)
    const google = { url: 'https://block.example.com', fixed: false }
    const session = { login: true, signed_in: true, people: [samB], password: true, google }
    await p.session.recheck(answers({ ...session, email: null }))
    const signedIn = { login: true, signedIn: true, email: null, password: true, google }
    expect(p.live.getAccount()).toMatchObject(signedIn)
    p.session.sessionEnded()
    const out = { login: true, signedIn: false, password: false, google: null }
    expect(p.live.getAccount()).toMatchObject(out)
  })

  it('follow what another tab was told, and only that', async () => {
    const p = await page(sam)
    p.storage.setItem('block.person', JSON.stringify(samB))
    p.storage.setItem('block.people', JSON.stringify([alex, samB]))
    expect(p.live.changedElsewhere()).toBe(false)
    expect(p.live.getAccount()).toMatchObject({ person: samB, people: [alex, samB] })
    p.storage.setItem('block.person', JSON.stringify(alex))
    expect(p.live.changedElsewhere()).toBe(true)
    expect(p.live.person).toEqual(samB)
  })

  it('are changed on the server and then here', async () => {
    const p = await page(sam)
    await p.session.recheck(answers(home([alex, sam])))
    const server = said(samB)
    expect(await p.session.saveMe({ name: 'Sam B', color: 'teal' }, server)).toBeNull()
    const [url, init] = server.mock.calls[0] as unknown as [string, RequestInit]
    expect([url, init.method]).toEqual(['/api/me', 'PATCH'])
    expect(init.headers).toMatchObject({ 'X-Block-Person': 'sam' })
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Sam B', color: 'teal' })
    expect(p.live.getAccount()).toMatchObject({ person: samB, people: [alex, samB] })
    expect(kept(p.storage)).toEqual(samB)
    expect(JSON.parse(p.storage.map.get('block.people')!)).toEqual([alex, samB])
  })

  it('give an owner without a name the state of a device that asks afresh', async () => {
    const named = await page('single')
    const { createSync } = await import('./sync')
    const { db } = await import('./db')
    expect(await named.session.saveMe({ name: 'Alex' }, said(alex))).toBeNull()
    const fresh = await page()
    await fresh.session.recheck(answers(home([alex])))
    expect(named.storage.map).toEqual(fresh.storage.map)
    expect(named.live.getAccount()).toEqual(fresh.live.getAccount())
    expect(named.reload).not.toHaveBeenCalled()
    // The sync that was already running names them from now on: soon there may be several.
    const server = answers({ rev: 1, db_id: 'a', changes: {} })
    await createSync({ db, fetch: server as typeof fetch }).sync()
    const init = (server.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect(init.headers).toMatchObject({ 'X-Block-Person': 'alex' })
    db.close()
  })

  it.each([
    ['out of reach', unreachable(), 'Changing this needs a connection'],
    ['a name that is taken', answers({ error: 'name' }, 409), 'Someone else has that name'],
    ['signed out', answers({}, 401), 'Sign in first'],
    ['an older server', answers({ error: 'not found' }, 404), 'Could not save the change'],
  ])('stay as they are and it is said why: %s', async (_, fetcher, why) => {
    const p = await page(sam)
    expect(await p.session.saveMe({ name: 'Alex' }, fetcher as typeof fetch)).toBe(why)
    expect(p.live.person).toEqual(sam)
    expect(kept(p.storage)).toEqual(sam)
  })

  it('are not undone by a check that was already on its way', async () => {
    const p = await page(sam)
    let answer: (res: Response) => void = () => undefined
    const checks = vi
      .fn()
      .mockReturnValueOnce(new Promise<Response>((done) => (answer = done)))
      .mockResolvedValue(new Response(JSON.stringify(home([alex, samB]))))
    const checking = p.session.recheck(checks)
    await p.session.saveMe({ name: 'Sam B' }, said(samB))
    answer(new Response(JSON.stringify(home([alex, sam]))))
    expect(await checking).toBe('stay')
    expect(p.live.person).toEqual(samB)
  })

  it('take a picture in and away, for them and in the list of everyone', async () => {
    const p = await page(sam)
    await p.session.recheck(answers(home([alex, sam])))
    const pictured = { ...sam, picture: 'abc' }
    const server = said(pictured)
    const picture = new Blob(['x'], { type: 'image/webp' })
    expect(await p.session.savePicture(picture, server)).toBeNull()
    const [url, init] = server.mock.calls[0] as unknown as [string, RequestInit]
    expect([url, init.method, init.body]).toEqual(['/api/me/picture', 'PUT', picture])
    expect(init.headers).toMatchObject({ 'X-Block-Person': 'sam' })
    expect(p.live.getAccount()).toMatchObject({ person: pictured, people: [alex, pictured] })
    const without = said({ ...sam, picture: null })
    expect(await p.session.savePicture(null, without)).toBeNull()
    const [, removal] = without.mock.calls[0] as unknown as [string, RequestInit]
    expect(removal.method).toBe('DELETE')
    expect(p.live.person?.picture).toBeNull()
    const refused = answers({ error: 'too large' }, 413) as typeof fetch
    expect(await p.session.savePicture(picture, refused)).toBe('Could not save the change')
  })

  it('come with the email while signed in', async () => {
    const p = await page(sam)
    const email = 'sam@example.com'
    await p.session.recheck(answers({ login: true, signed_in: true, email, people: [sam] }))
    expect(p.live.getAccount().email).toBe(email)
    await p.session.recheck(unreachable() as typeof fetch)
    expect(p.live.getAccount().email).toBe(email)
    await p.session.recheck(answers({ login: true, signed_in: false }))
    expect(p.live.getAccount().email).toBeNull()
  })
})

describe('the account signed in', () => {
  it('is asked for after opening offline, and Block closes once the session ended', async () => {
    const p = await page(alex)
    const { syncer } = await import('../app')
    const { db } = await import('./db')
    let server: 'offline' | 'ended' | 'up' = 'offline'
    const email = 'alex@example.com'
    const fetcher = vi.fn(async (url: unknown) => {
      if (server === 'offline') throw new TypeError('offline')
      const session = String(url) === '/api/auth/session'
      if (server === 'ended') {
        return new Response(JSON.stringify({ login: true, signed_in: false }), {
          status: session ? 200 : 401,
        })
      }
      const body = session
        ? { login: true, signed_in: true, email, people: [alex] }
        : { rev: 1, db_id: 'a', changes: {} }
      return new Response(JSON.stringify(body))
    })
    vi.stubGlobal('fetch', fetcher)
    const shown = () => p.live.getAccount().email
    await p.session.recheck()
    server = 'up'
    await syncer.sync()
    await vi.waitFor(() => expect(shown()).toBe(email))
    // The zone of this browser is stored once, after one more question.
    await vi.waitFor(async () => expect(await db.settings.get('timeZone')).toBeDefined())
    const asked = () => fetcher.mock.calls.filter(([u]) => String(u).includes('session')).length
    const before = asked()
    await syncer.sync()
    expect(asked()).toBe(before)
    const lock = vi.fn()
    p.session.onSession({ stop: vi.fn(), choose: vi.fn(), lock })
    server = 'ended'
    await syncer.sync()
    await vi.waitFor(() => expect(lock).toHaveBeenCalled())
    expect(shown()).toBeNull()
    db.close()
  })
})

describe('a page that stays open', () => {
  it('hears of a new name or person when shown again, and now and then', async () => {
    vi.useFakeTimers()
    const p = await page(alex)
    const shown = new Map<string, () => void>()
    const doc = {
      visibilityState: 'hidden',
      addEventListener: (type: string, fn: () => void) => shown.set(type, fn),
    }
    vi.stubGlobal('document', doc)
    const alexB = { ...alex, name: 'Alex B' }
    let people = [alexB]
    const fetcher = vi.fn(async () => new Response(JSON.stringify(home(people))))
    vi.stubGlobal('fetch', fetcher)
    p.session.keepAsking()
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(fetcher).not.toHaveBeenCalled()
    doc.visibilityState = 'visible'
    shown.get('visibilitychange')!()
    await vi.advanceTimersByTimeAsync(0)
    expect(p.live.person).toEqual(alexB)
    people = [alexB, sam]
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(p.live.getAccount().people).toEqual([alexB, sam])
    expect(fetcher).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })

  it('tells a server that lists people from an older one', async () => {
    const p = await page(alex)
    expect(await p.session.listsPeople(answers(home([])))).toBe(true)
    expect(await p.session.listsPeople(answers({ error: 'not found' }, 404))).toBe(false)
    expect(await p.session.listsPeople(answers({ login: true }))).toBe(false)
    expect(await p.session.listsPeople(unreachable() as typeof fetch)).toBe(false)
  })
})

describe('a server that does not know the person of this device', () => {
  const add = async (session: Awaited<ReturnType<typeof page>>) => {
    const { db } = await import('./db')
    const { createSync } = await import('./sync')
    const { makeStore } = await import('./store')
    await db.delete()
    await db.open()
    await makeStore(db).createContainer({ name: 'Unsent', parent_id: null })
    return { db, createSync, confirm: session.session.confirmPerson }
  }
  /** Any server: `/api/sync` always takes and gives rows, as one from before people does. */
  function server(answer: () => Response) {
    const data: string[] = []
    const fetcher = vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url) === '/api/auth/session') return answer()
      data.push(init?.method ?? 'GET')
      const row = { id: 'theirs', name: 'Theirs', updated_at: 1, deleted_at: null }
      const body = { rev: 1, db_id: 'a', changes: { containers: [row] } }
      return new Response(JSON.stringify(body))
    }) as unknown as typeof fetch
    return { data, fetcher }
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

  it.each([
    ['one from before people', () => json({ error: 'not found' }, 404), 'error'],
    ['a web page in its place', () => new Response('<html></html>'), 'error'],
    ['one that lists others', () => json(home([alex, { ...sam, id: 'kim' }])), 'error'],
    ['a sign-in page in front', () => ({ type: 'opaqueredirect' }) as Response, 'gated'],
    ['none in reach', () => Promise.reject(new TypeError('offline')) as never, 'offline'],
  ])('gets nothing and gives nothing: %s', async (_, answer, state) => {
    const p = await page(sam)
    const { db, createSync, confirm } = await add(p)
    const s = server(answer)
    const sync = createSync({ db, fetch: s.fetcher, confirm: () => confirm(s.fetcher) })
    expect(await sync.sync()).toMatchObject({ state, pending: 1 })
    expect(await sync.fullResync()).toMatchObject({ state, pending: 1 })
    await sync.flush()
    expect(s.data).toEqual([])
    expect(await db.containers.count()).toBe(1)
    db.close()
  })

  it('is asked again at every sync, so it goes on without a reload and stops again', async () => {
    const p = await page(sam)
    const { db, createSync, confirm } = await add(p)
    let answer = () => json({ error: 'not found' }, 404)
    const s = server(() => answer())
    const sync = createSync({ db, fetch: s.fetcher, confirm: () => confirm(s.fetcher) })
    await sync.sync()
    answer = () => json(home([alex, sam]))
    expect(await sync.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(s.data).toEqual(['POST', 'GET'])
    answer = () => json({ error: 'not found' }, 404)
    expect(await sync.sync()).toMatchObject({ state: 'error' })
    await sync.flush()
    expect(s.data).toHaveLength(2)
    db.close()
  })

  it('says to sign in when nobody is signed in', async () => {
    const p = await page(sam)
    const { db, createSync } = await add(p)
    const url = 'https://block.example.com/api/auth/login'
    const fetcher = vi.fn(async (to: unknown) =>
      String(to) === '/api/auth/session'
        ? json({ login: true, signed_in: false, login_url: url })
        : json({}, 401),
    ) as unknown as typeof fetch
    const sync = createSync({
      db,
      fetch: fetcher,
      confirm: () => p.session.confirmPerson(fetcher),
    })
    expect(await sync.sync()).toMatchObject({ state: 'signed-out', loginUrl: url, pending: 1 })
    db.close()
  })

  it('is no reason for the owner or a single person to stop', async () => {
    for (const stored of [alex, 'single']) {
      await page(stored)
      expect((await import('../lib/person')).isServed()).toBe(true)
      const { syncer } = await import('../app')
      const { db } = await import('./db')
      const s = server(() => json({ error: 'not found' }, 404))
      vi.stubGlobal('fetch', s.fetcher)
      expect(await syncer.sync()).toMatchObject({ state: 'synced' })
      expect(s.data).toContain('GET')
      db.close()
    }
  })

  it('holds back the app of anyone else', async () => {
    await page(sam)
    const { syncer } = await import('../app')
    const { db } = await import('./db')
    const s = server(() => json({ error: 'not found' }, 404))
    vi.stubGlobal('fetch', s.fetcher)
    expect(await syncer.sync()).toMatchObject({ state: 'error' })
    expect(s.data).toEqual([])
    db.close()
  })
})
