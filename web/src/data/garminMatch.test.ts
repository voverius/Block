import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore } from './store'
import { makeTracking } from './tracking'
import { makeActions } from './actions'
import { EMPTY_CARDIO, makeCardio } from './cardio'
import { matchGarmin } from './garminMatch'
import { finishedWorkouts } from '../lib/sports'
import type { GarminActivity, Workout } from '../lib/types'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
const quiet = { push: () => {} }

/** One device: its own database, clock and ids. */
function device(name = 'a', now = at(29, 18)) {
  let n = 0
  const ids = () => `${name}${++n}`
  const store = makeStore(new BlockDB(`gm${Math.random()}`), () => now, ids)
  const tracking = makeTracking(store, ids, quiet, () => {})
  tracking.register()
  const actions = makeActions(store, quiet as never)
  const deps = { store, tracking, actions }
  const db = store.db
  return {
    deps,
    store,
    db,
    cardio: makeCardio(store, tracking, actions),
    run: () => matchGarmin(deps),
    live: async () => (await db.workouts.toArray()).filter((w) => w.deleted_at === null),
  }
}

const activity = (
  id: string,
  type: string,
  day: number,
  hour = 7,
  more: Partial<GarminActivity> = {},
): GarminActivity => ({
  id,
  date: `2026-12-${String(day).padStart(2, '0')}`,
  type,
  start: `2026-12-${String(day).padStart(2, '0')} ${String(hour).padStart(2, '0')}:30:00`,
  seconds: 2700,
  kcal: 390.4,
  bmr_kcal: 60,
  distance_m: null,
  avg_hr: 120,
  max_hr: 160,
  created_at: at(29, 9),
  updated_at: at(29, 9),
  deleted_at: null,
  ...more,
})

const weights = (id: string, task_id: string, day: number): Workout => ({
  ...EMPTY_CARDIO,
  id,
  task_id,
  type: 'weights',
  day: null,
  minutes: null,
  distance_m: null,
  kcal: null,
  garmin_activity_id: null,
  source: null,
  created_at: at(day, 19),
  updated_at: at(day, 20),
  finished_at: at(day, 20),
})

async function gym(d: ReturnType<typeof device>, day: number) {
  const space = await d.store.createContainer({ name: 'Health', parent_id: null })
  const list = await d.store.createContainer({ name: 'Gym', parent_id: space.id })
  return d.store.createItem({
    id: `task${day}`,
    container_id: list.id,
    name: 'Gym',
    start_at: at(day, 19),
    due_at: at(day, 20),
  })
}

