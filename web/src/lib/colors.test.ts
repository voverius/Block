import { describe, expect, it } from 'vitest'
import { blockColors, mix, statusColor } from './colors'

describe('colors', () => {
  it('mixes towards white by a fraction', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('#12a594', '#ffffff', 0)).toBe('#12a594')
    expect(mix('#12a594', '#ffffff', 1)).toBe('#ffffff')
  })
  it('derives a pastel fill, darker hover and dark text from a space colour', () => {
    const c = blockColors('#12a594')
    expect(c.fill).toBe('#c4e9e4') // 18+(255-18)*.75, 165+90*.75, 148+107*.75
    expect(c.hover).toBe('#a0dbd4')
    expect(c.text).toBe('#2b343b')
  })
  it('accepts short hex and falls back for missing colours', () => {
    expect(blockColors('#fff').fill).toBe('#ffffff')
    expect(blockColors(null).fill).toBe(blockColors('#6b7280').fill)
    expect(blockColors('not-a-colour').fill).toBe(blockColors('#6b7280').fill)
  })
  it('maps statuses to stripe colours', () => {
    expect(new Set([statusColor('todo'), statusColor('in_progress'), statusColor('complete')]).size)
      .toBe(3)
  })
})
