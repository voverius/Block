import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setZone } from './zone'
import {
  allColumns,
  breakdown,
  buildGroups,
  calcLabel,
  calcOps,
  calculate,
  comparator,
  dateGroup,
  headerSort,
  isCollapsed,
  locationStatuses,
  nameLimit,
  nameWidth,
  parseView,
  pickView,
  rowValue,
  savedNameWidth,
  shownColumns,
  statusNameOf,
  viewsOf,
  withRollups,
  type BuildOptions,
  type Data,
} from './views'
import { IN_PROGRESS, RELEASED, type Node } from './views.fixture'
import { formatDuration } from './format'
import type { FieldDef, Item, View } from './types'
import { rowsForPath, type StatusRow } from './status'

const item = (id: string, extra: Partial<Item> = {}): Item => ({
  id,
  container_id: 'l',
  parent_item_id: null,
  name: id,
  description: null,
  description_md: null,
  status: 'todo',
  source_status: null,
  start_at: null,
  due_at: null,
  time_estimate_ms: null,
  position: 0,
  archived: 0,
  closed_at: null,
  done_at: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...extra,
})

const row = (name: string, type: string, position: number): StatusRow => ({
  container_id: 'l',
  name,
  color: '#fff',
  type,
  position,
  deleted_at: null,
})
const statusRows = [
  row('to do', 'open', 0),
  row('in progress', 'custom', 1),
  row('complete', 'closed', 2),
  row('cancelled', 'done', 3),
]

const settings = (over: Record<string, unknown> = {}, opts: Record<string, unknown> = {}) => ({
  columns: [],
  filters: { fields: [], op: 'AND', search: '', show_closed: false },
  grouping: { field: 'status', dir: 1, collapsed: [] },
  sorting: [],
  settings: { show_subtasks: 2, show_closed_subtasks: true, ...opts },
  ...over,
})
const view = (s = settings()): View => ({
  id: 'v',
  clickup_id: 'x',
  location_kind: 'list',
  location_id: 'l',
  name: 'Release - Current',
  type: 'list',
  position: 0,
  settings: s,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
})
const data: Data = { values: new Map(), defs: new Map(), tracked: new Map() }
const opts = (s = settings(), extra: Partial<BuildOptions> = {}): BuildOptions => ({
  view: parseView(view(s)),
  data,
  statusRows,
  showClosed: false,
  search: '',
  filtersOn: true,
  now: Date.UTC(2026, 0, 15),
  ...extra,
})
const ids = (g: { roots: { item: Item }[] }) => g.roots.map((r) => r.item.id)

