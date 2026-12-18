import { describe, expect, it } from 'vitest'
import { formatEstimate, parseEstimate } from './estimate'

const H = 3_600_000
describe('estimate', () => {
  it('parses with a day of 8 hours', () => {
    expect(parseEstimate('1d 4h')).toBe(12 * H)
    expect(parseEstimate('90m')).toBe(1.5 * H)
    expect(parseEstimate('2h 30m')).toBe(2.5 * H)
  })
  it('clears on empty and rejects junk', () => {
    expect(parseEstimate('')).toBeNull()
    expect(parseEstimate('abc')).toBeUndefined()
  })
  it('formats in days of 8 hours', () => {
    expect(formatEstimate(12 * H)).toBe('1d 4h')
    expect(formatEstimate(1.5 * H)).toBe('1h 30m')
    expect(formatEstimate(16 * H)).toBe('2d')
    expect(formatEstimate(null)).toBe('')
  })
})
