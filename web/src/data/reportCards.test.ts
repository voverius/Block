import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { liveCards, makeReportCards, seedDefaultCards } from './reportCards'
import { defaultConfig, parseConfig } from '../lib/reportCards'

let store: Store
let cards: ReturnType<typeof makeReportCards>
let n = 0
beforeEach(() => {
  n = 0
  store = makeStore(
    new BlockDB(`t${Math.random()}`),
    () => 1000 + n,
    () => `id${++n}`,
  )
  cards = makeReportCards(store, () => 1000 + n)
})
const titles = async () => (await liveCards(store.db)).map((c) => c.title)

describe('report card persistence', () => {
  it('seeds the defaults once, also after every card was deleted', async () => {
    expect(await seedDefaultCards(store)).toBe(true)
    expect(await store.db.report_cards.count()).toBe(20)
    expect(await seedDefaultCards(store)).toBe(false)
    for (const c of await liveCards(store.db)) await cards.remove(c.id)
    expect(await seedDefaultCards(store)).toBe(false)
    expect(await liveCards(store.db)).toEqual([])
  })
  it('queues every change for sync', async () => {
    await seedDefaultCards(store)
    expect(await store.db.outbox.count()).toBe(20)
    await store.db.outbox.clear()
    const [first] = await liveCards(store.db)
    await cards.rename(first!.id, 'Renamed')
    expect((await store.db.outbox.toArray()).map((o) => o.k)).toEqual([`report_cards|${first!.id}`])
  })
  it('adds, configures, renames and soft-deletes', async () => {
    const c = await cards.add('Mine', defaultConfig(), 'x1')
    await cards.configure(c.id, { ...defaultConfig(), planned: true, wide: true })
    await cards.rename(c.id, 'Mine 2')
    const [got] = await liveCards(store.db)
    expect(got).toMatchObject({ id: 'x1', title: 'Mine 2' })
    expect(parseConfig(got!.config)).toMatchObject({ planned: true, wide: true })
    await cards.remove('x1')
    expect(await liveCards(store.db)).toEqual([])
    expect((await store.db.report_cards.get('x1'))!.deleted_at).not.toBeNull()
  })
  it('duplicates after the original and reorders with one write', async () => {
    for (const t of ['A', 'B', 'C']) await cards.add(t, defaultConfig(), `id-${t}`)
    await cards.duplicate('id-A', 'copy')
    expect(await titles()).toEqual(['A', 'A (copy)', 'B', 'C'])
    await store.db.outbox.clear()
    await cards.moveTo('id-C', 0)
    expect(await titles()).toEqual(['C', 'A', 'A (copy)', 'B'])
    expect(await store.db.outbox.count()).toBe(1)
    await cards.moveTo('id-C', 99)
    expect(await titles()).toEqual(['A', 'A (copy)', 'B', 'C'])
    await cards.moveTo('id-B', 1)
    expect(await titles()).toEqual(['A', 'B', 'A (copy)', 'C'])
  })
})
