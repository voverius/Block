import { describe, expect, it } from 'vitest'
import { groupByStatus } from './list'
import type { Item } from './types'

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

describe('groupByStatus', () => {
  const rows = [
    it_('p', { status: 'in_progress', position: 2 }),
    it_('k1', { parent_item_id: 'p', status: 'complete' }),
    it_('k2', { parent_item_id: 'p', position: 1 }),
    it_('g', { parent_item_id: 'k2' }),
    it_('t', { position: 1 }),
    it_('orphan', { parent_item_id: 'gone', status: 'cancelled' }),
  ]
  it('groups top level tasks by status in picker order, children stay under their parent', () => {
    const g = groupByStatus(rows)
    expect(g.map((x) => [x.status, x.roots.map((r) => r.item.id)])).toEqual([
      ['todo', ['t']],
      ['in_progress', ['p']],
      ['cancelled', ['orphan']],
    ])
    const p = g[1]!.roots[0]!
    expect(p.children.map((c) => c.item.id)).toEqual(['k1', 'k2'])
    expect(p.children[1]!.children.map((c) => c.item.id)).toEqual(['g'])
    expect(p.count).toBe(3)
  })
})
