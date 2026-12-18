import { describe, expect, it } from 'vitest'
import { flatten, moveTarget, progress, type CItem } from './checklist'

const it_ = (id: string, position: number, parent: string | null = null, done = 0): CItem => ({
  id,
  parent_id: parent,
  position,
  resolved: done as 0 | 1,
  name: id,
})

describe('checklist', () => {
  const items = [it_('b', 2), it_('a', 1), it_('a2', 2, 'a'), it_('a1', 1, 'a', 1)]
  it('flattens depth-first ordered by position', () => {
    expect(flatten(items).map((r) => [r.item.id, r.depth])).toEqual([
      ['a', 0],
      ['a1', 1],
      ['a2', 1],
      ['b', 0],
    ])
  })
  it('counts resolved over all items', () => {
    expect(progress(items)).toEqual({ done: 1, total: 4 })
  })
  it('places a dragged item between its new neighbours', () => {
    expect(moveTarget(items, 'b', null, 0)).toEqual({ parent_id: null, position: 0 })
    expect(moveTarget(items, 'b', null, 1)).toEqual({ parent_id: null, position: 2 })
    expect(moveTarget(items, 'b', 'a', 1)).toEqual({ parent_id: 'a', position: 1.5 })
    expect(moveTarget(items, 'b', 'a', 2)).toEqual({ parent_id: 'a', position: 3 })
  })
  it('refuses to move an item under itself', () => {
    expect(moveTarget(items, 'a', 'a2', 0)).toBeNull()
  })
})
