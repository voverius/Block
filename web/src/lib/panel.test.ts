import { describe, expect, it } from 'vitest'
import { searchAll } from './panel'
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
