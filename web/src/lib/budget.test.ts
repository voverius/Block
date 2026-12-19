import { describe, expect, it } from 'vitest'
import { toCsv } from './csv'
import { formatMoney, formatMoneyExact } from './format'
import {
  addPeriod,
  budgetCsv,
  labourMonths,
  buildParents,
  ledger,
  madridMonth,
  parseMoney,
  parseRates,
  parseScope,
  autoCost,
  billedHours,
  checkState,
  daysBetween,
  otherCurrencies,
  planRenewal,
  relativeDue,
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
import type { BudgetSetting, Container, Expense, Item, TimeEntry } from './types'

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
  it('falls back to 50 euro from 2020 and sorts stored rates', () => {
    expect(parseRates(undefined)).toEqual([{ valid_from: '2020-01-01', rate: 5000 }])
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
    expect(parseRates(bad)).toEqual([{ valid_from: '2020-01-01', rate: 5000 }])
  })
  it('defaults the scope to the Sabbath space and its descendants', () => {
    const cs = [
      space('s', 'Sabbath'),
      space('f', 'Medium', 's'),
      space('l', 'Coding', 'f'),
      space('w', 'Work'),
    ]
    expect([...scopeContainers(cs, null)].sort()).toEqual(['f', 'l', 's'])
    expect([...scopeContainers(cs, ['w'])]).toEqual(['w'])
    expect(parseScope(undefined)).toBeNull()
    expect(scopeContainers(cs, [])).toEqual(new Set()) // an explicit empty choice counts nothing
  })
})

