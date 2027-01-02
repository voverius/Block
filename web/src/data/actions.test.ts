import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeActions } from './actions'
import { createUndo } from '../lib/undo'
import { makeTracking } from './tracking'
import { DEFAULT_COPY, DEFAULT_RULE } from '../lib/recurrence'
import { dropStatus } from '../lib/listDnd'
import { setZone } from '../lib/zone'

let n = 0
let store: Store
let undo: ReturnType<typeof createUndo>
let act: ReturnType<typeof makeActions>
let clock = 1000
/** How long an on-schedule completion settles before its series moves on (ClickUp: ~1 min). */

beforeEach(async () => {
  n += 1
  const db = new BlockDB(`actions-${n}`)
  clock = 1000
  let id = 0
  store = makeStore(
    db,
    () => ++clock,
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
    expect((await undo.undo())?.label).toBe('Moved A')
    expect(await item(i.id)).toMatchObject({ start_at: 100, due_at: 200 })
  })
  it('a new clock time marks an imported date-only date as timed; undo puts the flag back', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const four = new Date(2026, 11, 23, 4).getTime()
    const i = await store.createItem({ container_id: s.id, name: 'A', due_at: four })
    await store.db.items.update(i.id, { start_has_time: 0, due_has_time: 0 })
    await act.setDates(i.id, { start_at: null, due_at: four + 86_400_000 }, 'Moved A')
    expect((await item(i.id))?.due_has_time).toBe(0)
    await act.setDates(i.id, { start_at: null, due_at: four + 11 * 3_600_000 }, 'Moved A')
    expect((await item(i.id))?.due_has_time).toBe(1)
    await undo.undo()
    expect(await item(i.id)).toMatchObject({ due_at: four + 86_400_000, due_has_time: 0 })
  })
  it('undo of a move puts back the repeat "at" the move cleared', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const h = (hh: number, mm = 0) => new Date(2026, 11, 23, hh, mm).getTime()
    clock = h(6)
    const i = await store.createItem({
      container_id: s.id,
      name: 'Gym',
      start_at: h(7),
      due_at: h(7, 15),
    })
    const tr = makeTracking(store, () => `r${++n}`)
    tr.register()
    await tr.setRecurrence(i.id, { ...DEFAULT_RULE, timeMin: 8 * 60 })
    await act.setDates(i.id, { start_at: h(9), due_at: h(9, 15) }, 'Moved task')
    expect(tr.readRule((await tr.recurrenceOf(i.id))!).timeMin).toBeNull()
    expect((await undo.undo())?.label).toBe('Moved task')
    expect(await item(i.id)).toMatchObject({ start_at: h(7), due_at: h(7, 15) })
    expect(tr.readRule((await tr.recurrenceOf(i.id))!).timeMin).toBe(8 * 60)
    // A move by whole days keeps the "at".
    await act.setDates(i.id, { start_at: h(7) + 86_400_000, due_at: h(7, 15) + 86_400_000 })
    expect(tr.readRule((await tr.recurrenceOf(i.id))!).timeMin).toBe(8 * 60)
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
    expect((await undo.undo())?.label).toBe('Deleted “A”')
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
  it('moves a task with its subtasks, and a subtask out of its parent', async () => {
    const a = await store.createContainer({ name: 'A', parent_id: null })
    const b = await store.createContainer({ name: 'B', parent_id: null })
    const p = await store.createItem({ container_id: a.id, name: 'p' })
    const k = await store.createItem({ container_id: a.id, name: 'k', parent_item_id: p.id })
    const g = await store.createItem({ container_id: a.id, name: 'g', parent_item_id: k.id })
    await act.moveItem(p.id, b.id)
    expect((await item(k.id))?.container_id).toBe(b.id)
    expect((await item(g.id))?.container_id).toBe(b.id)
    await undo.undo()
    expect((await item(g.id))?.container_id).toBe(a.id)
    await act.moveItem(k.id, b.id)
    expect(await item(k.id)).toMatchObject({ container_id: b.id, parent_item_id: null })
    expect((await item(g.id))?.container_id).toBe(b.id)
    await undo.undo()
    expect(await item(k.id)).toMatchObject({ container_id: a.id, parent_item_id: p.id })
  })
  it('changes and removes the parent, refusing a loop', async () => {
    const a = await store.createContainer({ name: 'A', parent_id: null })
    const p = await store.createItem({ container_id: a.id, name: 'p' })
    const k = await store.createItem({ container_id: a.id, name: 'k', parent_item_id: p.id })
    const o = await store.createItem({ container_id: a.id, name: 'o' })
    expect(await act.setParent(p.id, k.id)).toBe(false)
    expect(await act.setParent(p.id, p.id)).toBe(false)
    expect(await act.setParent(k.id, o.id)).toBe(true)
    expect((await item(k.id))?.parent_item_id).toBe(o.id)
    expect(await act.setParent(k.id, null)).toBe(true)
    expect((await item(k.id))?.parent_item_id).toBeNull()
    expect((await undo.undo())?.label).toBe('Made “k” a top-level task')
    expect((await item(k.id))?.parent_item_id).toBe(o.id)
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
  it('seeds a new list with the four statuses and a copy keeps its own', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const l = await act.createChild(s.id, 'Gym', 'list')
    const names = async (id: string) =>
      (await store.db.statuses.where('container_id').equals(id).sortBy('position')).map(
        (r) => r.name,
      )
    expect(await names(l.id)).toEqual(['TO DO', 'IN PROGRESS', 'CANCELLED', 'COMPLETE'])
    await store.db.statuses
      .where('container_id')
      .equals(l.id)
      .first()
      .then((r) => store.update('statuses', r!.id, { name: 'READY' }))
    const copy = await act.duplicateContainer(l.id)
    expect(await names(copy!.id)).toEqual(['READY', 'IN PROGRESS', 'CANCELLED', 'COMPLETE'])
    await undo.undo()
    expect((await store.db.statuses.where('container_id').equals(l.id).toArray()).length).toBe(4)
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
  it('deletes a big folder in one batch and undo restores every row exactly', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const f = await act.createChild(s.id, 'Releases', 'folder')
    const l = await act.createChild(f.id, 'Coding', 'list')
    const items = []
    for (let k = 0; k < 300; k++) {
      items.push(await store.createItem({ container_id: l.id, name: `t${k}`, start_at: k }))
    }
    await store.addManualEntry(items[0]!.id, 10, 3_600_010)
    const tr = makeTracking(store, () => `r${++n}`)
    await tr.setRecurrence(items[1]!.id, { ...DEFAULT_RULE, unit: 'week', weekdays: [1] })
    const snap = async () => ({
      containers: await store.db.containers.toArray(),
      items: await store.db.items.toArray(),
      entries: await store.db.time_entries.toArray(),
      recurrences: await store.db.recurrences.toArray(),
    })
    const before = await snap()
    let writes = 0
    const off = store.subscribe(() => writes++)
    await act.deleteContainer(f.id)
    off()
    expect(writes).toBe(1)
    expect(
      (await store.db.items.where('container_id').equals(l.id).toArray()).every(
        (i) => i.deleted_at !== null,
      ),
    ).toBe(true)
    expect((await undo.undo())?.label).toBe('Deleted “Releases”')
    const after = await snap()
    const strip = <T extends { id: string; updated_at: number }>(rows: T[]) =>
      rows.map((r) => ({ ...r, updated_at: 0 })).sort((a, b) => (a.id < b.id ? -1 : 1))
    expect(strip(after.containers as never)).toEqual(strip(before.containers as never))
    expect(strip(after.items as never)).toEqual(strip(before.items as never))
    expect(after.entries).toEqual(before.entries)
    expect(after.recurrences).toEqual(before.recurrences)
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
    expect((await undo.undo())?.label).toBe('Moved 2 tasks to today')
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

describe('slash commands', () => {
  it('creates a task in the chosen list with the pending status and dates', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const a = await store.createContainer({ name: 'Coding', parent_id: s.id })
    const b = await store.createContainer({ name: 'Admin', parent_id: s.id })
    const i = await act.createTaskWith(
      a.id,
      'Ship',
      { containerId: b.id, status: 'in_progress', due_at: 900 },
      { start_at: 100, due_at: 200 },
    )
    expect(await item(i.id)).toMatchObject({
      container_id: b.id,
      status: 'in_progress',
      start_at: 100,
      due_at: 900,
    })
    await undo.undo()
    expect((await item(i.id))?.deleted_at).not.toBeNull()
  })
  it('saves under a caller-chosen id so a view can show the task before the save ends', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await act.createTaskWith(
      s.id,
      'Early',
      {},
      { start_at: 1, due_at: 2 },
      true,
      'task-1',
    )
    expect(i.id).toBe('task-1')
    expect(await item('task-1')).toMatchObject({ name: 'Early', start_at: 1, due_at: 2 })
  })
  it('keeps the base dates and closes a task created as closed', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await act.createTaskWith(
      s.id,
      'Done',
      { status: 'complete' },
      { start_at: 1, due_at: 2 },
    )
    expect(await item(i.id)).toMatchObject({ status: 'complete', start_at: 1, due_at: 2 })
    expect((await item(i.id))?.done_at).not.toBeNull()
  })
  it('names the task and the change in the undo label', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const a = await store.createItem({ container_id: s.id, name: 'Replica' })
    const b = await store.createItem({ container_id: s.id, name: 'Release' })
    const to = { parent_item_id: null, container_id: s.id, position: 1 }
    await act.dropTask(a.id, to, null)
    expect((await undo.undo())?.label).toBe('Reordered “Replica”')
    await act.dropTask(a.id, { ...to, parent_item_id: b.id }, null)
    expect((await undo.undo())?.label).toBe('Made “Replica” a subtask of “Release”')
    await act.dropTask(a.id, to, dropStatus('COMPLETE', []))
    expect((await undo.undo())?.label).toBe('Status changed')
  })
  it('applies move, status and dates to an existing task, each undoable', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const a = await store.createContainer({ name: 'A', parent_id: s.id })
    const b = await store.createContainer({ name: 'B', parent_id: s.id })
    const i = await store.createItem({ container_id: a.id, name: 'T', due_at: 50 })
    await act.applySlash(i.id, { kind: 'move', containerId: b.id })
    await act.applySlash(i.id, { kind: 'status', status: 'in_progress' })
    await act.applySlash(i.id, { kind: 'dates', patch: { start_at: 10 } })
    expect(await item(i.id)).toMatchObject({
      container_id: b.id,
      status: 'in_progress',
      start_at: 10,
      due_at: 50,
    })
    await undo.undo()
    expect((await item(i.id))?.start_at).toBeNull()
    await undo.undo()
    expect((await item(i.id))?.status).toBe('todo')
    await undo.undo()
    expect((await item(i.id))?.container_id).toBe(a.id)
  })
  it('stores blocking and waiting-on links and a checklist', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const x = await store.createItem({ container_id: s.id, name: 'X' })
    const y = await store.createItem({ container_id: s.id, name: 'Y' })
    await act.applySlash(x.id, { kind: 'dependency', relation: 'waiting', taskId: y.id })
    await act.applySlash(x.id, { kind: 'dependency', relation: 'blocking', taskId: y.id })
    await act.applySlash(x.id, { kind: 'dependency', relation: 'blocking', taskId: x.id })
    const links = await store.db.item_links.toArray()
    expect(links.map((l) => [l.item_id, l.other_item_id, l.kind])).toEqual(
      expect.arrayContaining([
        [x.id, y.id, 'depends_on'],
        [y.id, x.id, 'depends_on'],
      ]),
    )
    expect(links).toHaveLength(2)
    await act.applySlash(x.id, { kind: 'checklist' })
    expect(await store.db.checklists.where('item_id').equals(x.id).count()).toBe(1)
  })
})

