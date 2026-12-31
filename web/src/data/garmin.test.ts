import { describe, expect, it, vi } from 'vitest'
import { garminState } from '../ui/GarminRows'
import { makeGarmin } from './garmin'

vi.mock('../app', () => ({ garmin: {} }))

/** Answers in turn, and what was asked. */
function server(...answers: [number, unknown][]) {
  const asked: [string, string, unknown][] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    asked.push([init.method!, url, init.body ? JSON.parse(String(init.body)) : undefined])
    const next = answers.shift()
    if (!next) throw new TypeError('offline')
    return new Response(JSON.stringify(next[1]), { status: next[0] })
  }) as typeof fetch
  return { asked, fetcher }
}

describe('the Garmin account', () => {
  it('sends the key, waits for the figures and has them pulled once', async () => {
    const s = server(
      [200, { connected: true, syncing: true }],
      [200, { connected: true, syncing: true }],
      [200, { connected: true, syncing: false, synced_at: 5 }],
    )
    const fetched = vi.fn()
    const waits: (() => void)[] = []
    const garmin = makeGarmin(fetched, s.fetcher, (run) => waits.push(run))
    expect(await garmin.connect('invented')).toBeNull()
    expect(s.asked[0]).toEqual(['PUT', '/api/me/garmin', { key: 'invented' }])
    for (let n = 1; waits.length; n++) {
      waits.shift()!()
      await vi.waitFor(() => expect(s.asked).toHaveLength(n + 1))
      await new Promise((r) => setTimeout(r))
    }
    expect(garmin.get()).toEqual({ connected: true, syncing: false, synced_at: 5 })
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(garmin.get())).not.toContain('invented')
  })

  it('says why a key was not taken and keeps the state', async () => {
    const s = server([200, { connected: false }], [400, { error: 'refused' }])
    const garmin = makeGarmin(() => {}, s.fetcher)
    await garmin.refresh()
    expect(await garmin.connect('wrong')).toBe('Garmin does not accept this key')
    expect(await garmin.connect('offline')).toBe('Changing this needs a connection')
    expect(garmin.get()).toEqual({ connected: false })
  })

  it('tells in one line how it stands', () => {
    const s = { dateFormat: 'iso', timeFormat: '24h' } as const
    expect(garminState(null, s)).toBe('Needs a connection')
    expect(garminState({ connected: false }, s)).toBe('Not connected')
    expect(garminState({ connected: true, error: 'refused', synced_at: 1 }, s)).toContain('new one')
    expect(garminState({ connected: true, error: 'busy' }, s)).toContain('every hour')
    expect(garminState({ connected: true, synced_at: 1 }, s)).toMatch(/^Last synced 1970-01-01/)
  })
})
