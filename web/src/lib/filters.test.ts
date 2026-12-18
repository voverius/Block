import { describe, expect, it } from 'vitest'
import { filterCount, matchesFilters, type ViewFilters } from './filters'
import type { Container, Item } from './types'

const ct = (id: string, parent: string | null): Container => ({
  id,
  name: id,
  parent_id: parent,
  color: null,
  position: 0,
  archived: 0,
  source_kind: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
})
const it_ = (id: string, container: string, status: Item['status'] = 'todo') =>
  ({
    id,
    container_id: container,
    status,
  }) as Item
const containers = [ct('sp', null), ct('fold', 'sp'), ct('list', 'fold'), ct('other', null)]

describe('view filters', () => {
  it('keeps everything without filters', () => {
    const m = matchesFilters({ lists: null, statuses: null }, containers)
    expect(m(it_('a', 'list'))).toBe(true)
  })
  it('matches a location and everything inside it', () => {
    const m = matchesFilters({ lists: ['fold'], statuses: null }, containers)
    expect([m(it_('a', 'list')), m(it_('b', 'fold')), m(it_('c', 'other'))]).toEqual([
      true,
      true,
      false,
    ])
  })
  it('matches statuses and combines both with AND', () => {
    const f: ViewFilters = { lists: ['sp'], statuses: ['todo', 'in_progress'] }
    const m = matchesFilters(f, containers)
    expect([m(it_('a', 'list')), m(it_('b', 'list', 'complete')), m(it_('c', 'other'))]).toEqual([
      true,
      false,
      false,
    ])
    expect(filterCount(f)).toBe(2)
    expect(filterCount({ lists: [], statuses: null })).toBe(0)
  })
})