describe('buildGroups on Release - Current', () => {
  const rows = [
    item('init', { status: 'complete', source_status: 'complete' }),
    item('dynamic', {
      parent_item_id: 'init',
      status: 'in_progress',
      source_status: 'in progress',
    }),
    item('legion', { status: 'in_progress', source_status: 'in progress' }),
    item('m4', {
      parent_item_id: 'legion',
      status: 'complete',
      source_status: 'complete',
    }),
    item('work', { status: 'in_progress', source_status: 'in progress' }),
  ]
  it('hides a subtask under a hidden closed parent, so Dynamic is not shown', () => {
    const groups = buildGroups(rows, opts())
    const ip = groups.find((g) => g.key === 'in progress')!
    expect(ids(ip)).toEqual(['legion', 'work'])
  })
  it('follows show_closed_subtasks for a closed subtask of a shown parent', () => {
    const hide = buildGroups(rows, opts(settings({}, { show_closed_subtasks: false })))
    expect(hide.find((g) => g.key === 'in progress')!.roots[0]!.children).toHaveLength(0)
    const show = buildGroups(rows, opts())
    expect(show.find((g) => g.key === 'in progress')!.roots[0]!.children).toHaveLength(1)
  })
  it('shows the closed subtasks of every task while closed tasks are shown', () => {
    const s = settings({}, { show_closed_subtasks: false })
    const groups = buildGroups(rows, opts(s, { showClosed: true }))
    const done = groups.find((g) => g.key === 'complete')!
    expect(done.roots[0]!.children.map((c) => c.item.id)).toEqual(['dynamic'])
    const open = groups.find((g) => g.key === 'in progress')!
    expect(open.roots[0]!.children.map((c) => c.item.id)).toEqual(['m4'])
  })
  it('keeps that rule for subtasks listed as separate tasks', () => {
    const names = (more: Parameters<typeof settings>[1], showClosed = false) =>
      JSON.stringify(
        buildGroups(rows, opts(settings({}, { show_subtasks: 3, ...more }), { showClosed })),
      )
    expect(names({ show_closed_subtasks: true })).toContain('"id":"m4"')
    expect(names({ show_closed_subtasks: false })).not.toContain('"id":"m4"')
    expect(names({ show_closed_subtasks: false }, true)).toContain('"id":"m4"')
  })
  it('keeps the first open status as an empty group and hides the empty closed ones', () => {
    const groups = buildGroups(rows, opts())
    expect(groups.map((g) => [g.key, g.roots.length])).toEqual([
      ['to do', 0],
      ['in progress', 2],
    ])
  })
  it('drops empty status groups while a search or filter narrows the list', () => {
    const searched = buildGroups(rows, opts(settings(), { search: 'leg' }))
    expect(searched.map((g) => [g.key, g.roots.length])).toEqual([['in progress', 1]])
    const none = buildGroups(rows, opts(settings(), { search: 'zzz' }))
    expect(none).toEqual([])
    const s = settings({
      filters: {
        fields: [{ field: 'status', op: 'EQ', values: ['in progress'] }],
        op: 'AND',
        show_closed: false,
      },
    })
    expect(buildGroups(rows, opts(s)).map((g) => g.key)).toEqual(['in progress'])
  })
  it('shows closed top level tasks when show_closed is on', () => {
    const groups = buildGroups(rows, opts(settings(), { showClosed: true }))
    expect(groups.map((g) => g.key)).toEqual(['to do', 'in progress', 'complete'])
    expect(
      groups.find((g) => g.key === 'complete')!.roots[0]!.children.map((c) => c.item.id),
    ).toEqual(['dynamic'])
  })
  it('lists statuses ascending for dir 1 and reverses them for dir -1', () => {
    const up = buildGroups(rows, opts(settings({ grouping: { field: 'status', dir: 1 } })))
    expect(up.map((g) => g.key)).toEqual(['to do', 'in progress'])
    const groups = buildGroups(rows, opts(settings({ grouping: { field: 'status', dir: -1 } })))
    expect(groups.map((g) => g.key)).toEqual(['in progress', 'to do'])
  })
})

describe('subtask modes and collapse state', () => {
  const rows = [
    item('p'),
    item('k', { parent_item_id: 'p', status: 'in_progress', source_status: 'in progress' }),
  ]
  it('lists subtasks as separate tasks in mode 3', () => {
    const groups = buildGroups(rows, opts(settings({}, { show_subtasks: 3 })))
    expect(groups.map((g) => [g.key, ids(g)])).toEqual([
      ['to do', ['p']],
      ['in progress', ['k']],
    ])
  })
  it('matches saved collapsed entries by status name and lets the user override', () => {
    const s = settings({ grouping: { field: 'status', dir: -1, collapsed: ['123_To Do'] } })
    const g = buildGroups(rows, opts(s))[0]!
    expect(isCollapsed(g, {})).toBe(true)
    expect(isCollapsed(g, { 'to do': false })).toBe(false)
  })
})

