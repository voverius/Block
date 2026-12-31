import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { BlockDB } from './db'
import { makeStore } from './store'
import { createSync } from './sync'
import { afterFirstSync, makeSettings } from './settings'
import { NotReady } from './pulled'
import { DEFAULT_SETTINGS } from '../lib/settings'

/** A device, by default one that has had everything from the server once. */
const device = (now: () => number = () => 1000, pulled = true) => {
  const store = makeStore(new BlockDB(`s${Math.random()}`), now)
  if (pulled) void store.db.setMeta('pulledRev', 0)
  return { store, s: makeSettings(store, now) }
}
type Device = ReturnType<typeof device>

const row = (id: string, value: unknown, updated_at = 1) => ({
  id,
  value,
  created_at: 1,
  updated_at,
  deleted_at: null,
})
const values = async ({ store }: Device) =>
  Object.fromEntries((await store.db.settings.toArray()).map((r) => [r.id, r.value]))
const queued = async (d: Device) => (await d.store.db.outbox.toArray()).map((e) => e.k).sort()

describe('settings persistence', () => {
  it('loads the defaults when nothing is stored, and stores none', async () => {
    const d = device()
    expect(await d.s.load()).toEqual(DEFAULT_SETTINGS)
    expect(await values(d)).toEqual({})
  })

  it('writes and queues only the row of a setting that changed', async () => {
    const d = device()
    await d.s.save({ weekStart: 0 })
    const next = await d.s.save({ timeFormat: '12h', fadePast: true })
    expect(next).toEqual({ ...DEFAULT_SETTINGS, weekStart: 0, timeFormat: '12h' })
    expect(await d.s.load()).toEqual(next)
    expect(await values(d)).toEqual({ weekStart: 0, timeFormat: '12h' })
    expect(await queued(d)).toEqual(['settings|timeFormat', 'settings|weekStart'])
  })

  it('stores both ends of the working day as one', async () => {
    const d = device()
    expect(await d.s.save({ workEnd: 1140 })).toMatchObject({ workStart: 420, workEnd: 1140 })
    expect(await values(d)).toEqual({ workHours: { start: 420, end: 1140 } })
  })

  it('writes nothing when a save changes nothing, and a default over another value', async () => {
    const d = device()
    await d.s.save({ weekStart: 0 })
    await d.store.db.outbox.clear()
    await d.s.save({ weekStart: 0 })
    expect(await queued(d)).toEqual([])
    await d.s.save({ weekStart: DEFAULT_SETTINGS.weekStart })
    expect(await values(d)).toEqual({ weekStart: 1 })
    expect(await queued(d)).toEqual(['settings|weekStart'])
  })

  it('keeps every field of saves that run at the same time', async () => {
    const d = device()
    const [a, b] = await Promise.all([d.s.save({ weekStart: 0 }), d.s.save({ timeFormat: '12h' })])
    expect(a.weekStart).toBe(0)
    expect(b).toMatchObject({ weekStart: 0, timeFormat: '12h' })
    const add = (id: string) => d.s.save((s) => ({ dismissedSeries: [...s.dismissedSeries, id] }))
    await Promise.all([add('l|a'), add('l|b')])
    expect((await d.s.load()).dismissedSeries).toEqual(['l|a', 'l|b'])
  })

  it('leaves alone what this version does not know or cannot read', async () => {
    const d = device()
    const strange = [row('food.kcal', 2100), row('weekStart', 'someday'), row('accent', 'gold')]
    await d.store.db.settings.bulkPut(strange)
    expect(await d.s.load()).toEqual(DEFAULT_SETTINGS)
    await d.s.save({ timeFormat: '12h', weekStart: 1 })
    expect(await values(d)).toEqual({
      'food.kcal': 2100,
      weekStart: 'someday',
      accent: 'gold',
      timeFormat: '12h',
    })
    // Choosing a value is the way out.
    expect((await d.s.save({ accent: 'teal' })).accent).toBe('teal')
    expect(await queued(d)).toEqual(['settings|accent', 'settings|timeFormat'])
  })
})

