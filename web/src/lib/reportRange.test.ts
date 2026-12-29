import { describe, expect, it } from 'vitest'
import { dayKey, parseDay, rangeText, specLabel, specRange, type DateSpec } from './reportRange'

// Node re-reads TZ when it is assigned, so the tests run in Madrid wherever they start.
;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

// Thursday 2026-12-17 15:30 Madrid.
const NOW = new Date(2026, 11, 17, 15, 30).getTime()
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime()
const TZ = { tz: 'Europe/Madrid', weekStart: 1 as const }
const R = (spec: DateSpec) => rangeText(specRange(spec, NOW, TZ), 'Europe/Madrid')
const preset = (p: Extract<DateSpec, { kind: 'preset' }>['preset']): DateSpec => ({
  kind: 'preset',
  preset: p,
})

const R2 = (spec: DateSpec, now: number) => rangeText(specRange(spec, now, TZ), 'Europe/Madrid')

describe('date presets', () => {
  it('starts weeks on Monday', () => {
    expect(R(preset('week'))).toBe('2026-12-14 - 2026-12-20')
    expect(R(preset('lastWeek'))).toBe('2026-12-07 - 2026-12-13')
    const sunday = new Date(2026, 11, 20, 9).getTime()
    expect(R2(preset('week'), sunday)).toBe('2026-12-14 - 2026-12-20')
    const monday = new Date(2026, 11, 14, 0, 5).getTime()
    expect(R2(preset('lastWeek'), monday)).toBe('2026-12-07 - 2026-12-13')
  })
  it('covers months, years, today and yesterday', () => {
    expect(R(preset('month'))).toBe('2026-12-01 - 2026-12-31')
    expect(R(preset('lastMonth'))).toBe('2026-11-01 - 2026-11-30')
    expect(R(preset('year'))).toBe('2026-01-01 - 2026-12-31')
    expect(R(preset('lastYear'))).toBe('2025-01-01 - 2025-12-31')
    expect(R(preset('today'))).toBe('2026-12-17 - 2026-12-17')
    expect(R(preset('yesterday'))).toBe('2026-12-16 - 2026-12-16')
  })
  it('crosses the year boundary for last month', () => {
    const jan = new Date(2027, 0, 5).getTime()
    expect(R2(preset('lastMonth'), jan)).toBe('2026-12-01 - 2026-12-31')
  })
  it('keeps daylight saving days at their real length', () => {
    const r = specRange({ kind: 'range', from: '2026-03-29', to: '2026-03-29' }, NOW, TZ)
    expect(r.to - r.from).toBe(23 * 3_600_000)
    expect(R2(preset('week'), new Date(2026, 2, 26).getTime())).toBe('2026-03-23 - 2026-03-29')
  })
})

describe('rolling periods', () => {
  it('goes N units back from today and includes today', () => {
    const d = specRange({ kind: 'rolling', n: 30, unit: 'day' }, NOW, TZ)
    expect([d.from, d.to]).toEqual([day(2026, 11, 17), day(2026, 12, 18)])
    expect(R({ kind: 'rolling', n: 2, unit: 'week' })).toBe('2026-12-03 - 2026-12-17')
    expect(R({ kind: 'rolling', n: 3, unit: 'month' })).toBe('2026-09-17 - 2026-12-17')
    expect(R({ kind: 'rolling', n: 0, unit: 'day' })).toBe('2026-12-17 - 2026-12-17')
  })
  it('labels the chip', () => {
    expect(specLabel({ kind: 'rolling', n: 30, unit: 'day' })).toBe('Last 30 days')
    expect(specLabel({ kind: 'rolling', n: 1, unit: 'week' })).toBe('Last 1 week')
    expect(specLabel({ kind: 'rolling', n: 6, unit: 'month' })).toBe('Last 6 months')
    expect(specLabel(preset('lastWeek'))).toBe('Last week')
  })
})

describe('explicit ranges', () => {
  it('includes the last day and ignores bad input', () => {
    expect(R({ kind: 'range', from: '2025-01-01', to: '2025-12-31' })).toBe(
      '2025-01-01 - 2025-12-31',
    )
    expect(R({ kind: 'range', from: '2025-05-10', to: '2025-05-01' })).toBe(
      '2025-05-10 - 2025-05-10',
    )
    expect(parseDay('2025-02-30')).toBeNull()
    expect(parseDay('x')).toBeNull()
    expect(dayKey(day(2025, 2, 3), 'Europe/Madrid')).toBe('2025-02-03')
  })
})

describe('Settings time zone and week start', () => {
  it('starts weeks on Sunday when Settings says so', () => {
    const sun = { tz: 'Europe/Madrid', weekStart: 0 as const }
    expect(rangeText(specRange(preset('week'), NOW, sun), 'Europe/Madrid')).toBe(
      '2026-12-13 - 2026-12-19',
    )
  })
  it('puts day boundaries in the Settings zone, not the browser one', () => {
    const ny = { tz: 'America/New_York', weekStart: 1 as const }
    // 00:30 on 1 January in Madrid is still 31 December in New York.
    const t = Date.UTC(2026, 0, 1, 0, 30) - 3_600_000
    const r = specRange(preset('month'), t, ny)
    expect(rangeText(r, 'America/New_York')).toBe('2025-12-01 - 2025-12-31')
    expect(r.from).toBe(Date.UTC(2025, 11, 1, 5))
  })
})
