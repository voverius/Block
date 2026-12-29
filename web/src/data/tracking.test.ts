import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeTracking } from './tracking'
import type { ToastInput } from '../ui/controls/toastStore'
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

describe('timers under a minute', () => {
  it('keeps a sub-minute stop as an entry (ClickUp shows it as "<1m")', async () => {
    const pushed: Array<[string, () => Promise<void>]> = []
    const t2 = makeTracking(store, () => `s${++n}`, { push: (l, r) => void pushed.push([l, r]) })
    const item = await store.createItem({ container_id: await list(), name: 'Quick' })
    await t2.startTimer(item.id)
    clock += 20_000
    await t2.stopTimer()
    const [e] = await store.db.time_entries.toArray()
    expect(e).toMatchObject({ deleted_at: null, duration_ms: 20_000 })
    expect(pushed).toEqual([])
  })
  it('applies to the store timer used by list cells too', async () => {
    const item = await store.createItem({ container_id: await list(), name: 'Cell' })
    await store.startTimer(item.id)
    clock += 10_000
    await store.stopTimer()
    const [e] = await store.db.time_entries.toArray()
    expect(e).toMatchObject({ deleted_at: null, duration_ms: 10_000 })
  })
})

describe('switching timers', () => {
  const toasts: ToastInput[] = []
  let sw: ReturnType<typeof makeTracking>
  beforeEach(() => {
    toasts.length = 0
    sw = makeTracking(
      store,
      () => `w${++n}`,
      { push: () => {} },
      (t) => void toasts.push(t),
    )
    sw.register()
  })
  const running = async () =>
    (await store.db.time_entries.toArray()).filter((e) => e.end_at === null && !e.deleted_at)

  it('ends the old entry at the instant the new one starts and toasts once', async () => {
    const a = await store.createItem({ container_id: await list(), name: 'WH' })
    const b = await store.createItem({ container_id: await list(), name: 'AI' })
    await sw.startTimer(a.id)
    expect(toasts).toEqual([])
    clock += 30 * 60_000
    await sw.startTimer(b.id)
    const all = await store.db.time_entries.toArray()
    const old = all.find((e) => e.item_id === a.id)!
    const fresh = all.find((e) => e.item_id === b.id)!
    expect(old.end_at).toBe(fresh.start_at)
    expect(old.duration_ms).toBe(30 * 60_000)
    expect(toasts.map((t) => t.text)).toEqual(['Switched from WH to AI'])
    expect(toasts[0]!.action!.label).toBe('Undo')
  })

  it('does not toast for a start with nothing running, a repeat start or a stop', async () => {
    const a = await store.createItem({ container_id: await list(), name: 'WH' })
    await sw.startTimer(a.id)
    await sw.startTimer(a.id)
    clock += 120_000
    await sw.stopTimer()
    expect(toasts).toEqual([])
  })

  it('toasts for every start path: resume an entry and the store hook', async () => {
    const a = await store.createItem({ container_id: await list(), name: 'WH' })
    const b = await store.createItem({ container_id: await list(), name: 'AI' })
    const old = await sw.addEntry({ item_id: b.id, start: at(18, 9), end: at(18, 10) })
    await sw.startTimer(a.id)
    clock += 120_000
    await sw.resumeEntry(old)
    await store.startTimer(a.id)
    // AI ran no time at all: its entry is still kept (ClickUp keeps sub-minute entries).
    expect(toasts.map((t) => t.text)).toEqual(['Switched from WH to AI', 'Switched from AI to WH'])
  })

  it('undo deletes the new entry and reopens the previous one as a continuation', async () => {
    const a = await store.createItem({ container_id: await list(), name: 'WH' })
    const b = await store.createItem({ container_id: await list(), name: 'AI' })
    await sw.startTimer(a.id, { description: 'note' })
    const first = (await running())[0]!
    clock += 600_000
    await sw.startTimer(b.id)
    clock += 5_000
    await toasts[0]!.action!.run()
    const run = await running()
    expect(run).toHaveLength(1)
    expect(run[0]).toMatchObject({
      id: first.id,
      start_at: first.start_at,
      end_at: null,
      duration_ms: null,
      description: 'note',
    })
    const gone = (await store.db.time_entries.toArray()).find((e) => e.item_id === b.id)!
    expect(gone.deleted_at).not.toBeNull()
  })

  it('undo also restores a previous entry that was under a minute', async () => {
    const a = await store.createItem({ container_id: await list(), name: 'WH' })
    const b = await store.createItem({ container_id: await list(), name: 'AI' })
    await sw.startTimer(a.id)
    clock += 10_000
    await sw.startTimer(b.id)
    await toasts[0]!.action!.run()
    expect((await running()).map((e) => e.item_id)).toEqual([a.id])
  })
})