describe('status changes', () => {
  const day = 86_400_000
  const weekly = { ...DEFAULT_RULE, unit: 'week' as const }

  it('undoes completing a recurring task, then completes it again', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'Pay', start_at: 10 * day })
    const tr = makeTracking(store, () => `r${++n}`)
    tr.register()
    await tr.setRecurrence(i.id, { ...weekly, action: 'create' })
    const series = (await tr.recurrenceOf(i.id))!
    await act.applySlash(i.id, { kind: 'status', status: 'complete' })
    const next = (await store.db.items.toArray()).find((x) => x.id !== i.id)!
    expect(next.deleted_at).toBeNull()
    await undo.undo()
    expect(await item(i.id)).toMatchObject({ status: 'todo', closed_at: null, done_at: null })
    expect((await item(next.id))?.deleted_at).not.toBeNull()
    expect(await store.db.recurrences.get(series.id)).toMatchObject({
      item_id: i.id,
      generated: 0,
    })
    await act.setStatus(i.id, 'complete')
    expect((await item(next.id))?.deleted_at).toBeNull()
    expect((await store.db.recurrences.get(series.id))?.item_id).toBe(next.id)
  })
  it('undo removes the subtasks a created occurrence copied', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'Pay', start_at: 10 * day })
    await store.createItem({ container_id: s.id, name: 'Step', parent_item_id: i.id })
    const tr = makeTracking(store, () => `r${++n}`)
    tr.register()
    await tr.setRecurrence(i.id, { ...weekly, action: 'create' })
    await act.setStatus(i.id, 'complete')
    const live = async () => (await store.db.items.toArray()).filter((x) => x.deleted_at === null)
    expect((await live()).map((x) => x.name).sort()).toEqual(['Pay', 'Pay', 'Step', 'Step'])
    await undo.undo()
    expect((await live()).map((x) => x.name).sort()).toEqual(['Pay', 'Step'])
  })
  it('undoes a reopening recurrence back to the completed dates and count', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'Gym', start_at: 10 * day })
    const tr = makeTracking(store, () => `r${++n}`)
    tr.register()
    await tr.setRecurrence(i.id, { ...weekly, action: 'reopen' })
    await act.setStatus(i.id, 'complete')
    expect(await item(i.id)).toMatchObject({ status: 'todo', start_at: 17 * day })
    await undo.undo()
    expect(await item(i.id)).toMatchObject({ status: 'todo', start_at: 10 * day })
    expect((await tr.recurrenceOf(i.id))?.generated).toBe(0)
  })
})

