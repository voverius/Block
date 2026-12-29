import { describe, expect, it } from 'vitest'
import {
  moveColumn,
  orderColumns,
  placeColumn,
  setColumn,
  setFilters,
  setGrouping,
  setOptions,
  setShowClosed,
  setSorting,
} from './viewEdit'
import { parseView } from './views'

const raw = {
  columns: [
    { field: 'cf:p', hidden: false, width: 100, calc: 'sum' },
    { field: 'startDate', hidden: false, width: 105, calc: 'min' },
    { field: 'name', hidden: true, width: 350, calc: null },
  ],
  filters: { fields: [], op: 'AND', search: '', show_closed: false },
  grouping: { field: 'status', dir: -1, collapsed: ['1_Closed'] },
  settings: { show_subtasks: 2, show_closed_subtasks: true },
  sorting: [],
}
const parse = (settings: unknown) =>
  parseView({ id: 'v', name: 'v', type: 'list', position: 0, settings })

describe('editing saved view settings', () => {
  it('writes sort, grouping and filters in the shape parseView reads, keeping the rest', () => {
    let s = setSorting(raw, [{ field: 'dueDate', dir: -1 }])
    s = setGrouping(s, 'status', 1)
    s = setFilters(s, [{ field: 'status', op: 'EQ', values: ['review'] }])
    s = setShowClosed(s, true)
    const v = parse(s)
    expect(v.sorting).toEqual([{ field: 'dueDate', dir: -1 }])
    expect(v.grouping).toEqual({ field: 'status', dir: 1, collapsed: ['1_Closed'] })
    expect(v.filters.fields).toEqual([{ field: 'status', op: 'EQ', values: ['review'] }])
    expect(v.filters.showClosed).toBe(true)
    expect(v.showClosedSubtasks).toBe(true)
  })

  it('hides columns, sets calculations and moves columns', () => {
    const hidden = setColumn(raw, [], 'startDate', { hidden: true, calc: 'max' })
    expect(parse(hidden).columns[1]).toMatchObject({ hidden: true, calc: 'max' })
    expect(parse(moveColumn(raw, [], 'startDate', 'start')).columns.map((c) => c.field)).toEqual([
      'startDate',
      'cf:p',
      'name',
    ])
    expect(parse(moveColumn(raw, [], 'cf:p', 'end')).columns.map((c) => c.field)).toEqual([
      'startDate',
      'name',
      'cf:p',
    ])
  })

  it('saves the derived columns of a view that had none', () => {
    const shown = [{ field: 'dueDate', hidden: false, width: 105, calc: null }]
    expect(parse(setColumn({}, shown, 'dueDate', { calc: 'max' })).columns).toEqual([
      { field: 'dueDate', hidden: false, width: 105, calc: 'max' },
    ])
  })
})

describe('columns from the chooser, header drags and view options', () => {
  it('adds a column the view never saved and shows it', () => {
    const s = setColumn(raw, [], 'dueDate', { hidden: false })
    expect(parse(s).columns.at(-1)).toMatchObject({ field: 'dueDate', hidden: false })
    expect(parse(setColumn(raw, [], 'cf:p', { width: 220 })).columns[0]!.width).toBe(220)
  })

  it('places a dragged column before another or at the end', () => {
    const fields = (s: unknown) => parse(s).columns.map((c) => c.field)
    expect(fields(placeColumn(raw, [], 'name', 'cf:p'))).toEqual(['name', 'cf:p', 'startDate'])
    expect(fields(placeColumn(raw, [], 'cf:p', null))).toEqual(['startDate', 'name', 'cf:p'])
  })

  it('orders columns as the Fields panel lists them, adding fields shown from it', () => {
    const fields = (s: unknown) => parse(s).columns.map((c) => c.field)
    expect(fields(orderColumns(raw, [], ['startDate', 'dueDate', 'cf:p']))).toEqual([
      'startDate',
      'dueDate',
      'cf:p',
      'name',
    ])
  })

  it('saves how filter rows join and keeps it when only the rows change', () => {
    const f = { field: 'status', op: 'EQ', values: ['x'] }
    const or = setFilters(raw, [f], 'OR')
    expect(parse(or).filters.op).toBe('OR')
    expect(parse(setFilters(or, [])).filters.op).toBe('OR')
  })

  it('keeps other options when one changes', () => {
    const v = parse(setOptions(raw, { show_subtasks: 3, show_empty_statuses: true }))
    expect(v.showSubtasks).toBe(3)
    expect(v.showEmptyStatuses).toBe(true)
    expect(v.showClosedSubtasks).toBe(true)
  })
})