describe('timer write failures', () => {
  it('keeps the previous state, reports the reason and retries', async () => {
    const toasts: ToastInput[] = []
    const t2 = makeTracking(
      store,
      () => `f${++n}`,
      { push: () => {} },
      (t) => void toasts.push(t),
    )
    const item = await store.createItem({ container_id: await list(), name: 'Write' })
    const put = vi.spyOn(store.db, 'transaction').mockRejectedValueOnce(new Error('disk full'))
    expect(await t2.startTimer(item.id)).toBeNull()
    expect(await store.db.time_entries.toArray()).toEqual([])
    expect(t2.failure.get()).toMatchObject({ reason: expect.stringContaining('disk full') })
    expect(toasts[0]).toMatchObject({ tone: 'error', action: { label: 'Retry' } })
    await toasts[0]!.action!.run()
    put.mockRestore()
    expect((await store.db.time_entries.toArray()).filter((e) => e.end_at === null)).toHaveLength(1)
    expect(t2.failure.get()).toBeNull()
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

const list = async () => (await store.db.containers.toArray())[0]!.id
const openNamed = async (name: string) =>
  (await store.db.items.toArray()).filter(
    (i) => i.name === name && i.deleted_at === null && i.status !== 'complete',
  )

describe('recurrence: ONE task, moved on when finished (ClickUp)', () => {
  const daily = { ...DEFAULT_RULE }
  const gym = async (d = 23, p = {}) => {
    const t = await store.createItem({
      container_id: await list(),
      name: 'Gym',
      start_at: at(d, 7),
      due_at: at(d, 7, 15),
    })
    await tr.setRecurrence(t.id, { ...daily, ...p })
    return t
  }

  it('daily on time: the same task reopens tomorrow, time, span and data kept', async () => {
    clock = at(23, 8)
    const t = await gym()
    await store.update('items', t.id, { description_md: 'Legs' })
    await tr.addEntry({ item_id: t.id, start: at(23, 7), end: at(23, 7, 30) })
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.get(t.id)).toMatchObject({
      status: 'todo',
      start_at: at(24, 7),
      due_at: at(24, 7, 15),
      done_at: null,
      description_md: 'Legs',
    })
    expect((await store.db.time_entries.toArray()).filter((e) => e.item_id === t.id)).toHaveLength(
      1,
    )
    expect((await tr.recurrenceOf(t.id))!.generated).toBe(1)
    expect(await openNamed('Gym')).toHaveLength(1)
  })

  it('three days late: next is the first after now; no task per missed day', async () => {
    clock = at(23, 10)
    const t = await gym(20)
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.get(t.id)).toMatchObject({ start_at: at(24, 7), status: 'todo' })
    expect(await store.db.items.count()).toBe(1)
  })

  it('early completion of weekly Mon/Wed/Fri due Wed 30: next is Fri 1 Jan', async () => {
    clock = at(23, 10)
    const t = await store.createItem({ container_id: await list(), name: 'W', due_at: at(30, 9) })
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week', weekdays: [1, 3, 5] })
    await store.setStatus(t.id, 'complete')
    expect((await store.db.items.get(t.id))!.due_at).toBe(new Date(2027, 0, 1, 9).getTime())
  })

  it('create: the old task stays complete with its time and loses the rule', async () => {
    clock = at(23, 8)
    const t = await gym(23, { action: 'create' })
    await tr.addEntry({ item_id: t.id, start: at(23, 7), end: at(23, 7, 30) })
    await store.addTag(t.id, 'legs')
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.setStatus(t.id, 'complete')
    const nextId = occurrenceId(series, at(24, 7, 15))
    expect(await store.db.items.get(t.id)).toMatchObject({
      status: 'complete',
      start_at: at(23, 7),
    })
    expect(await tr.recurrenceOf(t.id)).toBeUndefined()
    expect(await store.db.items.get(nextId)).toMatchObject({
      name: 'Gym',
      status: 'todo',
      start_at: at(24, 7),
      due_at: at(24, 7, 15),
    })
    expect((await tr.recurrenceOf(nextId))!.id).toBe(series)
    // Time entries stay on the old task; tags are on both.
    const entries = await store.db.time_entries.toArray()
    expect(entries.map((e) => e.item_id)).toEqual([t.id])
    const tags = (await store.db.item_tags.toArray()).filter((l) => l.deleted_at === null)
    expect(tags.map((l) => l.item_id).sort()).toEqual([t.id, nextId].sort())
  })

  it('cancelled (a Done status) fires "Task is done" but not "Task is complete"', async () => {
    clock = at(23, 8)
    const a = await gym(23, { trigger: 'complete' })
    await store.setStatus(a.id, 'cancelled')
    expect(await store.db.items.get(a.id)).toMatchObject({
      status: 'cancelled',
      start_at: at(23, 7),
    })
    const b = await store.createItem({ container_id: await list(), name: 'B', due_at: at(23, 9) })
    await tr.setRecurrence(b.id, { ...DEFAULT_RULE, trigger: 'done' })
    await store.setStatus(b.id, 'cancelled')
    expect(await store.db.items.get(b.id)).toMatchObject({ status: 'todo', due_at: at(24, 9) })
  })

  it('ends after 1 more time: the next occurrence is a plain task', async () => {
    clock = at(23, 8)
    const t = await gym(23, { end: { kind: 'count', n: 1 } })
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.get(t.id)).toMatchObject({ status: 'todo', start_at: at(24, 7) })
    expect(await tr.recurrenceOf(t.id)).toBeUndefined()
    await store.setStatus(t.id, 'complete')
    expect((await store.db.items.get(t.id))!.status).toBe('complete')
  })

  it('an end set on a series that already moved on counts from the Save', async () => {
    clock = at(23, 8)
    const t = await gym(23, { action: 'create' })
    const row = (await tr.recurrenceOf(t.id))!
    await store.put('recurrences', [{ ...row, generated: 4 }])
    await tr.setRecurrence(t.id, { ...tr.readRule(row), end: { kind: 'count', n: 1 } })
    await store.setStatus(t.id, 'complete')
    const next = occurrenceId(row.id, at(24, 7, 15))
    expect(await store.db.items.get(next)).toMatchObject({ status: 'todo', start_at: at(24, 7) })
    expect(await tr.recurrenceOf(next)).toBeUndefined()
  })

  it('ends on a date', async () => {
    clock = at(23, 8)
    const t = await gym(23, { end: { kind: 'date', at: at(24, 23) } })
    await store.setStatus(t.id, 'complete')
    expect(await tr.recurrenceOf(t.id)).toBeUndefined()
    expect((await store.db.items.get(t.id))!.start_at).toBe(at(24, 7))
  })

  it('start only and due only move only that date', async () => {
    clock = at(23, 10)
    const s = await store.createItem({ container_id: await list(), name: 'S', start_at: at(23, 9) })
    await tr.setRecurrence(s.id, { ...DEFAULT_RULE, timeMin: 18 * 60 })
    await store.setStatus(s.id, 'complete')
    expect(await store.db.items.get(s.id)).toMatchObject({ start_at: at(24, 18), due_at: null })
    const d = await store.createItem({ container_id: await list(), name: 'D', due_at: at(23, 9) })
    await tr.setRecurrence(d.id, { ...DEFAULT_RULE })
    await store.setStatus(d.id, 'complete')
    expect(await store.db.items.get(d.id)).toMatchObject({ start_at: null, due_at: at(24, 9) })
  })

  it('skip to next date moves the task without finishing it; Undo puts it back', async () => {
    clock = at(23, 8)
    const t = await gym()
    const undo = (await tr.skipToNext(t.id))!
    expect(await store.db.items.get(t.id)).toMatchObject({ status: 'todo', start_at: at(24, 7) })
    expect((await tr.recurrenceOf(t.id))!.generated).toBe(1)
    await undo()
    expect(await store.db.items.get(t.id)).toMatchObject({ start_at: at(23, 7) })
    expect((await tr.recurrenceOf(t.id))!.generated).toBe(0)
  })

  it('stop repeating removes the rule and keeps the task', async () => {
    const t = await gym()
    await tr.clearRecurrence(t.id)
    expect(await tr.recurrenceOf(t.id)).toBeUndefined()
    expect(await store.db.items.get(t.id)).toMatchObject({ deleted_at: null, start_at: at(23, 7) })
    expect(await tr.ghosts(at(23, 0), at(31, 0))).toEqual([])
  })

  it('sync recurrence to due date restarts the calendar from the task date', async () => {
    const t = await store.createItem({ container_id: await list(), name: 'W', due_at: at(25, 6) })
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week', weekdays: [5], timeMin: 360 })
    await store.update('items', t.id, { due_at: at(22, 9) })
    await tr.syncToDue(t.id)
    const r = tr.readRule((await tr.recurrenceOf(t.id))!)
    expect(r).toMatchObject({ weekdays: [2], timeMin: null })
    expect((await tr.recurrenceOf(t.id))!.anchor_at).toBe(at(22, 9))
  })

  it('ghosts preview the coming dates after now, never past days, never stored', async () => {
    clock = at(23, 10)
    const t = await gym(19)
    const g = await tr.ghosts(at(18, 0), at(27, 0))
    expect(g.map((x) => [x.at, x.due_at, x.headId])).toEqual([
      [at(24, 7), at(24, 7, 15), t.id],
      [at(25, 7), at(25, 7, 15), t.id],
      [at(26, 7), at(26, 7, 15), t.id],
    ])
    expect(await store.db.items.count()).toBe(1)
  })

  it('editing the task time moves what the previews show', async () => {
    clock = at(23, 6)
    const t = await gym()
    await store.update('items', t.id, { start_at: at(23, 9), due_at: at(23, 9, 30) })
    const [first] = await tr.ghosts(at(24, 0), at(25, 0))
    expect([first!.start_at, first!.due_at]).toEqual([at(24, 9), at(24, 9, 30)])
  })

  it('an ordinary clock edit clears the "at": repeats follow the task, also back at 7:15', async () => {
    clock = at(23, 6)
    const t = await gym(23, { timeMin: 8 * 60 })
    const firstDue = async () => (await tr.ghosts(at(24, 0), at(25, 0)))[0]!.due_at
    expect(await firstDue()).toBe(at(24, 8))
    // Task panel, calendar drag: the task now ends at 9:00.
    await store.update('items', t.id, { start_at: at(23, 8, 45), due_at: at(23, 9) })
    expect(tr.readRule((await tr.recurrenceOf(t.id))!)).toMatchObject({ timeMin: null })
    expect(await firstDue()).toBe(at(24, 9))
    // Back to 7:15 by hand: the old "at" does not come back.
    await store.update('items', t.id, { start_at: at(23, 7), due_at: at(23, 7, 15) })
    expect(await firstDue()).toBe(at(24, 7, 15))
    // Finishing a moved task keeps its own time and span.
    await store.update('items', t.id, { start_at: at(23, 8, 45), due_at: at(23, 9) })
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.get(t.id)).toMatchObject({
      start_at: at(24, 8, 45),
      due_at: at(24, 9),
    })
  })

  it('once the task has moved to the "at", the task time alone drives the repeats', async () => {
    clock = at(23, 8)
    const t = await gym(23, { timeMin: 8 * 60 })
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.get(t.id)).toMatchObject({
      start_at: at(24, 7, 45),
      due_at: at(24, 8),
    })
    expect(tr.readRule((await tr.recurrenceOf(t.id))!)).toMatchObject({ timeMin: null })
    // Moved back to 7:15 by hand: the repeats follow it, the old "at" does not come back.
    await store.update('items', t.id, { start_at: at(24, 7), due_at: at(24, 7, 15) })
    expect((await tr.ghosts(at(25, 0), at(26, 0)))[0]!.due_at).toBe(at(25, 7, 15))
  })

  it('a day shift keeps an explicit "at"', async () => {
    clock = at(20, 6)
    const t = await gym(21, { timeMin: 8 * 60 })
    await store.update('items', t.id, { start_at: at(22, 7), due_at: at(22, 7, 15) })
    expect((await tr.ghosts(at(23, 0), at(24, 0)))[0]!.due_at).toBe(at(23, 8))
  })

  it('does not duplicate when another device already created the occurrence', async () => {
    clock = at(23, 8)
    const t = await gym(23, { action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!.id
    const id = occurrenceId(series, at(24, 7, 15))
    await store.db.items.put({ ...t, id, start_at: at(24, 7), due_at: at(24, 7, 15) })
    await store.setStatus(t.id, 'complete')
    expect((await store.db.items.toArray()).filter((i) => i.name === 'Gym')).toHaveLength(2)
  })
})

describe('Include in new task', () => {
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
    // The completed task keeps its own value.
    const own = (await store.db.field_values.toArray()).filter((v) => v.item_id === t.id)
    expect(own.map((v) => [v.value, v.deleted_at])).toEqual([['Block', null]])
  })

  it('leaves out what the include options turn off', async () => {
    const L = await list()
    const t = await store.createItem({ container_id: L, name: 'Report', start_at: at(18, 9) })
    await store.update('items', t.id, { description_md: 'Steps' })
    await store.createItem({ container_id: L, name: 'Draft', parent_item_id: t.id })
    await store.createChecklist(t.id, 'Checks')
    await store.addTag(t.id, 'x')
    const copy = {
      ...DEFAULT_COPY,
      description: false,
      subtasks: false,
      checklists: false,
      tags: false,
    }
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, unit: 'week', action: 'create', copy })
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.setStatus(t.id, 'complete')
    const nextId = occurrenceId(series, at(25, 9))
    expect((await store.db.items.get(nextId))!.description_md).toBeNull()
    expect((await store.db.items.toArray()).filter((i) => i.parent_item_id === nextId)).toEqual([])
    expect((await store.db.checklists.toArray()).filter((c) => c.item_id === nextId)).toEqual([])
    expect((await store.db.item_tags.toArray()).filter((l) => l.item_id === nextId)).toEqual([])
  })
})

