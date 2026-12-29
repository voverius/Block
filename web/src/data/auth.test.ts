import { afterEach, describe, expect, it, vi } from 'vitest'
import { signOut, signedInEmail } from './auth'
import { dropPush } from '../lib/push'

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** A browser with a push subscription, recording what happens in order. */
function browser() {
  const log: string[] = []
  const sub = {
    endpoint: 'https://push.example.com/1',
    unsubscribe: async () => log.push('browser unsubscribe') > 0,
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
  it('changes nothing in the browser when the server cannot be told', async () => {
    const b = browser()
    await expect(dropPush(b.fetcher(500))).rejects.toThrow()
    expect(b.log).toEqual(['/api/push/unsubscribe'])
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
