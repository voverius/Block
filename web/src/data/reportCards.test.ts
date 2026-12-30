import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { allCards, liveCards, makeReportCards, seedDefaultCards } from './reportCards'
import {
  cardKind,
  pairCardId,
  pairsOf,
  parseConfig,
  periodKey,
  sectionsOf,
  yearSpec,
} from '../lib/reportCards'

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

describe('report card persistence', () => {
  it('seeds the defaults once, also after every card was deleted', async () => {
    expect(await seedDefaultCards(store)).toBe(true)
    expect(await store.db.report_cards.count()).toBe(8)
    expect(await seedDefaultCards(store)).toBe(false)
    for (const c of await liveCards(store.db)) await cards.remove(c.id)
    expect(await seedDefaultCards(store)).toBe(false)
    expect(await liveCards(store.db)).toEqual([])
  })
  it('queues every change for sync', async () => {
    await seedDefaultCards(store)
    expect(await store.db.outbox.count()).toBe(8)
    await store.db.outbox.clear()
    const [first] = await liveCards(store.db)
    await cards.remove(first!.id)
    expect((await store.db.outbox.toArray()).map((o) => o.k)).toEqual([`report_cards|${first!.id}`])
  })
  it('adds a period as an Overall and By Project pair, once', async () => {
    const spec = yearSpec(2019)
    await cards.addPeriod(spec)
    await cards.addPeriod(spec)
    const live = await liveCards(store.db)
    expect(live).toHaveLength(2)
    expect(live.map((c) => cardKind(parseConfig(c.config))).sort()).toEqual(['overall', 'project'])
    expect(live.map((c) => c.id).sort()).toEqual(
      [pairCardId(spec, 'overall'), pairCardId(spec, 'project')].sort(),
    )
  })
  it('changes and removes the period of both cards together', async () => {
    await seedDefaultCards(store)
    const month = periodKey({ kind: 'preset', preset: 'month' })
    await cards.changePeriod(month, { kind: 'preset', preset: 'lastYear' })
    const pairs = pairsOf(await liveCards(store.db))
    expect(pairs.map((p) => p.title)).not.toContain('This Month')
    expect(pairs.find((p) => p.title === 'Last Year')!.cards).toHaveLength(2)
    await cards.removePeriod(periodKey({ kind: 'preset', preset: 'lastYear' }))
    expect(pairsOf(await liveCards(store.db)).map((p) => p.title)).not.toContain('Last Year')
    expect(await liveCards(store.db)).toHaveLength(6)
  })
  it('merges into an existing period instead of doubling it', async () => {
    await seedDefaultCards(store)
    await cards.addPeriod(yearSpec(2026))
    await cards.changePeriod(periodKey({ kind: 'preset', preset: 'month' }), yearSpec(2026))
    const pairs = pairsOf(await liveCards(store.db))
    expect(pairs.filter((p) => p.title === '2026')).toHaveLength(1)
    expect(await liveCards(store.db)).toHaveLength(8)
  })
  it('fills in the missing half of a pair', async () => {
    const c = await cards.add('Solo', { levels: ['space', 'task'], date: yearSpec(2018) }, 's1')
    await cards.changePeriod(periodKey(parseConfig(c.config).date), yearSpec(2017))
    const pair = pairsOf(await liveCards(store.db))[0]!
    expect(pair.title).toBe('2017')
    expect(pair.cards).toHaveLength(2)
  })
  it('removes a year that has no stored cards by remembering the removal', async () => {
    const now = Date.parse('2028-06-01T00:00:00Z')
    const titles = async () =>
      sectionsOf(await allCards(store.db), now, 'Europe/Madrid', 'iso', 2026).map((s) => s.title)
    expect(await titles()).toEqual(['2028', '2027', '2026'])
    await cards.removeSection([], yearSpec(2027))
    expect(await titles()).toEqual(['2028', '2026'])
    await cards.addPeriod(yearSpec(2027))
    expect(await titles()).toEqual(['2028', '2027', '2026'])
  })
  it('removes a stored year the same way', async () => {
    await seedDefaultCards(store)
    const now = Date.parse('2027-02-01T00:00:00Z')
    await cards.addPeriod(yearSpec(2026))
    const s = sectionsOf(await allCards(store.db), now, 'Europe/Madrid', 'iso', 2026)
    const y26 = s.find((x) => x.title === '2026')!
    await cards.removeSection(y26.keys, y26.spec)
    const after = sectionsOf(await allCards(store.db), now, 'Europe/Madrid', 'iso', 2026).map(
      (x) => x.title,
    )
    expect(after).not.toContain('2026')
    expect(after).toContain('2027')
  })
})
