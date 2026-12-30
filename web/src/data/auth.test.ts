import { afterEach, describe, expect, it, vi } from 'vitest'
import { signOut, signedInEmail } from './auth'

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
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }),
    },
  })
  const fetcher = (status: number) =>
    (async (url: string | URL | Request) => {
      log.push(String(url))
      return answer({ ok: true }, status)
    }) as typeof fetch
  return { log, fetcher }
}

afterEach(() => vi.unstubAllGlobals())

describe('signing out', () => {
  it('drops the reminders while the session still allows it, then ends the session', async () => {
    const b = browser()
    await signOut(b.fetcher(200))
    expect(b.log).toEqual(['/api/push/unsubscribe', 'browser unsubscribe', '/api/auth/logout'])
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
    expect(b.log).toEqual(['/api/push/unsubscribe', 'browser unsubscribe', '/api/auth/logout'])
  })
  it('still signs out when the browser cannot drop its subscription', async () => {
    const b = browser(new Error('broken'))
    await signOut(b.fetcher(200))
    expect(b.log).toEqual(['/api/push/unsubscribe', '/api/auth/logout'])
  })
})

describe('signedInEmail', () => {
  const ask = (res: Response | Error) =>
    signedInEmail((async () => {
      if (res instanceof Error) throw res
      return res
    }) as typeof fetch)
  it('is the email only when signed in with login on', async () => {
    const email = 'owner@example.com'
    expect(await ask(answer({ login: true, signed_in: true, email }))).toBe(email)
    expect(await ask(answer({ login: true, signed_in: false }))).toBeNull()
    expect(await ask(answer({ login: false, signed_in: false }))).toBeNull()
    expect(await ask(new TypeError('offline'))).toBeNull()
  })
})
