import { describe, expect, it } from 'vitest'
import { toCsv } from './csv'
import { formatMoney, formatMoneyExact } from './format'
import {
  addPeriod,
  ledgerSortValue,
  lastUsedCategory,
  budgetCsv,
  labourMonths,
  buildOptions,
  ledger,
  dayIn,
  parseMoney,
  parseRates,
  parseScope,
  autoCost,
  billedHours,
  checkState,
  daysBetween,
  otherCurrencies,
  planRenewal,
  seriesToStop,
  cancelPlan,
  cancelText,
  deleteBuildText,
  buildLabel,
  yearRows,
  pastPayments,
  relativeDue,
  shortDay,
  whenLabel,
  scopeRoots,
  scopeSummary,
  scopeTree,
  toggleScope,
  categoryClass,
  type MonthTracked,
  rateAt,
  renewals,
  scopeContainers,
  totalOf,
  trackedHours,
  yearTotals,
  yearsWithData,
  type Rate,
} from './budget'
import type { Build, BudgetSetting, Container, Expense, Item, TimeEntry } from './types'

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }

function exp(p: Partial<Expense> & { id: string }): Expense {
  return {
    date: '2025-03-01',
    amount: 0,
    currency: 'EUR',
    category: 'Hardware',
    name: p.id,
    status: 'paid',
    parent_id: null,
    notes: null,
    repeat: 'none',
    kind: 'expense',
    hours: null,
    ...stamp,
    ...p,
  }
}

const build = (id: string, name: string, date = '2025-01-01', extra: Partial<Build> = {}) =>
  ({ id, name, date, notes: null, ...stamp, ...extra }) as Build

const space = (id: string, name: string, parent: string | null = null): Container => ({
  id,
  parent_id: parent,
  name,
  color: null,
  position: 0,
  archived: 0,
  source_kind: null,
  ...stamp,
})
const item = (id: string, container_id: string): Item =>
  ({ id, container_id, name: id, ...stamp }) as Item
const entry = (id: string, item_id: string | null, start: string, hours: number): TimeEntry => {
  const s = Date.parse(start)
  return {
    id,
    item_id,
    start_at: s,
    end_at: s + hours * 3_600_000,
    duration_ms: hours * 3_600_000,
    description: null,
    billable: 0,
    source: null,
    ...stamp,
  }
}
const RATES: Rate[] = [{ valid_from: '2020-01-01', rate: 5000 }]
const tm = (hours: number, rate = 5000, valid_from = '2020-01-01'): MonthTracked => ({
  hours,
  rates: [{ valid_from, rate, hours }],
})

describe('money', () => {
  it('parses typed amounts', () => {
    expect(parseMoney('1234')).toBe(123400)
    expect(parseMoney('1,234.50')).toBe(123450)
    expect(parseMoney('1.234,50')).toBe(123450)
    expect(parseMoney('12,5')).toBe(1250)
    expect(parseMoney('€ 20')).toBe(2000)
    expect(parseMoney('abc')).toBeNull()
  })
  it('reads the grouping of the app own format, not as decimals', () => {
    expect(parseMoney('€15,190')).toBe(1519000)
    expect(parseMoney('15,190')).toBe(1519000)
    expect(parseMoney('1,234,567')).toBe(123456700)
    expect(parseMoney('15.190')).toBe(1519000)
    expect(parseMoney('0,500')).toBe(50)
    expect(parseMoney('-1,234')).toBe(-123400)
  })
  it('round-trips what formatMoney and formatMoneyExact print', () => {
    for (const cents of [0, 5, 50, 100, 12345, 100000, 1519000, 123456789, 5000, 99999900]) {
      expect(parseMoney(formatMoneyExact(cents))).toBe(cents)
      expect(parseMoney(formatMoney(cents))).toBe(Math.round(cents / 100) * 100)
    }
  })
})

