import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeTracking } from './tracking'
import { makeActions } from './actions'
import { makeRoutineActions } from './routineActions'
import { createUndo } from '../lib/undo'
import { DEFAULT_COPY, DEFAULT_RULE, type RecurrenceRule } from '../lib/recurrence'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

// Wed 23 Dec 2026, Europe/Madrid.
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
let clock = at(23, 10)
let n = 0
let store: Store
let tr: ReturnType<typeof makeTracking>
let act: ReturnType<typeof makeActions>
let undo: ReturnType<typeof createUndo>
let ra: ReturnType<typeof makeRoutineActions>
let listId = ''

beforeEach(async () => {
  clock = at(23, 10)
  n = 0
  const db = new BlockDB(`r${Math.random()}`)
  const ids = () => `id${++n}`
  store = makeStore(db, () => ++clock, ids)
  tr = makeTracking(store, ids, { push: () => {} }, () => {})
  tr.register()
  undo = createUndo()
  act = makeActions(store, undo)
  ra = makeRoutineActions(store, tr, act, undo)
  ra.register()
  listId = (await store.createContainer({ name: 'Personal', parent_id: null })).id
})

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)
const checkins = async () => live(await store.db.routine_checkins.toArray())
const items = async (name = 'Gym') =>
  live(await store.db.items.toArray()).filter((i) => i.name === name)

async function gym(rule: Partial<RecurrenceRule> = {}, due = at(23, 7)) {
  const item = await store.createItem({
    container_id: listId,
    name: 'Gym',
    start_at: due,
    due_at: due + 15 * 60_000,
  })
  await tr.setRecurrence(item.id, { ...DEFAULT_RULE, ...rule })
  return item
}
const weekly3 = { mode: 'weekly', perWeek: 3 } as const

describe('creating a routine', () => {
  it('tracks an existing recurring task: id is the series id, nothing else is created', async () => {
    const item = await gym()
    const before = (await store.db.items.toArray()).length
    const r = (await ra.createRoutine(item.id, weekly3))!
    const series = (await tr.recurrenceOf(item.id))!
    expect(r).toMatchObject({ id: series.id, started_on: '2026-12-23', archived: 0, pauses: [] })
    expect((await store.db.items.toArray()).length).toBe(before)
    const [t] = live(await store.db.routine_targets.toArray())
    // The goal applies from this week's Monday: this week is the incomplete first week.
    expect(t).toMatchObject({
      routine_id: series.id,
      effective_from: '2026-12-21',
      mode: 'weekly',
      per_week: 3,
    })
  })
  it('is one routine per recurrence series', async () => {
    const item = await gym()
    const a = await ra.createRoutine(item.id, weekly3)
    const b = await ra.createRoutine(item.id, { mode: 'weekly', perWeek: 5 })
    expect(b!.id).toBe(a!.id)
    expect(live(await store.db.routines.toArray())).toHaveLength(1)
    expect(live(await store.db.routine_targets.toArray())).toHaveLength(1)
  })
  it('refuses a task without a recurrence', async () => {
    const plain = await store.createItem({ container_id: listId, name: 'Plain' })
    expect(await ra.createRoutine(plain.id, weekly3)).toBeNull()
  })
  it('scheduled days take the rule days; a monthly rule has none', async () => {
    const wed = await gym({ unit: 'week', weekdays: [1, 3, 5] })
    const r = (await ra.createRoutine(wed.id, { mode: 'scheduled' }))!
    const [t] = live(await store.db.routine_targets.where('routine_id').equals(r.id).toArray())
    expect(t).toMatchObject({ mode: 'scheduled', per_week: null, weekdays: 0b0010101 })
    const monthly = await gym({ unit: 'month' })
    await expect(ra.createRoutine(monthly.id, { mode: 'scheduled' })).rejects.toThrow(/days/)
  })
  it('creates the recurring task and the routine together', async () => {
    const r = (await ra.createRecurringRoutine({
      containerId: listId,
      name: 'Stretch',
      rule: { ...DEFAULT_RULE },
      target: weekly3,
    }))!
    const [task] = await items('Stretch')
    expect(task!.due_at).not.toBeNull()
    expect((await tr.recurrenceOf(task!.id))!.id).toBe(r.id)
  })
  it('a chosen calendar time becomes the first block', async () => {
    const start = new Date(2026, 11, 23, 7).getTime()
    await ra.createRecurringRoutine({
      containerId: listId,
      name: 'Run',
      rule: { ...DEFAULT_RULE, unit: 'week', weekdays: [3] },
      target: weekly3,
      start_at: start,
      due_at: start + 30 * 60_000,
    })
    const [task] = await items('Run')
    expect([task!.start_at, task!.due_at]).toEqual([start, start + 30 * 60_000])
  })
  it('the identity survives the create-new-task recurrence mode', async () => {
    const item = await gym({ action: 'create', trigger: 'done' })
    const r = (await ra.createRoutine(item.id, weekly3))!
    await ra.doneToday(r.id)
    const head = (await tr.recurrenceOf((await items()).find((i) => i.status === 'todo')!.id))!
    expect(head.id).toBe(r.id)
    expect(head.item_id).not.toBe(item.id)
  })
})

