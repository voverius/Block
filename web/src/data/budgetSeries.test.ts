import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeBudget, makeSeriesOps } from './budget'
import {
  parseSeries,
  planConvert,
  planSplit,
  withProjections,
  occurrenceId,
  isVirtual,
} from '../lib/budgetSeries'
import { ledger, yearTotals } from '../lib/budget'

let store: Store
let ops: ReturnType<typeof makeSeriesOps>
let t = 1000
beforeEach(() => {
  t = 1000
  store = makeStore(new BlockDB(`s${Math.random()}`), () => ++t)
  ops = makeSeriesOps(store, () => ++t)
})

async function setup() {
  const agg = await makeBudget(store, () => ++t).add({
    name: 'ChatGPT',
    date: '2026-01-01',
    amount: 24000,
    category: 'Software',
    status: 'paid',
    repeat: 'yearly',
  })
  const plan = planSplit(agg, [agg], [], '2026-12-23')
  if ('error' in plan) throw new Error(plan.error)
  const undo = await ops.split(plan)
  return { agg, plan, undo }
}
const view = async (year = 2026) => {
  const rows = await store.db.expenses.toArray()
  const series = parseSeries(await store.db.budget_settings.toArray())
  return { rows, series, all: withProjections(rows, series, year) }
}

describe('split conversion', () => {
  it('replaces the aggregate with twelve payments and keeps the total', async () => {
    const { agg } = await setup()
    const { rows, series, all } = await view()
    expect(rows.filter((r) => r.series_id)).toHaveLength(12)
    expect((await store.db.expenses.get(agg.id))!.state).toBe('superseded')
    expect(yearTotals(2026, all, []).Software).toBe(24000)
    expect(ledger(all, [], 2026, 'All', series)[0]!.rows).toHaveLength(12)
    expect(rows.find((r) => r.series_id)!.provenance).toBe('annual_split')
  })
  it('refuses a second run and undoes cleanly', async () => {
    const { agg, plan, undo } = await setup()
    await expect(ops.split(plan)).rejects.toThrow(/Already/)
    await undo()
    const { rows, all } = await view()
    expect((await store.db.expenses.get(agg.id))!.state ?? null).toBeNull()
    expect(rows.filter((r) => r.series_id && r.deleted_at === null)).toHaveLength(0)
    expect(yearTotals(2026, all, []).Software).toBe(24000)
    expect(parseSeries(await store.db.budget_settings.toArray())).toHaveLength(0)
  })
})