describe('Week auto-fill on the created task', () => {
  it('recalculates the copied Week from the new task dates', async () => {
    const L = await list()
    const options = Array.from({ length: 53 }, (_, i) => ({
      id: `w${i + 1}`,
      name: String(i + 1),
      orderindex: i,
    }))
    const def = await store.createFieldDef({
      name: 'Week',
      type: 'drop_down',
      container_id: L,
      config: { options, autofill: { kind: 'iso_week', manual: [] } },
    })
    // Sun 27 Dec 2026 is in ISO week 52; Mon 28 Dec starts week 53.
    clock = at(27, 8)
    const t = await store.createItem({ container_id: L, name: 'Run', due_at: at(27, 9) })
    await store.setFieldValue(t.id, def.id, 51)
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!.id
    await store.setStatus(t.id, 'complete')
    const next = occurrenceId(series, at(28, 9))
    expect((await store.db.field_values.get([next, def.id]))?.value).toBe(52)
    expect((await store.db.field_values.get([t.id, def.id]))?.value).toBe(51)
  })
})

describe('repair of the copies the earlier engine made', () => {
  it('keeps the open ClickUp task, soft-deletes the copies, and undoes', async () => {
    const L = await list()
    clock = at(23, 9)
    const cu = await store.createItem({ container_id: L, name: 'Gym', start_at: at(19, 7) })
    await store.update('items', cu.id, { due_at: at(19, 7, 30), clickup_id: 'cu' } as never)
    const sid = 'series-gym'
    const copies = [20, 21, 22, 23].map((d) => occurrenceId(sid, at(d, 7)))
    for (const [k, id] of copies.entries()) {
      await store.db.items.put({
        ...cu,
        id,
        clickup_id: null,
        start_at: at(20 + k, 7),
        due_at: at(20 + k, 7, 15),
      } as never)
    }
    await store.update('items', copies[3]!, { description_md: 'note' })
    await store.put('recurrences', [
      {
        id: sid,
        item_id: copies[3]!,
        rule: { trigger: 'schedule', action: 'create', members: [cu.id] },
        anchor_at: at(19, 7),
        generated: 4,
        created_at: 1,
        updated_at: 1,
        deleted_at: null,
      },
    ])
    expect(await openNamed('Gym')).toHaveLength(5)
    const [done] = await tr.repairSeries()
    expect(done!.plan.remove).toEqual(copies)
    expect((await openNamed('Gym')).map((i) => i.id)).toEqual([cu.id])
    expect((await store.db.items.get(cu.id))!.description_md).toBe('note')
    expect((await store.db.recurrences.get(sid))!.item_id).toBe(cu.id)
    expect(await tr.repairSeries()).toEqual([])
    await tr.undoRepair(sid)
    expect(await openNamed('Gym')).toHaveLength(5)
    expect((await store.db.recurrences.get(sid))!.item_id).toBe(copies[3])
    expect((await store.db.items.get(cu.id))!.description_md).toBeNull()
    // An undone repair stays undone.
    expect(await tr.repairSeries()).toEqual([])
    expect(await openNamed('Gym')).toHaveLength(5)
  })
})

