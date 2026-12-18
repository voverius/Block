import { describe, expect, it } from 'vitest'
import {
  dropDownOptions,
  dropDownSelection,
  emojiGlyph,
  encodeDropDown,
  newFieldConfig,
  optionNames,
  rebuildConfig,
  toggleLabel,
  labelOptions,
  ratingMax,
  relevantDefs,
  toBool,
  toNumber,
} from './fields'

describe('fields', () => {
  it('reads drop down options from config, sorted by orderindex', () => {
    const def = {
      config: {
        options: [
          { id: 'b', name: 'B', orderindex: 1 },
          { id: 'a', name: 'A', orderindex: 0 },
        ],
      },
    }
    expect(dropDownOptions(def).map((o) => [o.orderindex, o.name])).toEqual([
      [0, 'A'],
      [1, 'B'],
    ])
  })
  it('also reads options nested under type_config', () => {
    expect(
      dropDownOptions({
        config: { type_config: { options: [{ id: 'a', name: 'A', orderindex: 0 }] } },
      }),
    ).toHaveLength(1)
  })
  it('reads label options', () => {
    expect(labelOptions({ config: { options: [{ id: 'x', label: 'Leg day' }] } })).toEqual([
      { id: 'x', label: 'Leg day' },
    ])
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

describe('field value encoding', () => {
  const def = {
    config: {
      options: [
        { id: 'x', name: 'Wk 1', orderindex: 0 },
        { id: 'y', name: 'Wk 2', orderindex: 1 },
        { id: 'z', name: 'Wk 3', orderindex: 2 },
      ],
    },
  }
  it('stores a drop down as the option orderindex and reads it back', () => {
    expect(encodeDropDown(def, 'z')).toBe(2)
    expect(encodeDropDown(def, '')).toBeNull()
    expect(encodeDropDown(def, 'nope')).toBeNull()
    expect(dropDownSelection(def, 2)?.name).toBe('Wk 3')
    expect(dropDownSelection(def, '1')?.id).toBe('y')
    expect(dropDownSelection(def, null)).toBeNull()
  })
  it('stores labels as an array of option ids', () => {
    expect(toggleLabel(['a'], 'b')).toEqual(['a', 'b'])
    expect(toggleLabel(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggleLabel(undefined, 'a')).toEqual(['a'])
  })
  it('builds a config for a new definition, with option ids and orderindex', () => {
    const cfg = newFieldConfig('drop_down', ['A', 'B'], () => 'id') as {
      options: { id: string; name: string; orderindex: number }[]
    }
    expect(cfg.options.map((o) => [o.name, o.orderindex])).toEqual([
      ['A', 0],
      ['B', 1],
    ])
    const lab = newFieldConfig('labels', ['A'], () => 'id') as { options: { label: string }[] }
    expect(lab.options[0]!.label).toBe('A')
    expect(newFieldConfig('rating', [], () => 'id', 3)).toEqual({ count: 3 })
    expect(newFieldConfig('text', [], () => 'id')).toBeNull()
  })
})

describe('editing a definition', () => {
  const def = {
    type: 'drop_down',
    config: {
      options: [
        { id: 'x', name: 'A', orderindex: 0, color: '#fff' },
        { id: 'y', name: 'B', orderindex: 1 },
      ],
    },
  }
  it('lists option names', () => {
    expect(optionNames(def)).toEqual(['A', 'B'])
  })
  it('keeps ids of options that keep their name and reorders by position', () => {
    const cfg = rebuildConfig(def, ['B', 'C', 'A'], () => 'new') as {
      options: { id: string; name: string; orderindex: number; color?: string }[]
    }
    expect(cfg.options.map((o) => [o.id, o.name, o.orderindex])).toEqual([
      ['y', 'B', 0],
      ['new', 'C', 1],
      ['x', 'A', 2],
    ])
    expect(cfg.options[2]!.color).toBe('#fff')
  })
  it('leaves other types untouched', () => {
    expect(rebuildConfig({ type: 'rating', config: { count: 3 } }, [], () => 'n')).toEqual({
      count: 3,
    })
  })
})
