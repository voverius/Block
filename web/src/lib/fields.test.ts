import { describe, expect, it } from 'vitest'
import {
  dropDownOptions, emojiGlyph, labelOptions, ratingMax, relevantDefs, toBool, toNumber,
} from './fields'

describe('fields', () => {
  it('reads drop down options from config, sorted by orderindex', () => {
    const def = { config: { options: [
      { id: 'b', name: 'B', orderindex: 1 }, { id: 'a', name: 'A', orderindex: 0 },
    ] } }
    expect(dropDownOptions(def).map((o) => [o.orderindex, o.name])).toEqual([[0, 'A'], [1, 'B']])
  })
  it('also reads options nested under type_config', () => {
    expect(dropDownOptions({ config: { type_config: { options: [
      { id: 'a', name: 'A', orderindex: 0 },
    ] } } })).toHaveLength(1)
  })
  it('reads label options', () => {
    expect(labelOptions({ config: { options: [{ id: 'x', label: 'Leg day' }] } }))
      .toEqual([{ id: 'x', label: 'Leg day' }])
  })
  it('has no options for a bad config', () => {
    expect(dropDownOptions({ config: null })).toEqual([])
  })
  it('reads rating maximum with a default of 5', () => {
    expect(ratingMax({ config: { end: 10 } })).toBe(10)
    expect(ratingMax({ config: null })).toBe(5)
  })
  it('coerces numbers and booleans tolerantly', () => {
    expect(toNumber('4.5')).toBe(4.5)
    expect(toNumber(null)).toBeNull()
    expect(toNumber('abc')).toBeNull()
    expect(toBool('true')).toBe(true)
    expect(toBool(true)).toBe(true)
    expect(toBool(null)).toBe(false)
  })
  it('reads emoji fields as ratings: count is the maximum, code_point the glyph', () => {
    const def = { config: { count: 4, code_point: '1f525' } }
    expect(ratingMax(def)).toBe(4)
    expect(emojiGlyph(def)).toBe('\u{1f525}')
    expect(emojiGlyph({ config: null })).toBe('\u2605')
  })
})

describe('relevantDefs', () => {
  const d = (id: string, container_id: string | null) => ({ id, container_id }) as never
  it('shows global defs only when the item or its list uses them', () => {
    const defs = [d('a', null), d('b', null), d('c', null), d('l', 'list'), d('x', 'other')]
    const out = relevantDefs(defs, new Set(['list']), new Set(['a']), new Set(['b']))
    expect(out.map((x: { id: string }) => x.id)).toEqual(['a', 'b', 'l'])
  })
})
