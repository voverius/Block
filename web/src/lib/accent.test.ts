import { describe, expect, it } from 'vitest'
import { ACCENTS, applyAccent } from './accent'

describe('accent options', () => {
  it('offers the six design-r8 accents, Blue first', () => {
    expect(ACCENTS.map((a) => a.id)).toEqual([
      'blue',
      'violet',
      'teal',
      'rose',
      'orange',
      'graphite',
    ])
    expect(ACCENTS.map((a) => a.label)).toEqual([
      'Blue',
      'Violet',
      'Teal',
      'Rose',
      'Orange',
      'Graphite',
    ])
    expect(ACCENTS.find((a) => a.id === 'blue')?.swatch).toBe('#3B6FE0')
    expect(ACCENTS.find((a) => a.id === 'graphite')?.swatch).toBe('#5F6672')
  })

  it('sets data-accent on the root element', () => {
    const attrs = new Map<string, string>()
    const el = { setAttribute: (k: string, v: string) => void attrs.set(k, v) }
    applyAccent('rose', el)
    expect(attrs.get('data-accent')).toBe('rose')
  })
})
