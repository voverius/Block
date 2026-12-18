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
