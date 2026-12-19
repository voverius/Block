import { describe, expect, it } from 'vitest'
import { aggregate, defaultCards, exportRows, parseConfig, withLevels } from './reportCards'
import { buildReport, NO_TASK_ID } from './report'
import type { Container, Item, TimeEntry } from './types'

const H = 3_600_000
const range = { from: 0, to: 100 * H }
const NOW = 200 * H

const cont = (id: string, parent: string | null, kind: Container['source_kind'], extra = {}) =>
  ({
    id,
    parent_id: parent,
    name: id,
    color: null,
    position: 0,
    archived: 0,
    source_kind: kind,
    created_at: 0,
    updated_at: 0,
    deleted_at: null,
    ...extra,
  }) as Container
const item = (id: string, container: string, extra: Partial<Item> = {}) =>
  ({
    id,
    container_id: container,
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
    created_at: 0,
    updated_at: 0,
    deleted_at: null,
    ...extra,
  }) as Item
const entry = (
  id: string,
  it: string | null,
  s: number,
  e: number | null,
  d: string | null = null,
) =>
  ({
    id,
    item_id: it,
    start_at: s,
    end_at: e,
    duration_ms: null,
    description: d,
    billable: 0,
    source: null,
    created_at: 0,
    updated_at: 0,
    deleted_at: null,
  }) as TimeEntry

const containers = [
  cont('Work', null, 'space'),
  cont('Rel', 'Work', 'folder'),
  cont('Hid', 'Work', 'folder', { hidden: 1 }),
  cont('Coding', 'Rel', 'list'),
  cont('Mgmt', 'Hid', 'list'),
  cont('Home', null, 'space'),
  cont('Gym', 'Home', 'list'),
]
const items = [
  item('a', 'Coding', { start_at: 1 * H, due_at: 3 * H }),
  item('sub', 'Coding', { parent_item_id: 'a' }),
  item('b', 'Mgmt'),
  item('g', 'Gym', { start_at: 5 * H, due_at: 6 * H }),
  item('gone', 'Gym', { deleted_at: 1 }),
]
const entries = [
  entry('e1', 'a', 1 * H, 2 * H, 'first'),
  entry('e2', 'sub', 2 * H, 4 * H),
  entry('e3', 'b', 10 * H, 11 * H),
  entry('e4', 'g', 20 * H, 20 * H + 1800_000),
  entry('e5', null, 30 * H, 31 * H),
  entry('e6', 'gone', 40 * H, 41 * H),
  entry('e7', 'a', 99 * H, 120 * H),
]
const data = { containers, items, entries }
const cfg = (l1: string, l2 = 'task', planned = false) =>
  parseConfig({ levels: [l1, l2], date: { kind: 'preset', preset: 'week' }, planned })
const row = <T extends { name: string }>(rows: T[], name: string): T =>
  rows.find((r) => r.name === name)!

