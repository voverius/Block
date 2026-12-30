import { describe, expect, it } from 'vitest'
import { HOLIDAY_DATA, holidayNote, holidayOn, holidaysBetween, unverifiedYear } from './holidays'

const day = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay()

describe('Málaga holidays 2026-2027', () => {
  it('has 14 holidays a year, all sourced from the bundled data', () => {
    expect(holidaysBetween('2026-01-01', '2027-01-01')).toHaveLength(14)
    expect(holidaysBetween('2027-01-01', '2028-01-01')).toHaveLength(14)
    expect(HOLIDAY_DATA.sources.length).toBeGreaterThan(3)
  })
  it('knows the days around the year end', () => {
    expect(holidayOn('2026-12-25', 'malaga')?.label).toBe('Navidad')
    expect(holidayOn('2027-01-01', 'malaga')?.label).toBe('Año Nuevo')
    expect(holidayOn('2027-01-06', 'malaga')?.label).toBe('Reyes')
    expect(holidayOn('2026-12-26', 'malaga')).toBeUndefined()
  })
  it('labels exactly the moved holidays as traslado, with no chip on the Sunday', () => {
    const moved = [...holidaysBetween('2026-01-01', '2028-01-01')].filter((h) => h.moved)
    expect(moved.map((h) => h.date)).toEqual([
      '2026-11-02',
      '2026-12-07',
      '2027-03-01',
      '2027-08-16',
    ])
    expect(holidayOn('2026-11-02', 'malaga')?.label).toBe('Todos los Santos (traslado)')
    for (const h of moved) expect(day(h.date)).toBe(1)
    expect(holidayOn('2026-11-01', 'malaga')).toBeUndefined()
    expect(holidayOn('2026-12-06', 'malaga')).toBeUndefined()
  })
  it('keeps a Saturday holiday on the Saturday', () => {
    for (const d of ['2026-02-28', '2026-08-15', '2027-05-01', '2027-12-25']) {
      expect(day(d)).toBe(6)
      expect(holidayOn(d, 'malaga')).toBeDefined()
    }
  })
  it('carries jurisdiction and source for the popover', () => {
    const h = holidayOn('2026-12-25', 'malaga')!
    expect(h.jurisdiction).toBe('Málaga municipality, Andalucía, Spain')
    expect(h.source).toMatch(/^https:\/\//)
  })
  it('flags years without verified data', () => {
    expect(unverifiedYear('2027-06-01')).toBeNull()
    expect(unverifiedYear('2028-01-03')).toBe(2028)
    expect(holidayNote('2027-12-27', '2028-01-03', 'malaga')).toBe(
      'Holiday dates not yet verified for 2028',
    )
    expect(holidayNote('2026-12-21', '2026-12-28', 'malaga')).toBeNull()
  })
})

describe('without holidays chosen', () => {
  it('marks no day and says nothing about uncovered years', () => {
    expect(holidayOn('2026-12-25', 'none')).toBeUndefined()
    expect(holidayNote('2027-12-27', '2028-01-03', 'none')).toBeNull()
  })
})

describe('holiday sources', () => {
  it('link the decree of the year and of the kind (regional or local)', () => {
    expect(holidayOn('2026-12-25', 'malaga')!.source).toContain('boja/2025/93')
    expect(holidayOn('2027-12-25', 'malaga')!.source).toContain('boja/2026/84')
    expect(holidayOn('2026-08-19', 'malaga')!.source).toContain('boja/2025/197')
    expect(holidayOn('2027-09-08', 'malaga')!.source).toContain('boja/2026/210')
  })
})
