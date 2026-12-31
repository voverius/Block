import { describe, expect, it } from 'vitest'
import { applyDrop, dropOnItem, keyDrop } from './sortable'

const lists = { a: ['1', '2', '3'], b: ['4'], c: [] as string[] }
const to = (list: string, index: number, replace = false) => ({ list, index, replace })

describe('sortable', () => {
  it('inserts by the nearer edge and replaces on the middle only where allowed', () => {
    expect(dropOnItem('a', 1, 0.1, true)).toEqual(to('a', 1))
    expect(dropOnItem('a', 1, 0.5, true)).toEqual(to('a', 1, true))
    expect(dropOnItem('a', 1, 0.9, true)).toEqual(to('a', 2))
    expect(dropOnItem('a', 1, 0.4, false)).toEqual(to('a', 1))
    expect(dropOnItem('a', 1, 0.6, false)).toEqual(to('a', 2))
  })

  it('moves within a list and across lists, empty ones too', () => {
    expect(applyDrop(lists, '1', to('a', 3)).a).toEqual(['2', '3', '1'])
    expect(applyDrop(lists, '3', to('a', 0)).a).toEqual(['3', '1', '2'])
    expect(applyDrop(lists, '2', to('c', 0))).toEqual({ a: ['1', '3'], b: ['4'], c: ['2'] })
  })

  it('adds an item from outside and puts one in another’s place', () => {
    expect(applyDrop(lists, 'new', to('a', 1)).a).toEqual(['1', 'new', '2', '3'])
    expect(applyDrop(lists, 'new', to('a', 1, true)).a).toEqual(['1', 'new', '3'])
    expect(applyDrop(lists, '1', to('a', 2, true)).a).toEqual(['2', '1'])
    expect(applyDrop(lists, '2', to('a', 1, true))).toBe(lists)
  })

  it('steps with the arrow keys and stops at the ends', () => {
    expect(keyDrop(lists, '2', 'ArrowDown')).toEqual(to('a', 3))
    expect(keyDrop(lists, '2', 'ArrowUp')).toEqual(to('a', 0))
    expect(keyDrop(lists, '3', 'ArrowRight')).toEqual(to('b', 1))
    expect(keyDrop(lists, '1', 'ArrowUp')).toBeNull()
    expect(keyDrop(lists, '1', 'ArrowLeft')).toBeNull()
    expect(keyDrop(lists, 'out', 'ArrowDown')).toBeNull()
  })
})