describe('filters, search and custom field groups', () => {
  it('keeps the parent of a matching subtask and hides its other subtasks', () => {
    const s = settings({
      filters: {
        fields: [{ field: 'status', op: 'EQ', values: ['in progress'] }],
        op: 'AND',
        search: '',
        show_closed: false,
      },
    })
    const rows = [
      item('p'),
      item('k', { parent_item_id: 'p', status: 'in_progress', source_status: 'in progress' }),
      item('o', { parent_item_id: 'p' }),
    ]
    const groups = buildGroups(rows, opts(s))
    expect(groups.flatMap(ids)).toEqual(['p'])
    expect(groups[0]!.roots[0]!.children.map((c) => c.item.id)).toEqual(['k'])
  })
  it('searches by name', () => {
    const groups = buildGroups([item('alpha'), item('beta')], opts(settings(), { search: 'bet' }))
    expect(groups.flatMap(ids)).toEqual(['beta'])
  })
  it('searches by word prefix, name-prefix matches first', () => {
    const rows = [
      item('f', { name: 'Functions', position: 1 }),
      item('b', { name: 'Block time', position: 2 }),
      item('t', { name: 'Time Blocking', position: 3 }),
    ]
    const groups = buildGroups(rows, opts(settings(), { search: 'ti' }))
    expect(groups.flatMap(ids)).toEqual(['t', 'b'])
  })
  it('groups by a drop down in option order, empty last, and hides empty groups', () => {
    const def = {
      id: 'f',
      type: 'drop_down',
      name: 'Band',
      container_id: null,
      config: {
        options: [
          { id: 'a', name: 'A', orderindex: 0 },
          { id: 'b', name: 'B', orderindex: 1 },
          { id: 'c', name: 'C', orderindex: 2 },
        ],
      },
    } as FieldDef
    const d: Data = {
      defs: new Map([['f', def]]),
      values: new Map([
        ['x|f', 1],
        ['y|f', 0],
      ]),
      tracked: new Map(),
    }
    const s = settings({ grouping: { field: 'cf:f', dir: 1, collapsed: [] } })
    const groups = buildGroups([item('x'), item('y'), item('z')], opts(s, { data: d }))
    expect(groups.map((g) => [g.label, ids(g)])).toEqual([
      ['A', ['y']],
      ['B', ['x']],
      ['Empty', ['z']],
    ])
  })
})

describe('views of a location and columns', () => {
  it('orders views by position, skips boards and calendars, picks the remembered one', () => {
    const mk = (id: string, position: number, type: View['type']): View => ({
      ...view(),
      id,
      position,
      type,
    })
    const list = viewsOf(
      [mk('b', 1, 'board'), mk('a', 0, 'list'), mk('c', 2, 'calendar')],
      'list',
      'l',
    )
    expect(list.map((v) => v.id)).toEqual(['a'])
    expect(pickView(list, 'b')?.id).toBe('a')
    expect(pickView(list, 'gone')?.id).toBe('a')
    expect(pickView([], null)).toBeNull()
  })
  it('keeps the saved column order and leaves hidden columns out', () => {
    const def = {
      id: 'f',
      type: 'number',
      name: 'Price',
      container_id: null,
      config: {},
    } as FieldDef
    const s = settings({
      columns: [
        { field: 'cf:f', hidden: false, width: 100, calc: 'sum' },
        { field: 'dueDate', hidden: true, width: 90, calc: null },
        { field: 'startDate', hidden: false, width: 105, calc: null },
        { field: 'name', hidden: true, width: 350, calc: null },
      ],
    })
    const v = parseView(view(s))
    const defs = new Map([['f', def]])
    expect(shownColumns(v, defs).map((c) => c.label)).toEqual(['Price', 'Start date'])
  })
  it('calculates sums, extremes and counts', () => {
    const col = { field: 'startDate', label: 'Start', kind: 'date', width: 1, calc: null } as const
    const rows = [item('a', { start_at: 5 }), item('b', { start_at: 9 }), item('c')]
    expect(calculate('min', col, rows, data)).toBe(5)
    expect(calculate('max', col, rows, data)).toBe(9)
    expect(calculate('count_empty', col, rows, data)).toBe(1)
    expect(calculate('sum', col, rows, data)).toBe(14)
    expect(calculate('sum', col, [item('c')], data)).toBeNull()
  })
  it('falls back to stored values for formulas it cannot evaluate', () => {
    const def = { id: 'f', type: 'formula', config: { formula: 'IF(a, 1, 2)' } } as FieldDef
    const d: Data = {
      values: new Map([['a|f', 7]]),
      defs: new Map([['f', def]]),
      tracked: new Map(),
    }
    const col = { field: 'cf:f', label: 'F', kind: 'number', width: 1, calc: null } as const
    expect(calculate('sum', col, [item('a')], d)).toBe(7)
  })
})

const HOUR = 3_600_000
const price = {
  id: 'price',
  type: 'formula',
  name: 'Price',
  config: { formula: 'ROUND(TASK_TIME_TRACKED_HOURS * 50, 0)' },
} as FieldDef
const priceCol = {
  field: 'cf:price',
  label: 'Price',
  kind: 'number',
  width: 1,
  calc: null,
} as const
const timeCol = {
  field: 'timeLogged',
  label: 'Time',
  kind: 'duration',
  width: 1,
  calc: null,
} as const

