import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeTracking, SCHEDULE_SETTLE_MS } from './tracking'
import { DEFAULT_COPY, DEFAULT_RULE, occurrenceId } from '../lib/recurrence'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
let clock = at(18, 12)
let n = 0
let store: Store
let tr: ReturnType<typeof makeTracking>

beforeEach(async () => {
  clock = at(18, 12)
  n = 0
  const db = new BlockDB(`t${Math.random()}`)
  const ids = () => `id${++n}`
  store = makeStore(db, () => clock, ids)
  tr = makeTracking(store, ids)
  tr.register()
  await store.createContainer({ name: 'L', parent_id: null })
})

const list = async () => (await store.db.containers.toArray())[0]!.id
/** Lets an on-schedule completion settle, then runs the series scheduler. */
const settle = async () => {
  clock += SCHEDULE_SETTLE_MS
  await tr.advanceSchedules()
}

describe('timers under a minute', () => {
  it('discards a sub-minute stop with an undo that restores it', async () => {
    const pushed: Array<[string, () => Promise<void>]> = []
    const t2 = makeTracking(store, () => `s${++n}`, { push: (l, r) => void pushed.push([l, r]) })
    const item = await store.createItem({ container_id: await list(), name: 'Quick' })
    await t2.startTimer(item.id)
    clock += 20_000
    await t2.stopTimer()
    const [e] = await store.db.time_entries.toArray()
    expect(e!.deleted_at).not.toBeNull()
    expect(pushed.map((p) => p[0])).toEqual(['Timer on “Quick” under a minute — not saved'])
    await pushed[0]![1]()
    expect((await store.db.time_entries.toArray())[0]).toMatchObject({
      deleted_at: null,
      duration_ms: 20_000,
    })
  })
  it('applies to the store timer used by list cells too', async () => {
    const item = await store.createItem({ container_id: await list(), name: 'Cell' })
    await store.startTimer(item.id)
    clock += 10_000
    await store.stopTimer()
    const [e] = await store.db.time_entries.toArray()
    expect(e!.deleted_at).not.toBeNull()
  })
  it('keeps a stop of a minute or more', async () => {
    const t2 = makeTracking(store, () => `k${++n}`, { push: () => {} })
    const item = await store.createItem({ container_id: await list(), name: 'Long' })
    await t2.startTimer(item.id)
    clock += 60_000
    await t2.stopTimer()
    expect((await store.db.time_entries.toArray())[0]!.deleted_at).toBeNull()
  })
})

describe('deleting entries', () => {
  it('deletes at once with an undo toast that restores the entry', async () => {
    const pushed: Array<[string, () => Promise<void>]> = []
    const t2 = makeTracking(store, () => `d${++n}`, { push: (l, r) => void pushed.push([l, r]) })
    const item = await store.createItem({ container_id: await list(), name: 'Write' })
    const e = await t2.addEntry({ item_id: item.id, start: at(18, 9), end: at(18, 10) })
    await t2.deleteEntry(e.id)
    expect((await store.db.time_entries.get(e.id))?.deleted_at).not.toBeNull()
    expect(pushed.map((p) => p[0])).toEqual(['Time entry deleted'])
    await pushed[0]![1]()
    expect((await store.db.time_entries.get(e.id))?.deleted_at).toBeNull()
  })
})

describe('timers', () => {
  it('toggles, resumes the last entry and queues changes for sync', async () => {
    const item = await store.createItem({ container_id: await list(), name: 'Books' })
    await tr.startTimer(item.id, { description: 'ch1', billable: 1 })
    clock += 600_000
    await tr.toggleTimer()
    let [e] = await store.db.time_entries.toArray()
    expect(e).toMatchObject({ item_id: item.id, duration_ms: 600_000, end_at: clock })
    clock += 1000
    await tr.resumeLast()
    const all = await store.db.time_entries.toArray()
    expect(all).toHaveLength(2)
    e = all.find((x) => x.end_at === null)!
    expect(e).toMatchObject({ item_id: item.id, description: 'ch1', billable: 1 })
    expect(await store.db.outbox.get(`time_entries|${e.id}`)).toBeTruthy()
  })

  it('switching task stops the running one and edits the running start', async () => {
    const a = await store.createItem({ container_id: await list(), name: 'A' })
    const b = await store.createItem({ container_id: await list(), name: 'B' })
    await tr.startTimer(a.id)
    clock += 60_000
    await tr.startTimer(b.id)
    const all = await store.db.time_entries.toArray()
    expect(all.filter((x) => x.end_at === null).map((x) => x.item_id)).toEqual([b.id])
    await tr.setRunningStart(clock - 120_000)
    expect((await store.db.time_entries.toArray()).find((x) => x.end_at === null)!.start_at).toBe(
      clock - 120_000,
    )
    await tr.setRunningStart(clock + 9_999_999)
    expect((await store.db.time_entries.toArray()).find((x) => x.end_at === null)!.start_at).toBe(
      clock,
    )
  })

  it('adds, edits and deletes entries with tags', async () => {
    const e = await tr.addEntry({
      item_id: null,
      start: at(18, 9),
      end: at(18, 10),
      description: 'plan',
      tags: ['deep'],
    })
    expect(e.duration_ms).toBe(3_600_000)
    expect(await tr.entryTags(e.id)).toEqual(['deep'])
    await tr.editEntry(e.id, { end: at(18, 11), tags: ['x', 'y'], billable: 1 })
    expect(await store.db.time_entries.get(e.id)).toMatchObject({
      duration_ms: 7_200_000,
      billable: 1,
    })
    expect((await tr.entryTags(e.id)).sort()).toEqual(['x', 'y'])
    await tr.deleteEntry(e.id)
    expect((await store.db.time_entries.get(e.id))!.deleted_at).toBe(clock)
  })
})

