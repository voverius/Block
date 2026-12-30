import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore } from './store'
import { firstSync, makeSettings } from './settings'
import { DEFAULT_SETTINGS } from '../lib/settings'

const fresh = () => {
  let n = 0
  const store = makeStore(
    new BlockDB(`s${Math.random()}`),
    () => 1000,
    () => `id${++n}`,
  )
  return { store, s: makeSettings(store, () => 1000) }
}

describe('settings persistence', () => {
  it('loads the defaults when nothing is stored', async () => {
    expect(await fresh().s.load()).toEqual(DEFAULT_SETTINGS)
  })

  it('saves a patch, keeps the rest and queues it for sync', async () => {
    const { store, s } = fresh()
    await s.save({ weekStart: 0 })
    const next = await s.save({ timeFormat: '12h', workEnd: 1140 })
    expect(next).toMatchObject({ weekStart: 0, timeFormat: '12h', workEnd: 1140, workStart: 360 })
    expect(await s.load()).toEqual(next)
    const rows = await store.db.budget_settings.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'app', created_at: 1000 })
    expect(await store.db.outbox.toArray()).toEqual([
      { k: 'budget_settings|app', table: 'budget_settings', key: 'app' },
    ])
  })

  it('keeps every field of saves that run at the same time', async () => {
    const { s } = fresh()
    const [a, b] = await Promise.all([s.save({ weekStart: 0 }), s.save({ timeFormat: '12h' })])
    expect(a.weekStart).toBe(0)
    expect(b).toMatchObject({ weekStart: 0, timeFormat: '12h' })
    expect(await s.load()).toMatchObject({ weekStart: 0, timeFormat: '12h' })
  })
})

describe('a new device', () => {
  it("waits for the first sync and never writes its defaults over the server's", async () => {
    let n = 0
    const store = makeStore(
      new BlockDB(`s${Math.random()}`),
      () => 1000,
      () => `id${++n}`,
    )
    const s = makeSettings(
      store,
      () => 2000,
      () => firstSync(store.db, 2_000, 10),
    )
    const saving = s.save({ timeFormat: '12h' })
    // The first sync brings the owner's settings (Sunday, dd/mm/yyyy) before the save lands.
    await store.db.budget_settings.put({
      id: 'app',
      value: { ...DEFAULT_SETTINGS, weekStart: 0, dateFormat: 'dmy' },
      created_at: 1,
      updated_at: 1,
      deleted_at: null,
    })
    await store.db.setMeta('lastSync', 1500)
    expect(await saving).toMatchObject({ weekStart: 0, dateFormat: 'dmy', timeFormat: '12h' })
  })

  it('writes nothing when a save changes nothing', async () => {
    const { store, s } = fresh()
    await s.save({ weekStart: 0 })
    await store.db.outbox.clear()
    await s.save({ weekStart: 0 })
    expect(await store.db.outbox.count()).toBe(0)
  })
})