/** Items and own tracked time of fixture trees; returns the top level items. */
function grow(trees: Node[], prefix: string, items: Item[], tracked: Map<string, number>) {
  const add = (n: Node, id: string, parent: string | null): Item => {
    const [own, kids] = typeof n === 'number' ? [n, []] : n
    const it = item(id, { parent_item_id: parent, position: items.length })
    items.push(it)
    if (own) tracked.set(id, own)
    kids.forEach((k, i) => add(k, `${id}.${i}`, id))
    return it
  }
  return trees.map((t, i) => add(t, `${prefix}${i}`, null))
}

describe('calculations by type', () => {
  const num = { id: 'n', type: 'number', name: 'N', config: {} } as FieldDef
  const box = { id: 'b', type: 'checkbox', name: 'B', config: {} } as FieldDef
  const txt = { id: 't', type: 'short_text', name: 'T', config: {} } as FieldDef
  const col = (def: FieldDef) =>
    ({ field: `cf:${def.id}`, label: def.name, kind: 'field', width: 1, calc: null, def }) as const
  const date = { field: 'dueDate', label: 'Due', kind: 'date', width: 1, calc: null } as const
  it('offers number, date, checkbox and generic calculations', () => {
    const any = ['count_filled', 'count_unique', 'count_empty', 'percent_empty', 'percent_filled']
    expect(calcOps(col(num))).toEqual(['sum', 'avg', 'median', 'min', 'max', 'range', ...any])
    expect(calcOps(timeCol)).toEqual(['sum', 'avg', 'median', 'min', 'max', 'range', ...any])
    expect(calcOps(date)).toEqual(['min', 'max', 'range', ...any])
    expect(calcOps(col(box))).toEqual(['count_checked', 'percent_checked', ...any])
    expect(calcOps(col(txt))).toEqual(any)
  })
  it('labels dates Earliest and Latest', () => {
    expect(calcLabel('min', 'date')).toBe('Earliest')
    expect(calcLabel('max', 'date')).toBe('Latest')
    expect(calcLabel('sum', 'field')).toBe('Sum')
  })
  it('sums values as the rows show them when given their rounding', () => {
    const d: Data = {
      values: new Map<string, unknown>([
        ['a|n', 1.4],
        ['b|n', 1.4],
      ]),
      defs: new Map([['n', num]]),
      tracked: new Map(),
    }
    const rows = [item('a'), item('b')]
    expect(calculate('sum', col(num), rows, d)).toBeCloseTo(2.8)
    expect(calculate('sum', col(num), rows, d, Math.round)).toBe(2)
  })
  it('computes medians, uniques, percentages and checked counts', () => {
    const rows = [item('a'), item('b'), item('c'), item('d')]
    const values = new Map<string, unknown>([
      ['a|n', 1],
      ['b|n', 3],
      ['c|n', 3],
      ['a|b', true],
      ['a|t', 'x'],
    ])
    const d: Data = {
      values,
      defs: new Map([
        ['n', num],
        ['b', box],
        ['t', txt],
      ]),
      tracked: new Map(),
    }
    expect(calculate('median', col(num), rows, d)).toBe(3)
    expect(calculate('count_unique', col(num), rows, d)).toBe(2)
    expect(calculate('percent_empty', col(num), rows, d)).toBe(25)
    expect(calculate('percent_filled', col(txt), rows, d)).toBe(25)
    expect(calculate('count_checked', col(box), rows, d)).toBe(1)
    expect(calculate('percent_checked', col(box), rows, d)).toBe(25)
  })
})

describe('default column widths by type', () => {
  const mk = (type: string) => ({ id: type, type, name: type, config: {} }) as FieldDef
  it('uses the type width unless the owner resized the column', () => {
    const defs = new Map(
      ['number', 'currency', 'formula', 'checkbox', 'drop_down', 'labels', 'short_text'].map(
        (t) => [t, mk(t)],
      ),
    )
    const cols = [...defs.keys()].map((t) => ({ field: `cf:${t}`, hidden: false, width: 100 }))
    const v = parseView(
      view(
        settings({
          columns: [
            ...cols,
            { field: 'dueDate', hidden: false, width: 100 },
            { field: 'timeLogged', hidden: false, width: 100 },
            { field: 'status', hidden: false, width: 100 },
            { field: 'startDate', hidden: false, width: 150, fixed: true },
          ],
        }),
      ),
    )
    expect(shownColumns(v, defs).map((c) => c.width)).toEqual([
      88, 104, 104, 64, 140, 160, 200, 112, 96, 120, 150,
    ])
  })
})

