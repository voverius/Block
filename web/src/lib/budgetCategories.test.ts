import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BudgetSetting, Expense } from './types'

async function budgetFor(person?: unknown) {
  const map = new Map<string, string>()
  if (person) map.set('block.person', JSON.stringify(person))
  vi.stubGlobal('localStorage', { getItem: (k: string) => map.get(k) ?? null, setItem: () => {} })
  vi.resetModules()
  return import('./budget')
}
afterEach(() => vi.unstubAllGlobals())

const sam = { id: 'sam', name: 'Sam', owner: false }
const set = (value: unknown) => ({ id: 'budget_categories', value, deleted_at: null })
const row = (category: string) => ({ category, deleted_at: null }) as Expense

describe('expense categories', () => {
  it('are today’s two for the owner and a neutral one for others', async () => {
    expect((await budgetFor()).categoriesOf(undefined)).toEqual(['Software', 'Hardware'])
    expect((await budgetFor(sam)).categoriesOf(undefined)).toEqual(['General'])
  })

  it('come from the setting, without blanks, doubles or reserved names', async () => {
    const b = await budgetFor(sam)
    const value = [' Rent ', 'rent', '', 'Labour', 'All', 'Total', 'Food', 7]
    expect(b.categoriesOf(set(value) as BudgetSetting)).toEqual(['Rent', 'Food'])
    expect(b.categoriesOf(set([]) as BudgetSetting)).toEqual(['General'])
  })

  it('include every category money is already filed under', async () => {
    const b = await budgetFor(sam)
    const rows = [row('Travel'), row('General'), { ...row('Gone'), deleted_at: 1 }]
    expect(b.categoriesOf(undefined, rows)).toEqual(['General', 'Travel'])
    expect(b.categoriesOf(undefined, [], true)).toEqual(['General', 'Hardware'])
  })

  it('are spelled as the money is filed, never twice', async () => {
    const b = await budgetFor(sam)
    expect(b.categoriesOf(set(['rent']) as BudgetSetting, [row('Rent')])).toEqual(['Rent'])
    const both = b.categoriesOf(set(['rent']) as BudgetSetting, [row('Rent'), row('rent')])
    expect(both).toEqual(['rent', 'Rent'])
  })

  it('include the category of a subscription without stored payments', async () => {
    const b = await budgetFor(sam)
    const { parseSeries } = await import('./budgetSeries')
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

  it('make up the year table, labour apart', async () => {
    const b = await budgetFor(sam)
    const rows = b.yearRows([{ year: 2026, totals: { Rent: 5, Labour: 2 } }], ['Rent', 'Food'])
    expect(rows.map((r) => [r.key, r.amounts, r.total])).toEqual([
      ['2026', { Rent: 5, Food: 0, Labour: 2 }, 7],
      ['all', { Rent: 5, Food: 0, Labour: 2 }, 7],
    ])
  })
})
