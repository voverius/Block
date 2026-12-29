import { describe, expect, it } from 'vitest'
import {
  dropDownOptions,
  dropDownSelection,
  emojiGlyph,
  encodeDropDown,
  formulaFormat,
  newFieldConfig,
  optionNames,
  rebuildConfig,
  toggleLabel,
  labelOptions,
  ratingMax,
  relevantDefs,
  toBool,
  toNumber,
  numberText,
  numberPrecision,
  buildOptionsConfig,
  fieldUsage,
  defaultValueOf,
  optionRows,
  optionUsage,
  planRemoval,
  sortRows,
  validateRows,
  valueAfterRemoval,
} from './fields'

describe('fields', () => {
  it('reads drop down options from config in array order', () => {
    const def = {
      config: {
        options: [
          { id: 'b', name: 'B', orderindex: 1 },
          { id: 'a', name: 'A', orderindex: 0 },
        ],
      },
    }
    expect(dropDownOptions(def).map((o) => [o.orderindex, o.name])).toEqual([
      [1, 'B'],
      [0, 'A'],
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

describe('relevantDefs with field locations', () => {
  const d = (id: string, container_id: string | null) => ({ id, container_id }) as never
  const loc = (field_def_id: string, container_id: string, deleted_at: number | null = null) => ({
    field_def_id,
    container_id,
    deleted_at,
  })
  const ids = (defs: { id: string }[]) => defs.map((x) => x.id)
  it('shows a def on the lists of its locations and below them', () => {
    const defs = [d('a', 'space'), d('b', 'other'), d('c', null)]
    const locations = [loc('a', 'space'), loc('b', 'other'), loc('c', 'folder')]
    const scope = new Set(['list', 'folder', 'space'])
    const out = relevantDefs(defs, scope, new Set(), new Set(), locations)
    expect(ids(out)).toEqual(['a', 'c'])
  })
  it('lets locations override the def container', () => {
    const defs = [d('a', 'list')]
    const out = relevantDefs(defs, new Set(['list']), new Set(), new Set(), [loc('a', 'else')])
    expect(out).toEqual([])
  })
  it('lets a removed location keep the def off its own container', () => {
    const defs = [d('a', 'list')]
    const out = relevantDefs(defs, new Set(['list']), new Set(), new Set(), [loc('a', 'list', 9)])
    expect(out).toEqual([])
  })
  it('does not fall back to the container when the last location was removed', () => {
    const defs = [d('a', 'list'), d('g', null)]
    const locations = [loc('a', 'else', 9), loc('g', 'else', 9)]
    const out = relevantDefs(defs, new Set(['list']), new Set(), new Set(['g']), locations)
    expect(out).toEqual([])
  })
  it('keeps a removed def hidden even when the task has a value', () => {
    const defs = [d('a', 'list')]
    const locations = [loc('a', 'list', 9)]
    const out = relevantDefs(defs, new Set(['list']), new Set(['a']), new Set(), locations)
    expect(out).toEqual([])
  })
  it('keeps the data derived rule for a def with no location and no container', () => {
    const defs = [d('a', null), d('b', null), d('c', null)]
    const out = relevantDefs(defs, new Set(['list']), new Set(['a']), new Set(['b']), [])
    expect(ids(out)).toEqual(['a', 'b'])
  })
  it('always shows a def the task has a value for', () => {
    const defs = [d('a', 'x')]
    const out = relevantDefs(defs, new Set(['list']), new Set(['a']), new Set(), [loc('a', 'y')])
    expect(ids(out)).toEqual(['a'])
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
  it('keeps ids of options that keep their name and reorders without renumbering', () => {
    const cfg = rebuildConfig(def, ['B', 'C', 'A'], () => 'new') as {
      options: { id: string; name: string; orderindex: number; color?: string }[]
    }
    expect(cfg.options.map((o) => [o.id, o.name, o.orderindex])).toEqual([
      ['y', 'B', 1],
      ['new', 'C', 2],
      ['x', 'A', 0],
    ])
    expect(cfg.options[2]!.color).toBe('#fff')
  })
  it('leaves other types untouched', () => {
    expect(rebuildConfig({ type: 'rating', config: { count: 3 } }, [], () => 'n')).toEqual({
      count: 3,
    })
  })
})

describe('formula formats', () => {
  const f = (name: string, config: unknown = {}) => ({ name, type: 'formula', config })
  it('reads the chosen format', () => {
    expect(formulaFormat(f('Span', { format: 'duration' }))).toBe('duration')
    expect(formulaFormat(f('Price', { format: 'number' }))).toBe('number')
  })
  it('treats money-named formulas as currency until a format is chosen', () => {
    expect(formulaFormat(f('Price'))).toBe('currency')
    expect(formulaFormat(f('Total cost'))).toBe('currency')
    expect(formulaFormat(f('Average Burn'))).toBe('number')
  })
})

describe('option identity', () => {
  const def = {
    type: 'drop_down',
    config: {
      default: 0,
      options: [
        { id: 'x', name: 'A', orderindex: 0, color: '#fff' },
        { id: 'y', name: 'B', orderindex: 1 },
        { id: 'z', name: 'C', orderindex: 2 },
      ],
    },
  }
  const names = (d: { config: unknown }, values: number[]) =>
    values.map((v) => dropDownSelection(d, v)?.name)
  const build = (rows: ReturnType<typeof optionRows>, n = 'n') =>
    ({ ...def, config: buildOptionsConfig(def, 'drop_down', rows, () => n) }) as typeof def

  it('reads rows in array order', () => {
    expect(optionRows(def).map((r) => r.label)).toEqual(['A', 'B', 'C'])
  })
  it('keeps every stored value on the same option after a reorder', () => {
    const rows = optionRows(def)
    const next = build([rows[2]!, rows[0]!, rows[1]!])
    expect(optionRows(next).map((r) => r.label)).toEqual(['C', 'A', 'B'])
    expect(names(next, [0, 1, 2])).toEqual(['A', 'B', 'C'])
  })
  it('keeps id, colour and orderindex through a rename', () => {
    const rows = optionRows(def).map((r) => (r.id === 'x' ? { ...r, label: 'Alpha' } : r))
    const o = dropDownOptions(build(rows))[0]!
    expect(o).toMatchObject({ id: 'x', name: 'Alpha', orderindex: 0, color: '#fff' })
  })
  it('never reuses an orderindex after delete and add', () => {
    const rows = optionRows(def).slice(0, 2)
    const once = build(rows)
    const again = buildOptionsConfig(
      once,
      'drop_down',
      [...optionRows(once), { id: null, label: 'D', color: null }],
      () => 'd',
    )
    const added = dropDownOptions({ config: again }).find((o) => o.id === 'd')
    expect(added?.orderindex).toBe(3)
  })
  it('creates a config from nothing and keeps other keys', () => {
    const cfg = buildOptionsConfig(
      null,
      'drop_down',
      [{ id: null, label: 'A', color: null }],
      () => 'a',
    )
    expect(dropDownOptions({ config: cfg })).toMatchObject([{ id: 'a', orderindex: 0 }])
    const kept = buildOptionsConfig(def, 'drop_down', optionRows(def), () => 'q') as {
      default: number
    }
    expect(kept.default).toBe(0)
  })
  it('builds labels without orderindex and drops stale defaults', () => {
    const lab = { type: 'labels', config: { options: [{ id: 'p', label: 'P' }] } }
    const cfg = buildOptionsConfig(
      { ...lab, config: { ...lab.config, default_option_ids: ['p'] } },
      'labels',
      [{ id: null, label: 'Q', color: '#000' }],
      () => 'q',
    ) as { options: unknown[]; default_option_ids?: string[] }
    expect(cfg.options).toEqual([{ id: 'q', label: 'Q', color: '#000' }])
    expect(cfg.default_option_ids).toBeUndefined()
  })
  it('rejects empty and duplicate labels', () => {
    const r = (label: string) => ({ id: null, label, color: null })
    expect(validateRows([r('A'), r(' '), r('a')])).toEqual([null, 'empty', 'duplicate'])
    expect(validateRows([r('A'), r('B')])).toEqual([null, null])
  })
  it('sorts rows A-Z and Z-A', () => {
    const rows = ['b', 'C', 'a'].map((label) => ({ id: label, label, color: null }))
    expect(sortRows(rows, 'az').map((r) => r.label)).toEqual(['a', 'b', 'C'])
    expect(sortRows(rows, 'za').map((r) => r.label)).toEqual(['C', 'b', 'a'])
  })
  it('ignores the legacy default key and reads the new ones', () => {
    expect(defaultValueOf(def)).toBeUndefined()
    const d = { type: 'drop_down', config: { ...def.config, default_option_id: 'y' } }
    expect(defaultValueOf(d)).toBe(1)
    const gone = { type: 'drop_down', config: { ...def.config, default_option_id: 'zz' } }
    expect(defaultValueOf(gone)).toBeUndefined()
    const l = {
      type: 'labels',
      config: { options: [{ id: 'p', label: 'P' }], default_option_ids: ['p', 'zz'] },
    }
    expect(defaultValueOf(l)).toEqual(['p'])
    expect(defaultValueOf({ type: 'labels', config: { options: [] } })).toBeUndefined()
  })
  it('counts values using an option and clears them', () => {
    expect(optionUsage(def, [0, 0, 1, null, '2'], 'x')).toBe(2)
    expect(optionUsage(def, [0, 1], 'z')).toBe(0)
    expect(valueAfterRemoval(def, 1, ['y'])).toBeNull()
    expect(valueAfterRemoval(def, 1, ['x'])).toBe(1)
    const lab = { type: 'labels', config: { options: [{ id: 'p', label: 'P' }] } }
    expect(optionUsage(lab, [['p', 'q'], ['q'], 'p'], 'p')).toBe(1)
    expect(valueAfterRemoval(lab, ['p', 'q'], ['p'])).toEqual(['q'])
    expect(valueAfterRemoval(lab, ['p'], ['p'])).toBeNull()
  })
})

describe('planRemoval', () => {
  const tree: Record<string, string[]> = { s: ['f', 'l2'], f: ['l1', 'l3'] }
  const childrenOf = (id: string) => tree[id] ?? []
  it('drops a location on the list itself', () => {
    expect(planRemoval(['l1', 'x'], ['s', 'f', 'l1'], childrenOf)).toEqual({
      drop: ['l1'],
      add: [],
    })
  })
  it('splits an ancestor location into the other branches', () => {
    expect(planRemoval(['s'], ['s', 'f', 'l1'], childrenOf)).toEqual({
      drop: ['s'],
      add: ['l2', 'l3'],
    })
  })
  it('leaves locations off the path alone', () => {
    expect(planRemoval(['l2'], ['s', 'f', 'l1'], childrenOf)).toEqual({ drop: [], add: [] })
  })
})

describe('fieldUsage', () => {
  it('counts live non-empty values and the containers they sit in', () => {
    const v = (item_id: string, value: unknown, deleted_at: number | null = null) => ({
      item_id,
      field_def_id: 'd',
      value,
      deleted_at,
    })
    const items = new Map([
      ['i1', 'l1'],
      ['i2', 'l2'],
      ['i3', 'l2'],
    ])
    const u = fieldUsage([v('i1', 1), v('i2', 0), v('i3', null), v('i1', 2, 5), v('x', 1)], items)
    expect(u.get('d')?.count).toBe(2)
    expect([...u.get('d')!.containers].sort()).toEqual(['l1', 'l2'])
  })
})

describe('number precision', () => {
  const def = (config: unknown) => ({ type: 'number', config })
  it('shows exactly the saved number of decimals', () => {
    expect(numberText(2.5, def({ precision: 0 }))).toBe('3')
    expect(numberText(2, def({ precision: 2 }))).toBe('2.00')
    expect(numberText(1234.5678, def({ precision: 1 }))).toBe('1,234.6')
    expect(numberPrecision(def({ precision: 3 }))).toBe(3)
  })
  it('keeps up to two decimals when no precision is saved (imported fields)', () => {
    expect(numberText(2.456, def({}))).toBe('2.46')
    expect(numberText(2, def(null))).toBe('2')
    expect(numberPrecision(def({}))).toBeNull()
  })
})
