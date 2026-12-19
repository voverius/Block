import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore } from './store'
import { makeSettings } from './settings'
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
    expect(next).toMatchObject({ weekStart: 0, timeFormat: '12h', workEnd: 1140, workStart: 420 })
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