describe('trackedHours', () => {
  const cs = [space('s', 'Sabbath'), space('l', 'Coding', 's'), space('w', 'Work')]
  const items = [item('a', 'l'), item('b', 'w')]
  it('counts only entries of items inside the scope, by Madrid month', () => {
    const scope = scopeContainers(cs, null)
    const entries = [
      entry('1', 'a', '2025-03-10T10:00:00Z', 2),
      entry('2', 'b', '2025-03-10T10:00:00Z', 5),
      entry('3', null, '2025-03-10T10:00:00Z', 5),
      // 23:30 UTC on 31 March is already April in Madrid (summer time)
      entry('4', 'a', '2025-03-31T23:30:00Z', 1),
    ]
    const got = trackedHours(entries, items, scope, 0)
    expect(got.get('2025-03')?.hours).toBe(2)
    expect(got.get('2025-04')?.hours).toBe(1)
    expect(madridMonth(Date.parse('2025-12-31T23:30:00Z'))).toBe('2026-01')
  })
  it('skips deleted entries and counts a running one up to now', () => {
    const scope = scopeContainers(cs, null)
    const gone = { ...entry('1', 'a', '2025-03-10T10:00:00Z', 2), deleted_at: 5 }
    const running = {
      ...entry('2', 'a', '2025-03-10T10:00:00Z', 0),
      end_at: null,
      duration_ms: null,
    }
    const now = Date.parse('2025-03-10T12:00:00Z')
    expect(trackedHours([gone, running], items, scope, now).get('2025-03')?.hours).toBe(2)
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
  const cs = [space('s', 'Sabbath'), space('l', 'Coding', 's')]
  const items = [item('a', 'l')]
  const scope = scopeContainers(cs, null)
  it('puts each entry on the rate in force on its own day', () => {
    const entries = [
      entry('1', 'a', '2025-03-14T10:00:00Z', 4),
      entry('2', 'a', '2025-03-15T10:00:00Z', 6),
      entry('3', 'a', '2025-03-20T10:00:00Z', 2),
    ]
    const got = trackedHours(entries, items, scope, 0, rates).get('2025-03')!
    expect(got.hours).toBe(12)
    expect(got.rates).toEqual([
      { valid_from: '2020-01-01', rate: 5000, hours: 4 },
      { valid_from: '2025-03-15', rate: 6000, hours: 8 },
    ])
  })
  it('bills the ceiled month total, apportioned by each rate exact share', () => {
    const m: MonthTracked = {
      hours: 12.5,
      rates: [
        { valid_from: '2020-01-01', rate: 5000, hours: 5 },
        { valid_from: '2025-03-15', rate: 6000, hours: 7.5 },
      ],
    }
    // 13 billed hours at the average (5 x 50 + 7.5 x 60) / 12.5 = 56 euro
    expect(autoCost(m)).toEqual({ hours: 13, amount: 13 * 5600 })
    expect(autoCost(tm(30.79))).toEqual({ hours: 31, amount: 31 * 5000 })
    expect(autoCost(tm(0))).toEqual({ hours: 0, amount: 0 })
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
    expect(ms[2]).toMatchObject({ hours: 24.7, amount: 123456, estimated: false })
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
  const rows = [
    exp({ id: 'build', name: 'Beast', date: '2025-01-01', amount: 0 }),
    exp({ id: 'gpu', name: 'GPU', parent_id: 'build', date: '2025-03-01', amount: 90000 }),
    exp({ id: 'ssd', name: 'SSD', parent_id: 'build', date: '2025-02-01', amount: 10000 }),
    exp({ id: 'old', name: 'Old', date: '2024-02-01', amount: 5 }),
    exp({ id: 'sw', name: 'Tool', category: 'Software', date: '2025-05-01', amount: 2000 }),
  ]
  it('groups builds with a subtotal and sorts newest first', () => {
    const g = ledger(rows, 2025, 'All')
    expect(g.map((x) => x.parent?.id ?? x.rows[0]!.id)).toEqual(['sw', 'build'])
    const build = g[1]!
    expect(build.rows.map((r) => r.id)).toEqual(['gpu', 'ssd'])
    expect(build.subtotal).toBe(100000)
  })
  it('filters by category and year, dropping empty groups', () => {
    expect(ledger(rows, 2025, 'Software')).toHaveLength(1)
    expect(ledger(rows, 2024, 'Hardware').map((x) => x.subtotal)).toEqual([5])
    expect(ledger(rows, 2023, 'All')).toEqual([])
  })
})

describe('builds are one level deep and share a category', () => {
  const rows = [
    exp({ id: 'a', name: 'A', date: '2025-01-01', amount: 100 }),
    exp({ id: 'b', name: 'B', parent_id: 'a', date: '2025-02-01', amount: 200 }),
    exp({ id: 'c', name: 'C', parent_id: 'b', date: '2025-03-01', amount: 400 }),
  ]
  it('shows a grandchild as its own row, never hiding it', () => {
    const g = ledger(rows, 2025, 'All')
    const ids = g.flatMap((x) => (x.parent ? [x.parent, ...x.rows] : x.rows)).map((e) => e.id)
    expect(ids.sort()).toEqual(['a', 'b', 'c'])
    expect(g.reduce((s, x) => s + x.subtotal, 0)).toBe(700)
  })
  it('does not lose the rows of a parent cycle', () => {
    const cyc = [
      exp({ id: 'x', parent_id: 'y', amount: 1 }),
      exp({ id: 'y', parent_id: 'x', amount: 2 }),
    ]
    expect(ledger(cyc, 2025, 'All').reduce((s, x) => s + x.subtotal, 0)).toBe(3)
  })
  it('lists a part of another category on its own so filters agree with totals', () => {
    const mixed = [
      exp({ id: 'sw', category: 'Software', amount: 100 }),
      exp({ id: 'hw', category: 'Hardware', parent_id: 'sw', amount: 200 }),
    ]
    const hw = ledger(mixed, 2025, 'Hardware')
    expect(hw.map((x) => x.rows[0]!.id)).toEqual(['hw'])
    expect(ledger(mixed, 2025, 'Software').map((x) => x.subtotal)).toEqual([100])
  })
  it('offers only top-level, childless-when-nested, same-category builds as parents', () => {
    const all = [
      ...rows,
      exp({ id: 'd', category: 'Software' }),
      exp({ id: 'e', parent_id: 'd', category: 'Software' }),
    ]
    const by = (id: string) => all.find((e) => e.id === id)!
    expect(buildParents(all, by('d'), 'Software')).toEqual([])
    expect(buildParents(all, by('c'), 'Hardware').map((e) => e.id)).toEqual(['a'])
    expect(buildParents(all, null, 'Software').map((e) => e.id)).toEqual(['d'])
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
  it('records the next occurrence as paid on its due date, not the payment day', () => {
    expect(planRenewal(last, 'pay')).toEqual({
      type: 'add',
      draft: {
        date: '2026-05-01',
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
    const plan = planRenewal(last, 'schedule')
    expect(plan).toMatchObject({ type: 'add', draft: { date: '2026-05-01', status: 'planned' } })
  })
  it('only marks a planned occurrence paid and ignores one-off rows', () => {
    const planned = { ...last, status: 'planned' as const }
    expect(planRenewal(planned, 'pay')).toEqual({ type: 'mark-paid', id: 'a' })
    expect(planRenewal(planned, 'schedule')).toBeNull()
    expect(planRenewal({ ...last, repeat: 'none' }, 'pay')).toBeNull()
  })
  it('words the due date relative to today', () => {
    expect(daysBetween('2025-12-19', '2026-01-01')).toBe(13)
    expect(relativeDue('2025-12-19', '2025-12-19')).toBe('today')
    expect(relativeDue('2025-12-20', '2025-12-19')).toBe('tomorrow')
    expect(relativeDue('2026-01-01', '2025-12-19')).toBe('in 13 days')
    expect(relativeDue('2025-12-18', '2025-12-19')).toBe('1 day overdue')
    expect(relativeDue('2025-12-10', '2025-12-19')).toBe('9 days overdue')
  })
})

describe('labour scope tree', () => {
  const cs = [
    space('s', 'Sabbath'),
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
    expect(tree.map((n) => n.name).sort()).toEqual(['Sabbath', 'Work'])
    expect(node('s').children.map((c) => c.name)).toEqual(['Medium', 'Admin'])
    expect(node('w').children).toEqual([])
    expect(node('l4')).toBeUndefined()
    expect(node('x')).toBeUndefined()
  })
  it('shows the default as Sabbath and its parts as tri-state', () => {
    const scope = scopeContainers(cs, null)
    expect(checkState(node('s'), scope)).toBe('on')
    expect(checkState(node('w'), scope)).toBe('off')
    expect(scopeSummary(tree, scope)).toBe('Sabbath (all lists)')
    const less = toggleScope(tree, scope, node('l1'))
    expect(checkState(node('s'), less)).toBe('some')
    expect(checkState(node('f'), less)).toBe('some')
    expect(checkState(node('l2'), less)).toBe('on')
    expect(scopeSummary(tree, less)).toBe('Sabbath (2 of 3 lists)')
    expect(scopeRoots(tree, less).sort()).toEqual(['l2', 'l3'])
    expect(checkState(node('s'), toggleScope(tree, less, node('l1')))).toBe('on')
  })
  it('stores the chosen roots so that they give the same scope back', () => {
    const none = toggleScope(tree, scopeContainers(cs, null), node('s'))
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
  it('exports the ledger and the labour months with a header', () => {
    const rows = [exp({ id: 'a', name: 'Disk, big', amount: 12345, date: '2025-03-01' })]
    const labour = labourMonths(2025, {
      expenses: [],
      tracked: new Map([['2025-04', tm(1.2)]]),
      rates: RATES,
    })
    const csv = toCsv(budgetCsv(2025, 'All', ledger(rows, 2025, 'All'), labour))
      .trim()
      .split('\r\n')
    expect(csv[0]).toBe('Date,Name,Category,Amount,Currency,Status,Build,Repeat,Notes')
    expect(csv[1]).toContain('"Disk, big",Hardware,123.45,EUR,paid')
    expect(csv[2]).toContain('2025-04-01')
    expect(csv[2]).toContain(',100.00,')
    expect(csv).toHaveLength(3)
    const hardware = budgetCsv(2025, 'Hardware', ledger(rows, 2025, 'Hardware'), labour)
    expect(hardware).toHaveLength(2)
  })
})
