import { describe, expect, it } from 'vitest'
import { parentCandidates, subtaskPosition, subtaskProgress, wouldCycle } from './subtasks'

const kid = (id: string, position: number, parent = 'p') => ({
  id,
  parent_item_id: parent,
  position,
})

describe('subtaskPosition', () => {
  const kids = [kid('a', 1), kid('b', 2), kid('c', 3), kid('z', 1, 'other')]
  it('puts a task between two siblings', () => {
    expect(subtaskPosition(kids, 'c', 'a', 'after')).toBe(1.5)
    expect(subtaskPosition(kids, 'c', 'b', 'before')).toBe(1.5)
  })
  it('goes before the first and after the last', () => {
    expect(subtaskPosition(kids, 'c', 'a', 'before')).toBe(0)
    expect(subtaskPosition(kids, 'a', 'c', 'after')).toBe(4)
  })
  it('is null for no change, itself or a task of another parent', () => {
    expect(subtaskPosition(kids, 'b', 'a', 'after')).toBeNull()
    expect(subtaskPosition(kids, 'b', 'c', 'before')).toBeNull()
    expect(subtaskPosition(kids, 'a', 'a', 'after')).toBeNull()
    expect(subtaskPosition(kids, 'a', 'z', 'after')).toBeNull()
  })
})

const task = (id: string, parent: string | null, extra: Record<string, unknown> = {}) => ({
  id,
  parent_item_id: parent,
  container_id: 'l',
  status: 'todo',
  archived: 0,
  deleted_at: null as number | null,
  ...extra,
})

describe('change parent', () => {
  // a > b > c, d alone, e in another list
  const items = [
    task('a', null),
    task('b', 'a'),
    task('c', 'b'),
    task('d', null),
    task('e', null, { container_id: 'other' }),
    task('gone', null, { deleted_at: 5 }),
  ]
  it('detects a parent that is the task itself or one of its subtasks', () => {
    expect(wouldCycle(items, 'a', 'a')).toBe(true)
    expect(wouldCycle(items, 'a', 'c')).toBe(true)
    expect(wouldCycle(items, 'c', 'a')).toBe(false)
    expect(wouldCycle(items, 'b', 'd')).toBe(false)
  })
  it('survives a parent loop already in the data', () => {
    const loop = [task('x', 'y'), task('y', 'x'), task('z', null)]
    expect(wouldCycle(loop, 'z', 'x')).toBe(false)
  })
  it('offers live tasks of the same list outside the subtree', () => {
    expect(parentCandidates(items, 'a').map((i) => i.id)).toEqual(['d'])
    expect(parentCandidates(items, 'c').map((i) => i.id)).toEqual(['a', 'b', 'd'])
    expect(parentCandidates(items, 'missing')).toEqual([])
  })
})

describe('subtaskProgress', () => {
  it('counts closed and open subtasks at every depth, skipping archived and deleted', () => {
    const items = [
      task('p', null),
      task('a', 'p', { status: 'complete' }),
      task('b', 'p'),
      task('c', 'b', { status: 'complete' }),
      task('x', 'p', { archived: 1 }),
      task('y', 'p', { deleted_at: 3 }),
      task('other', 'q'),
    ]
    const closed = (s: string) => s === 'complete'
    expect(subtaskProgress(items, 'p', closed)).toEqual({ done: 2, total: 3, open: 1 })
    expect(subtaskProgress(items, 'b', closed)).toEqual({ done: 1, total: 1, open: 0 })
    expect(subtaskProgress(items, 'a', closed)).toEqual({ done: 0, total: 0, open: 0 })
  })
})