describe('occurrence actions', () => {
  it('edits one month without touching the default, skips, deletes and adds back', async () => {
    await setup()
    let v = await view(2027)
    const s = v.series[0]!
    const find = (p: string) => v.all.find((e) => e.period === p && e.deleted_at === null)!
    await ops.edit(s, find('2026-03'), { amount: 2500 })
    await ops.skip(s, find('2026-04'), true)
    await ops.remove(s, find('2026-05'))
    v = await view(2027)
    expect(v.series[0]!.amount).toBe(2000)
    expect(yearTotals(2026, v.all, []).Software).toBe(24000 + 500 - 2000 - 2000)
    expect(v.all.find((e) => e.period === '2026-05' && e.deleted_at === null)).toBeUndefined()
    // a projected month is stored on first action and keeps its deterministic id
    await ops.skip(s, find('2027-02'), true)
    expect(await store.db.expenses.get(occurrenceId(s.id, '2027-02'))).toMatchObject({
      state: 'skipped',
    })
    // duplicates are rejected, a deleted month comes back on add
    await expect(ops.add(s, { period: '2026-06', amount: 2000 })).rejects.toThrow(/already/)
    await ops.add(s, { period: '2026-05', amount: 2000 })
    v = await view(2027)
    expect(yearTotals(2026, v.all, []).Software).toBe(24000 + 500 - 2000)
    expect((await store.db.expenses.toArray()).filter((e) => e.period === '2026-05')).toHaveLength(
      1,
    )
  })
  it('a deleted projected month is not projected again', async () => {
    await setup()
    let v = await view(2027)
    const s = v.series[0]!
    const jan = v.all.find((e) => e.period === '2027-01')!
    expect(isVirtual(jan)).toBe(true)
    await ops.remove(s, jan)
    v = await view(2027)
    expect(v.all.filter((e) => e.period === '2027-01' && e.deleted_at === null)).toHaveLength(0)
  })
  it('undoing mark paid, edit or skip of a projected month projects it again (QA r6)', async () => {
    await setup()
    let v = await view(2027)
    const s = v.series[0]!
    for (const act of [
      (e: (typeof v.all)[number]) => ops.markPaid(s, e, '2027-01-05'),
      (e: (typeof v.all)[number]) => ops.edit(s, e, { amount: 2500 }),
      (e: (typeof v.all)[number]) => ops.skip(s, e, true),
    ]) {
      const jan = v.all.find((e) => e.period === '2027-01')!
      expect(isVirtual(jan)).toBe(true)
      const undo = await act(jan)
      await undo()
      v = await view(2027)
      const back = v.all.filter((e) => e.period === '2027-01' && e.deleted_at === null)
      expect(back).toHaveLength(1)
      expect(back[0]).toMatchObject({ status: 'planned', amount: 2000 })
      expect([back[0]!.state ?? null, back[0]!.paid_on ?? null]).toEqual([null, null])
      expect(isVirtual(back[0]!)).toBe(true)
    }
    // Undoing a delete of a projected month projects it again too.
    const undoDel = await ops.remove(
      s,
      v.all.find((e) => e.period === '2027-01')!,
    )
    await undoDel()
    v = await view(2027)
    expect(isVirtual(v.all.find((e) => e.period === '2027-01' && e.deleted_at === null)!)).toBe(
      true,
    )
    // Adding over an undone month gives a plain payment; deleting it removes the month for good.
    await ops.add(s, { period: '2027-01', amount: 900 })
    expect((await store.db.expenses.get(occurrenceId(s.id, '2027-01')))!.provenance).toBeNull()
    await ops.remove(
      s,
      v.all.find((e) => e.period === '2027-01')!,
    )
    v = await view(2027)
    expect(v.all.filter((e) => e.period === '2027-01' && e.deleted_at === null)).toHaveLength(0)
  })
  it('a skipped payment saved as Paid is paid and counted, with one undo (review 5)', async () => {
    await setup()
    let v = await view(2027)
    const s = v.series[0]!
    const apr = v.all.find((e) => e.period === '2026-04')!
    await ops.skip(s, apr, true)
    v = await view(2027)
    const before = yearTotals(2026, v.all, []).Software
    const skipped = v.all.find((e) => e.period === '2026-04')!
    const undo = await ops.edit(s, skipped, {
      status: 'paid',
      state: null,
      paid_on: '2026-04-02',
    })
    v = await view(2027)
    const row = v.all.find((e) => e.period === '2026-04')!
    expect([row.status, row.state, row.paid_on]).toEqual(['paid', null, '2026-04-02'])
    expect(yearTotals(2026, v.all, []).Software).toBe((before ?? 0) + 2000)
    const edited = (await store.db.expenses.get(skipped.id))!
    await undo()
    // the restored row is newer than the edit, or sync would hand the edit back
    expect((await store.db.expenses.get(skipped.id))!.updated_at).toBeGreaterThan(edited.updated_at)
    v = await view(2027)
    expect(v.all.find((e) => e.period === '2026-04')).toMatchObject({ state: 'skipped' })
    expect(yearTotals(2026, v.all, []).Software).toBe(before)
  })
  it('a price change applies from its month only, syncs as a setting and undoes (review 6)', async () => {
    await setup()
    let v = await view(2027)
    const s = v.series[0]!
    const undo = await ops.setDefault(s, 2500, '2027-03')
    v = await view(2027)
    const at = (p: string) => v.all.find((e) => e.period === p)!.amount
    expect([at('2026-12'), at('2027-02'), at('2027-03'), at('2027-12')]).toEqual([
      2000, 2000, 2500, 2500,
    ])
    expect(v.series[0]!.amount).toBe(2500)
    // a hand-edited later month keeps its own price
    await ops.edit(
      v.series[0]!,
      v.all.find((e) => e.period === '2027-05')!,
      { amount: 900 },
    )
    await ops.setDefault(v.series[0]!, 3000, '2027-04')
    v = await view(2027)
    expect([at('2027-03'), at('2027-04'), at('2027-05'), at('2027-06')]).toEqual([
      2500, 3000, 900, 3000,
    ])
    // undo of the latest change puts the previous price history back
    const undo2 = await ops.setDefault(v.series[0]!, 3500, '2027-08')
    await undo2()
    v = await view(2027)
    expect([at('2027-07'), at('2027-08'), v.series[0]!.amount]).toEqual([3000, 3000, 3000])
    await undo()
    v = await view(2027)
    expect([at('2027-04'), at('2027-12'), v.series[0]!.amount]).toEqual([2000, 2000, 2000])
  })
  it('a hand-set price is an explicit override that no later default change touches (re-review)', async () => {
    await setup()
    let v = await view(2027)
    const at = (p: string) => v.all.find((e) => e.period === p)!.amount
    // April is priced by hand to 25 euro; the default then becomes 25, then 30
    const undoEdit = await ops.edit(
      v.series[0]!,
      v.all.find((e) => e.period === '2027-04')!,
      {
        amount: 2500,
      },
    )
    expect((await store.db.budget_settings.toArray())[0]!.value).toMatchObject({
      held: ['2027-04'],
    })
    v = await view(2027)
    await ops.setDefault(v.series[0]!, 2500, '2027-01')
    v = await view(2027)
    await ops.setDefault(v.series[0]!, 3000, '2027-01')
    v = await view(2027)
    expect([at('2027-03'), at('2027-04'), at('2027-05')]).toEqual([3000, 2500, 3000])
    // pricing it by hand back to the default releases it
    await ops.edit(
      v.series[0]!,
      v.all.find((e) => e.period === '2027-04')!,
      { amount: 3000 },
    )
    v = await view(2027)
    expect(v.series[0]!.held ?? []).toEqual([])
    await ops.setDefault(v.series[0]!, 3500, '2027-01')
    v = await view(2027)
    expect(at('2027-04')).toBe(3500)
    // undo of the hand edit puts the amount and the override back together
    await undoEdit()
    v = await view(2027)
    expect(v.series[0]!.held ?? []).toEqual([])
  })
  it('saving notes keeps the override; an added custom price is held too (re-review 2)', async () => {
    await setup()
    let v = await view(2027)
    const at = (p: string) => v.all.find((e) => e.period === p)!.amount
    await ops.edit(
      v.series[0]!,
      v.all.find((e) => e.period === '2027-04')!,
      { amount: 2500 },
    )
    v = await view(2027)
    await ops.setDefault(v.series[0]!, 2500, '2027-01')
    v = await view(2027)
    // the sheet sends the amount along with the notes
    await ops.edit(
      v.series[0]!,
      v.all.find((e) => e.period === '2027-04')!,
      {
        amount: 2500,
        notes: 'invoice 7',
      },
    )
    v = await view(2027)
    await ops.setDefault(v.series[0]!, 3000, '2027-01')
    v = await view(2027)
    expect([at('2027-03'), at('2027-04')]).toEqual([3000, 2500])
    // a regular payment added with a custom price is held
    await ops.remove(
      v.series[0]!,
      v.all.find((e) => e.period === '2027-06')!,
    )
    await ops.add(v.series[0]!, { period: '2027-06', amount: 999 })
    await ops.setDefault((await view(2027)).series[0]!, 3500, '2027-01')
    v = await view(2027)
    expect([at('2027-05'), at('2027-06')]).toEqual([3500, 999])
  })
  it('an extra charge keeps its amount through default changes and edits (re-review 3)', async () => {
    await setup()
    let v = await view(2027)
    const extra = await ops.add(v.series[0]!, { period: '2027-05', amount: 2000, extra: true })
    await ops.setDefault(v.series[0]!, 3500, '2027-01')
    v = await view(2027)
    expect((await store.db.expenses.get(extra.id))!.amount).toBe(2000)
    // editing an extra never marks a month as hand-priced
    await ops.edit(v.series[0]!, (await store.db.expenses.get(extra.id))!, { amount: 1000 })
    v = await view(2027)
    expect(v.series[0]!.held ?? []).toEqual([])
    expect(v.all.find((e) => e.period === '2027-05' && e.id !== extra.id)!.amount).toBe(3500)
    await ops.setDefault(v.series[0]!, 4000, '2027-01')
    expect((await store.db.expenses.get(extra.id))!.amount).toBe(1000)
  })
  it('changes the default for unpaid payments only and stops with history intact', async () => {
    await setup()
    let v = await view(2027)
    const s = v.series[0]!
    await ops.edit(
      s,
      v.all.find((e) => e.period === '2026-12')!,
      { status: 'planned' },
    )
    await ops.setDefault(s, 2500, '2026-12')
    v = await view(2027)
    expect(v.series[0]!.amount).toBe(2500)
    expect(v.all.find((e) => e.period === '2026-11')!.amount).toBe(2000)
    expect(v.all.find((e) => e.period === '2026-12')!.amount).toBe(2500)
    expect(v.all.find((e) => e.period === '2027-03')!.amount).toBe(2500)
    await ops.stop(v.series[0]!, '2026-12-23')
    v = await view(2027)
    expect(v.all.filter((e) => isVirtual(e))).toHaveLength(0)
    expect(v.all.filter((e) => e.period?.startsWith('2026') && e.deleted_at === null)).toHaveLength(
      12,
    )
  })
})