describe('Garmin activities', () => {
  it('stand by themselves once, however often they arrive', async () => {
    const d = device()
    await d.store.put('garmin_activities', [
      activity('1', 'treadmill_running', 28, 7, { distance_m: 5004.6 }),
    ])
    await d.run()
    await d.db.outbox.clear()
    await d.store.put('garmin_activities', [
      activity('1', 'treadmill_running', 28, 7, { distance_m: 5004.6 }),
    ])
    await d.db.outbox.clear()
    await d.run()
    expect(await d.db.outbox.count()).toBe(0)
    expect(await d.live()).toMatchObject([
      {
        type: 'treadmill',
        source: 'garmin',
        garmin_activity_id: '1',
        task_id: '',
        day: '2026-12-28',
        minutes: 45,
        kcal: 330,
        distance_m: 5005,
        created_at: at(28, 7, 30),
        finished_at: at(28, 8, 15),
      },
    ])
  })

  it('give a logged workout its figures, its block and a time entry', async () => {
    const d = device()
    const task = await gym(d, 28)
    await d.store.update('items', task.id, { status: 'complete' })
    await d.store.put('workouts', [weights('w', task.id, 28)])
    await d.store.put('garmin_activities', [activity('2', 'strength_training', 28)])
    await d.run()
    const all = await d.live()
    expect(all).toMatchObject([
      {
        id: 'w',
        garmin_activity_id: '2',
        minutes: 45,
        kcal: 330,
        created_at: at(28, 7, 30),
        finished_at: at(28, 8, 15),
      },
    ])
    expect(await d.db.items.get(task.id)).toMatchObject({
      start_at: at(28, 7, 30),
      due_at: at(28, 8, 15),
    })
    expect(await d.db.time_entries.get(all[0]!.time_entry_id!)).toMatchObject({
      item_id: task.id,
      start_at: at(28, 7, 30),
      end_at: at(28, 8, 15),
      duration_ms: 2_700_000,
    })
    await d.db.outbox.clear()
    await d.run()
    expect(await d.db.outbox.count()).toBe(0)
  })

  it('leave strength alone until a workout of that day is finished', async () => {
    const d = device()
    await d.store.put('garmin_activities', [activity('2', 'strength_training', 28)])
    await d.store.put('workouts', [{ ...weights('w', '', 28), finished_at: null }])
    await d.run()
    expect(await d.live()).toMatchObject([{ id: 'w', garmin_activity_id: null }])
  })

  it('become one with a cardio added by hand, their figures winning', async () => {
    const d = device()
    const { id } = await d.cardio.add({ kind: 'run', day: '2026-12-28', minutes: 40, kcal: 200 })
    await d.store.put('garmin_activities', [activity('3', 'treadmill_running', 28)])
    await d.run()
    expect(await d.live()).toMatchObject([
      { id, type: 'run', source: 'manual', garmin_activity_id: '3', minutes: 45, kcal: 330 },
    ])
  })

  it('keep two activities of one day apart', async () => {
    const d = device()
    await d.store.put('garmin_activities', [
      activity('4', 'lap_swimming', 28, 7),
      activity('5', 'indoor_cycling', 28, 18),
    ])
    await d.run()
    expect((await d.live()).map((w) => w.type).sort()).toEqual(['spin', 'swim'])
  })

  it('do not come back once deleted', async () => {
    const d = device()
    await d.store.put('garmin_activities', [activity('6', 'running', 28)])
    await d.run()
    const [w] = await d.live()
    await d.store.remove('workouts', w!.id)
    await d.run()
    expect(await d.live()).toEqual([])
  })

  it('make the same rows on two devices', async () => {
    const rows = []
    for (const name of ['a', 'b']) {
      const d = device(name)
      await gym(d, 28)
      await d.store.put('garmin_activities', [activity('7', 'running', 28)])
      await d.run()
      rows.push({
        workouts: (await d.db.workouts.toArray()).map((w) => [w.id, w.task_id]),
        entries: (await d.db.time_entries.toArray()).map((e) => e.id),
      })
    }
    expect(rows[0]).toEqual(rows[1])
    expect(rows[0]!.entries).toHaveLength(1)
  })

  it('end as one when one device had the hand-added cardio and another did not', async () => {
    const a = device('a')
    const b = device('b')
    const { id } = await a.cardio.add({ kind: 'run', day: '2026-12-28', minutes: 45 })
    for (const d of [a, b]) {
      await d.store.put('garmin_activities', [activity('8', 'running', 28)])
      await d.run()
    }
    await a.store.put('workouts', await b.db.workouts.toArray())
    await a.run()
    expect(await a.live()).toMatchObject([{ id, garmin_activity_id: '8' }])
  })

  it('take in a cardio typed before Garmin brought it, even if it synced late', async () => {
    const d = device('a', at(28, 9))
    await d.store.put('garmin_activities', [activity('9', 'running', 28)])
    await d.run()
    const { id } = await d.cardio.add({ kind: 'run', day: '2026-12-28', minutes: 40 })
    await d.run()
    expect(await d.live()).toMatchObject([{ id: expect.any(String), garmin_activity_id: '9' }])
    expect(id).toBeTruthy()
  })

  it('fill the Gym block of a recent day', async () => {
    const d = device()
    const task = await gym(d, 28)
    await d.store.put('garmin_activities', [activity('10', 'running', 28)])
    await d.run()
    expect(await d.live()).toMatchObject([{ task_id: task.id }])
    expect(await d.db.items.get(task.id)).toMatchObject({
      status: 'complete',
      start_at: at(28, 7, 30),
      due_at: at(28, 8, 15),
    })
    expect(await d.db.time_entries.count()).toBe(1)
  })

  it('leave walks alone, and what was logged more than 14 days ago', async () => {
    const d = device()
    const run = { kind: 'Run', day: '2026-12-14', minutes: 45 }
    await d.store.put('workouts', [weights('w', '', 15)])
    await d.cardio.add(run)
    await d.store.put('garmin_activities', [
      activity('11', 'walking', 28),
      activity('12', 'casual_walking', 10),
      activity('13', 'strength_training', 15),
      activity('14', 'running', 14),
    ])
    await d.db.outbox.clear()
    await d.run()
    expect(await d.db.outbox.count()).toBe(0)
  })

  it('from before that fill the history once, and touch no task', async () => {
    const d = device()
    const task = await gym(d, 12)
    await d.store.put('garmin_activities', [
      activity('15', 'running', 12),
      activity('16', 'strength_training', 11),
    ])
    await d.run()
    const [lift, ran] = (await d.live()).sort((a, b) => a.created_at - b.created_at)
    expect(ran).toMatchObject({ type: 'run', task_id: '', time_entry_id: null, minutes: 45 })
    expect(lift).toMatchObject({ type: 'weights', source: 'garmin', day: '2026-12-11' })
    expect(finishedWorkouts([lift!], [])).toHaveLength(1)
    expect((await d.db.items.get(task.id))?.status).toBe(task.status)
    await d.store.remove('workouts', ran!.id)
    await d.db.outbox.clear()
    await d.run()
    expect(await d.db.outbox.count()).toBe(0)
  })
})