describe('status change toasts', () => {
  const day = 86_400_000
  const weekly = { ...DEFAULT_RULE, unit: 'week' as const }
  const afterDone = { ...weekly, trigger: 'complete' as const }
  it('names the new status and undoes it', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'Write' })
    await act.setNamedStatus([i.id], { status: 'in_progress', source_status: 'IN PROGRESS' })
    expect(undo.size()).toBe(1)
    expect((await undo.undo())?.label).toBe('Status changed')
    expect((await item(i.id))?.status).toBe('todo')
  })
  it('says when a reopening series comes back', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const start = new Date(2026, 11, 20, 9).getTime()
    const i = await store.createItem({ container_id: s.id, name: 'Gym', start_at: start })
    const tr = makeTracking(store, () => `r${++n}`)
    tr.register()
    await tr.setRecurrence(i.id, { ...afterDone, action: 'reopen' })
    clock = start
    await act.setNamedStatus([i.id], { status: 'complete', source_status: 'COMPLETE' })
    expect((await item(i.id))?.start_at).toBe(start + 7 * day)
    expect((await undo.undo())?.label).toBe('Status changed, next on Sun 27 Dec')
    expect((await item(i.id))?.start_at).toBe(start)
  })
  it('says when a series creates its next task', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const start = new Date(2026, 11, 20, 9).getTime()
    const i = await store.createItem({ container_id: s.id, name: 'Pay', start_at: start })
    const tr = makeTracking(store, () => `r${++n}`)
    tr.register()
    await tr.setRecurrence(i.id, { ...afterDone, action: 'create' })
    clock = start
    await act.setNamedStatus([i.id], { status: 'complete', source_status: 'COMPLETE' })
    expect((await undo.undo())?.label).toBe('Status changed, next task created for Sun 27 Dec')
  })
  describe('in the Settings time zone', () => {
    beforeEach(() => setZone('Europe/Madrid'))
    afterEach(() => setZone(null))

    it.each([
      [Date.UTC(2026, 11, 21, 23, 30), 'Tue 29 Dec'],
      [Date.UTC(2026, 11, 21, 20), 'Mon 28 Dec'],
    ])('names the day of the next task there (%#)', async (start, next) => {
      const s = await store.createContainer({ name: 'W', parent_id: null })
      const i = await store.createItem({ container_id: s.id, name: 'Pay', start_at: start })
      const tr = makeTracking(store, () => `r${++n}`)
      tr.register()
      await tr.setRecurrence(i.id, { ...afterDone, action: 'create' })
      clock = start
      await act.setNamedStatus([i.id], { status: 'complete', source_status: 'COMPLETE' })
      expect((await undo.undo())?.label).toBe(`Status changed, next task created for ${next}`)
    })
  })
  it('moves an on-schedule series on at completion, never ahead of it', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const start = new Date(2026, 11, 20, 9).getTime()
    const i = await store.createItem({ container_id: s.id, name: 'Pay', start_at: start })
    const tr = makeTracking(store, () => `r${++n}`)
    tr.register()
    await tr.setRecurrence(i.id, { ...weekly, trigger: 'schedule', action: 'create' })
    clock = start - 7 * day
    expect(await store.db.items.count()).toBe(1)
    await act.setNamedStatus([i.id], { status: 'complete', source_status: 'COMPLETE' })
    expect(await store.db.items.count()).toBe(2)
    expect((await undo.undo())?.label).toBe('Status changed, next task created for Sun 27 Dec')
    expect((await store.db.items.toArray()).filter((x) => x.deleted_at === null)).toHaveLength(1)
  })
  describe('from a Done-type status into Closed', () => {
    const row = (container: string, name: string, type: string, position: number) => ({
      id: `st-${name}`,
      container_id: container,
      name,
      color: null,
      type,
      position,
      created_at: 1,
      updated_at: 1,
      deleted_at: null,
    })
    const setup = async (trigger: 'complete' | 'done' | 'schedule') => {
      const s = await store.createContainer({ name: 'W', parent_id: null })
      await store.put('statuses', [
        row(s.id, 'to do', 'open', 0),
        row(s.id, 'migrated', 'done', 1),
        row(s.id, 'complete', 'closed', 2),
      ])
      const start = new Date(2026, 11, 13, 9).getTime()
      const i = await store.createItem({ container_id: s.id, name: 'Gym', start_at: start })
      const tr = makeTracking(store, () => `r${++n}`)
      tr.register()
      await tr.setRecurrence(i.id, { ...weekly, trigger, action: 'reopen' })
      return { s, i, start }
    }
    const migrated = { status: 'complete' as const, source_status: 'migrated' }
    const closed = { status: 'complete' as const, source_status: 'complete' }

    it('a "when complete" rule waits in Done and moves on when the task enters Closed', async () => {
      const { i, start } = await setup('complete')
      clock = start
      await act.setNamedStatus([i.id], migrated)
      expect(await item(i.id)).toMatchObject({ status: 'complete', start_at: start })
      // Three days later the task is closed: the next date is after that moment (rules 2-3).
      clock = new Date(2026, 11, 23, 12).getTime()
      await act.setNamedStatus([i.id], closed)
      expect(await item(i.id)).toMatchObject({
        status: 'todo',
        start_at: new Date(2026, 11, 27, 9).getTime(),
      })
      expect((await undo.undo())?.label).toBe('Status changed, next on Sun 27 Dec')
      expect(await item(i.id)).toMatchObject({
        status: 'complete',
        source_status: 'migrated',
        start_at: start,
      })
      expect((await store.db.recurrences.toArray())[0]).toMatchObject({ generated: 0 })
    })
    it('the list drop into the Closed group moves it on too', async () => {
      const { s, i, start } = await setup('complete')
      clock = start
      await act.setNamedStatus([i.id], migrated)
      clock = new Date(2026, 11, 23, 12).getTime()
      const to = { parent_item_id: null, container_id: s.id, position: 1 }
      await act.dropTask(i.id, to, closed)
      expect(await item(i.id)).toMatchObject({
        status: 'todo',
        start_at: new Date(2026, 11, 27, 9).getTime(),
      })
    })
    it('a task without a rule keeps its completion dates moving from Done to Closed', async () => {
      const { s } = await setup('complete')
      const plain = await store.createItem({ container_id: s.id, name: 'Plain' })
      await act.setNamedStatus([plain.id], migrated)
      const done = (await item(plain.id))!.closed_at
      clock += 5_000
      await act.setNamedStatus([plain.id], closed)
      expect(await item(plain.id)).toMatchObject({ source_status: 'complete', closed_at: done })
    })
    it('a rule that already fired in Done does not fire again entering Closed', async () => {
      const { i, start } = await setup('done')
      clock = start
      // Added while it sat in Done: the rule could have fired, so Closed changes nothing.
      await store.update('items', i.id, { status: 'complete', source_status: 'migrated' })
      await act.setNamedStatus([i.id], closed)
      expect(await item(i.id)).toMatchObject({ status: 'complete', start_at: start })
    })
  })
  it('puts a bulk change on the undo stack as one step', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const a = await store.createItem({ container_id: s.id, name: 'A' })
    const b = await store.createItem({ container_id: s.id, name: 'B' })
    await act.setNamedStatus([a.id, b.id], { status: 'complete', source_status: null })
    expect(undo.size()).toBe(1)
    expect((await undo.undo())?.label).toBe('Status changed on 2 tasks')
    expect((await item(a.id))?.status).toBe('todo')
    expect((await item(b.id))?.status).toBe('todo')
  })
  it('names the location status for a plain status change and undoes it', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const l = await store.createContainer({ name: 'L', parent_id: s.id })
    const row = (name: string, type: string, position: number) => ({
      id: `st-${name}`,
      container_id: s.id,
      name,
      color: null,
      type,
      position,
      created_at: 1,
      updated_at: 1,
      deleted_at: null,
    })
    await store.put('statuses', [row('to do', 'open', 0), row('shipped', 'closed', 1)])
    const i = await store.createItem({ container_id: l.id, name: 'Ship' })
    await act.setStatus(i.id, 'complete')
    expect(await item(i.id)).toMatchObject({ status: 'complete', source_status: 'shipped' })
    expect(undo.size()).toBe(1)
    expect((await undo.undo())?.label).toBe('Status changed')
    expect(await item(i.id)).toMatchObject({ status: 'todo', source_status: null })
  })
})

