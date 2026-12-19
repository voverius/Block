import { describe, expect, it } from 'vitest'
import {
  dropStatus,
  edgeSpeed,
  dropsOnRelease,
  gestureOnMove,
  endPosition,
  inlineSubtaskBase,
  inlineSubtaskPosition,
  planBoardDrop,
  planDrop,
  zoneAt,
} from './listDnd'
import type { Item } from './types'

const item = (id: string, position: number, extra: Partial<Item> = {}): Item => ({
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
  position,
  archived: 0,
  closed_at: null,
  done_at: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...extra,
})

// a(1) [a1(1), a2(2) [a2x(1)]], b(2), c(3) in progress
const items = [
  item('a', 1),
  item('a1', 1, { parent_item_id: 'a' }),
  item('a2', 2, { parent_item_id: 'a' }),
  item('a2x', 1, { parent_item_id: 'a2' }),
  item('b', 2),
  item('c', 3, { status: 'in_progress', source_status: 'in progress' }),
]
const statusOf = (i: Item) => (i.status === 'todo' ? 'to do' : 'in progress')
const plan = (id: string, target: Parameters<typeof planDrop>[2], group: string | null = 'to do') =>
  planDrop(items, id, target, { groupStatus: group, statusOf })

describe('drop zones', () => {
  it('splits a row into before, inside (middle) and after', () => {
    expect(zoneAt(2, 36)).toBe('before')
    expect(zoneAt(18, 36)).toBe('inside')
    expect(zoneAt(34, 36)).toBe('after')
    expect(zoneAt(17, 36, false)).toBe('before')
    expect(zoneAt(19, 36, false)).toBe('after')
  })
})

describe('planning a drop', () => {
  it('reorders between siblings with a position between the neighbours', () => {
    expect(plan('b', { kind: 'row', id: 'a', zone: 'before' })).toEqual({
      patch: { parent_item_id: null, container_id: 'l', position: 0 },
      status: null,
    })
    expect(plan('a', { kind: 'row', id: 'b', zone: 'after' })?.patch.position).toBe(2.5)
  })

  it('changes nothing when the task already sits there', () => {
    expect(plan('b', { kind: 'row', id: 'a', zone: 'after' })).toBeNull()
    expect(plan('a1', { kind: 'row', id: 'a2', zone: 'before' })).toBeNull()
  })

  it('changes the status when dropped into another status group', () => {
    const r = plan('b', { kind: 'row', id: 'c', zone: 'after' }, 'in progress')
    expect(r?.status).toBe('in progress')
    expect(r?.patch.position).toBe(4)
    const end = plan('c', { kind: 'end', container: 'l' }, 'to do')
    expect(end).toEqual({
      patch: { parent_item_id: null, container_id: 'l', position: 3 },
      status: 'to do',
    })
  })

  it('makes a task a subtask when dropped onto the middle of a row, keeping its status', () => {
    expect(plan('c', { kind: 'row', id: 'b', zone: 'inside' }, 'to do')).toEqual({
      patch: { parent_item_id: 'b', container_id: 'l', position: 3 },
      status: null,
    })
    expect(plan('b', { kind: 'row', id: 'a', zone: 'inside' })?.patch).toEqual({
      parent_item_id: 'a',
      container_id: 'l',
      position: 3,
    })
  })

  it('moves a subtask to the top level when dropped between top level rows', () => {
    const r = plan('a2x', { kind: 'row', id: 'b', zone: 'before' })
    expect(r?.patch).toEqual({ parent_item_id: null, container_id: 'l', position: 1.5 })
  })

  it('refuses drops that would make a task its own ancestor', () => {
    expect(plan('a', { kind: 'row', id: 'a', zone: 'inside' })).toBeNull()
    expect(plan('a', { kind: 'row', id: 'a2', zone: 'inside' })).toBeNull()
    expect(plan('a', { kind: 'row', id: 'a2x', zone: 'after' })).toBeNull()
    expect(plan('a2', { kind: 'row', id: 'a2x', zone: 'inside' })).toBeNull()
  })

  it('takes the target list when the view spans several lists', () => {
    const more = [...items, item('z', 1, { container_id: 'm' })]
    const r = planDrop(more, 'b', { kind: 'row', id: 'z', zone: 'after' }, { groupStatus: null })
    expect(r?.patch).toEqual({ parent_item_id: null, container_id: 'm', position: 2 })
  })
})

describe('inline subtask entry', () => {
  it('puts new subtasks after the existing ones, in the order they were typed', () => {
    const base = inlineSubtaskBase(items, 'a', 99)
    const typed = [0, 1, 2].map((n) =>
      item(`new${n}`, inlineSubtaskPosition(base, n), { parent_item_id: 'a' }),
    )
    const kids = [...items, ...typed]
      .filter((i) => i.parent_item_id === 'a')
      .sort((x, y) => x.position - y.position)
      .map((i) => i.id)
    expect(kids).toEqual(['a1', 'a2', 'new0', 'new1', 'new2'])
  })

  it('starts from the current time for a parent without subtasks', () => {
    expect(inlineSubtaskBase(items, 'b', 99)).toBe(99)
  })
})

