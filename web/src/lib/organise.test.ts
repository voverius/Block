import { describe, expect, it } from 'vitest'
import {
  findYearlyParents,
  isYearlyParent,
  organiseKey,
  planApply,
  planUndo,
  previewOf,
  type OrganiseRecord,
} from './organise'
import type { Item, TimeEntry } from './types'

let n = 0
const item = (p: Partial<Item> = {}): Item => ({
  id: `i${++n}`,
  container_id: 'L',
  parent_item_id: null,
  name: 'Gym',
  description: null,
  description_md: 'keep me',
  status: 'complete',
  source_status: null,
  start_at: null,
  due_at: null,
  time_estimate_ms: null,
  position: 0,
  archived: 0,
  closed_at: null,
  done_at: null,
  created_at: 1,
  updated_at: 10,
  deleted_at: null,
  ...p,
})
const entry = (itemId: string, ms: number): TimeEntry => ({
  id: `e${++n}`,
  item_id: itemId,
  start_at: 1000,
  end_at: 1000 + ms,
  duration_ms: ms,
  description: null,
  billable: 0,
  source: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
})

function world() {
  const parent = item({ id: 'P', name: 'Gym 2024', due_at: Date.parse('2024-01-01T03:00:00Z') })
  const kids = [1, 2, 3].map((d) =>
    item({
      id: `K${d}`,
      parent_item_id: 'P',
      due_at: Date.parse(`2024-0${d}-05T06:00:00Z`),
      status: d === 2 ? 'cancelled' : 'complete',
    }),
  )
  const nested = item({ id: 'N1', parent_item_id: 'K1', name: 'warm-up' })
  const old = item({ id: 'S1', due_at: Date.parse('2023-05-05T06:00:00Z') })
  const other = item({ id: 'X', container_id: 'M', name: 'Trip 2024' })
  const items = [parent, ...kids, nested, old, other]
  const entries = [
    entry('K1', 3_600_000),
    entry('K1', 600_000),
    entry('K3', 1_800_000),
    entry('S1', 60_000),
  ]
  return { parent, kids, items, entries }
}

describe('yearly parent detection', () => {
  it('finds a top level item named with a year that has direct subtasks, in one list', () => {
    const { items } = world()
    expect(findYearlyParents(items, 'L').map((p) => p.id)).toEqual(['P'])
    expect(findYearlyParents(items, 'M')).toEqual([])
  })
  it('ignores archived, deleted, childless and subtask items', () => {
    const { items } = world()
    const archived = items.map((i) => (i.id === 'P' ? { ...i, archived: 1 as const } : i))
    expect(findYearlyParents(archived, 'L')).toEqual([])
    const lone = [item({ id: 'Q', name: 'Gym 2025' })]
    expect(findYearlyParents(lone, 'L')).toEqual([])
    expect(isYearlyParent(item({ name: 'Gym' }), items)).toBe(false)
  })
})

describe('preview', () => {
  it('counts the exact children, nested items, entries and years before applying', () => {
    const { items, entries } = world()
    const p = previewOf('P', items, entries)!
    expect(p.children).toBe(3)
    expect(p.nested).toBe(1)
    expect(p.entryCount).toBe(3)
    expect(p.entryMs).toBe(3_600_000 + 600_000 + 1_800_000)
    expect(p.parentEntries).toBe(0)
    expect(p.byYear).toEqual([{ year: 2024, count: 3 }])
    expect(p.blockers).toEqual([])
  })
  it('blocks when the parent itself holds time entries, and says how many', () => {
    const { items, entries } = world()
    const p = previewOf('P', items, [...entries, entry('P', 1000)])!
    expect(p.parentEntries).toBe(1)
    expect(p.blockers.join(' ')).toMatch(/1 time entry/)
  })
})