describe('rates and scope', () => {
  it('drops a synced rate with an impossible date instead of throwing', () => {
    const s = {
      id: 'labour_rate',
      value: [
        { valid_from: '2026-99-01', rate: 1 },
        { valid_from: '2026-02-30', rate: 2 },
        { valid_from: '2026-01-01', rate: 6000 },
      ],
      ...stamp,
    } as BudgetSetting
    expect(parseRates(s)).toEqual([{ valid_from: '2026-01-01', rate: 6000 }])
  })
  it('uses the rate in force and the first one before it', () => {
    const rates: Rate[] = [
      { valid_from: '2020-01-01', rate: 5000 },
      { valid_from: '2026-01-01', rate: 6000 },
    ]
    expect(rateAt(rates, '2025-12-01')).toBe(5000)
    expect(rateAt(rates, '2026-01-01')).toBe(6000)
    expect(rateAt(rates, '2010-01-01')).toBe(5000)
  })
  it('costs nothing until a rate is stored, and sorts stored rates', () => {
    expect(parseRates(undefined)).toEqual([{ valid_from: '2020-01-01', rate: 0 }])
    const s = {
      id: 'labour_rate',
      value: [
        { valid_from: '2026-01-01', rate: 6000 },
        { valid_from: 'bad', rate: 1 },
        { valid_from: '2020-01-01', rate: 5000 },
      ],
      ...stamp,
    } as BudgetSetting
    expect(parseRates(s).map((r) => r.rate)).toEqual([5000, 6000])
  })
  it('drops rates that are zero, negative, not numbers or on an impossible day', () => {
    const s = {
      id: 'labour_rate',
      value: [
        { valid_from: '2020-01-01', rate: 0 },
        { valid_from: '2021-01-01', rate: -5 },
        { valid_from: '2022-01-01', rate: '60' },
        { valid_from: '2023-02-30', rate: 6000 },
        { valid_from: '2024-01-01', rate: 5500 },
        null,
      ],
      ...stamp,
    } as BudgetSetting
    expect(parseRates(s)).toEqual([{ valid_from: '2024-01-01', rate: 5500 }])
    const bad = { ...s, value: [{ valid_from: '2020-01-01', rate: 0 }] } as BudgetSetting
    expect(parseRates(bad)).toEqual([{ valid_from: '2020-01-01', rate: 0 }])
  })
  it('counts the chosen containers and what is below them, and nothing until then', () => {
    const cs = [
      space('s', 'Shop'),
      space('f', 'Medium', 's'),
      space('l', 'Coding', 'f'),
      space('w', 'Work'),
    ]
    expect(scopeContainers(cs, null)).toEqual(new Set())
    expect([...scopeContainers(cs, ['s'])].sort()).toEqual(['f', 'l', 's'])
    expect([...scopeContainers(cs, ['w'])]).toEqual(['w'])
    expect(parseScope(undefined)).toBeNull()
    expect(scopeContainers(cs, [])).toEqual(new Set()) // an explicit empty choice counts nothing
  })
})

describe('trackedHours', () => {
  const cs = [space('s', 'Shop'), space('l', 'Coding', 's'), space('w', 'Work')]
  const items = [item('a', 'l'), item('b', 'w')]
  it('counts only entries of items inside the scope, by Madrid month', () => {
    const scope = scopeContainers(cs, ['s'])
    const entries = [
      entry('1', 'a', '2025-03-10T10:00:00Z', 2),
      entry('2', 'b', '2025-03-10T10:00:00Z', 5),
      entry('3', null, '2025-03-10T10:00:00Z', 5),
      // 23:30 UTC on 31 March is already April in Madrid (summer time)
      entry('4', 'a', '2025-03-31T23:30:00Z', 1),
    ]
    const got = trackedHours(entries, items, scope, 0, RATES, 'Europe/Madrid')
    expect(got.get('2025-03')?.hours).toBe(2)
    expect(got.get('2025-04')?.hours).toBe(1)
    expect(dayIn(Date.parse('2025-12-31T23:30:00Z'), 'Europe/Madrid')).toBe('2026-01-01')
  })
  it('skips deleted entries and counts a running one up to now', () => {
    const scope = scopeContainers(cs, ['s'])
    const gone = { ...entry('1', 'a', '2025-03-10T10:00:00Z', 2), deleted_at: 5 }
    const running = {
      ...entry('2', 'a', '2025-03-10T10:00:00Z', 0),
      end_at: null,
      duration_ms: null,
    }
    const now = Date.parse('2025-03-10T12:00:00Z')
    expect(
      trackedHours([gone, running], items, scope, now, RATES, 'UTC').get('2025-03')?.hours,
    ).toBe(2)
  })
})

describe('labourMonths without a rate', () => {
  it('has no hours to tell from an amount', () => {
    for (const kind of ['labour_recorded', 'labour_adjust'] as const) {
      const row = exp({ id: 'r', kind, category: 'Labour', date: '2025-02-01', amount: 5000 })
      const [, m] = labourMonths(2025, {
        expenses: [{ ...row, hours: null }],
        tracked: new Map(),
        rates: parseRates(undefined),
      })
      expect(m).toMatchObject({ hours: 0, amount: 5000 })
    }
  })
})