describe('roll-ups: parents include subtasks, footers count each contribution once', () => {
  const tree = (trees: Node[]) => {
    const items: Item[] = []
    const tracked = new Map<string, number>()
    const tops = grow(trees, 't', items, tracked)
    const base: Data = { values: new Map(), defs: new Map([['price', price]]), tracked }
    return { items, tops, d: withRollups(base, items) }
  }

  it('reproduces ClickUp on Coding IN PROGRESS: parents and the footer', () => {
    const { tops, d } = tree(IN_PROGRESS)
    expect(tops.map((t) => rowValue(t, 'cf:price', d))).toEqual([
      26, 2025, 1076, 4263, 5010, 521, 47,
    ])
    expect(calculate('sum', priceCol, tops, d)).toBe(12968)
    expect(formatDuration(calculate('sum', timeCol, tops, d)!, true)).toBe('259h 22m')
  })

  it('reproduces ClickUp on Coding RELEASED: Fleetwood, Core, Data and the footer', () => {
    const { tops, d } = tree(RELEASED)
    expect(tops.map((t) => rowValue(t, 'cf:price', d))).toEqual([22196, 65104, 0])
    expect(calculate('sum', priceCol, tops, d)).toBe(87300)
    expect(formatDuration(calculate('sum', timeCol, tops, d)!, true)).toBe('1746h')
    expect(formatDuration(rowValue(tops[1]!, 'timeLogged', d) as number)).toBe('1302h 4m')
  })

  it('evaluates a parent formula on its whole subtree, not by adding rounded children', () => {
    const { tops, items, d } = tree([[0, [HOUR / 4, HOUR / 4]]])
    expect(items.slice(1).map((k) => rowValue(k, 'cf:price', d))).toEqual([13, 13])
    expect(rowValue(tops[0]!, 'cf:price', d)).toBe(25)
    expect(calculate('sum', priceCol, tops, d)).toBe(25)
    expect(breakdown(tops[0]!, 'timeLogged', d)).toEqual({ own: 0, total: HOUR / 2 })
  })

  it('never changes totals with expansion or hidden closed subtasks', () => {
    const rows = [
      item('p'),
      item('k', { parent_item_id: 'p', status: 'complete', source_status: 'complete' }),
      item('q'),
    ]
    const tracked = new Map([
      ['p', HOUR],
      ['k', 2 * HOUR],
      ['q', HOUR],
    ])
    const d = withRollups({ values: new Map(), defs: new Map([['price', price]]), tracked }, rows)
    const hide = buildGroups(rows, opts(settings({}, { show_closed_subtasks: false }), { data: d }))
    const show = buildGroups(rows, opts(settings(), { data: d }))
    const sums = (gs: typeof hide) =>
      gs.map((g) =>
        calculate(
          'sum',
          priceCol,
          g.roots.map((r) => r.item),
          d,
        ),
      )
    expect(hide[0]!.roots[0]!.children).toHaveLength(0)
    expect(show[0]!.roots[0]!.children).toHaveLength(1)
    expect(sums(hide)).toEqual([200])
    expect(sums(show)).toEqual([200])
  })

  it('calculates own fields over the top level rows only', () => {
    const def = { id: 'n', type: 'number', name: 'N', config: {} } as FieldDef
    const rows = [item('p'), item('k', { parent_item_id: 'p' }), item('x')]
    const values = new Map<string, unknown>([
      ['p|n', 1],
      ['k|n', 2],
      ['x|n', 4],
    ])
    const d = withRollups({ values, defs: new Map([['n', def]]), tracked: new Map() }, rows)
    const col = { field: 'cf:n', label: 'N', kind: 'field', width: 1, calc: null, def } as const
    expect(rowValue(rows[0]!, 'cf:n', d)).toBe(1)
    expect(calculate('sum', col, [rows[0]!, rows[2]!], d)).toBe(5)
    expect(calculate('count_filled', col, [rows[0]!, rows[2]!], d)).toBe(2)
  })

  it('shows own values in separate mode, where every task is its own row', () => {
    const rows = [item('p'), item('k', { parent_item_id: 'p' })]
    const d: Data = {
      values: new Map(),
      defs: new Map([['price', price]]),
      tracked: new Map([['k', HOUR]]),
    }
    expect(rows.map((r) => rowValue(r, 'cf:price', d))).toEqual([0, 50])
    expect(calculate('sum', priceCol, rows, d)).toBe(50)
  })
})

