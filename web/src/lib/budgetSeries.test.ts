import { describe, expect, it } from 'vitest'
import {
  SERIES_KEY,
  addMonths,
  isVirtual,
  newSeries,
  payState,
  paymentName,
  shownDate,
  planConvert,
  occurrenceId,
  parseSeries,
  priceFor,
  statusPatch,
  planSplit,
  seriesUpcoming,
  headerPeriod,
  withProjections,
  type Series,
} from './budgetSeries'
import { ledger, totalOf, yearTotals, budgetCsv } from './budget'
import type { BudgetSetting, Expense } from './types'

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
const exp = (p: Partial<Expense> & { id: string }): Expense => ({
  date: '2026-01-01',
  amount: 0,
  currency: 'EUR',
  category: 'Software',
  name: 'ChatGPT',
  status: 'paid',
  parent_id: null,
  notes: null,
  repeat: 'none',
  kind: 'expense',
  hours: null,
  ...stamp,
  ...p,
})
const series = (p: Partial<Series> = {}): Series => ({
  id: 's1',
  name: 'ChatGPT',
  category: 'Software',
  currency: 'EUR',
  amount: 2000,
  anchor: '2026-01-01',
  years: [2026],
  stopped: null,
  ...p,
})
const occ = (period: string, p: Partial<Expense> = {}) =>
  exp({
    id: occurrenceId('s1', period),
    series_id: 's1',
    period,
    date: `${period}-01`,
    amount: 2000,
    ...p,
  })
const paid = (months: string[]) =>
  months.map((m) => occ(`2026-${m}`, { provenance: 'annual_split' }))
