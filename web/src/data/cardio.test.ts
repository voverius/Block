import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeTracking } from './tracking'
import { makeActions } from './actions'
import { cardioKinds, garminKind, kindFamily, madeUpTime, makeCardio, sameOuting } from './cardio'
import type { Workout } from '../lib/types'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
const quiet = { push: () => {} }
let store: Store
let cardio: ReturnType<typeof makeCardio>

beforeEach(() => {
  let n = 0
  const ids = () => `id${++n}`
  store = makeStore(new BlockDB(`ca${Math.random()}`), () => at(29, 18), ids)
  const tracking = makeTracking(store, ids, quiet, () => {})
  tracking.register()
  cardio = makeCardio(store, tracking, makeActions(store, quiet as never))
})

async function gym(day: number) {
  const space = await store.createContainer({ name: 'Health', parent_id: null })
  const list = await store.createContainer({ name: 'Gym', parent_id: space.id })
  return store.createItem({
    container_id: list.id,
    name: 'Gym',
    start_at: at(day, 19),
    due_at: at(day, 20),
  })
}

describe('a cardio added by hand', () => {
  it('is a finished workout of its day with no Gym block of its own', async () => {
    const { id } = await cardio.add({
      kind: ' Trail run ',
      day: '2026-12-27',
      minutes: 40,
      km: 6.2,
      kcal: 410,
    })
    expect(await store.db.workouts.get(id)).toMatchObject({
      type: 'trail_run',
      day: '2026-12-27',
      minutes: 40,
      distance_m: 6200,
      kcal: 410,
      source: 'manual',
      task_id: '',
      created_at: at(27, 11, 20),
      finished_at: at(27, 12),
    })
    expect(await store.db.items.count()).toBe(0)
  })

  it('ends now when it is added for today', async () => {
    const { id } = await cardio.add({ kind: 'spin', day: '2026-12-29', minutes: 30 })
    expect(await store.db.workouts.get(id)).toMatchObject({
      finished_at: at(29, 18),
      distance_m: null,
      kcal: null,
    })
  })

  it('has no start time when the field was emptied, also today', async () => {
    const { id } = await cardio.add({ kind: 'spin', day: '2026-12-29', minutes: 30, start: null })
    const row = (await store.db.workouts.get(id))!
    expect(row).toMatchObject({ created_at: at(29, 11, 30), finished_at: at(29, 12) })
    expect(madeUpTime(row)).toBe(true)
  })

  it('takes a start time, also one that runs past midnight', async () => {
    const day = '2026-12-27'
    const start = 23 * 60 + 40
    const { id } = await cardio.add({ kind: 'run', day, minutes: 50, start })
    expect(await store.db.workouts.get(id)).toMatchObject({
      day,
      created_at: at(27, 23, 40),
      finished_at: at(28, 0, 30),
    })
  })

  it('knows a made-up time from a real session that ended at noon', async () => {
    const made = await cardio.add({ kind: 'run', day: '2026-12-27', minutes: 40 })
    const real = await cardio.add({ kind: 'row', day: '2026-12-27', minutes: 60, start: 660 })
    const [a, b] = await store.db.workouts.bulkGet([made.id, real.id])
    expect(madeUpTime(a!)).toBe(true)
    expect(madeUpTime(b!)).toBe(false)
    const garmin = { start: at(27, 11), end: at(27, 12), minutes: 20 }
    expect(sameOuting(b!, garmin)).toBe(true)
    expect(sameOuting(a!, garmin)).toBe(false)
  })

  it('fills an open Gym block of that day', async () => {
    const task = await gym(28)
    const { id } = await cardio.add({ kind: 'swim', day: '2026-12-28', minutes: 30 })
    expect(await store.db.workouts.get(id)).toMatchObject({ task_id: task.id })
    expect(await store.db.items.get(task.id)).toMatchObject({
      status: 'complete',
      start_at: at(28, 11, 30),
      due_at: at(28, 12),
    })
  })
})

describe('kinds', () => {
  it('lists the recent ones first, then the usual ones, each once', () => {
    const w = (type: string, finished_at: number) =>
      ({ type, finished_at, deleted_at: null }) as Workout
    const kinds = cardioKinds([w('padel', 1), w('bouldering', 2), w('weights', 3)])
    expect(kinds.slice(0, 3)).toEqual(['bouldering', 'padel', 'run'])
    expect(new Set(kinds).size).toBe(kinds.length)
    expect(kinds).not.toContain('weights')
  })

  it('gives Garmin kinds plain names and families', () => {
    expect(
      ['running', 'treadmill_running', 'indoor_cycling', 'lap_swimming', 'soccer'].map(garminKind),
    ).toEqual(['run', 'treadmill', 'spin', 'swim', 'football'])
    expect(garminKind('paddelball')).toBe('padel')
    expect(garminKind('bouldering')).toBe('bouldering')
    expect(kindFamily('treadmill')).toBe(kindFamily('run'))
    expect(kindFamily('spin')).toBe(kindFamily('bike'))
    expect(kindFamily('swim')).not.toBe(kindFamily('row'))
  })
})