describe('labourMonths', () => {
  const tracked = new Map([
    ['2025-02', tm(10)],
    ['2025-03', tm(30.79)],
  ])
  const recorded = exp({
    id: 'r',
    kind: 'labour_recorded',
    category: 'Labour',
    date: '2025-02-01',
    amount: 100000,
    hours: 20,
  })
  it('uses the recorded value, even when tracked time says otherwise', () => {
    const m = labourMonths(2025, { expenses: [recorded], tracked, rates: RATES })[1]!
    expect(m).toMatchObject({ source: 'recorded', hours: 20, amount: 100000, tracked: 10 })
    expect(m.estimated).toBe(false)
  })
  it('computes months without a recorded amount from tracked hours times the rate', () => {
    const m = labourMonths(2025, { expenses: [recorded], tracked, rates: RATES })[2]!
    expect(m.source).toBe('auto')
    expect(m.hours).toBe(31)
    expect(m.tracked).toBeCloseTo(30.79)
    expect(m.amount).toBe(31 * 5000)
    const empty = labourMonths(2025, { expenses: [], tracked, rates: RATES })[5]!
    expect(empty).toMatchObject({ source: 'auto', hours: 0, amount: 0 })
  })
  it('lets an adjustment override both, with hours or an amount', () => {
    const adjust = exp({
      id: 'a',
      kind: 'labour_adjust',
      category: 'Labour',
      date: '2025-02-01',
      amount: 25000,
      hours: 5,
      notes: 'trial',
    })
    const m = labourMonths(2025, { expenses: [recorded, adjust], tracked, rates: RATES })[1]!
    expect(m).toMatchObject({ source: 'adjusted', amount: 25000, hours: 5, note: 'trial' })
    const noHours = { ...adjust, hours: null }
    const n = labourMonths(2025, { expenses: [noHours], tracked, rates: RATES })[1]!
    expect(n.hours).toBe(5)
  })
  it('ignores deleted rows and applies the rate valid in that month', () => {
    const rates: Rate[] = [...RATES, { valid_from: '2025-03-01', rate: 6000 }]
    const gone = { ...recorded, deleted_at: 9 }
    const t = new Map([
      ['2025-02', tm(10)],
      ['2025-03', tm(30.79, 6000, '2025-03-01')],
    ])
    const ms = labourMonths(2025, { expenses: [gone], tracked: t, rates })
    expect(ms[1]).toMatchObject({ source: 'auto', rate: 5000, amount: 50000 })
    expect(ms[2]).toMatchObject({ rate: 6000, hours: 31, amount: 31 * 6000 })
  })
})

describe('effective-date costing and billed hours', () => {
  const rates: Rate[] = [
    { valid_from: '2020-01-01', rate: 5000 },
    { valid_from: '2025-03-15', rate: 6000 },
  ]
  const cs = [space('s', 'Shop'), space('l', 'Coding', 's')]
  const items = [item('a', 'l')]
  const scope = scopeContainers(cs, ['s'])
  it('puts each entry on the rate in force on its own day', () => {
    const entries = [
      entry('1', 'a', '2025-03-14T10:00:00Z', 4),
      entry('2', 'a', '2025-03-15T10:00:00Z', 6),
      entry('3', 'a', '2025-03-20T10:00:00Z', 2),
    ]
    const got = trackedHours(entries, items, scope, 0, rates, 'UTC').get('2025-03')!
    expect(got.hours).toBe(12)
    expect(got.rates).toEqual([
      { valid_from: '2020-01-01', rate: 5000, hours: 4 },
      { valid_from: '2025-03-15', rate: 6000, hours: 8 },
    ])
  })
  it('rounds each rate segment up once and costs it at its own rate', () => {
    const m: MonthTracked = {
      hours: 12.5,
      rates: [
        { valid_from: '2020-01-01', rate: 5000, hours: 5.2 },
        { valid_from: '2025-03-15', rate: 6000, hours: 7.3 },
      ],
    }
    // 6h x 50 + 8h x 60 = 300 + 480 euro
    const got = autoCost(m)
    expect(got.hours).toBe(14)
    expect(got.amount).toBe(78000)
    expect(got.segments).toEqual([
      { valid_from: '2020-01-01', rate: 5000, tracked: 5.2, billed: 6, amount: 30000 },
      { valid_from: '2025-03-15', rate: 6000, tracked: 7.3, billed: 8, amount: 48000 },
    ])
    expect(autoCost(tm(30.79))).toMatchObject({ hours: 31, amount: 31 * 5000 })
    expect(autoCost(tm(0))).toEqual({ hours: 0, amount: 0, segments: [] })
  })
  it('gives month cells and the year total that add up exactly', () => {
    const t = new Map([
      [
        '2025-03',
        {
          hours: 12.5,
          rates: [
            { valid_from: '2020-01-01', rate: 5000, hours: 5.2 },
            { valid_from: '2025-03-15', rate: 6000, hours: 7.3 },
          ],
        },
      ],
      ['2025-04', tm(0.2, 6000, '2025-03-15')],
    ])
    const ms = labourMonths(2025, { expenses: [], tracked: t, rates })
    for (const m of ms) {
      expect(m.segments.reduce((s, x) => s + x.billed, 0)).toBe(m.hours)
      expect(m.segments.reduce((s, x) => s + x.amount, 0)).toBe(m.amount)
    }
    expect(ms[2]).toMatchObject({ hours: 14, amount: 78000 })
    expect(ms[3]).toMatchObject({ hours: 1, amount: 6000 })
  })
  it('ceils any started hour but not float noise', () => {
    expect(billedHours(30.79)).toBe(31)
    expect(billedHours(31)).toBe(31)
    expect(billedHours(31.0000000000001)).toBe(31)
    expect(billedHours(0.01)).toBe(1)
    expect(billedHours(0)).toBe(0)
  })
  it('keeps recorded hours and amounts exactly and flags derived hours as estimates', () => {
    const exact = exp({
      id: 'r',
      kind: 'labour_recorded',
      category: 'Labour',
      date: '2025-03-01',
      amount: 123456,
      hours: 24.7,
    })
    const noHours = { ...exact, id: 'n', date: '2025-04-01', hours: null, amount: 100000 }
    const ms = labourMonths(2025, { expenses: [exact, noHours], tracked: new Map(), rates })
    expect(ms[2]).toMatchObject({ hours: 25, amount: 123456, estimated: false })
    expect(ms[2]!.segments).toEqual([
      { valid_from: '2025-03-15', rate: 6000, tracked: 0, billed: 25, amount: 123456 },
    ])
    expect(ms[3]).toMatchObject({ amount: 100000, estimated: true })
  })
  it('sets a month with no tracked time to zero', () => {
    const ms = labourMonths(2025, { expenses: [], tracked: new Map(), rates })
    expect(ms.every((m) => m.hours === 0 && m.amount === 0)).toBe(true)
  })
})

