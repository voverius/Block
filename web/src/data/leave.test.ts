import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'

const alex = { id: 'alex', name: 'Alex', owner: true, color: 'blue' }
const sam = { id: 'sam', name: 'Sam', owner: false, color: 'violet' }

/** The running app of Alex with one unsent edit, and a server that takes `delay` to answer. */
async function app(delay: number, onLine = true) {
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
  let signedIn = true
  vi.stubGlobal('fetch', async (url: unknown, init?: RequestInit) => {
    await new Promise((r) => setTimeout(r, delay))
    if (String(url) === '/api/auth/session') {
      return new Response(JSON.stringify({ login: true, signed_in: signedIn, people: [alex] }))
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
  const { leaveAccount, leaveFor, LEAVE_MS } = await import('../app')
  const { onSession } = await import('./session')
  onSession({ stop: vi.fn(), choose: vi.fn(), lock: () => order.push('locked') })
  const { store } = await import('./store')
  const { db } = await import('./db')
  await db.delete()
  await db.open()
  await store.createContainer({ name: 'Unsent', parent_id: null })
  return {
    leaveAccount,
    leaveFor,
    LEAVE_MS,
    db,
    order,
    person: () => JSON.parse(kept.get('block.person')!),
  }
}
afterEach(() => vi.unstubAllGlobals())

it('sends what was not sent before it switches', async () => {
  const a = await app(20)
  await a.leaveFor(sam)
  expect(a.order).toEqual(['sent', 'reload'])
  expect(a.person()).toEqual(sam)
  a.db.close()
})

it('sends what was not sent before it signs out and closes', async () => {
  const a = await app(20)
  await a.leaveAccount()
  expect(a.order).toEqual(['sent', 'signed out', 'locked'])
  expect(await a.db.outbox.where('k').startsWith('containers').count()).toBe(0)
  a.db.close()
})

it('switches after three seconds at most, with the edits still queued', async () => {
  const a = await app(60_000)
  expect(a.LEAVE_MS).toBe(3000)
  const start = Date.now()
  await a.leaveFor(sam, 50)
  expect(Date.now() - start).toBeLessThan(1000)
  expect(a.order).toEqual(['reload'])
  expect(await a.db.outbox.count()).toBe(1)
  a.db.close()
})

it('switches at once without a connection', async () => {
  const a = await app(60_000, false)
  const start = Date.now()
  await a.leaveFor(sam)
  expect(Date.now() - start).toBeLessThan(1000)
  expect(a.order).toEqual(['reload'])
  expect(await a.db.outbox.count()).toBe(1)
  a.db.close()
})
