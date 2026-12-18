import { describe, expect, it } from 'vitest'
import { dropDownOptions, labelOptions, ratingMax, toBool, toNumber } from './fields'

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
})
