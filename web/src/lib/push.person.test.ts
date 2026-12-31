import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'

/** A page loaded for `stored`, in a browser that may already have a push subscription. */
async function page(stored: unknown, subscribed = true) {
  const sub = { endpoint: 'https://push.example.com/1', toJSON: () => ({}), unsubscribe: vi.fn() }
  const manager = {
    getSubscription: async () => (subscribed ? sub : null),
    subscribe: async () => sub,
  }
  const shown = { close: vi.fn() }
  const reg = { pushManager: manager, getNotifications: async () => [shown] }
  const listeners = new Map<string, () => void>()
  vi.stubGlobal('window', {
    PushManager: class {},
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  })
  const setAppBadge = vi.fn(async () => undefined)
  vi.stubGlobal('navigator', {
    serviceWorker: { ready: Promise.resolve(reg), getRegistration: async () => reg },
    setAppBadge,
  })
  vi.stubGlobal('Notification', { permission: 'granted' })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => (k === 'block.person' ? JSON.stringify(stored) : null),
    setItem: () => undefined,
  })
  vi.resetModules()
  const sent: [string, Record<string, string>][] = []
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    sent.push([String(url), (init?.headers ?? {}) as Record<string, string>])
    return new Response(JSON.stringify({ key: 'AAAA', error: 'person' }))
  })
  vi.stubGlobal('fetch', fetcher)
  return { sent, listeners, fetcher: fetcher as typeof fetch, sub, shown, setAppBadge }
}

const sam = { id: 'sam', name: 'Sam', owner: false }
const ids = (sent: [string, Record<string, string>][]) => sent.map(([, h]) => h['X-Block-Person'])

afterEach(() => vi.unstubAllGlobals())

/** The server has said that it serves the person of this page. */
const served = async () => (await import('./person')).setServed(true)

describe('push routes', () => {
  it('registers nobody but the owner with a server that has not confirmed them', async () => {
    const p = await page(sam)
    const { ensurePush } = await import('./push')
    expect(await ensurePush(p.fetcher)).toBe(false)
    expect(p.sent.map(([u]) => u)).toEqual(['/api/auth/session'])
    await served()
    expect(await ensurePush(p.fetcher)).toBe(true)
  })

  it('registers an existing subscription for the person of the page', async () => {
    const p = await page(sam)
    await served()
    const { ensurePush, dropPush } = await import('./push')
    expect(await ensurePush(p.fetcher)).toBe(true)
    await dropPush(p.fetcher)
    expect(p.sent.map(([u]) => u)).toEqual(['/api/push/subscribe', '/api/push/unsubscribe'])
    expect(ids(p.sent)).toEqual(['sam', 'sam'])
  })

  it('names the person when asking for the key', async () => {
    const p = await page(sam, false)
    await served()
    await (await import('./push')).ensurePush(p.fetcher)
    expect(ids(p.sent)).toEqual(['sam', 'sam'])
  })

  it('names nobody on a single-person install', async () => {
    const p = await page('single', false)
    await (await import('./push')).ensurePush(p.fetcher)
    expect(ids(p.sent)).toEqual([undefined, undefined])
  })

  it('names the person on a ClickUp sync', async () => {
    const p = await page({ ...sam, owner: true })
    const { syncClickUp } = await import('../app')
    await syncClickUp().catch(() => undefined)
    const call = p.sent.find(([u]) => u === '/api/clickup/sync')!
    expect(call[1]['X-Block-Person']).toBe('sam')
  })
})

describe('leaving a person', () => {
  it('ends their reminders here, closes the shown ones and registers them no more', async () => {
    const p = await page(sam)
    await served()
    const { ensurePush, leavePush } = await import('./push')
    await ensurePush(p.fetcher)
    await leavePush(p.fetcher)
    expect(p.sent.at(-1)![0]).toBe('/api/push/unsubscribe')
    expect(p.sub.unsubscribe).toHaveBeenCalled()
    expect(p.shown.close).toHaveBeenCalled()
    // The number on the icon was of their questions.
    expect(p.setAppBadge).toHaveBeenLastCalledWith(0)
    // A sync that ends now would otherwise subscribe them again.
    expect(await ensurePush(p.fetcher)).toBe(false)
  })

  it('does so in the browser even while the server does not answer', async () => {
    const p = await page(sam)
    const { leavePush } = await import('./push')
    void leavePush((() => new Promise(() => undefined)) as typeof fetch)
    await vi.waitFor(() => expect(p.sub.unsubscribe).toHaveBeenCalled())
    expect(p.shown.close).toHaveBeenCalled()
  })
})

describe('registering after a switch', () => {
  /** A page whose server is unreachable until `server.up`. */
  async function unreachable() {
    const p = await page(sam)
    await served()
    const server = { up: false }
    const calls = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (!server.up) throw new TypeError('offline')
      return p.fetcher(url, init)
    })
    vi.stubGlobal('fetch', calls)
    let synced: () => void = () => undefined
    const unsubscribe = vi.fn()
    const onSync = (fn: () => void) => {
      synced = fn
      return unsubscribe
    }
    const { keepRegistering } = await import('./push')
    const kept = keepRegistering(onSync)
    await kept.first
    return { p, server, calls, kept, unsubscribe, sync: () => synced() }
  }

  it.each(['the connection returns', 'a sync succeeds'])('tries again when %s', async (when) => {
    const u = await unreachable()
    u.server.up = true
    if (when === 'a sync succeeds') u.sync()
    else u.p.listeners.get('online')!()
    await vi.waitFor(() => expect(ids(u.p.sent)).toEqual(['sam']))
  })

  it('stops once registered', async () => {
    const u = await unreachable()
    u.server.up = true
    u.sync()
    await vi.waitFor(() => expect(u.p.sent).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 10))
    u.sync()
    u.p.listeners.get('online')!()
    await new Promise((r) => setTimeout(r, 10))
    expect(u.calls).toHaveBeenCalledTimes(2)
  })

  it('leaves no listener behind', async () => {
    const u = await unreachable()
    u.kept.stop()
    expect(u.p.listeners.size).toBe(0)
    expect(u.unsubscribe).toHaveBeenCalled()
  })
})