describe('recurrence on completion', () => {
  it('reopens the Gym task on the next Friday 18:00 as to do', async () => {
    const gym = await store.createItem({
      container_id: await list(),
      name: 'Gym',
      start_at: at(11, 18),
      due_at: at(11, 18, 15),
    })
    await tr.setRecurrence(gym.id, {
      ...DEFAULT_RULE,
      unit: 'week',
      weekdays: [5],
      timeMin: 18 * 60,
      trigger: 'complete',
      action: 'reopen',
      reopenStatus: 'todo',
    })
    clock = at(18, 19)
    await store.setStatus(gym.id, 'complete')
    expect(await store.db.items.get(gym.id)).toMatchObject({
      status: 'todo',
      start_at: at(25, 18),
      due_at: at(25, 18, 15),
      done_at: null,
    })
    expect((await tr.recurrenceOf(gym.id))!.generated).toBe(1)
  })

  it('creates the next task with a deterministic id and moves the rule to it', async () => {
    const t = await store.createItem({
      container_id: await list(),
      name: 'Pay',
      start_at: at(18, 9),
    })
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week', action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.setStatus(t.id, 'complete')
    await settle()
    const nextId = occurrenceId(series, at(25, 9))
    const created = await store.db.items.get(nextId)
    expect(created).toMatchObject({ name: 'Pay', status: 'todo', start_at: at(25, 9) })
    expect((await store.db.items.get(t.id))!.status).toBe('complete')
    expect((await tr.recurrenceOf(nextId))!.id).toBe(series)
    expect(await tr.recurrenceOf(t.id)).toBeUndefined()
  })

  it('copies what the include options say into the new task', async () => {
    const L = await list()
    const t = await store.createItem({ container_id: L, name: 'Report', start_at: at(18, 9) })
    await store.update('items', t.id, { description_md: 'Steps' })
    const sub = await store.createItem({
      container_id: L,
      name: 'Draft',
      parent_item_id: t.id,
      due_at: at(18, 11),
    })
    await store.createChecklist(t.id, 'Checks')
    const cl = (await store.db.checklists.toArray())[0]!
    await store.createChecklistItem(cl.id, 'Spell', null)
    const ci = (await store.db.checklist_items.toArray())[0]!
    await store.update('checklist_items', ci.id, { resolved: 1 })
    const def = await store.createFieldDef({
      name: 'Project',
      type: 'short_text',
      container_id: L,
      config: null,
    })
    await store.setFieldValue(t.id, def.id, 'Block')
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week', action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.setStatus(t.id, 'complete')
    await settle()
    const nextId = occurrenceId(series, at(25, 9))
    expect((await store.db.items.get(nextId))!.description_md).toBe('Steps')
    const subs = (await store.db.items.toArray()).filter((i) => i.parent_item_id === nextId)
    expect(subs.map((i) => [i.name, i.status, i.due_at])).toEqual([['Draft', 'todo', at(25, 11)]])
    expect(subs[0]!.id).not.toBe(sub.id)
    const lists = (await store.db.checklists.toArray()).filter((c) => c.item_id === nextId)
    expect(lists.map((c) => c.name)).toEqual(['Checks'])
    const items = (await store.db.checklist_items.toArray()).filter(
      (i) => i.checklist_id === lists[0]!.id,
    )
    expect(items.map((i) => [i.name, i.resolved])).toEqual([['Spell', 0]])
    const vals = (await store.db.field_values.toArray()).filter((v) => v.item_id === nextId)
    expect(vals.map((v) => v.value)).toEqual(['Block'])
  })

  it('leaves out what the include options turn off', async () => {
    const L = await list()
    const t = await store.createItem({ container_id: L, name: 'Report', start_at: at(18, 9) })
    await store.update('items', t.id, { description_md: 'Steps' })
    await store.createItem({ container_id: L, name: 'Draft', parent_item_id: t.id })
    await store.createChecklist(t.id, 'Checks')
    const copy = { ...DEFAULT_COPY, description: false, subtasks: false, checklists: false }
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week', action: 'create', copy })
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.setStatus(t.id, 'complete')
    await settle()
    const nextId = occurrenceId(series, at(25, 9))
    expect((await store.db.items.get(nextId))!.description_md).toBeNull()
    expect((await store.db.items.toArray()).filter((i) => i.parent_item_id === nextId)).toEqual([])
    expect((await store.db.checklists.toArray()).filter((c) => c.item_id === nextId)).toEqual([])
  })

  it('does not duplicate when another device already created the occurrence', async () => {
    const t = await store.createItem({
      container_id: await list(),
      name: 'Pay',
      start_at: at(18, 9),
    })
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week', action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.db.items.put({ ...t, id: occurrenceId(series, at(25, 9)), start_at: at(25, 9) })
    await store.setStatus(t.id, 'complete')
    await settle()
    const named = (await store.db.items.toArray()).filter((i) => i.name === 'Pay')
    expect(named).toHaveLength(2)
  })

  it('lists ghost occurrences and materialises one for editing', async () => {
    const t = await store.createItem({
      container_id: await list(),
      name: 'Rent',
      start_at: at(18, 9),
    })
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week' })
    const g = await tr.ghosts(at(18, 0), at(31, 0))
    expect(g.map((x) => x.at)).toEqual([at(25, 9)])
    const real = (await tr.materialise(g[0]!))!
    expect(real).toMatchObject({ name: 'Rent', start_at: at(25, 9) })
    expect(await tr.ghosts(at(18, 0), at(31, 0))).toEqual([])
    await store.remove('items', real.id)
    expect(await tr.ghosts(at(18, 0), at(31, 0))).toEqual([])
  })
})