describe('fields', () => {
  it('renames a custom field from its column and undoes it', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const def = await store.createFieldDef({
      name: 'Band',
      type: 'drop_down',
      container_id: s.id,
      config: null,
    })
    await act.renameField(def.id, '  Stage ')
    expect((await store.db.field_defs.get(def.id))?.name).toBe('Stage')
    await act.renameField(def.id, '   ')
    expect((await undo.undo())?.label).toBe('Renamed field')
    expect((await store.db.field_defs.get(def.id))?.name).toBe('Band')
  })
})

describe('list drops', () => {
  it('moves the whole subtree to the other list and undoes it together', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const a = await store.createContainer({ name: 'A', parent_id: s.id })
    const b = await store.createContainer({ name: 'B', parent_id: s.id })
    const p = await store.createItem({ container_id: a.id, name: 'P' })
    const c = await store.createItem({ container_id: a.id, name: 'C', parent_item_id: p.id })
    const g = await store.createItem({ container_id: a.id, name: 'G', parent_item_id: c.id })
    await act.dropTask(p.id, { parent_item_id: null, container_id: b.id, position: 5 }, null)
    for (const id of [p.id, c.id, g.id]) expect((await item(id))?.container_id).toBe(b.id)
    expect((await item(g.id))?.parent_item_id).toBe(c.id)
    await undo.undo()
    for (const id of [p.id, c.id, g.id]) expect((await item(id))?.container_id).toBe(a.id)
    expect(await item(p.id)).toMatchObject({ position: p.position })
  })
  it('closes a task dropped into a native Complete group', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'T' })
    const to = { parent_item_id: null, container_id: s.id, position: 1 }
    await act.dropTask(i.id, to, dropStatus('COMPLETE', []))
    expect(await item(i.id)).toMatchObject({ status: 'complete', source_status: null })
    expect((await item(i.id))?.done_at).not.toBeNull()
  })
  it('undoes a status drop without stamping new completion dates', async () => {
    const s = await store.createContainer({ name: 'W', parent_id: null })
    const i = await store.createItem({ container_id: s.id, name: 'T' })
    await store.update('items', i.id, { status: 'complete', closed_at: 7, done_at: 7 })
    const to = { parent_item_id: null, container_id: s.id, position: 1 }
    await act.dropTask(i.id, to, dropStatus('TO DO', []))
    expect(await item(i.id)).toMatchObject({ status: 'todo', closed_at: null, done_at: null })
    await undo.undo()
    expect(await item(i.id)).toMatchObject({ status: 'complete', closed_at: 7, done_at: 7 })
  })
})