describe('totals and years', () => {
  const expenses = [
    exp({ id: 'a', amount: 1000, category: 'Hardware', date: '2025-01-01' }),
    exp({ id: 'b', amount: 500, category: 'Software', date: '2025-06-01' }),
    exp({ id: 'c', amount: 700, category: 'Hardware', date: '2024-06-01' }),
    exp({ id: 'd', amount: 900, category: 'Hardware', date: '2025-06-01', deleted_at: 3 }),
    exp({ id: 'e', amount: 800, kind: 'labour_recorded', category: 'Labour', date: '2025-02-01' }),
  ]
  it('sums a year by category with labour from the labour months', () => {
    const labour = labourMonths(2025, { expenses, tracked: new Map(), rates: RATES })
    const t = yearTotals(2025, expenses, labour)
    expect(t).toEqual({ Hardware: 1000, Software: 500, Labour: 800 })
    expect(totalOf(t)).toBe(2300)
  })
  it('lists the years with data, the current one included', () => {
    expect(yearsWithData(expenses, new Map([['2021-05', tm(3)]]), 2026)).toEqual([
      2021, 2024, 2025, 2026,
    ])
  })
  it('includes the displayed year even without data', () => {
    expect(yearsWithData([], new Map(), 2026, 2027)).toEqual([2026, 2027])
  })
})

describe('currencies', () => {
  const rows = [
    exp({ id: 'a', amount: 1000, date: '2025-01-01' }),
    exp({ id: 'b', amount: 5000, currency: 'USD', date: '2025-02-01' }),
    exp({ id: 'c', amount: 700, currency: 'USD', date: '2025-03-01', category: 'Software' }),
  ]
  it('keeps euro totals free of other currencies and totals them apart', () => {
    const t = yearTotals(2025, rows, [])
    expect(t).toEqual({ Hardware: 1000 })
    expect(otherCurrencies(2025, rows)).toEqual({ USD: 5700 })
    expect(otherCurrencies(2024, rows)).toEqual({})
  })
})