const all12 = paid(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'])

describe('series storage', () => {
  it('reads sub: settings and ignores others and deleted ones', () => {
    const s = (id: string, value: unknown, deleted_at: number | null = null): BudgetSetting => ({
      id,
      value,
      created_at: 1,
      updated_at: 1,
      deleted_at,
    })
    const got = parseSeries([
      s(`${SERIES_KEY}a`, series({ id: 'a' })),
      s(`${SERIES_KEY}b`, series({ id: 'b' }), 5),
      s('labour_rate', []),
      s(`${SERIES_KEY}c`, { nope: true }),
    ])
    expect(got.map((x) => x.id)).toEqual(['a'])
  })
  it('derives the same id for a series and a month on every device', () => {
    expect(occurrenceId('s1', '2026-03')).toBe(occurrenceId('s1', '2026-03'))
    expect(occurrenceId('s1', '2026-03')).not.toBe(occurrenceId('s1', '2026-04'))
    expect(addMonths('2026-12', 1)).toBe('2027-01')
  })
})

describe('projections', () => {
  it('projects planned months after the covered year, never before the anchor', () => {
    const out = withProjections(all12, [series()], 2027)
    const v = out.filter(isVirtual)
    expect(v).toHaveLength(12)
    expect(v.every((e) => e.status === 'planned' && e.amount === 2000)).toBe(true)
    expect(v[0]!.date).toBe('2027-01-01')
    expect(withProjections([], [series({ years: [2026] })], 2025)).toEqual([])
  })
  it('does not project over a year that still has an annual aggregate', () => {
    const agg = exp({ id: 'agg', date: '2027-01-01', amount: 24000, repeat: 'yearly' })
    const out = withProjections([...all12, agg], [series()], 2027)
    expect(out.filter(isVirtual)).toHaveLength(0)
  })
  it('keeps a deleted month deleted: the suppression row blocks the projection', () => {
    const rows = [...all12.slice(0, 11), occ('2026-12', { deleted_at: 9 })]
    const out = withProjections(rows, [series({ years: [] })], 2026)
    expect(out.filter((e) => e.period === '2026-12' && e.deleted_at === null)).toHaveLength(0)
  })
  it('stops projecting after the stop date and keeps paid history', () => {
    const out = withProjections(all12, [series({ stopped: '2027-03-15' })], 2027)
    expect(out.filter(isVirtual).map((e) => e.period)).toEqual(['2027-01', '2027-02', '2027-03'])
  })
  it('projects a price change from its month on; earlier months keep the old price', () => {
    const s = series({
      years: [],
      amount: 2500,
      prices: [
        { from: '2026-01', amount: 2000 },
        { from: '2026-06', amount: 2500 },
      ],
    })
    const out = withProjections([], [s], 2026)
    const at = (p: string) => out.find((e) => e.period === p)!.amount
    expect([at('2026-01'), at('2026-05'), at('2026-06'), at('2026-12')]).toEqual([
      2000, 2000, 2500, 2500,
    ])
    expect(priceFor(s, '2025-12')).toBe(2000)
    expect(priceFor(series(), '2026-03')).toBe(2000)
  })
  it('collapses duplicate stored payments of one month', () => {
    const dupe = occ('2026-05', { id: 'other', created_at: 5 })
    const out = withProjections([...all12, dupe], [series()], 2026)
    expect(out.filter((e) => e.period === '2026-05')).toHaveLength(1)
  })
})

describe('status sheet', () => {
  it('maps the chosen status to one complete patch', () => {
    expect(statusPatch('paid', '2026-04-02')).toEqual({
      status: 'paid',
      state: null,
      paid_on: '2026-04-02',
    })
    expect(statusPatch('skipped', '2026-04-02')).toEqual({
      status: 'planned',
      state: 'skipped',
      paid_on: null,
    })
    expect(statusPatch('planned', '')).toEqual({ status: 'planned', state: null, paid_on: null })
  })
})

describe('counting', () => {
  const rows = [
    ...all12.slice(0, 8),
    occ('2026-09', { status: 'planned' }),
    occ('2026-10', { status: 'planned', state: 'skipped' }),
    occ('2026-11', { deleted_at: 3 }),
    occ('2026-12', { amount: 2500, status: 'planned' }),
    exp({ id: 'old', date: '2026-01-01', amount: 24000, state: 'superseded' }),
    occ('2026-07', { id: 'x1', provenance: 'extra', amount: 500, notes: 'tokens' }),
  ]
  it('counts paid + planned, skipped/deleted/superseded as zero', () => {
    const t = yearTotals(2026, rows, [])
    expect(t.Software).toBe(8 * 2000 + 2000 + 2500 + 500)
    expect(yearTotals(2026, rows, [], 'paid').Software).toBe(8 * 2000 + 500)
    expect(totalOf(t)).toBe(t.Software)
  })
  it('keeps a subscription group, with no payments and 0 euro, for a year it has no rows', () => {
    const gone = all12.map((e) => ({ ...e, deleted_at: 9 }))
    const g = ledger(gone, [], 2026, 'All', [series()])
    expect(g).toHaveLength(1)
    expect(g[0]).toMatchObject({ series: { id: 's1' }, rows: [], subtotal: 0 })
    expect(ledger(gone, [], 2026, 'Hardware', [series()])).toEqual([])
    expect(ledger(gone, [], 2025, 'All', [series()])).toEqual([])
    expect(ledger(gone, [], 2027, 'All', [series({ stopped: '2026-12-31' })])).toEqual([])
  })
  it('groups the series in the ledger with a subtotal equal to the totals and csv', () => {
    const g = ledger(rows, [], 2026, 'All', [series()])
    expect(g).toHaveLength(1)
    expect(g[0]!.series?.id).toBe('s1')
    expect(g[0]!.subtotal).toBe(yearTotals(2026, rows, []).Software)
    const csv = budgetCsv('All', g, [])
    const sum = csv.slice(1).reduce((s, r) => s + Number(String(r[3]).replace(/[€,]/g, '')), 0)
    expect(sum * 100).toBe(g[0]!.subtotal)
    expect(csv.some((r) => r[5] === 'skipped' && r[3] === '€0')).toBe(true)
  })
})

describe('upcoming payments', () => {
  const today = '2026-12-23'
  it('exposes the first unpaid payment, which is an extra when that is the next one', () => {
    const extra = {
      ...all12[0]!,
      id: 'x1',
      period: '2027-01',
      date: '2026-12-28',
      provenance: 'extra',
      status: 'planned' as const,
    }
    const [u] = seriesUpcoming([...all12, extra], [series()], today)
    expect(u!.first).toBe(extra)
    expect(u!.due).toBe('2026-12-28')
  })
  it('the header price is read at the shown year: today, January ahead, December back', () => {
    expect(headerPeriod(2026, '2026-12-23')).toBe('2026-12')
    expect(headerPeriod(2027, '2026-12-23')).toBe('2027-01')
    expect(headerPeriod(2025, '2026-12-23')).toBe('2025-12')
  })
  it('shows the next payment as one summary row and projects January', () => {
    const [u] = seriesUpcoming(withProjections(all12, [series()], 2027), [series()], today)
    expect(u).toMatchObject({ name: 'ChatGPT', overdue: 0, due: '2027-01-01', amount: 2000 })
    expect(u!.within).toBe(true)
  })
  it('counts unpaid past months as overdue and never drops them', () => {
    const rows = all12.map((r) =>
      r.period === '2026-05' ? { ...r, status: 'planned' as const } : r,
    )
    const rows2 = rows.map((r) =>
      r.period === '2026-06' ? { ...r, status: 'planned' as const } : r,
    )
    const [u] = seriesUpcoming(withProjections(rows2, [series()], 2027), [series()], today)
    expect(u).toMatchObject({ overdue: 2, due: '2026-05-01' })
    expect(u!.items.map((e) => e.period)).toEqual(['2026-05', '2026-06', '2027-01'])
  })
  it('a skipped month advances the next payment; later months are outside 30 days', () => {
    const skipped = all12.map((r) =>
      r.period === '2026-12' ? { ...r, status: 'planned' as const, state: 'skipped' as const } : r,
    )
    const rows = withProjections(skipped, [series()], 2027)
    const far = seriesUpcoming(rows, [series()], '2026-11-30')[0]!
    expect(far).toMatchObject({ due: '2027-01-01', overdue: 0, within: false })
    expect(seriesUpcoming(rows, [series()], '2026-12-02')[0]!.within).toBe(true)
  })
})

describe('split into monthly payments', () => {
  const agg = exp({ id: 'agg', date: '2026-01-01', amount: 24000, repeat: 'yearly' })
  it('plans twelve 20 euro payments inheriting paid, future ones planned', () => {
    const p = planSplit(agg, [agg], [], '2026-12-23')
    if ('error' in p) throw new Error(p.error)
    expect(p.rows).toHaveLength(12)
    expect(p.rows.every((r) => r.amount === 2000 && r.status === 'paid')).toBe(true)
    expect(p.rows[0]!.date).toBe('2026-01-01')
    expect(p.total).toBe(24000)
    expect(p.series.amount).toBe(2000)
    const early = planSplit(agg, [agg], [], '2026-06-15')
    if ('error' in early) throw new Error(early.error)
    expect(early.rows.filter((r) => r.status === 'planned')).toHaveLength(6)
  })
  it('keeps the total exact when it does not divide evenly and honours a due day', () => {
    const a = exp({ id: 'a23', date: '2023-03-01', amount: 20000 })
    const p = planSplit(a, [a], [], '2026-12-23', { day: 5 })
    if ('error' in p) throw new Error(p.error)
    expect(p.rows).toHaveLength(10)
    expect(p.rows[0]!.date).toBe('2023-03-05')
    expect(p.rows.reduce((s, r) => s + r.amount, 0)).toBe(20000)
    const odd = exp({ id: 'odd', date: '2024-01-01', amount: 24001 })
    const q = planSplit(odd, [odd], [], '2026-12-23')
    if ('error' in q) throw new Error(q.error)
    expect(q.rows.reduce((s, r) => s + r.amount, 0)).toBe(24001)
  })
  it('is repeat-safe and rejects what is not an annual aggregate', () => {
    expect(planSplit({ ...agg, state: 'superseded' }, [], [], '2026-12-23')).toMatchObject({
      error: expect.stringContaining('Already'),
    })
    expect(planSplit({ ...agg, series_id: 's1' }, [], [], '2026-12-23')).toHaveProperty('error')
    expect(planSplit({ ...agg, amount: 0 }, [], [], '2026-12-23')).toHaveProperty('error')
  })
  it('reuses an existing series of the same name', () => {
    const p = planSplit(agg, [agg], [series({ id: 'old', years: [2025] })], '2026-12-23')
    if ('error' in p) throw new Error(p.error)
    expect(p.series.id).toBe('old')
    expect(p.series.years).toEqual([2025, 2026])
    expect(p.rows[0]!.id).toBe(occurrenceId('old', '2026-01'))
  })
})

describe('planConvert and newSeries', () => {
  const mk = (id: string, date: string, amount: number, extra: Partial<Expense> = {}): Expense =>
    ({
      id,
      date,
      amount,
      currency: 'EUR',
      category: 'Software',
      name: 'Notion',
      status: 'paid',
      parent_id: null,
      notes: null,
      repeat: 'monthly',
      kind: 'expense',
      hours: null,
      created_at: 1,
      updated_at: 1,
      deleted_at: null,
      ...extra,
    }) as Expense

  it('anchors on the earliest row and takes the latest amount as the price', () => {
    const p = planConvert([mk('b', '2026-02-10', 900), mk('a', '2026-01-10', 800)], [])
    if ('error' in p) throw new Error(p.error)
    expect(p.series.anchor).toBe('2026-01-10')
    expect(p.series.amount).toBe(900)
    expect(p.series.years).toEqual([])
    expect(p.rows).toEqual([
      { id: 'a', period: '2026-01' },
      { id: 'b', period: '2026-02' },
    ])
  })

  it('refuses two payments in one month and names that already are subscriptions', () => {
    const two = planConvert([mk('a', '2026-01-10', 1), mk('b', '2026-01-20', 1)], [])
    expect('error' in two).toBe(true)
    const s = newSeries({ ...mk('a', '2026-01-10', 1), date: '2026-01-10' }, 'x')
    expect('error' in planConvert([mk('a', '2026-01-10', 1)], [s])).toBe(true)
  })

  it('projects months after the first payment of a new series', () => {
    const s = newSeries(
      { name: 'Notion', category: 'Software', currency: 'EUR', amount: 800, date: '2026-12-10' },
      'seed',
    )
    const rows = withProjections([], [s], 2027)
    expect(rows.map((r) => r.period).slice(0, 3)).toEqual(['2026-12', '2027-01', '2027-02'])
    expect(rows).toHaveLength(13)
  })
})

describe('a payment row', () => {
  const due = exp({ id: 'p', date: '2026-10-05', period: '2026-10', status: 'planned' })

  it('is named by its month, or by its note when it is an extra charge', () => {
    expect(paymentName(due)).toBe('October 2026')
    expect(paymentName({ ...due, period: undefined })).toBe('October 2026')
    expect(paymentName({ ...due, provenance: 'extra' })).toBe('Extra')
    expect(paymentName({ ...due, provenance: 'extra', notes: 'Seats' })).toBe('Extra · Seats')
  })

  it('shows the paid date when paid, else the due date', () => {
    expect(shownDate(due)).toBe('2026-10-05')
    expect(shownDate({ ...due, status: 'paid', paid_on: '2026-10-09' })).toBe('2026-10-09')
    expect(shownDate({ ...due, status: 'paid', paid_on: null })).toBe('2026-10-05')
    expect(shownDate({ ...due, paid_on: '2026-10-09' })).toBe('2026-10-05')
  })

  it('is skipped, paid, overdue or planned', () => {
    expect(payState({ ...due, state: 'skipped' }, '2026-12-01')).toBe('Skipped')
    expect(payState({ ...due, status: 'paid' }, '2026-12-01')).toBe('Paid')
    expect(payState(due, '2026-12-01')).toBe('Overdue')
    expect(payState(due, '2026-10-05')).toBe('Planned')
  })
})
