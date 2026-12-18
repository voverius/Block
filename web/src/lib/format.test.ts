import { describe, expect, it } from 'vitest'
import { formatClock, formatDuration } from './format'

describe('format', () => {
  it('formats durations compactly', () => {
    expect(formatDuration(0)).toBe('0m')
    expect(formatDuration(43 * 60_000 + 12_000)).toBe('43m')
    expect(formatDuration(3_600_000)).toBe('1h')
    expect(formatDuration(5_700_000)).toBe('1h 35m')
  })
  it('formats a running clock', () => {
    expect(formatClock(0)).toBe('0:00:00')
    expect(formatClock(3_725_000)).toBe('1:02:05')
  })
})

import {
  formatDayHeader, formatTimeOfDay, fromDateInput, slotTimes, toDateInput,
} from './format'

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