describe('ledger', () => {
  const builds = [build('beast', 'Beast', '2025-01-01'), build('empty', 'Empty', '2025-06-01')]
  const rows = [
    exp({ id: 'gpu', name: 'GPU', build_id: 'beast', date: '2025-03-01', amount: 90000 }),
    exp({ id: 'ssd', name: 'SSD', build_id: 'beast', date: '2025-02-01', amount: 10000 }),
    exp({ id: 'old', name: 'Old', date: '2024-02-01', amount: 5 }),
    exp({ id: 'sw', name: 'Tool', category: 'Software', date: '2025-05-01', amount: 2000 }),
    exp({ id: 'hw', name: 'Disk', date: '2025-04-01', amount: 300 }),
  ]
  const key = (g: ReturnType<typeof ledger>[number]) => g.build?.id ?? g.rows[0]!.id
  it('groups the parts of a build under it, its total their sum, newest first', () => {
    const g = ledger(rows, builds, 2025, 'All')
    expect(g.map(key)).toEqual(['empty', 'sw', 'hw', 'beast'])
    const beast = g[3]!
    expect(beast.rows.map((r) => r.id)).toEqual(['gpu', 'ssd'])
    expect(beast.subtotal).toBe(100000)
  })
  it('shows a build only in the years of its parts', () => {
    const later = [exp({ id: 'ram', build_id: 'beast', date: '2026-02-01', amount: 7 })]
    expect(ledger(later, builds, 2025, 'All').map((x) => x.build?.id)).toEqual(['empty'])
    const g = ledger(later, builds, 2026, 'All')
    expect(g.map((x) => [x.build?.id, x.build?.date, x.rows.length])).toEqual([
      ['beast', '2025-01-01', 1],
    ])
  })
  it('shows a build without parts in its own year only, Hardware and All', () => {
    expect(ledger(rows, builds, 2025, 'Hardware').map(key)).toContain('empty')
    expect(ledger(rows, builds, 2025, 'Software').map(key)).not.toContain('empty')
    expect(ledger(rows, builds, 2024, 'All').map(key)).not.toContain('empty')
    const g = ledger(rows, builds, 2025, 'All').find((x) => x.build?.id === 'empty')!
    expect([g.rows.length, g.subtotal]).toEqual([0, 0])
  })
  it('counts every part once: group totals equal the year total', () => {
    const g = ledger(rows, builds, 2025, 'Hardware')
    const sum = g.reduce((s, x) => s + x.subtotal, 0)
    expect(sum).toBe(yearTotals(2025, rows, []).Hardware)
  })
  it('filters by category and year, dropping empty groups', () => {
    expect(ledger(rows, builds, 2025, 'Software').map(key)).toEqual(['sw'])
    expect(ledger(rows, builds, 2024, 'Hardware').map((x) => x.subtotal)).toEqual([5])
    expect(ledger(rows, builds, 2023, 'All')).toEqual([])
  })
  it('lists a part of a deleted build or of another category on its own', () => {
    const gone = [build('beast', 'Beast', '2025-01-01', { deleted_at: 4 })]
    expect(ledger(rows, gone, 2025, 'Hardware').map(key)).toContain('gpu')
    const sw = [exp({ id: 'x', category: 'Software', build_id: 'beast', amount: 7 })]
    expect(ledger(sw, builds, 2025, 'Software').map(key)).toEqual(['x'])
  })
})

describe('build options', () => {
  it('lists live builds once each as Name · year, newest first', () => {
    const bs = [
      build('a', 'Beast 1.0', '2020-03-01'),
      build('b', 'Beast 2.0', '2023-01-01'),
      build('c', 'Gone', '2024-01-01', { deleted_at: 1 }),
    ]
    expect(buildOptions(bs)).toEqual([
      { value: 'b', label: 'Beast 2.0 · 2023' },
      { value: 'a', label: 'Beast 1.0 · 2020' },
    ])
  })
})

describe('renewals', () => {
  it('moves a date one period on, clamping the day', () => {
    expect(addPeriod('2025-03-15', 'yearly')).toBe('2026-03-15')
    expect(addPeriod('2024-02-29', 'yearly')).toBe('2025-02-28')
    expect(addPeriod('2025-01-31', 'monthly')).toBe('2025-02-28')
    expect(addPeriod('2025-12-10', 'monthly')).toBe('2026-01-10')
  })
  const sub = (id: string, date: string, status: 'paid' | 'planned' = 'paid') =>
    exp({ id, name: 'Cursor', category: 'Software', date, repeat: 'yearly', amount: 2000, status })
  it('takes the next date after the latest occurrence', () => {
    const r = renewals([sub('a', '2024-05-01'), sub('b', '2025-05-01')], '2025-12-19')
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ due: '2026-05-01', unpaid: false, overdue: false })
    expect(r[0]!.last.id).toBe('b')
  })
  it('offers to mark a planned occurrence paid and flags it overdue', () => {
    const r = renewals([sub('a', '2025-05-01'), sub('b', '2025-11-01', 'planned')], '2025-11-20')
    expect(r[0]).toMatchObject({ due: '2025-11-01', unpaid: true, overdue: true })
  })
  it('drops subscriptions that stopped renewing and non-repeating rows', () => {
    const stopped = sub('a', '2022-05-01')
    const once = exp({ id: 'x', name: 'Once', category: 'Software', date: '2025-12-01' })
    expect(renewals([stopped, once], '2025-12-19')).toEqual([])
  })
  it('drops a subscription whose latest occurrence no longer repeats', () => {
    const stopped = { ...sub('b', '2025-05-01'), repeat: 'none' as const }
    expect(renewals([sub('a', '2024-05-01'), stopped], '2025-12-19')).toEqual([])
  })
})

