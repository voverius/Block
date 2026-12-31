import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeBudget } from './budget'
import { NotReady } from './pulled'

let store: Store
let budget: ReturnType<typeof makeBudget>
beforeEach(() => {
  store = makeStore(new BlockDB(`b${Math.random()}`), () => 1000)
  budget = makeBudget(store, () => 1000)
})

const part = (name: string, build_id: string | null = null) => ({
  name,
  date: '2025-02-01',
  amount: 10000,
  category: 'Hardware',
  status: 'paid' as const,
  build_id,
})

describe('builds', () => {
  it('creates a build with no amount and files parts under it', async () => {
    const b = await budget.addBuild({ name: 'Beast', date: '2025-01-01', notes: null })
    const gpu = await budget.add(part('GPU', b.id))
    const row = await store.db.builds.get(b.id)
    expect(row).toMatchObject({ name: 'Beast', date: '2025-01-01', deleted_at: null })
    expect(row).not.toHaveProperty('amount')
    expect((await store.db.expenses.get(gpu.id))!.build_id).toBe(b.id)
    expect((await store.db.outbox.toArray()).map((o) => o.table).sort()).toEqual([
      'builds',
      'expenses',
    ])
  })
  it('deletes a build and keeps its parts as unassigned expenses, and undoes that', async () => {
    const b = await budget.addBuild({ name: 'Beast', date: '2025-01-01', notes: null })
    const gpu = await budget.add(part('GPU', b.id))
    const undo = await budget.removeBuild(b.id)
    expect((await store.db.builds.get(b.id))!.deleted_at).not.toBeNull()
    expect(await store.db.expenses.get(gpu.id)).toMatchObject({ build_id: null, deleted_at: null })
    await undo()
    expect((await store.db.builds.get(b.id))!.deleted_at).toBeNull()
    expect((await store.db.expenses.get(gpu.id))!.build_id).toBe(b.id)
  })
  it('duplicates an expense as a new row with the same fields', async () => {
    const gpu = await budget.add(part('GPU'))
    const copy = await budget.duplicate(gpu)
    expect(copy.id).not.toBe(gpu.id)
    expect(copy).toMatchObject({
      name: 'GPU',
      amount: 10000,
      category: 'Hardware',
      kind: 'expense',
    })
    expect(copy.created_at).toBe(1000)
    expect(await store.db.expenses.count()).toBe(2)
  })
})

describe('cancelling a repeating expense', () => {
  const sub = (date: string, status: 'paid' | 'planned') => ({
    name: 'Cursor',
    date,
    amount: 20000,
    category: 'Software',
    status,
    repeat: 'yearly' as const,
  })
  it('stops repeating, removes future planned payments, keeps past ones, and undoes', async () => {
    const a = await budget.add(sub('2025-01-01', 'paid'))
    const b = await budget.add(sub('2026-01-01', 'paid'))
    const f = await budget.add(sub('2027-01-01', 'planned'))
    const undo = await budget.cancelRepeat({
      name: 'Cursor',
      nextDue: '2027-01-01',
      stop: [a, b, f],
      drop: [f],
    })
    expect((await store.db.expenses.get(a.id))!.repeat).toBe('none')
    expect(await store.db.expenses.get(b.id)).toMatchObject({ repeat: 'none', deleted_at: null })
    expect((await store.db.expenses.get(f.id))!.deleted_at).not.toBeNull()
    await undo()
    expect((await store.db.expenses.get(a.id))!.repeat).toBe('yearly')
    expect((await store.db.expenses.get(b.id))!.repeat).toBe('yearly')
    expect(await store.db.expenses.get(f.id)).toMatchObject({ repeat: 'yearly', deleted_at: null })
  })
})

it('changes no rate, scope or category before everything was pulled once', async () => {
  const rates = [{ valid_from: '2026-01-01', rate: 60 }]
  await expect(budget.saveRates(rates)).rejects.toThrow(NotReady)
  await expect(budget.saveScope(['a'])).rejects.toThrow(NotReady)
  await expect(budget.saveCategories(['Rent'])).rejects.toThrow(NotReady)
  expect(await store.db.outbox.count()).toBe(0)
  await store.db.setMeta('pulledRev', 0)
  await budget.saveCategories(['Rent'])
  expect((await store.db.budget_settings.get('budget_categories'))?.value).toEqual(['Rent'])
})
