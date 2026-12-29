import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setZone } from './zone'
import {
  buildReport,
  entryTrackedMs,
  flattenReport,
  NO_TASK_ID,
  overlapMs,
  plannedMs,
  rangeFor,
} from './report'
import type { Container, Item, TimeEntry } from './types'

const H = 3_600_000
const range = { from: 10 * H, to: 20 * H }

const entry = (id: string, item: string | null, s: number, e: number | null): TimeEntry => ({
  id,
  item_id: item,
  start_at: s,
  end_at: e,
  duration_ms: null,
  description: null,
  billable: 0,
  source: null,
  created_at: 0,
  updated_at: 0,
  deleted_at: null,
})
const cont = (id: string, parent: string | null, extra: Partial<Container> = {}): Container => ({
  id,
  parent_id: parent,
  name: id,
  color: null,
  position: 0,
  archived: 0,
  source_kind: null,
  created_at: 0,
  updated_at: 0,
  deleted_at: null,
  ...extra,
})
const item = (id: string, container: string, extra: Partial<Item> = {}): Item => ({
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
})

describe('overlap maths', () => {
  it('computes interval overlap', () => {
    expect(overlapMs(0, 10, 5, 20)).toBe(5)
    expect(overlapMs(0, 10, 10, 20)).toBe(0)
    expect(overlapMs(0, 10, 20, 30)).toBe(0)
    expect(overlapMs(0, 100, 10, 20)).toBe(10)
  })
  it('clips entries crossing either range edge', () => {
    expect(entryTrackedMs(entry('a', 'i', 8 * H, 12 * H), range, 99 * H)).toBe(2 * H)
    expect(entryTrackedMs(entry('a', 'i', 18 * H, 23 * H), range, 99 * H)).toBe(2 * H)
    expect(entryTrackedMs(entry('a', 'i', 1 * H, 5 * H), range, 99 * H)).toBe(0)
  })
  it('counts a running timer up to now', () => {
    expect(entryTrackedMs(entry('a', 'i', 14 * H, null), range, 15 * H)).toBe(H)
    expect(entryTrackedMs(entry('a', 'i', 14 * H, null), range, 30 * H)).toBe(6 * H)
  })
  it('ignores deleted entries', () => {
    expect(entryTrackedMs({ ...entry('a', 'i', 11 * H, 12 * H), deleted_at: 1 }, range, 0)).toBe(0)
  })
  it('measures planned time as block overlap', () => {
    expect(plannedMs(item('i', 'c', { start_at: 9 * H, due_at: 11 * H }), range)).toBe(H)
    expect(plannedMs(item('i', 'c', { start_at: 9 * H }), range)).toBe(0)
    const day = new Date(2026, 5, 1).getTime()
    const week = { from: day, to: day + 30 * 24 * H }
    expect(plannedMs(item('i', 'c', { start_at: day, due_at: day + 10 * 24 * H }), week)).toBe(0)
    expect(
      plannedMs(item('i', 'c', { start_at: day + 4 * H, due_at: day + 30 * 24 * H }), week),
    ).toBe(0)
    expect(
      plannedMs(item('i', 'c', { start_at: 11 * H, due_at: 13 * H, deleted_at: 1 }), range),
    ).toBe(0)
  })
})