describe('renewal actions', () => {
  const last = exp({
    id: 'a',
    name: 'Cursor',
    category: 'Software',
    date: '2025-05-01',
    repeat: 'yearly',
    amount: 2000,
  })
  it('books a payment on the day it is made and notes the due date it pays', () => {
    expect(planRenewal(last, 'pay', '2026-04-20', '2026-05-01')).toEqual({
      type: 'add',
      draft: {
        date: '2026-04-20',
        due: '2026-05-01',
        amount: 2000,
        currency: 'EUR',
        category: 'Software',
        name: 'Cursor',
        status: 'paid',
        repeat: 'yearly',
      },
    })
  })
  it('schedules the next occurrence as planned on its due date', () => {
    const plan = planRenewal(last, 'schedule', '2026-04-20', '2026-05-01')
    expect(plan).toMatchObject({ type: 'add', draft: { date: '2026-05-01', status: 'planned' } })
  })
  it('only marks a planned occurrence paid and ignores one-off rows', () => {
    const planned = { ...last, status: 'planned' as const }
    expect(planRenewal(planned, 'pay', '2025-04-28', '2025-05-01')).toEqual({
      type: 'mark-paid',
      id: 'a',
      date: '2025-04-28',
      due: '2025-05-01',
    })
    expect(planRenewal(planned, 'schedule', '2025-04-28', '2025-05-01')).toBeNull()
    expect(planRenewal({ ...last, repeat: 'none' }, 'pay', '2025-04-28', '2025-05-01')).toBeNull()
  })
  it('keeps the renewal day: an early or late payment moves the due date one cycle', () => {
    const plan = planRenewal(last, 'pay', '2026-04-20', '2026-05-01')
    const paid = exp({ ...last, id: 'b', ...(plan as { draft: Partial<Expense> }).draft })
    expect(renewals([last, paid], '2026-04-20')[0]).toMatchObject({ due: '2027-05-01' })
    const gpt = (id: string, date: string, due: string | null = null) =>
      exp({ id, name: 'ChatGPT', category: 'Software', date, due, repeat: 'yearly', amount: 1 })
    const early = [
      gpt('a', '2025-03-01'),
      gpt('b', '2026-01-01'),
      gpt('c', '2026-12-20', '2027-01-01'),
    ]
    expect(renewals(early, '2026-12-20')[0]).toMatchObject({ due: '2028-01-01' })
    const late = [gpt('b', '2026-01-01'), gpt('c', '2027-01-15', '2027-01-01')]
    expect(renewals(late, '2027-01-15')[0]).toMatchObject({ due: '2028-01-01' })
    expect(renewals(early.slice(0, 2), '2026-12-20')[0]).toMatchObject({ due: '2027-01-01' })
  })
  it('words the due date relative to today', () => {
    expect(daysBetween('2025-12-19', '2026-01-01')).toBe(13)
    expect(relativeDue('2025-12-19', '2025-12-19')).toBe('today')
    expect(relativeDue('2025-12-20', '2025-12-19')).toBe('tomorrow')
    expect(relativeDue('2026-01-01', '2025-12-19')).toBe('in 13 days')
    expect(relativeDue('2025-12-18', '2025-12-19')).toBe('yesterday')
    expect(relativeDue('2025-12-10', '2025-12-19')).toBe('9 days ago')
  })
})

describe('upcoming payment columns', () => {
  it('words When: overdue payments count the days late', () => {
    const today = '2025-12-19'
    expect(whenLabel('2025-12-19', today)).toEqual({ text: 'today', overdue: false })
    expect(whenLabel('2025-12-20', today)).toEqual({ text: 'tomorrow', overdue: false })
    expect(whenLabel('2026-01-01', today)).toEqual({ text: 'in 13 days', overdue: false })
    expect(whenLabel('2025-12-18', today)).toEqual({ text: '1 day overdue', overdue: true })
    expect(whenLabel('2025-12-10', today)).toEqual({ text: '9 days overdue', overdue: true })
  })
  it('shows the phone date as day and month', () => {
    expect(shortDay('2026-01-01')).toBe('1 Jan')
    expect(shortDay('2025-12-19')).toBe('19 Dec')
  })
})

describe('labour scope tree', () => {
  const cs = [
    space('s', 'Shop'),
    space('f', 'Medium', 's'),
    space('l1', 'Coding', 'f'),
    space('l2', 'Docs', 'f'),
    space('l3', 'Admin', 's'),
    space('w', 'Work'),
    { ...space('x', 'Old', 's'), archived: 1 as const },
    { ...space('h', 'hidden', 'w'), hidden: 1 as const },
    space('l4', 'Gym', 'h'),
  ]
  const tree = scopeTree(cs)
  const node = (id: string) => {
    const all = (ns: typeof tree): typeof tree => ns.flatMap((n) => [n, ...all(n.children)])
    return all(tree).find((n) => n.id === id)!
  }
  it('builds spaces, folders and lists without archived or hidden containers', () => {
    expect(tree.map((n) => n.name).sort()).toEqual(['Shop', 'Work'])
    expect(node('s').children.map((c) => c.name)).toEqual(['Medium', 'Admin'])
    expect(node('w').children).toEqual([])
    expect(node('l4')).toBeUndefined()
    expect(node('x')).toBeUndefined()
  })
  it('shows a whole space and its parts as tri-state', () => {
    const scope = scopeContainers(cs, ['s'])
    expect(checkState(node('s'), scope)).toBe('on')
    expect(checkState(node('w'), scope)).toBe('off')
    expect(scopeSummary(tree, scope)).toBe('Shop (all lists)')
    const less = toggleScope(tree, scope, node('l1'))
    expect(checkState(node('s'), less)).toBe('some')
    expect(checkState(node('f'), less)).toBe('some')
    expect(checkState(node('l2'), less)).toBe('on')
    expect(scopeSummary(tree, less)).toBe('Shop (2 of 3 lists)')
    expect(scopeRoots(tree, less).sort()).toEqual(['l2', 'l3'])
    expect(checkState(node('s'), toggleScope(tree, less, node('l1')))).toBe('on')
  })
  it('stores the chosen roots so that they give the same scope back', () => {
    const none = toggleScope(tree, scopeContainers(cs, ['s']), node('s'))
    expect(scopeRoots(tree, none)).toEqual([])
    expect(scopeSummary(tree, none)).toBe('No lists selected')
    const work = toggleScope(tree, none, node('w'))
    expect(scopeRoots(tree, work)).toEqual(['w'])
    expect([...scopeContainers(cs, scopeRoots(tree, work))].sort()).toEqual(['h', 'l4', 'w'])
  })
})