describe('repair again, when a stale client brought the copies back', () => {
  const sid = 'series-gym'
  const note = 'ASDASDSADASD'
  /** The live case: ClickUp keeper kept by round 6, copies back with their ids, a live head. */
  async function stale() {
    const L = await list()
    clock = at(27, 8)
    const cu = await store.createItem({ container_id: L, name: 'Gym', start_at: at(19, 7) })
    await store.update('items', cu.id, {
      due_at: at(19, 7, 30),
      clickup_id: 'cu',
      description_md: note,
    } as never)
    const ids = [20, 21, 22, 23, 24, 25, 26, 27].map((d) => occurrenceId(sid, at(d, 7, 15)))
    for (const [k, id] of ids.entries()) {
      await store.db.items.put({
        ...cu,
        id,
        clickup_id: null,
        description_md: note,
        start_at: at(20 + k, 7),
        due_at: at(20 + k, 7, 15),
      } as never)
    }
    const log = {
      at: 1,
      keptId: cu.id,
      previousHeadId: ids[3]!,
      removed: ids.slice(0, 4),
      movedEntries: [],
      description: null,
    }
    await store.put('recurrences', [
      {
        id: sid,
        item_id: ids[7]!,
        rule: { trigger: 'schedule', action: 'create', repair: log },
        anchor_at: at(19, 7),
        generated: 14,
        created_at: 1,
        updated_at: 1,
        deleted_at: null,
      },
    ])
    return { cu, ids, head: ids[7]! }
  }
  const open = async () => (await openNamed('Gym')).map((i) => i.id)

  it('leaves the live recurring task alone, removes the rest once, and Undo brings them back', async () => {
    const { cu, ids, head } = await stale()
    const before = await store.db.items.get(head)
    expect(await open()).toHaveLength(9)
    const [done] = await tr.repairSeries()
    expect(done!.announce).toBe(true)
    expect(await open()).toEqual([head])
    expect(await store.db.items.get(head)).toEqual(before)
    expect((await store.db.recurrences.get(sid))!.item_id).toBe(head)
    // Shown once: nothing more to do, and nothing to announce again.
    expect(await tr.repairSeries()).toEqual([])
    await tr.undoRepair(sid)
    expect(await open()).toHaveLength(9)
    expect((await store.db.items.get(cu.id))!.deleted_at).toBeNull()
    expect(new Set(await open())).toEqual(new Set([cu.id, ...ids]))
  })

  it('cleans a copy that comes back later with its deterministic id, without a second toast', async () => {
    const { ids, head } = await stale()
    await tr.repairSeries()
    const gone = (await store.db.items.get(ids[2]!))!
    clock += 60_000
    // The stale client re-puts the whole row, newer than the soft delete.
    await store.db.items.put({ ...gone, deleted_at: null, updated_at: clock, created_at: clock })
    expect(await open()).toHaveLength(2)
    const [again] = await tr.repairSeries()
    expect(again!.announce).toBe(false)
    expect(await open()).toEqual([head])
    // One Undo still restores everything the repair removed, earlier runs included.
    await tr.undoRepair(sid)
    expect(await open()).toHaveLength(9)
  })
})

