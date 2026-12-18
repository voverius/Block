import { describe, expect, it } from 'vitest'
import { blockColors, mix, statusColor } from './colors'

describe('colors', () => {
  it('mixes towards white by a fraction', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('#12a594', '#ffffff', 0)).toBe('#12a594')
    expect(mix('#12a594', '#ffffff', 1)).toBe('#ffffff')
  })
  it('maps a space colour to the ClickUp pastel block fill of its hue family', () => {
    expect(blockColors('#12a594').fill).toBe('#c0f0d4')
    expect(blockColors('#7b68ee').fill).toBe('#d8caff')
    expect(blockColors('#FCB410').fill).toBe('#fdf4b3')
    expect(blockColors('#12a594').text).toBe('#2b343b')
    expect(blockColors('#12a594').hover).not.toBe('#c0f0d4')
  })
  it('accepts short hex and falls back for missing colours', () => {
    expect(blockColors('#fff').fill).toBe(blockColors('#6b7280').fill)
    expect(blockColors(null).fill).toBe(blockColors('#6b7280').fill)
    expect(blockColors('not-a-colour').fill).toBe(blockColors('#6b7280').fill)
  })
  it('uses the ClickUp dark theme stripe colours for closed statuses', () => {
    expect(statusColor('complete')).toBe('#2c8c5e')
    expect(statusColor('cancelled')).toBe('#d21e24')
  })
  it('maps statuses to stripe colours', () => {
    expect(
      new Set([statusColor('todo'), statusColor('in_progress'), statusColor('complete')]).size,
    ).toBe(3)
  })
})