describe('category colours', () => {
  it('maps the three categories and the rest to a neutral class', () => {
    expect(categoryClass('Labour')).toBe('c-labour')
    expect(categoryClass('Software')).toBe('c-software')
    expect(categoryClass('Hardware')).toBe('c-hardware')
    expect(categoryClass('Food & Co')).toBe('c-other')
  })
})

describe('budgetCsv', () => {
  it('exports the ledger and the labour months in whole euros', () => {
    const bs = [build('b', 'Beast')]
    const rows = [
      exp({ id: 'a', name: 'Disk, big', amount: 1234500, date: '2025-03-01' }),
      exp({ id: 'p', name: 'GPU', amount: 90000, date: '2025-02-01', build_id: 'b' }),
    ]
    const labour = labourMonths(2025, {
      expenses: [],
      tracked: new Map([['2025-04', tm(1.2)]]),
      rates: RATES,
    })
    const csv = toCsv(budgetCsv('All', ledger(rows, bs, 2025, 'All'), labour))
      .trim()
      .split('\r\n')
    expect(csv[0]).toBe('Date,Name,Category,Amount,Currency,Status,Build,Repeat,Notes')
    expect(csv[1]).toBe('2025-03-01,"Disk, big",Hardware,"€12,345",EUR,paid,,none,')
    expect(csv[2]).toBe('2025-02-01,GPU,Hardware,€900,EUR,paid,Beast,none,')
    expect(csv[3]).toBe('2025-04-01,Labour April (2h),Labour,€100,EUR,planned,,none,')
    expect(csv).toHaveLength(4)
    const hardware = budgetCsv('Hardware', ledger(rows, bs, 2025, 'Hardware'), labour)
    expect(hardware).toHaveLength(3)
  })
})

describe('seriesToStop', () => {
  it('lists the live repeating occurrences of the same name and category', () => {
    const a = exp({ id: 'a', name: 'Cursor', date: '2025-05-01', repeat: 'yearly' })
    const b = exp({ id: 'b', name: 'cursor', date: '2026-05-01', repeat: 'yearly' })
    const paid = exp({ id: 'c', name: 'Cursor', date: '2024-05-01', repeat: 'none' })
    const gone = exp({ id: 'd', name: 'Cursor', date: '2023-05-01', repeat: 'yearly' })
    gone.deleted_at = 1
    const other = exp({ id: 'e', name: 'Linear', date: '2026-05-01', repeat: 'monthly' })
    expect(seriesToStop([a, b, paid, gone, other], a).map((x) => x.id)).toEqual(['a', 'b'])
    expect(renewals([a, b, other], '2026-05-02').map((r) => r.name)).toContain('cursor')
    const stopped = [a, b].map((x) => ({ ...x, repeat: 'none' as const }))
    expect(renewals(stopped, '2026-05-02')).toEqual([])
  })
})

describe('lastUsedCategory', () => {
  it('is the category of the newest live expense, or undefined', () => {
    expect(lastUsedCategory([])).toBeUndefined()
    const rows = [
      exp({ id: 'a', category: 'Hardware', created_at: 5 }),
      exp({ id: 'b', category: 'Software', created_at: 9 }),
      exp({ id: 'c', category: 'Hardware', created_at: 20, deleted_at: 21 }),
      exp({ id: 'd', category: 'Labour', created_at: 30, kind: 'labour_recorded' }),
    ]
    expect(lastUsedCategory(rows)).toBe('Software')
  })
})

describe('buildLabel', () => {
  it('reads Build · N parts with a singular for one', () => {
    expect(buildLabel(6)).toBe('Build · 6 parts')
    expect(buildLabel(1)).toBe('Build · 1 part')
    expect(buildLabel(0)).toBe('Build · 0 parts')
  })
})

