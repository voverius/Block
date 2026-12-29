import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { isCurrentBuild, makeOrganise } from './organise'
import type { Item, TimeEntry } from '../lib/types'

let store: Store
let t = 1000
beforeEach(() => {
  t = 1000
  store = makeStore(new BlockDB(`o${Math.random()}`), () => ++t)
})

const row = (p: Partial<Item>): Item => ({
  id: 'x',
  container_id: 'L',
  parent_item_id: null,
  name: 'Gym',
  description: null,
  description_md: null,
  status: 'complete',
  source_status: 'complete',
  start_at: null,
  due_at: Date.parse('2024-05-05T06:00:00Z'),
  time_estimate_ms: null,
  position: 0,
  archived: 0,
  closed_at: null,
  done_at: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...p,
})
const ent = (id: string, item: string, ms: number): TimeEntry => ({
  id,
  item_id: item,
  start_at: 5000,
  end_at: 5000 + ms,
  duration_ms: ms,
  description: null,
  billable: 0,
  source: 'clickup',
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
})

async function seed() {
  await store.put('items', [
    row({ id: 'P', name: 'Gym 2024', due_at: Date.parse('2024-01-01T03:00:00Z') }),
    row({ id: 'K1', parent_item_id: 'P' }),
    row({ id: 'K2', parent_item_id: 'P', status: 'cancelled' }),
    row({ id: 'S', name: 'Gym', due_at: Date.parse('2023-02-02T06:00:00Z') }),
  ])
  await store.put('time_entries', [
    ent('E1', 'K1', 3600_000),
    ent('E2', 'K1', 60_000),
    ent('E3', 'S', 1),
  ])
  await store.db.outbox.clear()
}
const snap = async () => ({
  items: await store.db.items.orderBy('id').toArray(),
  entries: await store.db.time_entries.orderBy('id').toArray(),
})

describe('organise by year', () => {
  it('moves only the children, keeps entries byte for byte, and records it for sync', async () => {
    await seed()
    const before = await snap()
    const o = makeOrganise(
      store,
      () => ++t,
      () => true,
    )
    expect((await o.apply('P')).kind).toBe('applied')
    const after = await snap()
    expect(after.entries).toEqual(before.entries)
    const k = (s: typeof before, id: string) => s.items.find((i) => i.id === id)!
    expect(k(after, 'K1').parent_item_id).toBeNull()
    expect(k(after, 'K2').parent_item_id).toBeNull()
    expect(k(after, 'K2')).toMatchObject({ status: 'cancelled', due_at: k(before, 'K2').due_at })
    expect(k(after, 'P')).toMatchObject({ archived: 1, name: 'Gym 2024', description_md: null })
    expect(k(after, 'S')).toEqual(k(before, 'S'))
    const rec = await store.db.budget_settings.get('organise:P')
    expect(rec!.value).toMatchObject({ state: 'applied', entryCount: 2 })
    // every changed row, and the record, waits in the outbox for the server
    const out = (await store.db.outbox.toArray()).map((e) => e.k).sort()
    expect(out).toEqual(['budget_settings|organise:P', 'items|K1', 'items|K2', 'items|P'])
  })

  it('a second run changes and queues nothing', async () => {
    await seed()
    const o = makeOrganise(
      store,
      () => ++t,
      () => true,
    )
    await o.apply('P')
    await store.db.outbox.clear()
    const before = await snap()
    expect((await o.apply('P')).kind).toBe('done')
    expect(await snap()).toEqual(before)
    expect(await store.db.outbox.count()).toBe(0)
  })

  it('refuses without a current build and writes nothing', async () => {
    await seed()
    const before = await snap()
    const o = makeOrganise(
      store,
      () => ++t,
      () => false,
    )
    expect((await o.apply('P')).kind).toBe('stale-build')
    expect(await snap()).toEqual(before)
    expect(await store.db.budget_settings.count()).toBe(0)
  })

  it('undo restores relations and keeps a later edit; undo twice is a no-op', async () => {
    await seed()
    const o = makeOrganise(
      store,
      () => ++t,
      () => true,
    )
    await o.apply('P')
    await store.update('items', 'K1', { name: 'Gym leg day' })
    await store.put('items', [row({ id: 'NEW', name: 'Gym' })])
    const r = await o.undo('P')
    expect(r.conflicts).toEqual([])
    const s = await snap()
    expect(s.items.find((i) => i.id === 'K1')).toMatchObject({
      parent_item_id: 'P',
      name: 'Gym leg day',
    })
    expect(s.items.find((i) => i.id === 'K2')!.parent_item_id).toBe('P')
    expect(s.items.find((i) => i.id === 'P')!.archived).toBe(0)
    expect(s.items.find((i) => i.id === 'NEW')!.parent_item_id).toBeNull()
    await store.db.outbox.clear()
    expect((await o.undo('P')).kind).toBe('nothing')
    expect(await store.db.outbox.count()).toBe(0)
  })

  it('undo reports a session that was deleted since and leaves it deleted', async () => {
    await seed()
    const o = makeOrganise(
      store,
      () => ++t,
      () => true,
    )
    await o.apply('P')
    await store.update('items', 'K2', { deleted_at: 9999 })
    const r = await o.undo('P')
    expect(r.conflicts.map((c) => [c.id, c.reason])).toEqual([['K2', 'deleted']])
    const k2 = await store.db.items.get('K2')
    expect(k2).toMatchObject({ deleted_at: 9999, parent_item_id: null })
  })

  it('dismissing the prompt is a synced record and does not touch any item', async () => {
    await seed()
    const before = await snap()
    const o = makeOrganise(
      store,
      () => ++t,
      () => true,
    )
    await o.dismiss('P')
    expect(await snap()).toEqual(before)
    expect((await store.db.budget_settings.get('organise:P'))!.value).toMatchObject({
      state: 'dismissed',
    })
    expect((await o.apply('P')).kind).toBe('applied')
  })

  it('dismiss works again after an undo', async () => {
    await seed()
    const o = makeOrganise(
      store,
      () => ++t,
      () => true,
    )
    await o.apply('P')
    await o.undo('P')
    await o.dismiss('P')
    expect((await store.db.budget_settings.get('organise:P'))!.value).toMatchObject({
      state: 'dismissed',
    })
  })

  it('only offers organising when the lock is on and this build is not locked out', () => {
    expect(isCurrentBuild(null, 5)).toBe(false)
    expect(isCurrentBuild(0, 5)).toBe(false)
    expect(isCurrentBuild(9, 5)).toBe(false)
    expect(isCurrentBuild(5, 5)).toBe(true)
    expect(isCurrentBuild(3, 5)).toBe(true)
  })
})
