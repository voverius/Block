import { describe, expect, it } from 'vitest'
import {
  buildGroups,
  calculate,
  isCollapsed,
  parseView,
  pickView,
  shownColumns,
  viewsOf,
  type BuildOptions,
  type Data,
} from './views'
import type { FieldDef, Item, View } from './types'
import type { StatusRow } from './status'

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
  row('complete', 'done', 2),
  row('cancelled', 'closed', 3),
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
  it('keeps the first open status as an empty group and hides the empty closed ones', () => {
    const groups = buildGroups(rows, opts())
    expect(groups.map((g) => [g.key, g.roots.length])).toEqual([
      ['to do', 0],
      ['in progress', 2],
    ])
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
  it('promotes a matching subtask of a filtered out parent', () => {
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
    ]
    const groups = buildGroups(rows, opts(s))
    expect(groups.flatMap(ids)).toEqual(['k'])
  })
  it('searches by name', () => {
    const groups = buildGroups([item('alpha'), item('beta')], opts(settings(), { search: 'bet' }))
    expect(groups.flatMap(ids)).toEqual(['beta'])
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
  it('orders views by position, skips calendars and picks the remembered one', () => {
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
    expect(list.map((v) => v.id)).toEqual(['a', 'b'])
    expect(pickView(list, 'b')?.id).toBe('b')
    expect(pickView(list, 'gone')?.id).toBe('a')
    expect(pickView([], null)).toBeNull()
  })
  it('keeps the saved column order and hides hidden columns unless switched on', () => {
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
    expect(shownColumns(v, defs, { dueDate: true }).map((c) => c.label)).toEqual([
      'Price',
      'Due date',
      'Start date',
    ])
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
  it('sums a formula from each row own tracked time, not the stored parent rollup', () => {
    const def = {
      id: 'price',
      type: 'formula',
      config: { formula: 'ROUND(TASK_TIME_TRACKED_HOURS * 50, 0)' },
    } as FieldDef
    const hours = (h: number) => h * 3_600_000
    const d: Data = {
      values: new Map([
        ['p|price', 1150],
        ['k|price', 1150],
      ]),
      defs: new Map([['price', def]]),
      tracked: new Map([
        ['k', hours(23)],
        ['x', hours(0.5)],
      ]),
    }
    const col = { field: 'cf:price', label: 'Price', kind: 'number', width: 1, calc: null } as const
    const rows = [item('p'), item('k', { parent_item_id: 'p' }), item('x')]
    expect(calculate('sum', col, rows, d)).toBe(1150 + 25)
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
