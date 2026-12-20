import { describe, expect, it } from 'vitest'
import { contrastRatio, pillColors, statusPillColors } from './contrast'

describe('contrastRatio', () => {
  it('matches the WCAG values for black and white', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5)
  })

  it('matches published reference pairs', () => {
    // The usual "lightest grey on white" examples: #767676 passes AA, #777777 just fails.
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2)
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
  })
})

describe('pillColors', () => {
  it('uses dark text on light fills', () => {
    expect(pillColors('#87909e')).toEqual({ fill: '#87909e', text: '#111111' })
    expect(pillColors('#4194f6')).toEqual({ fill: '#4194f6', text: '#111111' })
  })

  it('uses white text on dark fills', () => {
    expect(pillColors('#d21e24')).toEqual({ fill: '#d21e24', text: '#ffffff' })
  })

  it('darkens a mid-tone fill until white text reaches 4.5:1', () => {
    // #0f8577: dark text 4.17, white 4.52: white wins as is.
    expect(pillColors('#0f8577').text).toBe('#ffffff')
    // #797979 gives neither 4.5:1 (dark 4.34, white 4.38): the fill darkens until white does.
    const p = pillColors('#797979')
    expect(p.fill).not.toBe('#797979')
    expect(p.text).toBe('#ffffff')
    expect(contrastRatio(p.fill, p.text)).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps every result at 4.5:1 or better', () => {
    for (let i = 0; i < 4096; i += 7) {
      const hex =
        '#' + [i >> 8, (i >> 4) & 15, i & 15].map((n) => n.toString(16).repeat(2)).join('')
      const p = pillColors(hex)
      expect(contrastRatio(p.fill, p.text)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('falls back to a neutral fill for an unreadable colour', () => {
    const p = pillColors('teal')
    expect(contrastRatio(p.fill, p.text)).toBeGreaterThanOrEqual(4.5)
  })
})

describe('statusPillColors', () => {
  it('follows the design-system status table', () => {
    expect(statusPillColors('todo')).toEqual({ fill: '#87909e', text: '#111111' })
    expect(statusPillColors('in_progress')).toEqual({ fill: '#4194f6', text: '#111111' })
    expect(statusPillColors('cancelled')).toEqual({ fill: '#d21e24', text: '#ffffff' })
    expect(statusPillColors('complete')).toEqual({ fill: '#257a51', text: '#ffffff' })
  })

  it('applies the contrast rule to an imported custom colour', () => {
    expect(statusPillColors('todo', '#ffc53d')).toEqual({ fill: '#ffc53d', text: '#111111' })
  })
})