describe('saving a status set', () => {
  const draft = (id: string, name: string, type: string) => ({ id, name, color: '#6E6E6E', type })
  it('writes an explicit set for the list, moves tasks and undoes all of it', async () => {
    const space = await store.createContainer({ name: 'S', parent_id: null })
    const a = await store.createContainer({ name: 'A', parent_id: space.id })
    const b = await store.createContainer({ name: 'B', parent_id: space.id })
    await store.seedStatuses(space.id)
    const inherited = await store.db.statuses.toArray()
    const doing = await store.createItem({ container_id: a.id, name: 'x' })
    await store.update('items', doing.id, { status: 'in_progress', source_status: 'IN PROGRESS' })
    const sibling = await store.createItem({ container_id: b.id, name: 'y' })
    await store.update('items', sibling.id, { status: 'in_progress', source_status: 'IN PROGRESS' })
    const id = (n: string) => inherited.find((r) => r.name === n)!.id
    await act.saveStatusSet(
      a.id,
      [
        draft(id('TO DO'), 'TO DO', 'open'),
        draft(id('CANCELLED'), 'CANCELLED', 'done'),
        draft(id('COMPLETE'), 'COMPLETE', 'closed'),
      ],
      { [id('IN PROGRESS')]: id('TO DO') },
    )
    const own = (await store.db.statuses.toArray())
      .filter((r) => r.container_id === a.id && r.deleted_at === null)
      .sort((x, y) => x.position - y.position)
    expect(own.map((r) => r.name)).toEqual(['TO DO', 'CANCELLED', 'COMPLETE'])
    expect(own.every((r) => r.local_edit === 1)).toBe(true)
    expect(await item(doing.id)).toMatchObject({ status: 'todo', source_status: 'TO DO' })
    expect(await item(sibling.id)).toMatchObject({ status: 'in_progress' })
    expect((await store.db.statuses.toArray()).filter((r) => r.container_id === space.id)).toEqual(
      inherited,
    )
    await undo.undo()
    expect(await item(doing.id)).toMatchObject({
      status: 'in_progress',
      source_status: 'IN PROGRESS',
    })
    expect(
      (await store.db.statuses.toArray()).filter(
        (r) => r.container_id === a.id && r.deleted_at === null,
      ),
    ).toEqual([])
  })
  it('keeps names unique per list when two statuses swap names', async () => {
    const s = await store.createContainer({ name: 'S', parent_id: null })
    await store.seedStatuses(s.id)
    const rows = (await store.db.statuses.toArray()).filter((r) => r.container_id === s.id)
    const a = rows.find((r) => r.name === 'TO DO')!
    const b = rows.find((r) => r.name === 'COMPLETE')!
    const set = rows
      .filter((r) => r.deleted_at === null)
      .map((r) =>
        draft(r.id, r.id === a.id ? 'COMPLETE' : r.id === b.id ? 'TO DO' : r.name, r.type!),
      )
    await act.saveStatusSet(s.id, set, {})
    const live = (await store.db.statuses.toArray()).filter(
      (r) => r.container_id === s.id && r.deleted_at === null,
    )
    const names = live.map((r) => r.name)
    expect(new Set(names).size).toBe(names.length)
    // Rows follow their names, so a name never lands on another row mid-way.
    expect(live.find((r) => r.name === 'COMPLETE')!.id).toBe(b.id)
  })
  it('revives a removed status when its name is added again', async () => {
    const s = await store.createContainer({ name: 'S', parent_id: null })
    await store.seedStatuses(s.id)
    const rows = await store.db.statuses.toArray()
    const keep = rows.filter((r) => r.name !== 'IN PROGRESS')
    const set = keep.map((r) => draft(r.id, r.name, r.type!))
    await act.saveStatusSet(s.id, set, {})
    const gone = (await store.db.statuses.toArray()).find((r) => r.name === 'IN PROGRESS')!
    expect(gone.deleted_at).not.toBeNull()
    await act.saveStatusSet(s.id, [...set, draft('new', 'in progress', 'custom')], {})
    const all = (await store.db.statuses.toArray()).filter((r) => r.container_id === s.id)
    expect(all).toHaveLength(4)
    expect(all.find((r) => r.id === gone.id)).toMatchObject({
      deleted_at: null,
      name: 'in progress',
    })
  })
})

