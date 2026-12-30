import { afterEach, describe, expect, it, vi } from 'vitest'

const alex = { id: 'alex', name: 'Alex', owner: true }
const sam = { id: 'sam', name: 'Sam', owner: false }

function memory() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

async function page(stored?: unknown) {
  const storage = memory()
  if (stored !== undefined) storage.setItem('block.person', JSON.stringify(stored))
  vi.stubGlobal('localStorage', storage)
  const reload = vi.fn()
  vi.stubGlobal('location', { reload })
  vi.resetModules()
  return { storage, reload, session: await import('./session') }
}

const answers = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))
const kept = (s: ReturnType<typeof memory>) => JSON.parse(s.map.get('block.person') ?? 'null')
const home = (people: unknown[]) => ({ login: false, person: null, people })

afterEach(() => vi.unstubAllGlobals())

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

  const offline = vi.fn(async () => Promise.reject(new TypeError('offline')))
  const signedOut = answers({ login: true, signed_in: false })

  it.each([
    ['offline', offline, 'unknown'],
    ['a server error', answers({}, 502), 'unknown'],
    ['signed out', signedOut, 'stay'],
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
    p.session.onSession({ stop: vi.fn(), choose })
    const once = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(home([alex, sam]))))
      .mockRejectedValue(new TypeError('offline'))
    expect(await p.session.recheck(once)).toBe('choose')
    expect(choose).toHaveBeenCalledWith([alex, sam])
    expect(once).toHaveBeenCalledTimes(1)
  })

  it('drops a stored person on an install that lists nobody any more', async () => {
    const p = await page(sam)
    const none = { login: false, person: null, people: [] }
    expect(await p.session.recheck(answers(none))).toBe('reload')
    expect(kept(p.storage)).toBe('single')
    vi.resetModules()
    const next = await import('../lib/person')
    expect(next.personHeaders()).toEqual({})
    expect(next.dbName).toBe('block')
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

  it('shows only the sign-in to a signed-out device that holds nothing', async () => {
    const p = await page()
    expect(await p.session.firstOpen(false, signedOut)).toBe('signin')
    expect(await p.session.firstOpen(true, signedOut)).toBe('start')
    expect(p.storage.map.size).toBe(0)
  })

  it('takes the sign-in address from the server, which may be another host', async () => {
    const p = await page()
    const url = 'https://block.example.com/api/auth/login'
    expect(await p.session.loginUrl(answers({ login_url: url }, 401))).toBe(url)
    expect(await p.session.loginUrl(offline as typeof fetch)).toBeUndefined()
  })

  it('stops, stores and reloads on a switch', async () => {
    const p = await page(alex)
    const stop = vi.fn()
    p.session.onSession({ stop, choose: vi.fn() })
    p.session.switchTo(sam)
    expect(stop).toHaveBeenCalled()
    expect(kept(p.storage)).toEqual(sam)
    expect(p.reload).toHaveBeenCalled()
  })

  it('reloads or asks after a refused person', async () => {
    const p = await page(sam)
    const hooks = { stop: vi.fn(), choose: vi.fn() }
    p.session.onSession(hooks)
    await p.session.recheck(answers(home([alex, sam])))
    expect(p.reload).not.toHaveBeenCalled()
    await p.session.recheck(answers(home([alex, { ...sam, id: 'kim' }])))
    expect(hooks.stop).toHaveBeenCalled()
    expect(hooks.choose).toHaveBeenCalledWith([alex, { ...sam, id: 'kim' }])
    await p.session.recheck(answers({ login: false }))
    expect(p.reload).toHaveBeenCalled()
  })

  it('reloads a tab that another tab switched', async () => {
    const p = await page(alex)
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('window', { addEventListener: (t: string, f: () => void) => (listeners[t] = f) })
    vi.stubGlobal('document', { addEventListener: () => undefined })
    p.session.watchOtherTabs()
    listeners.storage!()
    expect(p.reload).not.toHaveBeenCalled()
    p.storage.setItem('block.person', JSON.stringify(sam))
    listeners.storage!()
    expect(p.reload).toHaveBeenCalled()
  })
})