describe('cancelPlan', () => {
  const cur = exp({
    id: 'c26',
    name: 'Cursor',
    category: 'Software',
    date: '2026-01-01',
    repeat: 'yearly',
  })
  const old = { ...cur, id: 'c25', date: '2025-01-01' }
  it('stops every repeating payment, keeps past ones and names the next due date', () => {
    const plan = cancelPlan([old, cur], cur, '2026-12-27')
    expect(plan.name).toBe('Cursor')
    expect(plan.nextDue).toBe('2027-01-01')
    expect(plan.stop.map((x) => x.id).sort()).toEqual(['c25', 'c26'])
    expect(plan.drop).toEqual([])
  })
  it('drops planned payments dated after today, not paid or earlier ones', () => {
    const future = exp({
      id: 'f',
      name: 'Cursor',
      category: 'Software',
      date: '2027-01-01',
      status: 'planned',
      repeat: 'yearly',
    })
    const late = { ...future, id: 'l', date: '2026-06-01' }
    const plan = cancelPlan([old, cur, future, late], cur, '2026-12-27')
    expect(plan.drop.map((x) => x.id)).toEqual(['f'])
    expect(plan.nextDue).toBe('2027-01-01')
  })
  it('has no next due date when nothing is left to renew', () => {
    const none = { ...cur, repeat: 'none' as const }
    expect(cancelPlan([none], none, '2026-12-27')).toMatchObject({ nextDue: null, stop: [] })
  })
})

describe('yearRows', () => {
  const cat = (hw: number, sw: number, lab: number) => ({
    Hardware: hw,
    Software: sw,
    Labour: lab,
  })
  it('adds an All years total that sums every year and column', () => {
    const rows = yearRows(
      [
        { year: 2026, totals: cat(1, 2, 3) },
        { year: 2025, totals: cat(10, 20, 30) },
      ],
      ['Software', 'Hardware'],
    )
    expect(rows.at(-1)).toEqual({
      key: 'all',
      year: null,
      label: 'All years',
      amounts: cat(11, 22, 33),
      total: 66,
    })
    expect(rows.map((r) => r.label)).toEqual(['2026', '2025', 'All years'])
    expect(rows[0]!.total).toBe(6)
  })
})

describe('pastPayments', () => {
  it('lists every live payment of that name and category, newest first', () => {
    const a = exp({ id: 'a', name: 'Cursor', date: '2025-01-01' })
    const b = exp({ id: 'b', name: 'cursor', date: '2026-01-01' })
    const gone = exp({ id: 'g', name: 'Cursor', date: '2024-01-01', deleted_at: 3 })
    const other = exp({ id: 'o', name: 'Linear' })
    const diff = exp({ id: 'd', name: 'Cursor', category: 'Software' })
    expect(pastPayments([a, b, gone, other, diff], a).map((x) => x.id)).toEqual(['b', 'a'])
  })
})

describe('cancelText', () => {
  it('names the one payment that is removed', () => {
    expect(cancelText('Cursor', ['2027-01-01'])).toBe(
      'Cursor will not renew. The 1 Jan 2027 payment is removed. Past payments stay.',
    )
  })
  it('counts several, and says nothing is removed when none is left', () => {
    expect(cancelText('Linear', ['2027-01-01', '2027-02-01', '2027-03-01'])).toBe(
      'Linear will not renew. 3 future payments are removed. Past payments stay.',
    )
    expect(cancelText('Old', [])).toBe('Old will not renew. Past payments stay.')
  })
})

describe('deleteBuildText', () => {
  it('says the parts stay as separate expenses', () => {
    expect(deleteBuildText(6)).toBe(
      'Only the build is deleted. Its 6 parts stay in Hardware as separate expenses.',
    )
    expect(deleteBuildText(1)).toContain('Its 1 part stays')
    expect(deleteBuildText(0)).toBe('The build has no parts, so nothing else changes.')
  })
})

describe('ledgerSortValue', () => {
  const a = exp({ id: 'a', name: 'Rent', amount: 500, date: '2025-02-01', status: 'paid' })
  const b = exp({ id: 'b', name: 'Rent', amount: 500, date: '2025-03-01', status: 'planned' })
  const group = { build: null, rows: [a, b], subtotal: 1000 }
  it('gives name, latest date, status and amount of a group', () => {
    expect(ledgerSortValue(group, 'name')).toBe('Rent')
    expect(ledgerSortValue(group, 'date')).toBe('2025-03-01')
    expect(ledgerSortValue(group, 'status')).toBe('Planned')
    expect(ledgerSortValue(group, 'amount')).toBe(1000)
  })
  it('has no status for a build and nothing for an unknown column', () => {
    const build = { id: 'b1', name: 'PC', date: '2025-01-05', notes: null } as never
    expect(ledgerSortValue({ build, rows: [a], subtotal: 500 }, 'status')).toBeNull()
    expect(ledgerSortValue(group, 'x')).toBeNull()
  })
})