describe('targets, pause and archive', () => {
  it('a target change takes effect next Monday and keeps the old version', async () => {
    const r = (await ra.createRoutine((await gym()).id, weekly3))!
    expect(await ra.setTarget(r.id, { mode: 'weekly', perWeek: 5 })).toBe('2026-12-28')
    const rows = live(await store.db.routine_targets.toArray()).sort((a, b) =>
      a.effective_from.localeCompare(b.effective_from),
    )
    expect(rows.map((t) => [t.effective_from, t.per_week])).toEqual([
      ['2026-12-21', 3],
      ['2026-12-28', 5],
    ])
    // Changing again before Monday replaces the pending version.
    await ra.setTarget(r.id, { mode: 'weekly', perWeek: 4 })
    const again = live(await store.db.routine_targets.toArray())
    expect(again.map((t) => t.per_week).sort()).toEqual([3, 4])
  })
  it('rejects a target of 0 or 8 days', async () => {
    const r = (await ra.createRoutine((await gym()).id, weekly3))!
    await expect(ra.setTarget(r.id, { mode: 'weekly', perWeek: 8 })).rejects.toThrow()
    await expect(ra.setTarget(r.id, { mode: 'weekly', perWeek: 0 })).rejects.toThrow()
  })
  it('pause and resume keep past check-ins and never touch the task', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    await ra.recordCheckIn(r.id, '2026-12-22')
    const dueBefore = (await store.db.items.get(item.id))!.due_at
    await ra.pause(r.id)
    expect((await store.db.routines.get(r.id))!.pauses).toEqual([{ from: '2026-12-23', to: null }])
    await ra.pause(r.id) // idempotent
    expect((await store.db.routines.get(r.id))!.pauses).toHaveLength(1)
    clock = at(30, 10)
    await ra.resume(r.id)
    expect((await store.db.routines.get(r.id))!.pauses).toEqual([
      { from: '2026-12-23', to: '2026-12-29' },
    ])
    expect(await checkins()).toHaveLength(1)
    expect((await store.db.items.get(item.id))!.due_at).toBe(dueBefore)
  })
  it('pausing and resuming on the same day leaves no pause', async () => {
    const r = (await ra.createRoutine((await gym()).id, weekly3))!
    await ra.pause(r.id)
    await ra.resume(r.id)
    expect((await store.db.routines.get(r.id))!.pauses).toEqual([])
  })
  it('archives and unarchives without deleting history', async () => {
    const r = (await ra.createRoutine((await gym()).id, weekly3))!
    await ra.recordCheckIn(r.id, '2026-12-22')
    await ra.archive(r.id)
    expect((await store.db.routines.get(r.id))!.archived).toBe(1)
    await ra.archive(r.id, false)
    expect((await store.db.routines.get(r.id))!.archived).toBe(0)
    expect(await checkins()).toHaveLength(1)
  })
})