describe('report rollup', () => {
  const containers = [cont('work', null), cont('proj', 'work'), cont('life', null)]
  const items = [
    item('t1', 'proj', { start_at: 10 * H, due_at: 12 * H }),
    item('sub', 'proj', { parent_item_id: 't1' }),
    item('t2', 'life', { start_at: 14 * H, due_at: 15 * H }),
    item('idle', 'life'),
  ]
  const entries = [
    entry('e1', 't1', 10 * H, 11 * H),
    entry('e2', 'sub', 11 * H, 13 * H),
    entry('e3', 't2', 14 * H, 14 * H + 30 * 60_000),
    entry('e4', null, 10 * H, 11 * H),
  ]
  const tree = buildReport({ containers, items, entries }, range, 99 * H)

  it('rolls tracked and planned time up through every level', () => {
    const work = tree.find((n) => n.id === 'work')!
    expect(work.trackedMs).toBe(3 * H)
    expect(work.plannedMs).toBe(2 * H)
    const proj = work.children[0]!
    expect(proj.id).toBe('proj')
    expect(proj.trackedMs).toBe(3 * H)
    const t1 = proj.children[0]!
    expect(t1).toMatchObject({ id: 't1', kind: 'item', trackedMs: 3 * H, ownTrackedMs: H })
    expect(t1.children[0]).toMatchObject({ id: 'sub', trackedMs: 2 * H })
  })
  it('orders by tracked time, drops empty nodes and computes shares of the parent', () => {
    expect(tree.map((n) => n.id)).toEqual(['work', NO_TASK_ID, 'life'])
    const life = tree[2]!
    expect(life.children.map((n) => n.id)).toEqual(['t2'])
    expect(tree[0]!.pct).toBeCloseTo(3 / 4.5)
    expect(tree[0]!.children[0]!.pct).toBeCloseTo(1)
  })
  it('flattens only expanded nodes with depth', () => {
    const flat = flattenReport(tree, new Set(['work']))
    expect(flat.map((n) => [n.id, n.depth])).toEqual([
      ['work', 0],
      ['proj', 1],
      [NO_TASK_ID, 0],
      ['life', 0],
    ])
  })
  it('reports entries without a task under a No task root', () => {
    const none = tree.find((n) => n.id === NO_TASK_ID)!
    expect(none).toMatchObject({ name: 'No task', trackedMs: H, children: [] })
    expect(tree.reduce((a, n) => a + n.trackedMs, 0)).toBe(4.5 * H)
  })
})

describe('rangeFor', () => {
  const anchor = new Date(2026, 11, 18, 15, 30).getTime() // Friday
  it('week starts on Monday', () => {
    const r = rangeFor('week', anchor)
    expect(new Date(r.from)).toEqual(new Date(2026, 11, 14))
    expect(new Date(r.to)).toEqual(new Date(2026, 11, 21))
  })
  it('month and year', () => {
    expect(rangeFor('month', anchor)).toEqual({
      from: new Date(2026, 11, 1).getTime(),
      to: new Date(2027, 0, 1).getTime(),
    })
    expect(rangeFor('year', anchor)).toEqual({
      from: new Date(2026, 0, 1).getTime(),
      to: new Date(2027, 0, 1).getTime(),
    })
  })
})

describe('rangeFor in the Settings time zone', () => {
  beforeEach(() => setZone('Europe/Madrid'))
  afterEach(() => setZone(null))

  it('starts weeks, months and years at zone midnights', () => {
    expect(rangeFor('week', Date.UTC(2027, 0, 3, 23, 30))).toEqual({
      from: Date.UTC(2027, 0, 3, 23),
      to: Date.UTC(2027, 0, 10, 23),
    })
    expect(rangeFor('week', Date.UTC(2027, 0, 3, 20))).toEqual({
      from: Date.UTC(2026, 11, 27, 23),
      to: Date.UTC(2027, 0, 3, 23),
    })
    // New Year: Madrid is in 2027 at the first moment, still in 2026 at the second.
    const late = Date.UTC(2026, 11, 31, 23, 30)
    const evening = Date.UTC(2026, 11, 31, 20)
    expect(rangeFor('month', late)).toEqual({
      from: Date.UTC(2026, 11, 31, 23),
      to: Date.UTC(2027, 0, 31, 23),
    })
    expect(rangeFor('month', evening)).toEqual({
      from: Date.UTC(2026, 10, 30, 23),
      to: Date.UTC(2026, 11, 31, 23),
    })
    expect(rangeFor('year', late)).toEqual({
      from: Date.UTC(2026, 11, 31, 23),
      to: Date.UTC(2027, 11, 31, 23),
    })
    expect(rangeFor('year', evening)).toEqual({
      from: Date.UTC(2025, 11, 31, 23),
      to: Date.UTC(2026, 11, 31, 23),
    })
  })
})
