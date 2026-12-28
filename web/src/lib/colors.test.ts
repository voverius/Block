import { describe, expect, it } from 'vitest'
import { blockColors, blockHue, blockState, mix, statusColor } from './colors'

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const l = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * l[0]! + 0.7152 * l[1]! + 0.0722 * l[2]!
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

describe('colors', () => {
  it('mixes towards white by a fraction', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(mix('#12a594', '#ffffff', 0)).toBe('#12a594')
    expect(mix('#12a594', '#ffffff', 1)).toBe('#ffffff')
  })
  it('maps a space colour to the ClickUp pastel block fill of its hue family', () => {
    expect(blockColors('#12a594').fill).toBe('#86c4a2')
    expect(blockColors('#7b68ee').fill).toBe('#b6a6e8')
    expect(blockColors('#FCB410').fill).toBe('#d9c874')
    expect(blockColors('#12a594').text).toBe('#12171b')
    expect(blockColors('#12a594').hover).not.toBe('#86c4a2')
  })
  it('keeps 4.5:1 text contrast on every fill, also on hover and when faded as past', () => {
    for (const c of [
      '#ff0000',
      '#ff8800',
      '#fcb410',
      '#12a594',
      '#3366ff',
      '#7b68ee',
      '#ee66aa',
      '#777',
    ]) {
      const b = blockColors(c)
      expect(contrast(b.fill, b.text)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(b.hover, b.text)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(b.past.fill, b.past.text)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(b.past.hover, b.past.text)).toBeGreaterThanOrEqual(4.5)
    }
  })
  it('matches the design-system past fills (WH, Gym, AI)', () => {
    expect(blockColors('#12a594').past.fill).toBe('#41584b')
    expect(blockColors('#FCB410').past.fill).toBe('#605a3a')
    expect(blockColors('#7b68ee').past.fill).toBe('#534d66')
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

describe('blockHue', () => {
  it('maps a space colour to one hue per family (design A)', () => {
    expect(blockHue('#e5484d')).toBe('#f0788a')
    expect(blockHue('#f76808')).toBe('#f0935a')
    expect(blockHue('#FCB410')).toBe('#f0b040')
    expect(blockHue('#12a594')).toBe('#45c49a')
    expect(blockHue('#0091ff')).toBe('#6ea2f5')
    expect(blockHue('#7b68ee')).toBe('#9d86f5')
    expect(blockHue('#d6409f')).toBe('#e07fc0')
  })
  it('gives grey to greys, missing and broken colours', () => {
    expect(blockHue('#6b7280')).toBe('#9aa3af')
    expect(blockHue(null)).toBe('#9aa3af')
    expect(blockHue('nope')).toBe('#9aa3af')
  })
})

describe('blockState', () => {
  const base = {
    pending: false,
    ghost: false,
    status: 'todo' as const,
    running: false,
    now: false,
    past: false,
  }
  it('is future by default and recurring for an occurrence not yet created', () => {
    expect(blockState(base)).toBe('future')
    expect(blockState({ ...base, ghost: true })).toBe('recurring')
  })
  it('shows cancelled with the normal past or future fill, never as running or now', () => {
    const all = { ...base, running: true, now: true }
    expect(blockState({ ...all, status: 'cancelled' })).toBe('future')
    expect(blockState({ ...all, past: true, status: 'cancelled' })).toBe('past')
    expect(blockState({ ...all, ghost: true, status: 'cancelled' })).toBe('recurring')
  })
  it('ranks pending > completed > running > now > past > future', () => {
    const all = { ...base, running: true, now: true, past: true }
    expect(blockState({ ...all, pending: true, status: 'cancelled' })).toBe('pending')
    expect(blockState({ ...all, status: 'complete' })).toBe('completed')
    expect(blockState(all)).toBe('running')
    expect(blockState({ ...all, running: false })).toBe('now')
    expect(blockState({ ...base, past: true })).toBe('past')
    expect(blockState({ ...base, ghost: true, past: true })).toBe('past')
  })
  it('shows in progress like to do: status is a glyph, not a state', () => {
    expect(blockState({ ...base, status: 'in_progress' })).toBe('future')
  })
})
