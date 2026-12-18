import { describe, expect, it } from 'vitest'
import { partitionTasks, searchAll, sortTasks } from './panel'
import type { Container, Item } from './types'

const it_ = (id: string, extra: Partial<Item> = {}): Item => ({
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
const ct = (id: string, name: string, parent: string | null = null, extra = {}): Container => ({
  id,
  name,
  parent_id: parent,
  color: null,
  position: 0,
  archived: 0,
  source_kind: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...extra,
})

describe('partitionTasks', () => {
  const now = 1000
  const items = [
    it_('none'),
    it_('done', { status: 'complete' }),
    it_('late', { start_at: 100, due_at: 500 }),
    it_('lateDone', { due_at: 500, status: 'complete' }),
    it_('future', { start_at: 2000, due_at: 3000 }),
    it_('arch', { archived: 1 }),
    it_('del', { deleted_at: 3 }),
    it_('other', { container_id: 'zz' }),
  ]
  it('splits unscheduled (closed included) from open overdue', () => {
    const p = partitionTasks(items, new Set(['l']), now)
    expect(p.unscheduled.map((i) => i.id).sort()).toEqual(['done', 'none'])
    expect(p.overdue.map((i) => i.id)).toEqual(['late'])
  })
  it('treats a null scope as everything live', () => {
    const p = partitionTasks(items, null, now)
    expect(p.unscheduled.map((i) => i.id)).toContain('other')
  })
})

describe('sortTasks', () => {
  const list = [
    it_('b', { name: 'Bravo', status: 'complete', created_at: 3 }),
    it_('a', { name: 'alpha', status: 'todo', created_at: 2 }),
    it_('c', { name: 'Charlie', status: 'in_progress', created_at: 1 }),
  ]
  it('sorts by status order then name', () => {
    expect(sortTasks(list, 'status', 'asc').map((i) => i.id)).toEqual(['a', 'c', 'b'])
    expect(sortTasks(list, 'status', 'desc').map((i) => i.id)).toEqual(['b', 'c', 'a'])
  })
  it('sorts by name ignoring case and by creation', () => {
    expect(sortTasks(list, 'name', 'asc').map((i) => i.id)).toEqual(['a', 'b', 'c'])
    expect(sortTasks(list, 'created', 'desc').map((i) => i.id)).toEqual(['b', 'a', 'c'])
  })
  it('sorts by priority, urgent first and unset last', () => {
    const p = [
      it_('n', { priority: null }),
      it_('low', { priority: 4 }),
      it_('urg', { priority: 1 }),
    ]
    expect(sortTasks(p, 'priority', 'asc').map((i) => i.id)).toEqual(['urg', 'low', 'n'])
  })
})

describe('searchAll', () => {
  const containers = [
    ct('w', 'Work'),
    ct('l', 'Time Blocking', 'w'),
    ct('gone', 'Work old', null, { deleted_at: 1 }),
  ]
  const items = [
    it_('1', { name: 'Gym 2024' }),
    it_('2', { name: 'Write report' }),
    it_('3', { name: 'work plan', deleted_at: 5 }),
    it_('4', { name: 'Workout' }),
  ]
  it('finds tasks and containers, ignoring deleted ones, case-insensitively', () => {
    const r = searchAll('wor', items, containers)
    expect(r.map((x) => `${x.kind}:${x.id}`)).toEqual(['container:w', 'item:4'])
  })
  it('ranks prefix matches before substring matches and matches every word', () => {
    const r = searchAll('report write', items, containers)
    expect(r.map((x) => x.id)).toEqual(['2'])
    expect(searchAll('gym', items, containers)[0]?.label).toBe('Gym 2024')
  })
  it('returns nothing for an empty query and caps the result', () => {
    expect(searchAll('  ', items, containers)).toEqual([])
    const many = Array.from({ length: 50 }, (_, i) => it_(`m${i}`, { name: `task ${i}` }))
    expect(searchAll('task', many, [ct('l', 'L')], 10)).toHaveLength(10)
  })
})