/** A server of one person that keeps the newer row, as the real one does. */
function server(rows: ReturnType<typeof row>[] = []) {
  const state = { rows: rows.map((r, i) => ({ ...r, rev: i + 1 })), rev: rows.length }
  const held: { until: Promise<void> | null } = { until: null }
  const fetcher = async (url: unknown, init?: RequestInit) => {
    await held.until
    if (init?.method === 'POST') {
      const { changes } = JSON.parse(String(init.body))
      for (const r of changes.settings ?? []) {
        const at = state.rows.findIndex((x) => x.id === r.id)
        if (at >= 0 && state.rows[at]!.updated_at > r.updated_at) continue
        if (at >= 0) state.rows.splice(at, 1)
        state.rows.push({ ...r, rev: ++state.rev })
      }
    }
    const since = Number(new URL(String(url), 'http://x').searchParams.get('since') ?? state.rev)
    const settings = state.rows.filter((r) => r.rev > since)
    return new Response(JSON.stringify({ rev: state.rev, db_id: 'a', changes: { settings } }))
  }
  const sync = (d: Device) => createSync({ db: d.store.db, fetch: fetcher as typeof fetch }).sync()
  return { state, held, sync }
}

describe('two devices of one person', () => {
  it('keep each other’s changes to different settings', async () => {
    const home = server()
    const [a, b] = [device(() => 10), device(() => 20)]
    await home.sync(a)
    await home.sync(b)
    // Both change something before either has synced again.
    await a.s.save({ weekStart: 0, workStart: 480 })
    await b.s.save({ timeFormat: '12h' })
    await home.sync(b)
    await home.sync(a)
    await home.sync(b)
    const both = { weekStart: 0, workStart: 480, timeFormat: '12h' }
    expect(await a.s.load()).toMatchObject(both)
    expect(await b.s.load()).toMatchObject(both)
  })
})

/** The server says who is here, as one that knows the table of settings does. */
const knows = async () => true

describe('a new device', () => {
  it('changes nothing while its first sync is slow, and nothing of the server after', async () => {
    const home = server([row('timeZone', 'Asia/Tokyo'), row('dateFormat', 'dmy')])
    let answer = () => {}
    home.held.until = new Promise((done) => (answer = done))
    const d = device(() => 50, false)
    // An older version had synced here: that is not everything this one needs.
    await d.store.db.setMeta('lastSync', 1)
    const syncing = home.sync(d)
    await expect(d.s.save({ timeFormat: '12h' })).rejects.toThrow(NotReady)
    expect(await afterFirstSync(d.store, d.s, 'Europe/Paris', knows)).toBe(false)
    expect(await values(d)).toEqual({})
    answer()
    await syncing
    expect(await afterFirstSync(d.store, d.s, 'Europe/Paris', knows)).toBe(true)
    await d.s.save({ timeFormat: '12h' })
    await home.sync(d)
    expect(Object.fromEntries(home.state.rows.map((r) => [r.id, r.value]))).toEqual({
      timeZone: 'Asia/Tokyo',
      dateFormat: 'dmy',
      timeFormat: '12h',
    })
  })

  it('stores the zone of the browser once, for someone who has none', async () => {
    const home = server()
    const d = device(undefined, false)
    await home.sync(d)
    await afterFirstSync(d.store, d.s, 'Europe/Paris', knows)
    expect(await values(d)).toEqual({ timeZone: 'Europe/Paris' })
    await afterFirstSync(d.store, d.s, 'Asia/Tokyo', knows)
    expect(await values(d)).toEqual({ timeZone: 'Europe/Paris' })
  })

  it('leaves a stored zone it does not know', async () => {
    const home = server([row('timeZone', 'Mars/Base')])
    const d = device(undefined, false)
    await home.sync(d)
    await afterFirstSync(d.store, d.s, 'Europe/Paris', knows)
    expect(await values(d)).toEqual({ timeZone: 'Mars/Base' })
    expect(await queued(d)).toEqual([])
  })

  it('adds nothing by itself for a server from before settings had a table', async () => {
    const d = device()
    expect(await afterFirstSync(d.store, d.s, 'Europe/Paris', async () => false)).toBe(false)
    expect(await queued(d)).toEqual([])
  })
})

it('takes over the suggestions this device had dismissed, once', async () => {
  const kept = new Map([['block.series.dismissed', '["l|gym","l|run"]']])
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  })
  const home = server([row('timeZone', 'UTC'), row('dismissedSeries', ['l|run', 'l|read'])])
  const d = device(undefined, false)
  await afterFirstSync(d.store, d.s, 'UTC', knows)
  expect(kept.size).toBe(1)
  await home.sync(d)
  await afterFirstSync(d.store, d.s, 'UTC', knows)
  expect((await d.s.load()).dismissedSeries).toEqual(['l|run', 'l|read', 'l|gym'])
  expect(kept.size).toBe(0)
  vi.unstubAllGlobals()
})