describe('history check-ins', () => {
  it('record a past day without moving today’s task, once per day', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    const before = await store.db.items.get(item.id)
    const row = await ra.recordCheckIn(r.id, '2026-12-22')
    await ra.recordCheckIn(r.id, '2026-12-22')
    expect(row).toMatchObject({
      date: '2026-12-22',
      state: 'done',
      source: 'manual',
      item_id: null,
    })
    expect(await checkins()).toHaveLength(1)
    expect(await store.db.items.get(item.id)).toEqual(before)
  })
  it('refuses the future', async () => {
    const r = (await ra.createRoutine((await gym()).id, weekly3))!
    expect(await ra.recordCheckIn(r.id, '2026-12-24')).toBeNull()
    expect(await checkins()).toHaveLength(0)
  })
  it('a day before tracking began moves the start back', async () => {
    const r = (await ra.createRoutine((await gym()).id, weekly3))!
    await ra.recordCheckIn(r.id, '2026-12-16')
    expect((await store.db.routines.get(r.id))!.started_on).toBe('2026-12-16')
  })
  it('records other outcomes and corrects them, never downgrading a done day by accident', async () => {
    const r = (await ra.createRoutine((await gym()).id, weekly3))!
    await ra.recordCheckIn(r.id, '2026-12-22', 'skipped')
    await ra.recordCheckIn(r.id, '2026-12-22', 'done') // a correction replaces it
    expect((await checkins())[0]!.state).toBe('done')
    await ra.removeCheckIn(r.id, '2026-12-22')
    expect(await checkins()).toHaveLength(0)
    await ra.recordCheckIn(r.id, '2026-12-22') // and it comes back as the same row
    expect(await store.db.routine_checkins.count()).toBe(1)
    expect(await checkins()).toHaveLength(1)
  })
})

describe('done today', () => {
  it('completes the real task, records the check-in and advances once', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    const res = await ra.doneToday(r.id)
    expect(res).toBe('completed')
    expect(await checkins()).toMatchObject([
      { date: '2026-12-23', state: 'done', source: 'task', item_id: item.id },
    ])
    const all = await items()
    expect(all).toHaveLength(1) // reopened, no extra occurrence
    expect(all[0]!.due_at).toBeGreaterThan(at(24, 0))
    expect((await tr.recurrenceOf(item.id))!.generated).toBe(1)
  })
  it('a double tap or a retry awards nothing twice and does not advance twice', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    const out = await Promise.all([ra.doneToday(r.id), ra.doneToday(r.id)])
    expect(out.sort()).toEqual(['already', 'completed'])
    await ra.doneToday(r.id)
    expect(await checkins()).toHaveLength(1)
    expect((await tr.recurrenceOf(item.id))!.generated).toBe(1)
    expect(await items()).toHaveLength(1)
  })
  it('without a real occurrence today it records history only', async () => {
    const item = await gym({}, at(24, 7)) // due tomorrow
    const r = (await ra.createRoutine(item.id, weekly3))!
    expect(await ra.doneToday(r.id)).toBe('recorded')
    expect(await checkins()).toMatchObject([
      { date: '2026-12-23', state: 'done', source: 'manual' },
    ])
    expect(await store.db.items.get(item.id)).toMatchObject({ status: 'todo' })
    expect((await tr.recurrenceOf(item.id))!.generated).toBe(0)
  })
  it('completing from the calendar records the same single check-in', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    await act.setStatus(item.id, 'complete')
    expect(await checkins()).toMatchObject([
      { routine_id: r.id, date: '2026-12-23', state: 'done' },
    ])
    await ra.doneToday(r.id)
    expect(await checkins()).toHaveLength(1)
    expect((await tr.recurrenceOf(item.id))!.generated).toBe(1)
  })
  it('Migrated and Rejected earn nothing', async () => {
    const item = await gym({ trigger: 'done' })
    await ra.createRoutine(item.id, weekly3)
    await store.update('items', item.id, { source_status: 'Rejected' })
    await store.setStatus(item.id, 'complete')
    expect(await checkins()).toHaveLength(0)
  })
  it('undo puts the task, its dates and the check-in back together', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    const before = await store.db.items.get(item.id)
    await ra.doneToday(r.id)
    expect((await undo.undo())?.label).toBe('Done today')
    expect(await store.db.items.get(item.id)).toMatchObject({
      status: 'todo',
      due_at: before!.due_at,
      start_at: before!.start_at,
    })
    expect(await checkins()).toHaveLength(0)
    expect((await tr.recurrenceOf(item.id))!.generated).toBe(0)
  })
  it('undo of finishing the task from a list also removes its routine check-in', async () => {
    const item = await gym()
    await ra.createRoutine(item.id, weekly3)
    await act.setStatus(item.id, 'complete')
    expect(await checkins()).toHaveLength(1)
    await undo.undo()
    expect(await checkins()).toHaveLength(0)
  })
  it('undo leaves a check-in alone when the user logged that day by hand since', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    await act.setStatus(item.id, 'complete')
    await ra.removeCheckIn(r.id, '2026-12-23')
    await ra.recordCheckIn(r.id, '2026-12-23')
    await undo.undo()
    expect(await checkins()).toHaveLength(1)
  })
  it('undo of a create-mode completion removes the created task too', async () => {
    const item = await gym({ action: 'create', trigger: 'done' })
    const r = (await ra.createRoutine(item.id, weekly3))!
    await ra.doneToday(r.id)
    expect((await items()).length).toBe(2)
    await undo.undo()
    expect((await items()).map((i) => i.id)).toEqual([item.id])
    expect(await checkins()).toHaveLength(0)
  })
})