describe('starting a series', () => {
  const draft = {
    name: 'Notion',
    category: 'Software',
    amount: 800,
    date: '2026-12-10',
    status: 'paid' as const,
    notes: null,
  }

  it('creates the first payment and projects the months after it; undo removes both', async () => {
    const undo = await ops.create(draft)
    let v = await view(2027)
    expect(v.rows).toHaveLength(1)
    expect(v.rows[0]!.status).toBe('paid')
    expect(v.rows[0]!.paid_on).toBe('2026-12-10')
    expect(v.all.filter((e) => isVirtual(e))).toHaveLength(12)
    await expect(ops.create(draft)).rejects.toThrow(/already a subscription/)
    await undo()
    v = await view(2027)
    expect(v.series).toHaveLength(0)
    expect(v.all.filter((e) => e.deleted_at === null)).toHaveLength(0)
  })

  it('turns expenses that already repeat monthly into one series', async () => {
    const b = makeBudget(store, () => ++t)
    const base = { ...draft, repeat: 'monthly' as const }
    await b.add({ ...base, date: '2026-10-10' })
    await b.add({ ...base, date: '2026-11-10', amount: 900 })
    const rows = await store.db.expenses.toArray()
    const plan = planConvert(rows, [])
    if ('error' in plan) throw new Error(plan.error)
    const undo = await ops.convert(plan)
    let v = await view(2026)
    expect(v.rows.every((r) => r.series_id === plan.series.id)).toBe(true)
    expect(v.series[0]!.amount).toBe(900)
    expect(v.all.filter((e) => isVirtual(e)).map((e) => e.period)).toEqual(['2026-12'])
    await undo()
    v = await view(2026)
    expect(v.series).toHaveLength(0)
    expect(v.rows.some((r) => r.series_id)).toBe(false)
  })
})
