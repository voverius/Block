import { describe, expect, it } from 'vitest'
import {
  archivedIds,
  buildContainerTree,
  canCreate,
  containerContents,
  containerKind,
  containerLabel,
  containerPath,
  descendantIds,
  hasSpaces,
  lacksLists,
  liveContainerIds,
  moveTargets,
  listColor,
  planMove,
  spaceOf,
} from './tree'
import type { Container } from './types'

const c = (id: string, parent: string | null, extra: Partial<Container> = {}): Container => ({
  id,
  parent_id: parent,
  name: id,
  color: null,
  position: 0,
  archived: 0,
  source_kind: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...extra,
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
      c('0192-b', null, { name: 'Sabbath' }),
      c('0192-a', null, { name: 'Work' }),
      c('0192-c', null, { name: 'Personal' }),
    ]
    expect(buildContainerTree(list).map((n) => n.container.name)).toEqual([
      'Work',
      'Sabbath',
      'Personal',
    ])
  })
  it('puts folders before lists inside a space, as the ClickUp sidebar does', () => {
    const list = [
      c('sp', null),
      c('list1', 'sp', { position: 1, source_kind: 'list' }),
      c('fold', 'sp', { position: 2, source_kind: 'folder' }),
      c('inner', 'fold'),
      c('bare', 'sp', { position: 3 }),
      c('kids', 'sp', { position: 4 }),
      c('k1', 'kids'),
    ]
    expect(buildContainerTree(list)[0]?.children.map((n) => n.container.id)).toEqual([
      'fold',
      'kids',
      'list1',
      'bare',
    ])
  })
  it('nests, sorts by position then id, hides archived and deleted', () => {
    const list = [
      c('b', null, { position: 2 }),
      c('a', null, { position: 2 }),
      c('z', null, { position: 1 }),
      c('a1', 'a', { archived: 1 }),
      c('a2', 'a'),
      c('gone', 'a', { deleted_at: 5 }),
    ]
    const t = buildContainerTree(list)
    expect(t.map((n) => n.container.id)).toEqual(['z', 'a', 'b'])
    expect(t[1]?.children.map((n) => n.container.id)).toEqual(['a2'])
  })
  it('hides the children of an archived container', () => {
    const t = buildContainerTree([c('a', null, { archived: 1 }), c('b', 'a')])
    expect(t).toEqual([])
  })
  it('hides ClickUp-hidden containers and everything below them', () => {
    const list = [c('s', null), c('h', 's', { hidden: 1 }), c('hl', 'h'), c('v', 's')]
    expect(buildContainerTree(list)[0]?.children.map((n) => n.container.id)).toEqual(['v'])
  })
  it('treats everything under an archived container as archived', () => {
    const list = [c('a', null, { archived: 1 }), c('b', 'a'), c('c', null)]
    expect([...archivedIds(list)].sort()).toEqual(['a', 'b'])
  })
})

describe('sidebar helpers', () => {
  const t = (id: string, parent: string | null, position: number, extra: Partial<Container> = {}) =>
    c(id, parent, { position, ...extra })
  const tree = [
    t('w', null, 1),
    t('p', null, 2),
    t('f', 'w', 1, { source_kind: 'folder' }),
    t('l1', 'f', 1, { source_kind: 'list' }),
    t('l2', 'f', 2, { source_kind: 'list' }),
    t('l3', 'w', 2, { source_kind: 'list' }),
  ]
  const patch = (r: ReturnType<typeof planMove>) =>
    Object.fromEntries((r ?? []).map((p) => [p.id, [p.parent_id, p.position]]))

  it('reorders before and after a sibling', () => {
    expect(patch(planMove(tree, 'l2', 'l1', 'before'))).toEqual({ l2: ['f', 1], l1: ['f', 2] })
    expect(patch(planMove(tree, 'l1', 'l2', 'after'))).toEqual({ l2: ['f', 1], l1: ['f', 2] })
  })
  it('moves into another container as the last child', () => {
    expect(patch(planMove(tree, 'l3', 'f', 'inside'))).toEqual({ l3: ['f', 3] })
  })
  it('moves between parents and renumbers the target siblings', () => {
    expect(patch(planMove(tree, 'l1', 'l3', 'before'))).toEqual({ l1: ['w', 2], l3: ['w', 3] })
  })
  it('keeps spaces at the top and lists out of the top level', () => {
    expect(planMove(tree, 'w', 'p', 'inside')).toBeNull()
    expect(planMove(tree, 'l1', 'w', 'before')).toBeNull()
    expect(patch(planMove(tree, 'p', 'w', 'before'))).toEqual({ p: [null, 1], w: [null, 2] })
  })
  it('refuses to move a container into itself or its own subtree', () => {
    expect(planMove(tree, 'f', 'l1', 'inside')).toBeNull()
    expect(planMove(tree, 'f', 'f', 'after')).toBeNull()
  })
  it('returns nothing when the position does not change', () => {
    expect(planMove(tree, 'l1', 'l2', 'before')).toEqual([])
  })

  it('lists live containers and labels them by path', () => {
    const gone = [...tree, t('x', 'w', 9, { deleted_at: 3 }), t('y', 'x', 1)]
    const live = liveContainerIds(gone)
    expect(live.has('l1')).toBe(true)
    expect(live.has('x')).toBe(false)
    expect(live.has('y')).toBe(false)
    expect(containerLabel(tree, 'l1')).toBe('w / f / l1')
  })
})

