import { describe, expect, it } from 'vitest'
import * as b from './budget'
import { parseSeries } from './budgetSeries'
import type { BudgetSetting, Expense } from './types'

const set = (value: unknown) => ({ id: 'budget_categories', value, deleted_at: null })
const row = (category: string) => ({ category, deleted_at: null }) as Expense

describe('expense categories', () => {
  it('are one neutral one until some are chosen', () => {
    expect(b.categoriesOf(undefined)).toEqual(['General'])
  })

  it('come from the setting, without blanks, doubles or reserved names', () => {
    const value = [' Rent ', 'rent', '', 'Labour', 'All', 'Total', 'Food', 7]
    expect(b.categoriesOf(set(value) as BudgetSetting)).toEqual(['Rent', 'Food'])
    expect(b.categoriesOf(set([]) as BudgetSetting)).toEqual(['General'])
  })

  it('include every category money is already filed under', () => {
    const rows = [row('Travel'), row('General'), { ...row('Gone'), deleted_at: 1 }]
    expect(b.categoriesOf(undefined, rows)).toEqual(['General', 'Travel'])
    expect(b.categoriesOf(undefined, [], true)).toEqual(['General', 'Hardware'])
  })

  it('are spelled as the money is filed, never twice', () => {
    expect(b.categoriesOf(set(['rent']) as BudgetSetting, [row('Rent')])).toEqual(['Rent'])
    const both = b.categoriesOf(set(['rent']) as BudgetSetting, [row('Rent'), row('rent')])
    expect(both).toEqual(['rent', 'Rent'])
  })

  it('include the category of a subscription without stored payments', () => {
    const value = {
      id: 's',
      name: 'Host',
      category: 'Web',
      amount: 100,
      currency: 'EUR',
      anchor: '2026-01-01',
      years: [],
    }
    const series = parseSeries([{ id: 'sub:s', value, deleted_at: null } as BudgetSetting])
    expect(series).toHaveLength(1)
    expect(b.categoriesOf(undefined, series)).toEqual(['General', 'Web'])
  })

  it('make up the year table, labour apart', () => {
    const rows = b.yearRows([{ year: 2026, totals: { Rent: 5, Labour: 2 } }], ['Rent', 'Food'])
    expect(rows.map((r) => [r.key, r.amounts, r.total])).toEqual([
      ['2026', { Rent: 5, Food: 0, Labour: 2 }, 7],
      ['all', { Rent: 5, Food: 0, Labour: 2 }, 7],
    ])
  })
})