describe('sorting by field type and group direction', () => {
  const rows = [
    item('b', { due_at: 30, position: 0 }),
    item('a', { due_at: 10, position: 1 }),
    item('c', { due_at: 20, position: 2 }),
  ]
  const names = (v: ReturnType<typeof parseView>, list = rows, d = data) =>
    [...list].sort(comparator(v, d, statusRows)).map((i) => i.id)
  const base = parseView(view())

  it('sorts dates ascending and descending, empty values last both ways', () => {
    expect(names(base)).toEqual(['b', 'a', 'c'])
    expect(names({ ...base, sorting: [{ field: 'dueDate', dir: 1 }] })).toEqual(['a', 'c', 'b'])
    expect(names({ ...base, sorting: [{ field: 'dueDate', dir: -1 }] })).toEqual(['b', 'c', 'a'])
    const none = [item('x'), item('y', { due_at: 5 })]
    expect(names({ ...base, sorting: [{ field: 'dueDate', dir: -1 }] }, none)).toEqual(['y', 'x'])
    expect(names({ ...base, sorting: [{ field: 'dueDate', dir: 1 }] }, none)).toEqual(['y', 'x'])
  })

  it('sorts names naturally and case-insensitively', () => {
    const list = [item('Task 10'), item('task 9'), item('Alpha')]
    expect(names({ ...base, sorting: [{ field: 'name', dir: 1 }] }, list)).toEqual([
      'Alpha',
      'task 9',
      'Task 10',
    ])
    expect(names({ ...base, sorting: [{ field: 'name', dir: -1 }] }, list)).toEqual([
      'Task 10',
      'task 9',
      'Alpha',
    ])
  })

  it('sorts statuses by their sequence, not alphabetically', () => {
    const list = [
      item('done', { status: 'complete' }),
      item('todo'),
      item('doing', { status: 'in_progress', source_status: 'in progress' }),
    ]
    expect(names({ ...base, sorting: [{ field: 'status', dir: 1 }] }, list)).toEqual([
      'todo',
      'doing',
      'done',
    ])
    expect(names({ ...base, sorting: [{ field: 'status', dir: -1 }] }, list)).toEqual([
      'done',
      'doing',
      'todo',
    ])
  })

  it('sorts numbers, durations, drop downs by option order, checkboxes and text', () => {
    const defs = new Map<string, FieldDef>([
      ['n', { id: 'n', type: 'number', name: 'N', config: {} } as FieldDef],
      [
        'd',
        {
          id: 'd',
          type: 'drop_down',
          name: 'D',
          config: {
            options: [
              { id: 'z', name: 'Zed', orderindex: 0 },
              { id: 'a', name: 'Aye', orderindex: 1 },
            ],
          },
        } as FieldDef,
      ],
      ['c', { id: 'c', type: 'checkbox', name: 'C', config: {} } as FieldDef],
      ['t', { id: 't', type: 'short_text', name: 'T', config: {} } as FieldDef],
    ])
    const values = new Map<string, unknown>([
      ['x|n', 10],
      ['y|n', 9],
      ['x|d', 1],
      ['y|d', 0],
      ['x|c', true],
      ['y|c', false],
      ['x|t', 'beta'],
      ['y|t', 'Alpha'],
    ])
    const d: Data = {
      values,
      defs,
      tracked: new Map([
        ['x', 60_000],
        ['y', 120_000],
      ]),
    }
    const list = [item('x'), item('y')]
    const by = (field: string, dir = 1) =>
      names({ ...base, sorting: [{ field, dir }] }, list, d).join()
    expect(by('cf:n')).toBe('y,x')
    expect(by('timeLogged')).toBe('x,y')
    expect(by('cf:d')).toBe('y,x')
    expect(by('cf:c')).toBe('y,x')
    expect(by('cf:t')).toBe('y,x')
    expect(by('cf:t', -1)).toBe('x,y')
  })

  it('orders status groups by sequence, reversed for descending', () => {
    const list = [item('p'), item('q', { status: 'in_progress', source_status: 'in progress' })]
    const keys = (dir: number) =>
      buildGroups(list, opts(settings({ grouping: { field: 'status', dir } }))).map((g) => g.key)
    expect(keys(1)).toEqual(['to do', 'in progress'])
    expect(keys(-1)).toEqual(['in progress', 'to do'])
  })

  it('groups a task by its current status when its ClickUp status went stale', () => {
    const list = [item('p', { status: 'complete', source_status: 'in progress' })]
    const groups = buildGroups(list, opts(settings(), { showClosed: true }))
    expect(groups.map((g) => [g.key, ids(g)])).toContainEqual(['complete', ['p']])
    expect(statusNameOf(list[0]!, statusRows)).toBe('complete')
  })
})

