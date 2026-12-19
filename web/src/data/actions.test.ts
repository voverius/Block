import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeActions } from './actions'
import { createUndo } from '../lib/undo'

let n = 0
let store: Store
let undo: ReturnType<typeof createUndo>
let act: ReturnType<typeof makeActions>

beforeEach(async () => {
  n += 1
  const db = new BlockDB(`actions-${n}`)
  let t = 1000
  let id = 0
  store = makeStore(
    db,
    () => ++t,
    () => `id${++id}`,
  )
  undo = createUndo()
  act = makeActions(store, undo)
})

const item = (id: string) => store.db.items.get(id)

describe('item actions', () => {
  it('creates a scheduled task and removes it on undo', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await act.createTask(s.id, 'Block', { start_at: 100, due_at: 200 })
    expect(await item(i.id)).toMatchObject({ name: 'Block', start_at: 100, due_at: 200 })
    await undo.undo()
    expect((await item(i.id))?.deleted_at).not.toBeNull()
  })
  it('reschedules and undoes back to the old dates', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'A', start_at: 100, due_at: 200 })
    await act.setDates(i.id, { start_at: 500, due_at: 800 }, 'Moved A')
    expect(await item(i.id)).toMatchObject({ start_at: 500, due_at: 800 })
    expect(await undo.undo()).toBe('Moved A')
    expect(await item(i.id)).toMatchObject({ start_at: 100, due_at: 200 })
  })
  it('unschedules, archives, deletes and undoes each', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'A', start_at: 100, due_at: 200 })
    await act.unschedule(i.id)
    expect(await item(i.id)).toMatchObject({ start_at: null, due_at: null })
    await undo.undo()
    expect(await item(i.id)).toMatchObject({ start_at: 100, due_at: 200 })
    await act.archiveItem(i.id)
    expect((await item(i.id))?.archived).toBe(1)
    await undo.undo()
    expect((await item(i.id))?.archived).toBe(0)
    await act.deleteItem(i.id)
    expect((await item(i.id))?.deleted_at).not.toBeNull()
    await undo.undo()
    expect((await item(i.id))?.deleted_at).toBeNull()
  })
  it('duplicates an item with its schedule and removes the copy on undo', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'A', start_at: 100, due_at: 200 })
    await store.update('items', i.id, { time_estimate_ms: 900000, description: 'd' })
    const copy = await act.duplicateItem(i.id)
    expect(copy).toMatchObject({
      name: 'A',
      start_at: 100,
      due_at: 200,
      time_estimate_ms: 900000,
      description: 'd',
      status: 'todo',
      container_id: s.id,
    })
    expect(copy?.id).not.toBe(i.id)
    await undo.undo()
    expect((await item(copy!.id))?.deleted_at).not.toBeNull()
  })
  it('moves an item to another container and renames it', async () => {
    const a = await store.createContainer({ name: 'A', parent_id: null })
    const b = await store.createContainer({ name: 'B', parent_id: null })
    const i = await store.createItem({ container_id: a.id, name: 'x' })
    await act.moveItem(i.id, b.id)
    expect((await item(i.id))?.container_id).toBe(b.id)
    await undo.undo()
    expect((await item(i.id))?.container_id).toBe(a.id)
    await act.renameItem(i.id, '  New  ')
    expect((await item(i.id))?.name).toBe('New')
  })
})

describe('container actions', () => {
  it('creates a list or folder with the right kind', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const f = await act.createChild(s.id, 'Life', 'folder')
    const l = await act.createChild(f.id, 'Gym', 'list')
    expect(f.source_kind).toBe('folder')
    expect(await store.db.containers.get(l.id)).toMatchObject({
      parent_id: f.id,
      source_kind: 'list',
    })
  })
  it('applies a move plan and undoes it', async () => {
    const a = await store.createContainer({ name: 'A', parent_id: null })
    const b = await store.createContainer({ name: 'B', parent_id: null })
    const l = await act.createChild(a.id, 'L', 'list')
    expect(await act.moveContainer(l.id, b.id, 'inside')).toBe(true)
    expect((await store.db.containers.get(l.id))?.parent_id).toBe(b.id)
    await undo.undo()
    expect((await store.db.containers.get(l.id))?.parent_id).toBe(a.id)
    expect(await act.moveContainer(a.id, l.id, 'inside')).toBe(false)
  })
  it('deletes a subtree with its items and restores them on undo', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const f = await act.createChild(s.id, 'F', 'folder')
    const l = await act.createChild(f.id, 'L', 'list')
    const i = await store.createItem({ container_id: l.id, name: 'x' })
    await act.deleteContainer(f.id)
    for (const id of [f.id, l.id]) {
      expect((await store.db.containers.get(id))?.deleted_at).not.toBeNull()
    }
    expect((await item(i.id))?.deleted_at).not.toBeNull()
    await undo.undo()
    expect((await store.db.containers.get(l.id))?.deleted_at).toBeNull()
    expect((await item(i.id))?.deleted_at).toBeNull()
  })
  it('does not resurrect items that were already deleted before the container', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'x' })
    await store.remove('items', i.id)
    await act.deleteContainer(s.id)
    await undo.undo()
    expect((await item(i.id))?.deleted_at).not.toBeNull()
  })
  it('duplicates a container tree with undated, reset tasks', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const l = await act.createChild(s.id, 'L', 'list')
    const p = await store.createItem({ container_id: l.id, name: 'parent', start_at: 1, due_at: 2 })
    await store.createItem({ container_id: l.id, name: 'kid', parent_item_id: p.id })
    await store.setStatus(p.id, 'complete')
    const copy = await act.duplicateContainer(l.id)
    expect(copy?.name).toBe('L copy')
    const items = await store.db.items.where('container_id').equals(copy!.id).toArray()
    expect(items.map((x) => x.name).sort()).toEqual(['kid', 'parent'])
    const np = items.find((x) => x.name === 'parent')!
    expect(np).toMatchObject({ status: 'todo', start_at: null, due_at: null })
    expect(items.find((x) => x.name === 'kid')?.parent_item_id).toBe(np.id)
  })
})

describe('move to today', () => {
  const day = (d: number, h = 0) => new Date(2026, 11, d, h).getTime()
  const now = day(19, 10)
  it('moves overdue tasks to today in one undo step', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const a = await store.createItem({ container_id: s.id, name: 'A', due_at: day(15) })
    const b = await store.createItem({
      container_id: s.id,
      name: 'B',
      start_at: day(17, 9),
      due_at: day(17, 10),
    })
    const c = await store.createItem({ container_id: s.id, name: 'C', due_at: day(19) })
    expect(await act.moveToToday([a.id, b.id, c.id], now)).toBe(2)
    expect(await item(a.id)).toMatchObject({ due_at: day(19) })
    expect(await item(b.id)).toMatchObject({ start_at: day(19, 9), due_at: day(19, 10) })
    expect(await item(c.id)).toMatchObject({ due_at: day(19) })
    expect(undo.size()).toBe(1)
    expect(await undo.undo()).toBe('Moved 2 tasks to today')
    expect(await item(a.id)).toMatchObject({ due_at: day(15) })
    expect(await item(b.id)).toMatchObject({ start_at: day(17, 9), due_at: day(17, 10) })
  })
  it('does nothing and registers no undo when nothing is overdue', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const c = await store.createItem({ container_id: s.id, name: 'C', due_at: day(19) })
    expect(await act.moveToToday([c.id], now)).toBe(0)
    expect(undo.size()).toBe(0)
  })
})