describe('container kinds', () => {
  it('knows a space, a folder and a list', () => {
    expect(containerKind(c('s', null), true)).toBe('space')
    expect(containerKind(c('f', 's', { source_kind: 'folder' }), false)).toBe('folder')
    expect(containerKind(c('l', 's', { source_kind: 'list' }), false)).toBe('list')
    expect(containerKind(c('x', 's'), true)).toBe('folder')
    expect(containerKind(c('y', 's'), false)).toBe('list')
  })
  it('lets spaces hold folders and lists, folders hold lists, lists hold nothing', () => {
    expect(canCreate('space', 'folder')).toBe(true)
    expect(canCreate('space', 'list')).toBe(true)
    expect(canCreate('folder', 'list')).toBe(true)
    expect(canCreate('folder', 'folder')).toBe(false)
    expect(canCreate('list', 'list')).toBe(false)
    expect(canCreate('list', 'folder')).toBe(false)
  })
})

describe('containerContents', () => {
  const all = [
    c('s', null),
    c('f', 's', { source_kind: 'folder' }),
    c('l1', 'f', { source_kind: 'list' }),
    c('l2', 's', { source_kind: 'list' }),
    c('gone', 's', { source_kind: 'list', deleted_at: 5 }),
    c('other', null),
  ]
  const item = (id: string, container_id: string, deleted_at: number | null = null) =>
    ({ id, container_id, deleted_at }) as never
  const items = [
    item('a', 'l1'),
    item('b', 'l1'),
    item('c', 'l2'),
    item('d', 'l1', 9),
    item('e', 'gone'),
    item('z', 'other'),
  ]
  it('counts the folders, lists and live tasks below a container', () => {
    expect(containerContents(all, items, 's')).toEqual({ folders: 1, lists: 2, tasks: 3 })
    expect(containerContents(all, items, 'f')).toEqual({ folders: 0, lists: 1, tasks: 2 })
  })
  it('counts the tasks of a list itself', () => {
    expect(containerContents(all, items, 'l1')).toEqual({ folders: 0, lists: 0, tasks: 2 })
    expect(containerContents(all, items, 'other')).toEqual({ folders: 0, lists: 0, tasks: 1 })
  })
})

describe('container move targets', () => {
  it('offers no archived, hidden or deleted branch, nor the container or its descendants', () => {
    const list = [
      c('s', null),
      c('f', 's'),
      c('fl', 'f'),
      c('a', 's', { archived: 1 }),
      c('al', 'a'),
      c('h', 's', { hidden: 1 }),
      c('hl', 'h'),
      c('d', 's', { deleted_at: 3 }),
      c('o', 's'),
    ]
    expect(moveTargets(list, 'f').map((x) => x.id)).toEqual(['s', 'o'])
  })
})

describe('listColor', () => {
  const rows = [c('s', null, { color: '#12A594' }), c('f', 's'), c('l', 'f', { color: '#FF0000' })]
  it('is the list own colour, else its space colour', () => {
    expect(listColor(rows, 'l')).toBe('#FF0000')
    expect(listColor(rows, 'f')).toBe('#12A594')
  })
  it('is null for an unknown list', () => {
    expect(listColor(rows, 'x')).toBeNull()
  })
})

describe('hasSpaces', () => {
  it('is false for a new person and after the last space is deleted', () => {
    expect(hasSpaces([])).toBe(false)
    expect(hasSpaces([c('s', null, { deleted_at: 2 })])).toBe(false)
  })
  it('counts an archived space', () => {
    expect(hasSpaces([c('s', null, { archived: 1 })])).toBe(true)
  })
})

describe('lacksLists', () => {
  const space = c('s', null)
  const folder = c('f', 's', { source_kind: 'folder' })
  const list = c('l', 'f', { source_kind: 'list' })
  it('is true for a space or folder with no list anywhere below', () => {
    expect(lacksLists([space], 's')).toBe(true)
    expect(lacksLists([space, folder], 's')).toBe(true)
    expect(lacksLists([space, folder], 'f')).toBe(true)
    expect(lacksLists([space, { ...list, parent_id: 's', deleted_at: 2 }], 's')).toBe(true)
  })
  it('is false when a list is below, also an archived one', () => {
    expect(lacksLists([space, folder, list], 's')).toBe(false)
    expect(lacksLists([space, folder, { ...list, archived: 1 }], 'f')).toBe(false)
  })
  it('is false for a list, and for a location that is gone, deleted or archived', () => {
    expect(lacksLists([space, folder, list], 'l')).toBe(false)
    expect(lacksLists([space], 'gone')).toBe(false)
    expect(lacksLists([{ ...space, deleted_at: 2 }, folder], 'f')).toBe(false)
    expect(lacksLists([{ ...space, archived: 1 }], 's')).toBe(false)
  })
})