describe('done today with subtasks', () => {
  const sub = (parent: string, name: string) =>
    store.createItem({ container_id: listId, name, parent_item_id: parent })
  const statusOf = async (id: string) => (await store.db.items.get(id))?.status

  it('completes the subtasks of the task it completes, and undo restores them', async () => {
    const item = await gym({ action: 'create', copy: { ...DEFAULT_COPY, subtasks: true } })
    const a = await sub(item.id, 'A')
    const b = await sub(a.id, 'B')
    const r = (await ra.createRoutine(item.id, weekly3))!
    expect(await ra.doneToday(r.id)).toBe('completed')
    expect([await statusOf(a.id), await statusOf(b.id)]).toEqual(['complete', 'complete'])
    expect((await items('A')).filter((i) => i.status === 'todo')).toHaveLength(1)
    await undo.undo()
    expect([await statusOf(item.id), await statusOf(a.id), await statusOf(b.id)]).toEqual([
      'todo',
      'todo',
      'todo',
    ])
    expect(await checkins()).toHaveLength(0)
  })

  it('leaves subtasks open when the task reopens for its next date', async () => {
    const item = await gym({ action: 'reopen' })
    const a = await sub(item.id, 'A')
    const r = (await ra.createRoutine(item.id, weekly3))!
    await ra.doneToday(r.id)
    expect(await statusOf(a.id)).toBe('todo')
  })
})

describe('skip and cancel today', () => {
  it('skips with the existing skip operation and records a skipped day, once', async () => {
    const item = await gym()
    const r = (await ra.createRoutine(item.id, weekly3))!
    expect(await ra.skipToday(r.id)).toBe('skipped')
    expect(await ra.skipToday(r.id)).toBe('already')
    expect(await checkins()).toMatchObject([{ date: '2026-12-23', state: 'skipped' }])
    const moved = (await store.db.items.get(item.id))!
    expect(moved.status).toBe('todo')
    expect(moved.due_at).toBeGreaterThan(at(24, 0))
    expect((await tr.recurrenceOf(item.id))!.generated).toBe(1)
    await undo.undo()
    expect((await store.db.items.get(item.id))!.due_at).toBe(at(23, 7) + 15 * 60_000)
    expect(await checkins()).toHaveLength(0)
  })
  it('cancelling records a cancelled day and never credits', async () => {
    const item = await gym({ trigger: 'complete' })
    const r = (await ra.createRoutine(item.id, weekly3))!
    expect(await ra.cancelToday(r.id)).toBe('cancelled')
    expect(await checkins()).toMatchObject([{ date: '2026-12-23', state: 'cancelled' }])
    expect((await store.db.items.get(item.id))!.status).toBe('cancelled')
    await undo.undo()
    expect((await store.db.items.get(item.id))!.status).toBe('todo')
    expect(await checkins()).toHaveLength(0)
  })
  it('a cancellation never replaces a done day', async () => {
    const item = await gym({ trigger: 'complete' })
    const r = (await ra.createRoutine(item.id, weekly3))!
    await ra.recordCheckIn(r.id, '2026-12-23', 'done')
    await ra.cancelToday(r.id)
    expect((await checkins())[0]!.state).toBe('done')
  })
})