describe('columns, date groups and lists without statuses', () => {
  const price = { id: 'p', type: 'number', name: 'Price', container_id: null, config: {} }
  const proj = { id: 'd', type: 'drop_down', name: 'Project', container_id: null, config: {} }
  it('offers every built-in column and the location fields, never time estimates', () => {
    const s = settings({
      columns: [
        { field: 'timeEstimate', hidden: false, width: 90, calc: null },
        { field: 'dueDate', hidden: false, width: 90, calc: null },
      ],
    })
    const defs = new Map([
      ['p', price as FieldDef],
      ['d', proj as FieldDef],
    ])
    const cols = allColumns(parseView(view(s)), defs, [price, proj] as FieldDef[])
    expect(cols.map((c) => c.field)).toEqual([
      'dueDate',
      'status',
      'startDate',
      'timeLogged',
      'dateCreated',
      'dateUpdated',
      'dateClosed',
      'dateDone',
      'cf:p',
      'cf:d',
    ])
    expect(shownColumns(parseView(view(s)), defs).map((c) => c.field)).toEqual(['dueDate'])
  })

  it('groups by due date: overdue, today, tomorrow, the next week, later, none', () => {
    const now = new Date(2026, 0, 15, 10).getTime()
    const day = (n: number) => new Date(2026, 0, 15 + n, 9).getTime()
    const rows = [
      item('late', { due_at: day(-2) }),
      item('now', { due_at: day(0) }),
      item('next', { due_at: day(1) }),
      item('week', { due_at: day(5) }),
      item('far', { due_at: day(30) }),
      item('none'),
    ]
    const g = buildGroups(
      rows,
      opts(settings({ grouping: { field: 'dueDate', dir: 1, collapsed: [] } }), { now }),
    )
    expect(g.map((x) => x.label)).toEqual([
      'Overdue',
      'Today',
      'Tomorrow',
      'Next 7 days',
      'Later',
      'No due date',
    ])
    expect(g.map(ids)).toEqual([['late'], ['now'], ['next'], ['week'], ['far'], ['none']])
  })

  it('shows the first status group of a list without statuses, ready to add to', () => {
    const g = buildGroups([], opts(settings(), { statusRows: [] }))
    expect(g.map((x) => x.label)).toEqual(['TO DO'])
    const done = buildGroups(
      [item('a', { status: 'complete' })],
      opts(settings(), { statusRows: [], showClosed: true }),
    )
    expect(done.map((x) => x.label)).toEqual(['TO DO', 'COMPLETE'])
  })
})

describe('board lanes of a drop down field', () => {
  it('keeps empty option lanes for a board, not for a list', () => {
    const def = {
      id: 'd',
      type: 'drop_down',
      name: 'Release',
      container_id: null,
      config: {
        options: [
          { id: 'a', name: 'A', orderindex: 0 },
          { id: 'b', name: 'B', orderindex: 1 },
        ],
      },
    } as unknown as FieldDef
    const d: Data = {
      values: new Map([['x|d', 0]]),
      defs: new Map([['d', def]]),
      tracked: new Map(),
    }
    const s = settings({ grouping: { field: 'cf:d', dir: 1, collapsed: [] } })
    const rows = [item('x'), item('y')]
    const list = buildGroups(rows, { ...opts(s), data: d })
    expect(list.map((g) => g.label)).toEqual(['A', 'Empty'])
    const board = buildGroups(rows, { ...opts(s), data: d, emptyGroups: true })
    expect(board.map((g) => g.label)).toEqual(['A', 'B', 'Empty'])
  })
})