describe('on-schedule recurrence', () => {
  const daily = { ...DEFAULT_RULE, unit: 'day' as const }
  const pay = async () =>
    store.createItem({ container_id: await list(), name: 'Pay', start_at: at(18, 9) })

  it('creates nothing at completion, then the next task once the completion settles', async () => {
    const t = await pay()
    await tr.setRecurrence(t.id, { ...daily, action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.count()).toBe(1)
    clock += SCHEDULE_SETTLE_MS - 1000
    expect(await tr.advanceSchedules()).toBe(0)
    expect(await store.db.items.count()).toBe(1)
    clock += 1000
    expect(await tr.advanceSchedules()).toBe(1)
    expect(await store.db.items.get(occurrenceId(series, at(19, 9)))).toMatchObject({
      name: 'Pay',
      status: 'todo',
      start_at: at(19, 9),
    })
    expect(await tr.advanceSchedules()).toBe(0)
  })

  it('reopens the same task with the next dates once the completion settles', async () => {
    const t = await pay()
    await tr.setRecurrence(t.id, { ...daily, action: 'reopen' })
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.get(t.id)).toMatchObject({
      status: 'complete',
      start_at: at(18, 9),
    })
    await settle()
    expect(await store.db.items.get(t.id)).toMatchObject({
      status: 'todo',
      start_at: at(19, 9),
      done_at: null,
    })
  })

  it('moves on when the next day arrives, completed or not', async () => {
    const t = await pay()
    await tr.setRecurrence(t.id, { ...daily, action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!.id
    clock = at(18, 23, 59)
    expect(await tr.advanceSchedules()).toBe(0)
    clock = at(19, 0, 1)
    expect(await tr.advanceSchedules()).toBe(1)
    expect((await store.db.items.get(t.id))!.status).toBe('todo')
    expect((await store.db.items.get(occurrenceId(series, at(19, 9))))!.start_at).toBe(at(19, 9))
    expect((await tr.recurrenceOf(occurrenceId(series, at(19, 9))))!.id).toBe(series)
  })

  it('catches up over missed days without passing today', async () => {
    const t = await pay()
    await tr.setRecurrence(t.id, { ...daily, action: 'reopen' })
    clock = at(21, 8)
    await tr.advanceSchedules()
    expect((await store.db.items.get(t.id))!.start_at).toBe(at(21, 9))
  })

  it('leaves after-completion series to the completion itself', async () => {
    const t = await pay()
    await tr.setRecurrence(t.id, { ...daily, trigger: 'complete', action: 'create' })
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.count()).toBe(2)
    clock = at(25, 12)
    expect(await tr.advanceSchedules()).toBe(0)
  })
})

describe('reminders', () => {
  it('fires an absolute and a relative reminder once', async () => {
    const t = await store.createItem({
      container_id: await list(),
      name: 'Call',
      start_at: at(18, 13),
    })
    await tr.createReminder(t.id, { kind: 'before_start', offset: 15 * 60_000 })
    await tr.createReminder(null, { at: at(18, 12, 30), title: 'Tea' })
    expect(await tr.takeDueReminders()).toEqual([])
    clock = at(18, 12, 45)
    const fired = await tr.takeDueReminders()
    expect(fired.map((r) => r.title).sort()).toEqual(['Call', 'Tea'])
    expect(fired.find((r) => r.title === 'Call')!.itemName).toBe('Call')
    expect(await tr.takeDueReminders()).toEqual([])
  })
})
