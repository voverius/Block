import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore } from './store'
import { makeTracking } from './tracking'
import { makeActions } from './actions'
import { makeRoutineActions } from './routineActions'
import { buildRoutineViews } from './routineView'
import { createUndo } from '../lib/undo'
import { DEFAULT_RULE } from '../lib/recurrence'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

describe('routine view model', () => {
  it('shows name, list path, week dots and today actions', async () => {
    let clock = new Date(2026, 11, 23, 10).getTime()
    let n = 0
    const ids = () => `id${++n}`
    const store = makeStore(new BlockDB(`v${Math.random()}`), () => ++clock, ids)
    const tr = makeTracking(store, ids, { push: () => {} }, () => {})
    tr.register()
    const undo = createUndo()
    const ra = makeRoutineActions(store, tr, makeActions(store, undo), undo)
    ra.register()
    const list = await store.createContainer({ name: 'Health', parent_id: null })
    const item = await store.createItem({
      container_id: list.id,
      name: 'Gym',
      due_at: new Date(2026, 11, 23, 7).getTime(),
    })
    await tr.setRecurrence(item.id, { ...DEFAULT_RULE })
    const r = (await ra.createRoutine(item.id, { mode: 'weekly', perWeek: 3 }))!
    await ra.recordCheckIn(r.id, '2026-12-22')
    const read = async () =>
      buildRoutineViews(
        {
          routines: await store.db.routines.toArray(),
          targets: await store.db.routine_targets.toArray(),
          checkins: await store.db.routine_checkins.toArray(),
          recurrences: await store.db.recurrences.toArray(),
          items: await store.db.items.toArray(),
          containers: await store.db.containers.toArray(),
        },
        '2026-12-23',
      )
    const [v] = await read()
    expect(v).toMatchObject({
      id: r.id,
      name: 'Gym',
      listPath: ['Health'],
      paused: false,
      archived: false,
      today: { state: 'pending', hasRealOccurrence: true, canDone: true },
    })
    expect(v!.stats.week.days).toHaveLength(7)
    expect(v!.stats.week.days[1]).toMatchObject({ date: '2026-12-22', state: 'done' })
    // Five weeks for the detail's date controls, this week first.
    expect(v!.history.map((w) => w.monday)).toEqual([
      '2026-12-21',
      '2026-12-14',
      '2026-12-07',
      '2026-11-30',
      '2026-11-23',
    ])
    await ra.doneToday(r.id)
    expect((await read())[0]!.today).toMatchObject({ state: 'done', canDone: false })
    await ra.archive(r.id)
    expect(await read()).toHaveLength(0)
  })
})
