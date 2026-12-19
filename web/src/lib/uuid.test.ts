import { describe, expect, it } from 'vitest'
import { uuidv7 } from './uuid'

describe('uuidv7', () => {
  it('has the v7 layout', () => {
    expect(uuidv7()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    )
  })
  it('encodes the timestamp in the first 48 bits', () => {
    const id = uuidv7(0x018f_1234_5678)
    expect(id.slice(0, 8) + id.slice(9, 13)).toBe('018f12345678')
  })
  it('sorts by creation time and is unique', () => {
    const a = uuidv7(1_000_000)
    const b = uuidv7(2_000_000)
    expect(a < b).toBe(true)
    expect(new Set(Array.from({ length: 500 }, () => uuidv7(5))).size).toBe(500)
  })
})
