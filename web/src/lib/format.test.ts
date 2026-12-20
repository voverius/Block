import { describe, expect, it } from 'vitest'
import { formatClock, formatDuration, isoDate, parseDayText } from './format'

describe('format', () => {
  it('formats durations compactly', () => {
    expect(formatDuration(0)).toBe('0m')
    expect(formatDuration(43 * 60_000 + 12_000)).toBe('43m')
    expect(formatDuration(43 * 60_000 + 40_000, true)).toBe('44m')
    expect(formatDuration(259 * 3_600_000 + 21 * 60_000 + 55_000, true)).toBe('259h 22m')
    expect(formatDuration(3_600_000)).toBe('1h')
    expect(formatDuration(5_700_000)).toBe('1h 35m')
  })
  it('formats a running clock', () => {
    expect(formatClock(0)).toBe('0:00:00')
    expect(formatClock(3_725_000)).toBe('1:02:05')
  })
})

import { formatDayHeader, formatTimeOfDay, fromDateInput, slotTimes, toDateInput } from './format'

describe('day and time formats', () => {
  const t = new Date(2026, 11, 9, 16, 58).getTime()
  it('formats the history day header and clock time', () => {
    expect(formatDayHeader(t)).toBe('Wed, Dec 9')
    expect(formatTimeOfDay(t)).toBe('16:58')
  })
  it('round-trips a date input', () => {
    expect(toDateInput(t)).toBe('2026-12-09')
    expect(fromDateInput('2026-12-09')).toBe(new Date(2026, 11, 9).getTime())
    expect(fromDateInput('')).toBeNull()
  })
  it('offers 15-minute slots for a whole day', () => {
    const s = slotTimes()
    expect(s).toHaveLength(96)
    expect(s.slice(0, 3)).toEqual(['00:00', '00:15', '00:30'])
    expect(s.at(-1)).toBe('23:45')
  })
})

describe('parseDayText', () => {
  const ref = new Date(2026, 11, 18).getTime()
  it('reads ISO dates and the ClickUp day format, in the reference year', () => {
    expect(parseDayText('2026-12-09', ref)).toBe('2026-12-09')
    expect(parseDayText('Wed, Dec 9', ref)).toBe('2026-12-09')
    expect(parseDayText('dec 9', ref)).toBe('2026-12-09')
    expect(parseDayText('Jan 3 2027', ref)).toBe('2027-01-03')
  })
  it('rejects text that is not a date', () => {
    expect(parseDayText('tomorrowish', ref)).toBeNull()
    expect(parseDayText('Feb 31', ref)).toBeNull()
  })
})

describe('isoDate', () => {
  it('formats local days as YYYY-MM-DD, also in other years', () => {
    expect(isoDate(new Date(2025, 11, 4, 23, 59).getTime())).toBe('2025-12-04')
    expect(isoDate(new Date(2026, 0, 5).getTime())).toBe('2026-01-05')
  })
})

import { formatHoursExact, formatLabourHours, formatMoney, formatMoneyExact } from './format'

describe('money and labour hours', () => {
  it('formats whole euros with en grouping and no cents', () => {
    expect(formatMoney(1519000)).toBe('€15,190')
    expect(formatMoney(123450)).toBe('€1,235')
    expect(formatMoney(0)).toBe('€0')
    expect(formatMoney(-500)).toBe('−€5')
    expect(formatMoney(-12000)).toBe('−€120')
    expect(formatMoney(-20)).toBe('€0')
    expect(formatMoney(10000, 'USD')).toBe('USD 100')
  })
  it('keeps the cents in the exact style only when there are any', () => {
    expect(formatMoneyExact(123450)).toBe('€1,234.50')
    expect(formatMoneyExact(627200)).toBe('€6,272')
  })
  it('formats whole labour hours and exact durations', () => {
    expect(formatLabourHours(31)).toBe('31h')
    expect(formatLabourHours(1746)).toBe('1,746h')
    expect(formatLabourHours(30.5)).toBe('31h')
    expect(formatLabourHours(30.000000001)).toBe('30h')
    expect(formatLabourHours(0)).toBe('0h')
    expect(formatHoursExact(30.79)).toBe('30h 47m')
    expect(formatHoursExact(40.5)).toBe('40h 30m')
  })
})
