import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeTracking } from './tracking'
import { DEFAULT_RULE, occurrenceId } from '../lib/recurrence'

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
    const nextId = occurrenceId(series, at(25, 9))
    const created = await store.db.items.get(nextId)
    expect(created).toMatchObject({ name: 'Pay', status: 'todo', start_at: at(25, 9) })
    expect((await store.db.items.get(t.id))!.status).toBe('complete')
    expect((await tr.recurrenceOf(nextId))!.id).toBe(series)
    expect(await tr.recurrenceOf(t.id)).toBeUndefined()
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
