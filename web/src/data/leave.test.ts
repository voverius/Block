import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'

const alex = { id: 'alex', name: 'Alex', owner: true, color: 'blue' }
const sam = { id: 'sam', name: 'Sam', owner: false, color: 'violet' }

/** The running app of Alex with one unsent edit, and a server that takes `delay` to answer. */
async function app(delay: number, { login = true, onLine = true } = {}) {
  const kept = new Map([
    ['block.person', JSON.stringify(alex)],
    ['block.people', JSON.stringify([alex, sam])],
  ])
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
  })
  const order: string[] = []
  vi.stubGlobal('location', { reload: () => order.push('reload') })
  vi.stubGlobal('navigator', { onLine })
  let signedIn = login
  vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
    await new Promise((r) => setTimeout(r, delay))
    if (String(url) === '/api/auth/session') {
      return new Response(JSON.stringify({ login, signed_in: signedIn, people: [alex] }))
    }
    if (String(url) === '/api/auth/logout') {
      signedIn = false
      order.push('signed out')
      return new Response('{}')
    }
    if (init?.method === 'POST') order.push('sent')
    return new Response(JSON.stringify({ rev: 1, db_id: 'a', changes: {} }))
  })
  vi.resetModules()
  const { logOut, LEAVE_MS } = await import('../app')
  const { onSession } = await import('./session')
  onSession({
    stop: vi.fn(),
    choose: (people) => order.push(`choose ${people.map((p) => p.name).join(' ')}`),
    lock: () => order.push('locked'),
  })
  const { updateAccount } = await import('../lib/person')
  updateAccount({ login, signedIn: login })
  const { store } = await import('./store')
  const { db } = await import('./db')
  await db.delete()
  await db.open()
  await store.createContainer({ name: 'Unsent', parent_id: null })
  return {
    logOut,
    LEAVE_MS,
    db,
    order,
    person: () => JSON.parse(kept.get('block.person')!),
  }
}
afterEach(() => vi.unstubAllGlobals())

it('sends what was not sent before it signs out and closes', async () => {
  const a = await app(20)
  await a.logOut()
  expect(a.order).toEqual(['sent', 'signed out', 'locked'])
  expect(await a.db.outbox.where('k').startsWith('containers').count()).toBe(0)
  a.db.close()
})

it('sends what was not sent, then asks who is next where nobody signs in', async () => {
  const a = await app(20, { login: false })
  await a.logOut()
  expect(a.order).toEqual(['sent', 'choose Alex Sam'])
  // Until somebody is chosen, a reload is still theirs.
  expect(a.person()).toEqual(alex)
  a.db.close()
})

it('asks who is next after three seconds at most, with the edits still queued', async () => {
  const a = await app(60_000, { login: false })
  expect(a.LEAVE_MS).toBe(3000)
  const start = Date.now()
  await a.logOut(50)
  expect(Date.now() - start).toBeLessThan(1000)
  expect(a.order).toEqual(['choose Alex Sam'])
  expect(await a.db.outbox.count()).toBe(1)
  a.db.close()
})

it('asks who is next at once without a connection', async () => {
  const a = await app(60_000, { login: false, onLine: false })
  const start = Date.now()
  await a.logOut()
  expect(Date.now() - start).toBeLessThan(1000)
  expect(a.order).toEqual(['choose Alex Sam'])
  expect(await a.db.outbox.count()).toBe(1)
  a.db.close()
})