describe('a new list', () => {
  const row = (container_id: string, name: string, type: string, position: number) => ({
    container_id,
    name,
    color: null,
    type,
    position,
    deleted_at: null,
  })
  const names = (rows: StatusRow[]) => rows.map((r) => r.name.toUpperCase())
  it("inherits its space's statuses, or a folder's when the folder has its own", () => {
    const rows = [row('S', 'to do', 'open', 0), row('S', 'complete', 'closed', 1)]
    expect(names(locationStatuses(rowsForPath(rows, ['S', 'NEW'])))).toEqual(['TO DO', 'COMPLETE'])
    const folder = [...rows, row('F', 'ready', 'open', 0), row('F', 'done', 'closed', 1)]
    expect(names(locationStatuses(rowsForPath(folder, ['S', 'F', 'NEW'])))).toEqual([
      'READY',
      'DONE',
    ])
  })
  it("takes Block's statuses in a space without any", () => {
    expect(names(locationStatuses(rowsForPath([], ['S', 'NEW'])))).toEqual([
      'TO DO',
      'IN PROGRESS',
      'CANCELLED',
      'COMPLETE',
    ])
  })
})

describe('date groups in the Settings time zone', () => {
  // Madrid is already on Tue 29 at LATE (New York is not); at EVENING Kolkata is, not Madrid.
  const LATE = Date.UTC(2026, 11, 28, 23, 30)
  const EVENING = Date.UTC(2026, 11, 28, 20, 0)
  beforeEach(() => setZone('Europe/Madrid'))
  afterEach(() => setZone(null))

  it('splits days at zone midnights', () => {
    expect(dateGroup(Date.UTC(2026, 11, 28, 23), LATE)).toBe('today')
    expect(dateGroup(Date.UTC(2026, 11, 28, 22, 59), LATE)).toBe('past')
    expect(dateGroup(Date.UTC(2026, 11, 28, 12), EVENING)).toBe('today')
    expect(dateGroup(Date.UTC(2026, 11, 28, 23), EVENING)).toBe('tomorrow')
  })
})

describe('sorting from a column header', () => {
  const asc = [{ field: 'dueDate', dir: 1 }]
  const desc = [{ field: 'dueDate', dir: -1 }]

  it('sorts ascending first, then flips on each click without ever clearing', () => {
    expect(headerSort([], 'dueDate')).toEqual(asc)
    expect(headerSort(asc, 'dueDate')).toEqual(desc)
    expect(headerSort(desc, 'dueDate')).toEqual(asc)
  })
  it('starts ascending on a column that is not the primary sort', () => {
    expect(headerSort(desc, 'name')).toEqual([{ field: 'name', dir: 1 }])
    const second = [{ field: 'name', dir: 1 }, ...desc]
    expect(headerSort(second, 'dueDate')).toEqual(asc)
  })
})

describe('the Name column width', () => {
  const at = (room: number, others: number, own: number | null = null) =>
    nameWidth({ room, others, own, viewport: 2560 })

  it('takes the room the other columns leave, between 240 and 480', () => {
    expect(at(2000, 500)).toBe(480)
    expect(at(1000, 640)).toBe(360)
    expect(at(1000, 900)).toBe(240)
  })
  it('lets a width the owner set pass the automatic limits', () => {
    expect(at(2400, 500, 900)).toBe(900)
    expect(at(2400, 500, 100)).toBe(240)
    expect(at(2400, 500, 5000)).toBe(1600)
  })
  it('keeps a strip of the table free of the sticky column', () => {
    expect(at(1000, 500, 1600)).toBe(800)
    expect(nameLimit(1000)).toBe(800)
  })
  it('ignores the owner width in a narrow table', () => {
    const phone = { room: 390, others: 500, viewport: 390 }
    expect(nameWidth({ ...phone, own: 900 })).toBe(nameWidth({ ...phone, own: null }))
    expect(nameWidth({ ...phone, own: null })).toBe(169)
  })
  it('is saved only by a resize: imported name entries do not count', () => {
    const name = { field: 'name', hidden: true, width: 100, calc: null }
    expect(savedNameWidth([name])).toBeNull()
    expect(savedNameWidth([{ ...name, width: 700, fixed: true }])).toBe(700)
    expect(savedNameWidth([])).toBeNull()
  })
})