describe('completing a parent completes its subtasks', () => {
  const list = async (name = 'W') => (await store.createContainer({ name, parent_id: null })).id
  const add = (container_id: string, name: string, parent?: { id: string }) =>
    store.createItem({ container_id, name, parent_item_id: parent?.id ?? null })
  const done = { status: 'complete' as const, source_status: 'COMPLETE' }
  const statusOf = async (...of: { id: string }[]) =>
    Promise.all(of.map(async (i) => (await item(i.id))?.status))
  const label = async () => (await undo.undo())?.label

  async function family() {
    const l = await list()
    const p = await add(l, 'P')
    const a = await add(l, 'A', p)
    const b = await add(l, 'B', a)
    const c = await add(l, 'C', b)
    return { l, p, a, b, c }
  }

  it('completes every level, and one undo restores them all', async () => {
    const { p, a, b, c } = await family()
    await store.update('items', b.id, { status: 'in_progress', source_status: 'doing' })
    const before = await store.db.items.bulkGet([p.id, a.id, b.id, c.id])
    await act.setStatus(p.id, 'complete')
    expect(await statusOf(p, a, b, c)).toEqual(Array(4).fill('complete'))
    expect((await item(c.id))?.done_at).not.toBeNull()
    expect(await label()).toBe('Status changed, with 3 subtasks')
    const after = await store.db.items.bulkGet([p.id, a.id, b.id, c.id])
    const state = (rows: typeof after) =>
      rows.map((r) => [r?.status, r?.source_status, r?.closed_at, r?.done_at])
    expect(state(after)).toEqual(state(before))
    expect(undo.size()).toBe(0)
  })

  it('leaves cancelled, complete, archived and deleted subtasks as they are', async () => {
    const l = await list()
    const p = await add(l, 'P')
    const open = await add(l, 'open', p)
    const cancelled = await add(l, 'cancelled', p)
    const complete = await add(l, 'complete', p)
    const archived = await add(l, 'archived', p)
    const deleted = await add(l, 'deleted', p)
    const below = await add(l, 'below cancelled', cancelled)
    const hidden = await add(l, 'below archived', archived)
    const orphan = await add(l, 'below deleted', deleted)
    await store.setStatus(cancelled.id, 'cancelled')
    await store.setStatus(complete.id, 'complete')
    await store.update('items', archived.id, { archived: 1 })
    await store.remove('items', deleted.id)
    const was = (await item(complete.id))?.closed_at
    await act.setStatus(p.id, 'complete')
    expect(await statusOf(open, cancelled, archived, deleted, below)).toEqual([
      'complete',
      'cancelled',
      'todo',
      'todo',
      'complete',
    ])
    expect(await statusOf(hidden, orphan)).toEqual(['complete', 'complete'])
    expect((await item(complete.id))?.closed_at).toBe(was)
    expect(await label()).toBe('Status changed, with 4 subtasks')
  })

  it('says subtask for one, and cascades nothing on cancel or reopen', async () => {
    const l = await list()
    const p = await add(l, 'P')
    const a = await add(l, 'A', p)
    await act.setStatus(p.id, 'cancelled')
    expect(await statusOf(a)).toEqual(['todo'])
    await act.setStatus(p.id, 'complete')
    expect((await undo.undo())?.label).toBe('Status changed, with 1 subtask')
    await act.setStatus(p.id, 'complete')
    await act.setStatus(p.id, 'todo')
    expect(await statusOf(p, a)).toEqual(['todo', 'complete'])
  })

  it('completes subtasks once when the parent and a child are both picked', async () => {
    const { p, a, b, c } = await family()
    await act.setNamedStatus([p.id, b.id], done)
    expect(await statusOf(p, a, b, c)).toEqual(Array(4).fill('complete'))
    expect(await label()).toBe('Status changed on 2 tasks')
    expect(await statusOf(p, a, b, c)).toEqual(Array(4).fill('todo'))
  })

  it('leaves subtasks open when the parent reopens for its next date', async () => {
    const tr = makeTracking(
      store,
      () => `r${++n}`,
      { push: () => {} },
      () => {},
    )
    tr.register()
    const l = await list()
    const p = await store.createItem({ container_id: l, name: 'P', due_at: 5000 })
    const a = await add(l, 'A', p)
    const x = await add(l, 'X')
    const y = await add(l, 'Y', x)
    await tr.setRecurrence(p.id, { ...DEFAULT_RULE, action: 'reopen' })
    await act.setStatus(p.id, 'complete')
    expect(await statusOf(p, a)).toEqual(['todo', 'todo'])
    expect((await undo.undo())?.label).toContain('Status changed, next on')
    // A picked subtask of the reopened parent still takes its own subtasks along.
    const b = await add(l, 'B', a)
    await act.setNamedStatus([p.id, a.id, x.id], done)
    expect(await statusOf(p, a, b, x, y)).toEqual([
      'todo',
      'complete',
      'complete',
      'complete',
      'complete',
    ])
  })

  it('completes old subtasks when the rule makes a new task, whose copies stay open', async () => {
    const tr = makeTracking(
      store,
      () => `r${++n}`,
      { push: () => {} },
      () => {},
    )
    tr.register()
    const l = await list()
    const p = await store.createItem({ container_id: l, name: 'P', due_at: 5000 })
    const a = await add(l, 'A', p)
    const b = await add(l, 'B', a)
    await tr.setRecurrence(p.id, {
      ...DEFAULT_RULE,
      action: 'create',
      copy: { ...DEFAULT_COPY, subtasks: true },
    })
    await act.setStatus(p.id, 'complete')
    expect(await statusOf(p, a, b)).toEqual(Array(3).fill('complete'))
    const copies = (await store.db.items.toArray()).filter(
      (i) => ![p.id, a.id, b.id].includes(i.id),
    )
    expect(copies.map((i) => i.status)).toEqual(['todo', 'todo', 'todo'])
    expect((await undo.undo())?.label).toContain('Status changed, next task created for')
    expect(await statusOf(p, a, b)).toEqual(Array(3).fill('todo'))
    const gone = await store.db.items.bulkGet(copies.map((i) => i.id))
    expect(gone.every((i) => i?.deleted_at !== null)).toBe(true)
  })

  it('restores a subtask with its own repeat, and removes the task it made', async () => {
    const tr = makeTracking(
      store,
      () => `r${++n}`,
      { push: () => {} },
      () => {},
    )
    tr.register()
    const l = await list()
    const p = await add(l, 'P')
    const a = await store.createItem({
      container_id: l,
      name: 'A',
      parent_item_id: p.id,
      due_at: 5000,
    })
    await tr.setRecurrence(a.id, { ...DEFAULT_RULE, action: 'create' })
    await act.setStatus(p.id, 'complete')
    expect(await statusOf(a)).toEqual(['complete'])
    const made = (await store.db.recurrences.toArray())[0]!.item_id
    expect(made).not.toBe(a.id)
    await undo.undo()
    expect(await item(a.id)).toMatchObject({ status: 'todo', due_at: 5000, closed_at: null })
    expect((await tr.recurrenceOf(a.id))?.deleted_at).toBeNull()
    expect((await item(made))?.deleted_at).not.toBeNull()
  })

  async function closing(container: string, names: [string, string][]) {
    await store.put(
      'statuses',
      names.map(([name, type], position) => ({
        id: `${container}-${position}`,
        container_id: container,
        name,
        color: null,
        type,
        position,
        created_at: 1,
        updated_at: 1,
        deleted_at: null,
      })),
    )
  }

  it('names a subtask in another list by that list, and the same set by the pick', async () => {
    const l = await list()
    const twin = await list('Twin')
    const other = await list('Other')
    const set: [string, string][] = [
      ['open', 'open'],
      ['done', 'done'],
      ['Closed', 'closed'],
    ]
    await closing(l, set)
    await closing(twin, set)
    await closing(other, [
      ['open', 'open'],
      ['shipped', 'closed'],
    ])
    const p = await add(l, 'P')
    const same = await add(l, 'same', p)
    const copy = await add(twin, 'twin', p)
    const far = await add(other, 'far', p)
    await act.setNamedStatus([p.id], { status: 'complete', source_status: 'done' })
    const names = await Promise.all([same, copy, far].map(async (i) => item(i.id)))
    expect(names.map((i) => i?.source_status)).toEqual(['done', 'done', 'shipped'])
  })

  it('completes subtasks of a task dropped into a complete group, and undo restores', async () => {
    const { l, p, a, b, c } = await family()
    const to = await list('Dest')
    await act.dropTask(p.id, { parent_item_id: null, container_id: to, position: 1 }, done)
    expect(await statusOf(p, a, b, c)).toEqual(Array(4).fill('complete'))
    expect((await item(c.id))?.container_id).toBe(to)
    expect(await label()).toBe('Status changed, with 3 subtasks')
    expect(await statusOf(p, a, b, c)).toEqual(Array(4).fill('todo'))
    expect((await item(c.id))?.container_id).toBe(l)
  })

  it('leaves an open subtask open when a complete parent is only reordered', async () => {
    const l = await list()
    const p = await add(l, 'P')
    await store.setStatus(p.id, 'complete')
    const a = await add(l, 'A', p)
    await act.dropTask(p.id, { parent_item_id: null, container_id: l, position: 7 }, done)
    expect(await statusOf(a)).toEqual(['todo'])
  })

  it('saves a parent of 250 subtasks as one change, and its undo too', async () => {
    const tr = makeTracking(
      store,
      () => `r${++n}`,
      { push: () => {} },
      () => {},
    )
    tr.register()
    const l = await list()
    const p = await add(l, 'P')
    const base = (await item(p.id))!
    await store.db.items.bulkPut(
      Array.from({ length: 250 }, (_, i) => ({ ...base, id: `k${i}`, parent_item_id: p.id })),
    )
    const saved: number[] = []
    store.subscribe((rows) => saved.push(new Set(rows.map((r) => r.key)).size))
    await act.setStatus(p.id, 'complete')
    expect(saved).toEqual([251])
    expect(await label()).toBe('Status changed, with 250 subtasks')
    expect(saved).toEqual([251, 251])
    expect((await item('k9'))?.status).toBe(base.status)
  }, 60_000)

  it('changes nothing when one of the writes fails', async () => {
    const p = await add(await list(), 'P')
    await add(p.container_id, 'A', p)
    const saved: unknown[] = []
    store.subscribe((rows) => saved.push(rows))
    store.hooks.complete.push(async (i) => {
      if (i.name === 'A') throw new Error('no')
    })
    await expect(act.setStatus(p.id, 'complete')).rejects.toThrow('no')
    expect((await item(p.id))?.status).toBe(p.status)
    expect(saved).toEqual([])
  })
})

describe('compulsory lists of a space', () => {
  const inSpace = async (id: string) =>
    (await store.db.containers.toArray()).filter((c) => c.parent_id === id && !c.deleted_at)

  it('come with a new space and cannot be renamed, archived or deleted', async () => {
    const s = await act.createSpace('Home')
    const made = await inSpace(s.id)
    expect(made.map((c) => c.name).sort()).toEqual(['Recurring', 'Tasks'])
    const id = made[0]!.id
    await act.renameContainer(id, 'Other')
    await act.setArchived(id, true)
    await act.deleteContainer(id)
    expect(await store.db.containers.get(id)).toMatchObject({
      name: made[0]!.name,
      archived: 0,
      deleted_at: null,
    })
  })
  it('are added once to a space that lacks them, and go with their space', async () => {
    const s = await store.createContainer({ name: 'Old', parent_id: null })
    await act.addFixedLists()
    await act.addFixedLists()
    expect(await inSpace(s.id)).toHaveLength(2)
    await act.deleteContainer(s.id)
    await act.addFixedLists()
    expect(await inSpace(s.id)).toHaveLength(0)
  })
})
