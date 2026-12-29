import { describe, expect, it } from 'vitest'
import { nextSort, sortRows } from './table'

interface Row {
  name: string
  year: number | null
  total?: boolean
}
const rows: Row[] = [
  { name: 'b', year: 2024 },
  { name: 'All years', year: 9999, total: true },
  { name: 'a', year: 2026 },
  { name: 'c', year: null },
  { name: 'd', year: 2025 },
]
const value = (r: Row, key: string) => (key === 'name' ? r.name : r.year)
const isTotal = (r: Row) => !!r.total

describe('nextSort', () => {
  it('sorts numbers and dates descending, text ascending on the first click', () => {
    expect(nextSort(null, 'year', 'number')).toEqual({ key: 'year', dir: 'desc' })
    expect(nextSort(null, 'when', 'date')).toEqual({ key: 'when', dir: 'desc' })
    expect(nextSort(null, 'name', 'text')).toEqual({ key: 'name', dir: 'asc' })
  })

  it('reverses on a second click of the same column, restarts on another', () => {
    const s = nextSort(null, 'year', 'number')
    expect(nextSort(s, 'year', 'number')).toEqual({ key: 'year', dir: 'asc' })
    expect(nextSort({ key: 'year', dir: 'asc' }, 'year', 'number').dir).toBe('desc')
    expect(nextSort(s, 'name', 'text')).toEqual({ key: 'name', dir: 'asc' })
  })
})

describe('sortRows', () => {
  it('keeps the given order without a sort, the total still last', () => {
    expect(sortRows(rows, null, value, isTotal).map((r) => r.name)).toEqual([
      'b',
      'a',
      'c',
      'd',
      'All years',
    ])
  })

  it('sorts numbers both ways with empty values last and the total row last', () => {
    const desc = sortRows(rows, { key: 'year', dir: 'desc' }, value, isTotal)
    expect(desc.map((r) => r.name)).toEqual(['a', 'd', 'b', 'c', 'All years'])
    const asc = sortRows(rows, { key: 'year', dir: 'asc' }, value, isTotal)
    expect(asc.map((r) => r.name)).toEqual(['b', 'd', 'a', 'c', 'All years'])
  })

  it('sorts text without case and does not change the input', () => {
    const mixed = [
      { name: 'beta', year: 1 },
      { name: 'Alpha', year: 2 },
    ]
    expect(sortRows(mixed, { key: 'name', dir: 'asc' }, value).map((r) => r.name)).toEqual([
      'Alpha',
      'beta',
    ])
    expect(mixed[0]!.name).toBe('beta')
  })
})
