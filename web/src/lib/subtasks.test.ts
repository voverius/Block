import { describe, expect, it } from 'vitest'
import { subtaskPosition } from './subtasks'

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
