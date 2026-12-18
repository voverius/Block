import { describe, expect, it } from 'vitest'
import {
  archivedIds, buildContainerTree, containerPath, descendantIds, spaceOf,
} from './tree'
import type { Container } from './types'

const c = (id: string, parent: string | null, extra: Partial<Container> = {}): Container => ({
  id, parent_id: parent, name: id, color: null, position: 0, archived: 0, source_kind: null,
  created_at: 1, updated_at: 1, deleted_at: null, ...extra,
})
const all = [c('w', null, { color: '#111111' }), c('f', 'w'), c('l', 'f'), c('s', null)]

describe('container tree', () => {
  it('finds the top level space', () => {
    expect(spaceOf(all, 'l')?.id).toBe('w')
    expect(spaceOf(all, 's')?.id).toBe('s')
    expect(spaceOf(all, 'nope')).toBeUndefined()
  })
  it('survives parent cycles', () => {
    const cyc = [c('a', 'b'), c('b', 'a')]
    expect(spaceOf(cyc, 'a')).toBeDefined()
  })
  it('lists descendants', () => {
    expect([...descendantIds(all, 'w')].sort()).toEqual(['f', 'l'])
    expect(descendantIds(all, 'l').size).toBe(0)
  })
  it('builds the path', () => {
    expect(containerPath(all, 'l')).toEqual(['w', 'f', 'l'])
  })
  it('keeps the import order when positions tie, whatever the names', () => {
    const list = [
      c('0192-b', null, { name: 'Sabbath' }), c('0192-a', null, { name: 'Work' }),
      c('0192-c', null, { name: 'Personal' }),
    ]
    expect(buildContainerTree(list, false).map((n) => n.container.name)).toEqual([
      'Work', 'Sabbath', 'Personal',
    ])
  })
  it('nests, sorts by position then id, hides archived and deleted', () => {
    const list = [
      c('b', null, { position: 2 }), c('a', null, { position: 2 }), c('z', null, { position: 1 }),
      c('a1', 'a', { archived: 1 }), c('a2', 'a'), c('gone', 'a', { deleted_at: 5 }),
    ]
    const t = buildContainerTree(list, false)
    expect(t.map((n) => n.container.id)).toEqual(['z', 'a', 'b'])
    expect(t[1]?.children.map((n) => n.container.id)).toEqual(['a2'])
    const withArchived = buildContainerTree(list, true)
    expect(withArchived[1]?.children.map((n) => n.container.id)).toEqual(['a1', 'a2'])
  })
  it('hides the children of an archived container', () => {
    const t = buildContainerTree([c('a', null, { archived: 1 }), c('b', 'a')], false)
    expect(t).toEqual([])
  })
  it('treats everything under an archived container as archived', () => {
    const list = [c('a', null, { archived: 1 }), c('b', 'a'), c('c', null)]
    expect([...archivedIds(list)].sort()).toEqual(['a', 'b'])
  })
})
