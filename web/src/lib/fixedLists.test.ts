import { describe, expect, it } from 'vitest'
import { fixedListId, fixedRanks, missingFixed } from './fixedLists'
import { allDayLists, buildContainerTree, planMove } from './tree'
import type { Container } from './types'

const c = (id: string, parent: string | null, name: string, more: Partial<Container> = {}) =>
  ({
    id,
    parent_id: parent,
    name,
    color: null,
    position: 1,
    archived: 0,
    source_kind: parent ? 'list' : 'space',
    created_at: 5,
    updated_at: 5,
    deleted_at: null,
    ...more,
  }) as Container

const S = '01a289c0-0000-7000-8000-000000000001'

describe('compulsory lists', () => {
  it('are the ones directly in a space, whatever their case', () => {
    const all = [
      c('s', null, 'Personal'),
      c('r', 's', 'recurring '),
      c('f', 's', 'Life', { source_kind: 'folder' }),
      c('deep', 'f', 'Tasks'),
      c('tb', 's', 'Time Blocking'),
    ]
    expect([...fixedRanks(all)]).toEqual([['r', 1]])
  })
  it('are one each: the oldest of two with the same name', () => {
    const all = [
      c('s', null, 'P'),
      c('b', 's', 'Tasks', { created_at: 9 }),
      c('a', 's', 'Tasks', { created_at: 7 }),
    ]
    expect([...fixedRanks(all).keys()]).toEqual(['a'])
  })
  it('are added where missing, as old as the space and the same on each device', () => {
    const all = [c(S, null, 'Work'), c('r', S, 'Recurring')]
    const made = missingFixed(all, 99)
    expect(made).toMatchObject([
      { id: fixedListId(S, 'Tasks'), name: 'Tasks', parent_id: S, source_kind: 'list' },
    ])
    expect(made[0]!.updated_at).toBe(5)
    expect(missingFixed([...all, ...made], 99)).toEqual([])
  })
  it('come back after an older version deleted or archived them', () => {
    const id = fixedListId(S, 'Tasks')
    const all = [
      c(S, null, 'Work'),
      c(id, S, 'Tasks', { deleted_at: 8 }),
      c('r', S, 'Recurring', { archived: 1 }),
    ]
    expect(missingFixed(all, 99)).toMatchObject([
      { id, deleted_at: null, updated_at: 99 },
      { id: 'r', archived: 0, updated_at: 99 },
    ])
  })
  it('are not added to archived or deleted spaces', () => {
    const all = [c('a', null, 'A', { archived: 1 }), c('b', null, 'B', { deleted_at: 1 })]
    expect(missingFixed(all, 99)).toEqual([])
  })
  it('come first in their space and cannot be moved', () => {
    const all = [
      c('s', null, 'P'),
      c('f', 's', 'Life', { source_kind: 'folder', position: 0 }),
      c('tb', 's', 'Time Blocking', { position: 1 }),
      c('r', 's', 'Recurring', { position: 4 }),
      c('t', 's', 'Tasks', { position: 5 }),
    ]
    expect(buildContainerTree(all)[0]!.children.map((n) => n.container.id)).toEqual([
      't',
      'r',
      'f',
      'tb',
    ])
    expect(planMove(all, 't', 'f', 'inside')).toBeNull()
    expect(planMove(all, 'tb', 'f', 'inside')).not.toBeNull()
  })
  it('hold all-day tasks, with everything below one that is a folder', () => {
    const all = [
      c('s', null, 'P'),
      c('t', 's', 'Tasks', { source_kind: 'folder' }),
      c('in', 't', 'House'),
      c('tb', 's', 'Time Blocking'),
    ]
    expect([...allDayLists(all)].sort()).toEqual(['in', 't'])
  })
})