describe('completing a recurring task never brings back a removed day', () => {
  it('skips an occurrence the repair soft-deleted and creates the following one', async () => {
    const L = await list()
    clock = at(23, 8)
    const t = await store.createItem({
      container_id: L,
      name: 'Gym',
      start_at: at(23, 7),
      due_at: at(23, 7, 15),
    })
    await tr.setRecurrence(t.id, { ...DEFAULT_RULE, action: 'create' })
    const series = (await tr.recurrenceOf(t.id))!
    const day24 = occurrenceId(series.id, at(24, 7, 15))
    await store.db.items.put({
      ...t,
      id: day24,
      start_at: at(24, 7),
      due_at: at(24, 7, 15),
      deleted_at: clock - 5,
      updated_at: clock - 5,
    })
    await store.put('recurrences', [
      {
        ...series,
        rule: {
          ...tr.readRule(series),
          repair: {
            at: 1,
            keptId: t.id,
            previousHeadId: t.id,
            removed: [day24],
            movedEntries: [],
            description: null,
          },
        },
      },
    ])
    await store.setStatus(t.id, 'complete')
    expect(await store.db.items.get(day24)).toMatchObject({ deleted_at: clock - 5 })
    const next = occurrenceId(series.id, at(25, 7, 15))
    expect(await store.db.items.get(next)).toMatchObject({ deleted_at: null, start_at: at(25, 7) })
    expect((await tr.recurrenceOf(next))!.item_id).toBe(next)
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

describe('quick time entries', () => {
  const toasts: ToastInput[] = []
  const stack: Array<[string, () => Promise<void>]> = []
  let q: ReturnType<typeof makeTracking>
  beforeEach(() => {
    toasts.length = 0
    stack.length = 0
    q = makeTracking(
      store,
      () => `q${++n}`,
      { push: (l, r) => void stack.push([l, r]) },
      (t) => void toasts.push(t),
    )
    q.register()
  })
  const live = async () => (await store.db.time_entries.toArray()).filter((e) => !e.deleted_at)

  it('adds one entry, says what was added, and Undo removes exactly it', async () => {
    const item = await store.createItem({ container_id: await list(), name: 'Gym' })
    const other = await q.addEntry({ item_id: item.id, start: at(17, 9), end: at(17, 10) })
    await q.addQuickEntry({ item_id: item.id, start: at(18, 10, 30), end: at(18, 12) })
    expect((await live()).map((e) => e.duration_ms)).toEqual([3_600_000, 5_400_000])
    expect(toasts.map((t) => t.text)).toEqual(['Added 1h 30m to Gym'])
    expect(toasts[0]!.action!.label).toBe('Undo')
    expect(stack).toEqual([])
    await toasts[0]!.action!.run()
    expect((await live()).map((e) => e.id)).toEqual([other.id])
  })
  it('leaves no note, tag or billable on the entry', async () => {
    const item = await store.createItem({ container_id: await list(), name: 'Gym' })
    const e = await q.addQuickEntry({ item_id: item.id, start: at(18, 11), end: at(18, 12) })
    expect(e).toMatchObject({ description: null, billable: 0, source: 'manual' })
  })
})