describe('aggregation', () => {
  it('groups by space with No task and totals equal to the report tree', () => {
    const out = aggregate(data, range, cfg('space'), NOW)
    expect(out.rows.map((r) => [r.name, r.trackedMs / H])).toEqual([
      ['Work', 5],
      ['No task', 2],
      ['Home', 0.5],
    ])
    const tree = buildReport(data, range, NOW)
    expect(out.trackedMs).toBe(tree.reduce((a, n) => a + n.trackedMs, 0))
    expect(row(out.rows, 'Home').id).toBe('g:Home')
    expect(row(out.rows, 'Work')).toMatchObject({ spaceId: 'Work' })
  })
  it('groups by list with a Space / Folder path and hides hidden folders', () => {
    const out = aggregate(data, range, cfg('list'), NOW)
    expect(row(out.rows, 'Coding')).toMatchObject({ path: 'Work / Rel', trackedMs: 4 * H })
    expect(row(out.rows, 'Mgmt')).toMatchObject({ path: 'Work' })
    expect(row(out.rows, 'Gym')).toMatchObject({ path: 'Home' })
  })
  it('groups by folder and puts folderless lists under No folder', () => {
    const out = aggregate(data, range, cfg('folder'), NOW)
    expect(out.rows.map((r) => r.name).sort()).toEqual(['Hid', 'No folder', 'No task', 'Rel'])
    expect(row(out.rows, 'No folder').trackedMs).toBe(H / 2)
  })
  it('drills down list to task to time entries', () => {
    const out = aggregate(data, range, cfg('list'), NOW)
    const coding = row(out.rows, 'Coding')
    expect(coding.children.map((c) => [c.name, c.trackedMs / H])).toEqual([
      ['a', 2],
      ['sub', 2],
    ])
    const a = row(coding.children, 'a')
    expect(a.children.map((e) => [e.name, e.kind])).toEqual([
      ['first', 'entry'],
      ['Time entry', 'entry'],
    ])
    expect(a.children[1]!.trackedMs).toBe(1 * H)
  })
  it('has no children with a None second level and lists tasks flat when grouped by task', () => {
    const none = aggregate(data, range, cfg('list', 'none'), NOW)
    expect(row(none.rows, 'Coding').children).toEqual([])
    const flat = aggregate(data, range, cfg('task'), NOW)
    expect(flat.rows.map((r) => r.name)).toEqual(['a', 'No task', 'sub', 'b', 'g'])
    expect(flat.rows.find((r) => r.id === NO_TASK_ID)!.children).toHaveLength(2)
    expect(flat.trackedMs).toBe(none.trackedMs)
  })
  it('counts planned timed blocks only when asked and keeps planned-only rows', () => {
    const off = aggregate(data, range, cfg('space'), NOW)
    expect(off.plannedMs).toBe(0)
    const on = aggregate(
      { ...data, entries: [entries[0]!] },
      range,
      cfg('space', 'task', true),
      NOW,
    )
    expect(on.plannedMs).toBe(3 * H)
    expect(on.rows.map((r) => [r.name, r.trackedMs / H, r.plannedMs / H])).toEqual([
      ['Work', 1, 2],
      ['Home', 0, 1],
    ])
  })
  it('shows an empty result for a range without time and drops deleted entries', () => {
    expect(aggregate(data, { from: 500 * H, to: 600 * H }, cfg('list'), NOW).rows).toEqual([])
    const del = [{ ...entries[2]!, deleted_at: 5 }]
    expect(aggregate({ ...data, entries: del }, range, cfg('list'), NOW).trackedMs).toBe(0)
  })
  it('exports the visible rows, expanded ones included', () => {
    const out = aggregate(data, range, cfg('list'), NOW)
    const lines = exportRows(out.rows, (id) => id === 'g:Coding')
    expect(lines.map((l) => [l[0], l[1]])).toContainEqual([1, 'sub'])
    expect(lines.some((l) => l[1] === 'first')).toBe(false)
  })
})

describe('card config', () => {
  it('repairs broken values and keeps level pairs valid', () => {
    expect(parseConfig(null)).toMatchObject({ levels: ['list', 'task'], planned: false })
    expect(parseConfig({ levels: ['nope'], date: { kind: 'range', from: 'x', to: 'y' } })).toEqual(
      parseConfig(null),
    )
    expect(parseConfig({ levels: ['task', 'task'] }).levels).toEqual(['task', 'none'])
    expect(withLevels(parseConfig(null), 'task', 'task').levels).toEqual(['task', 'none'])
  })
  it('seeds ClickUp default card set in order with stable ids', () => {
    const cards = defaultCards()
    expect(cards.map((c) => c.title).slice(0, 6)).toEqual([
      'This Month - Overall',
      'This Month - By Project',
      'This Week - Overall',
      'This Week - By Project',
      'Last Month - Overall',
      'Last Month - By Project',
    ])
    expect(cards).toHaveLength(20)
    expect(cards.at(-1)!.title).toBe('2021 - By Project')
    expect(cards[8]!.config.date).toEqual({ kind: 'range', from: '2026-01-01', to: '2026-12-31' })
    expect(new Set(cards.map((c) => c.id)).size).toBe(20)
    expect(defaultCards()[0]!.id).toBe(cards[0]!.id)
  })
})