describe('status of a dropped-into group', () => {
  it('keeps native statuses and maps imported ones by their type', () => {
    expect(dropStatus('COMPLETE', [])).toEqual({ status: 'complete', source_status: null })
    expect(dropStatus('Cancelled', [])).toEqual({ status: 'cancelled', source_status: null })
    expect(dropStatus('in progress', [])).toEqual({ status: 'in_progress', source_status: null })
    const rows = [{ name: 'Shipped', type: 'closed' }]
    expect(dropStatus('shipped', rows)).toEqual({ status: 'complete', source_status: 'Shipped' })
    expect(dropStatus('Review', [])).toEqual({ status: 'todo', source_status: 'Review' })
  })
})

describe('pointer drag gestures', () => {
  it('starts a mouse drag after a small move and gives up a touch press that moves', () => {
    expect(gestureOnMove('mouse', 2)).toBe('wait')
    expect(gestureOnMove('mouse', 6)).toBe('start')
    expect(gestureOnMove('touch', 4)).toBe('wait')
    expect(gestureOnMove('touch', 12)).toBe('abort')
  })

  it('drops on release for a drag, and for a mouse that jumped there in one move', () => {
    expect(dropsOnRelease('mouse', true, 0)).toBe(true)
    expect(dropsOnRelease('mouse', false, 120)).toBe(true)
    expect(dropsOnRelease('mouse', false, 2)).toBe(false)
    expect(dropsOnRelease('touch', false, 120)).toBe(false)
    expect(dropsOnRelease('touch', true, 0)).toBe(true)
  })

  it('scrolls faster the closer the pointer is to an edge, and not at all away from it', () => {
    expect(edgeSpeed(300, 0, 600)).toBe(0)
    expect(edgeSpeed(2, 0, 600)).toBeLessThan(edgeSpeed(30, 0, 600))
    expect(edgeSpeed(30, 0, 600)).toBeLessThan(0)
    expect(edgeSpeed(598, 0, 600)).toBeGreaterThan(edgeSpeed(570, 0, 600))
    expect(edgeSpeed(570, 0, 600)).toBeGreaterThan(0)
    expect(edgeSpeed(-40, 0, 600)).toBe(edgeSpeed(0, 0, 600))
  })
})

const task = (id: string, extra: Partial<Item> = {}) => item(id, extra.position ?? 0, extra)

describe('board drops', () => {
  const list = [
    task('a', { position: 1, source_status: 'to do' }),
    task('b', { position: 2, source_status: 'to do' }),
    task('c', { position: 3, status: 'in_progress', source_status: 'doing' }),
    task('s', { parent_item_id: 'c', position: 1, source_status: 'to do' }),
    task('x', { parent_item_id: 'a', position: 5, source_status: 'doing' }),
    task('y', { parent_item_id: 'b', position: 1, source_status: 'doing' }),
  ]
  const statusOf = (i: Item) => i.source_status ?? ''
  const todo = { status: 'to do', order: ['a', 'b', 's'] }
  const doing = { status: 'doing', order: ['y', 'c', 'x'] }

  it('reorders a card in its lane by the order the lane shows', () => {
    const plan = planBoardDrop(list, 'b', todo, { id: 'a', zone: 'before' }, statusOf)
    expect(plan?.status).toBeNull()
    expect(plan?.patch.position).toBeLessThan(1)
  })

  it('reorders between cards of different parents, keeping the parent', () => {
    const plan = planBoardDrop(list, 'x', doing, { id: 'y', zone: 'before' }, statusOf)
    expect(plan).toEqual({
      patch: { parent_item_id: 'a', container_id: 'l', position: 0 },
      status: null,
    })
    const mid = planBoardDrop(list, 'x', doing, { id: 'y', zone: 'after' }, statusOf)
    expect(mid?.patch.position).toBe(2)
  })

  it('moves a card to another lane, keeping its parent', () => {
    const plan = planBoardDrop(list, 's', doing, null, statusOf)
    expect(plan).toEqual({
      patch: { parent_item_id: 'c', container_id: 'l', position: 6 },
      status: 'doing',
    })
    const beside = planBoardDrop(list, 'a', doing, { id: 'c', zone: 'after' }, statusOf)
    expect(beside?.status).toBe('doing')
    expect(beside?.patch.position).toBe(4)
  })

  it('does nothing when the card stays where it was', () => {
    expect(planBoardDrop(list, 'a', todo, { id: 'b', zone: 'before' }, statusOf)).toBeNull()
    expect(planBoardDrop(list, 's', todo, null, statusOf)).toBeNull()
  })
})

describe('a task added to a list', () => {
  it('goes after every top-level task, even ones placed after now', () => {
    const items = [item('a', 5), item('b', 500), item('c', 9_000, { parent_item_id: 'a' })]
    expect(endPosition(items, 'l', 100)).toBe(501)
    expect(endPosition(items, 'l', 1_000)).toBe(1_000)
    expect(endPosition(items, 'other', 7)).toBe(7)
  })
})