describe('one outing typed and brought by Garmin', () => {
  const tennis = (id = 't', hour = 7, more: Partial<GarminActivity> = {}) =>
    activity(id, 'tennis_v2', 28, hour, { kcal: 360, ...more })
  const typed = (minutes = 45, more: { km?: number; kcal?: number } = {}) => ({
    kind: 'Tennis',
    day: '2026-12-28',
    minutes,
    ...more,
  })

  async function imported(name = 'a') {
    const d = device(name)
    await d.store.put('garmin_activities', [tennis()])
    await d.run()
    return d
  }

  it('is one row when typed after the import: Garmin wins, typed extras are added', async () => {
    const d = await imported()
    const before = (await d.live())[0]!
    const added = await d.cardio.add(typed(40, { km: 2, kcal: 999 }))
    expect(added.id).toBe(before.id)
    expect(added.keepBoth).not.toBeNull()
    expect(await d.live()).toMatchObject([
      { id: before.id, minutes: 45, kcal: 300, distance_m: 2000, source: 'manual' },
    ])
  })

  it('stays one row when the import is repeated', async () => {
    const d = await imported()
    await d.cardio.add(typed())
    await d.db.outbox.clear()
    await d.store.put('garmin_activities', [tennis()])
    await d.db.outbox.clear()
    await d.run()
    expect(await d.db.outbox.count()).toBe(0)
    expect(await d.live()).toHaveLength(1)
  })

  it('is one row whichever came first', async () => {
    const d = device()
    await d.cardio.add(typed())
    await d.store.put('garmin_activities', [tennis()])
    await d.run()
    expect(await d.live()).toMatchObject([{ minutes: 45, kcal: 300, garmin_activity_id: 't' }])
  })

  it('leaves a second session of another time and length alone, in either order', async () => {
    const d = await imported()
    const added = await d.cardio.add(typed(90))
    expect(added.keepBoth).toBeNull()
    await d.run()
    expect(await d.live()).toHaveLength(2)
    const e = device()
    await e.cardio.add(typed(90))
    await e.store.put('garmin_activities', [tennis()])
    await e.run()
    expect(await e.live()).toHaveLength(2)
  })

  it('takes one hand-added cardio per session, for two real runs of one day', async () => {
    const d = device()
    await d.store.put('garmin_activities', [
      activity('r1', 'running', 28, 7),
      activity('r2', 'running', 28, 18, { seconds: 1200 }),
    ])
    await d.run()
    const run = { kind: 'run', day: '2026-12-28' }
    await d.cardio.add({ ...run, minutes: 20 })
    await d.cardio.add({ ...run, minutes: 45 })
    await d.run()
    expect((await d.live()).map((w) => w.minutes).sort()).toEqual([20, 45])
    expect((await d.cardio.add({ ...run, minutes: 45 })).keepBoth).toBeNull()
    await d.run()
    expect(await d.live()).toHaveLength(3)
  })

  it('keeps both on request, and no later import merges them', async () => {
    const d = await imported()
    const added = await d.cardio.add(typed(45, { km: 2 }))
    const second = await added.keepBoth!()
    await d.store.put('garmin_activities', [
      tennis('t', 7, { kcal: 420 }),
      tennis('t2', 18, { seconds: 2700 }),
    ])
    await d.run()
    await d.run()
    const all = await d.live()
    expect(all).toHaveLength(3)
    expect(all.find((w) => w.id === second)).toMatchObject({
      garmin_activity_id: null,
      minutes: 45,
      distance_m: 2000,
    })
    expect(all.find((w) => w.id === added.id)).toMatchObject({
      source: 'garmin',
      distance_m: null,
      kcal: 360,
    })
  })

  it('ends as one row on two devices', async () => {
    const a = await imported('a')
    const b = await imported('b')
    await a.cardio.add(typed())
    const rows = await a.db.workouts.toArray()
    await b.store.put('workouts', rows)
    await b.run()
    expect(await b.live()).toMatchObject([{ source: 'manual', garmin_activity_id: 't' }])
  })

  it('ends as one row when typed on a device the import had not reached', async () => {
    const a = device('a')
    const b = await imported('b')
    await a.cardio.add(typed())
    await a.store.put('workouts', await b.db.workouts.toArray())
    await a.store.put('garmin_activities', [tennis()])
    await a.run()
    expect(await a.live()).toMatchObject([{ garmin_activity_id: 't', minutes: 45 }])
  })

  describe('when the start was typed', () => {
    const evening = () => tennis('e', 19)
    // Garmin's 19:30 to 20:15, and a typed cardio of the same length unless said otherwise.
    const rows = async (first: 'garmin' | 'typed', start: number, minutes = 45) => {
      const d = device()
      const put = () => d.store.put('garmin_activities', [evening()])
      if (first === 'garmin') {
        await put()
        await d.run()
      }
      await d.cardio.add({ ...typed(minutes), start })
      if (first === 'typed') await put()
      await d.run()
      await d.run()
      return (await d.live()).length
    }

    it('leaves one of another time of day alone, whichever came first', async () => {
      expect(await rows('garmin', 5 * 60 + 10)).toBe(2)
      expect(await rows('typed', 5 * 60 + 10)).toBe(2)
    })

    it('keeps a typed time which ends exactly at noon', async () => {
      expect(await rows('garmin', 11 * 60 + 15)).toBe(2)
      expect(await rows('typed', 11 * 60 + 15)).toBe(2)
    })

    it('is one row when they start within half an hour, whichever came first', async () => {
      for (const first of ['garmin', 'typed'] as const) {
        expect(await rows(first, 19 * 60, 5)).toBe(1)
        expect(await rows(first, 18 * 60 + 59, 5)).toBe(2)
        // Inside Garmin's 19:30 to 20:15 it overlaps, however late; after it, it does not.
        expect(await rows(first, 20 * 60 + 10, 5)).toBe(1)
        expect(await rows(first, 20 * 60 + 15, 5)).toBe(2)
      }
    })

    it('is one row when the times overlap, whatever the lengths', async () => {
      expect(await rows('garmin', 18 * 60, 100)).toBe(1)
      expect(await rows('typed', 18 * 60, 100)).toBe(1)
    })
  })
})