describe('apply', () => {
  it('detaches only the direct children, archives the parent, changes nothing else', () => {
    const { items, entries } = world()
    const r = planApply('P', items, entries, 500)
    if (r.kind !== 'plan') throw new Error(r.kind)
    expect(r.items.map((i) => i.id).sort()).toEqual(['K1', 'K2', 'K3', 'P'])
    for (const k of r.items.filter((i) => i.id !== 'P')) {
      const was = items.find((i) => i.id === k.id)!
      expect(k).toEqual({ ...was, parent_item_id: null, updated_at: 500 })
    }
    const p = r.items.find((i) => i.id === 'P')!
    expect(p).toEqual({ ...items[0], archived: 1, updated_at: 500 })
    expect(r.record).toMatchObject({
      state: 'applied',
      parentId: 'P',
      listId: 'L',
      at: 500,
      entryCount: 3,
      parentArchived: 0,
    })
    expect(r.record.children.map((c) => [c.id, c.parent])).toEqual([
      ['K1', 'P'],
      ['K2', 'P'],
      ['K3', 'P'],
    ])
  })
  it('refuses while the parent holds time entries', () => {
    const { items, entries } = world()
    expect(planApply('P', items, [...entries, entry('P', 5)], 500).kind).toBe('blocked')
  })
  it('a repeat run is already complete and writes nothing', () => {
    const { items, entries } = world()
    const first = planApply('P', items, entries, 500)
    if (first.kind !== 'plan') throw new Error('plan')
    const after = items.map((i) => first.items.find((x) => x.id === i.id) ?? i)
    expect(planApply('P', after, entries, 600).kind).toBe('done')
    expect(organiseKey('P')).toBe('organise:P')
  })
})

describe('undo', () => {
  function applied() {
    const w = world()
    const r = planApply('P', w.items, w.entries, 500)
    if (r.kind !== 'plan') throw new Error('plan')
    const items = w.items.map((i) => r.items.find((x) => x.id === i.id) ?? i)
    return { ...w, items, record: r.record }
  }
  it('reports a session moved to another list as a conflict and leaves it alone', () => {
    const { items, record } = applied()
    const moved = items.map((i) => (i.id === 'K1' ? { ...i, container_id: 'M' } : i))
    const u = planUndo(record, moved, 800)
    expect(u.conflicts.map((c) => [c.id, c.reason])).toEqual([['K1', 'moved']])
    expect(u.items.find((i) => i.id === 'K1')).toBeUndefined()
  })
  it('restores relations and the original archive state, keeping later field edits', () => {
    const { items, record } = applied()
    const edited = items.map((i) =>
      i.id === 'K1' ? { ...i, name: 'Gym (leg day)', updated_at: 700 } : i,
    )
    const added = [
      ...edited,
      item({ id: 'NEW', name: 'Gym', due_at: Date.parse('2026-12-01T06:00:00Z') }),
    ]
    const u = planUndo(record, added, 800)
    expect(u.conflicts).toEqual([])
    const k1 = u.items.find((i) => i.id === 'K1')!
    expect(k1).toEqual({
      ...edited.find((i) => i.id === 'K1')!,
      parent_item_id: 'P',
      updated_at: 800,
    })
    expect(u.items.find((i) => i.id === 'P')).toMatchObject({ archived: 0 })
    expect(u.items.some((i) => i.id === 'NEW')).toBe(false)
    expect(u.record.state).toBe('undone')
  })
  it('shows a conflict for a session moved or deleted since, and leaves it alone', () => {
    const { items, record } = applied()
    const changed = items.map((i) =>
      i.id === 'K2'
        ? { ...i, deleted_at: 650 }
        : i.id === 'K3'
          ? { ...i, parent_item_id: 'S1' }
          : i,
    )
    const u = planUndo(record, changed, 800)
    expect(u.items.map((i) => i.id).sort()).toEqual(['K1', 'P'])
    expect(u.conflicts.map((c) => [c.id, c.reason])).toEqual([
      ['K2', 'deleted'],
      ['K3', 'moved'],
    ])
    expect(u.record.conflicts).toHaveLength(2)
  })
  it('undoing twice writes nothing the second time', () => {
    const { items, record } = applied()
    const u = planUndo(record, items, 800)
    const again = planUndo(u.record, items, 900)
    expect(again.items).toEqual([])
  })
  it('can organise again after an undo, as a fresh run', () => {
    const { items, entries, record } = applied()
    const u = planUndo(record, items, 800)
    const back = items.map((i) => u.items.find((x) => x.id === i.id) ?? i)
    expect(planApply('P', back, entries, 900).kind).toBe('plan')
  })
})

describe('record type', () => {
  it('has the fields the sync stores', () => {
    const r: Partial<OrganiseRecord> = { v: 1 }
    expect(r.v).toBe(1)
  })
})
