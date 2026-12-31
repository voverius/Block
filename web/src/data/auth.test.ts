import { afterEach, describe, expect, it, vi } from 'vitest'
import { googlePicture, linkGoogle, savePassword, signOut, unlinkGoogle } from './auth'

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

describe('changing how one signs in', () => {
  it('sends the new password with the one it replaces', async () => {
    const server = vi.fn(async () => answer({ ok: true }))
    expect(await savePassword('a new long one', 'the old one', server)).toBeNull()
    const [url, init] = server.mock.calls[0] as unknown as [string, RequestInit]
    expect([url, init.method]).toEqual(['/api/me/password', 'PUT'])
    expect(JSON.parse(init.body as string)).toEqual({
      password: 'a new long one', // pragma: allowlist secret
      current: 'the old one',
    })
  })
  it.each([
    [{ error: 'current' }, 403, 'That is not your current password'],
    [{ error: 'wait' }, 429, 'Too many wrong passwords. Try again later.'],
    [{ error: 'something new' }, 500, 'Could not save the change'],
  ])('says why it was refused: %j', async (body, status, text) => {
    expect(await savePassword('x', 'y', async () => answer(body, status))).toBe(text)
    expect(await unlinkGoogle(async () => answer(body, status))).toBe(text)
  })
  it('asks for the picture of the linked account at Google', async () => {
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { assign } })
    const asked = vi.fn(async () => answer({ url: 'https://google.example/p' }))
    expect(await googlePicture(asked)).toBeNull()
    expect(asked).toHaveBeenCalledWith('/api/me/google/picture', expect.anything())
    expect(assign).toHaveBeenCalledWith('https://google.example/p')
  })
  it('goes to Google at the address the server gives', async () => {
    const assign = vi.fn()
    vi.stubGlobal('window', { location: { assign } })
    expect(await linkGoogle(async () => answer({ url: 'https://google.example/a' }))).toBeNull()
    expect(assign).toHaveBeenCalledWith('https://google.example/a')
    expect(await linkGoogle(async () => Promise.reject(new TypeError('offline')))).toBe(
      'Changing this needs a connection',
    )
  })
})
