import { afterEach, describe, expect, it, vi } from 'vitest'
import { signOut } from './auth'

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** A browser with a push subscription, recording what happens in order. */
function browser(broken?: Error) {
  const log: string[] = []
  const sub = {
    endpoint: 'https://push.example.com/1',
    unsubscribe: async () => {
      if (broken) throw broken
      return log.push('browser unsubscribe') > 0
    },
  }
  vi.stubGlobal('window', { PushManager: class {} })
  const shown = { close: () => log.push('close notice') }
  const reg = {
    pushManager: { getSubscription: async () => sub },
    getNotifications: async () => [shown],
  }
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => reg } })
  const fetcher = (status: number) =>
    (async (url: string | URL | Request) => {
      log.push(String(url))
      return answer({ ok: true }, status)
    }) as typeof fetch
  return { log, fetcher }
}

afterEach(() => vi.unstubAllGlobals())

/** What a sign-out does once it is over. */
const LEFT = ['/api/auth/logout', 'close notice']

describe('signing out', () => {
  it('leaves the notices of someone who is still signed in', async () => {
    const b = browser()
    await expect(signOut(b.fetcher(503))).rejects.toThrow('503')
    expect(b.log).toEqual(['/api/push/unsubscribe', 'browser unsubscribe', '/api/auth/logout'])
  })
  it('drops the reminders while the session still allows it, then ends the session', async () => {
    const b = browser()
    await signOut(b.fetcher(200))
    expect(b.log).toEqual(['/api/push/unsubscribe', 'browser unsubscribe', ...LEFT])
  })
  it.each([
    ['answers that it cannot', 503],
    ['cannot be reached', 0],
  ])('still signs out when the server %s about the reminders', async (_, status) => {
    const b = browser()
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      const res = await b.fetcher(status || 200)(url, init)
      if (String(url) !== '/api/push/unsubscribe') return answer({ ok: true })
      if (!status) throw new TypeError('offline')
      return res
    }) as typeof fetch
    await signOut(fetcher)
    expect(b.log).toEqual(['/api/push/unsubscribe', 'browser unsubscribe', ...LEFT])
  })
  it('still signs out when the browser cannot drop its subscription', async () => {
    const b = browser(new Error('broken'))
    await signOut(b.fetcher(200))
    expect(b.log).toEqual(['/api/push/unsubscribe', ...LEFT])
  })
})
