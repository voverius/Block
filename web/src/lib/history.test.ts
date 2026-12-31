import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setZone } from './zone'
import {
  burntParts,
  calendarMonths,
  exerciseRows,
  lastSets,
  liftSeries,
  liftTrend,
  topLifts,
  shortDay,
  weekGroups,
  weightSeries,
  workoutTiles,
} from './history'
import type { Exercise, GarminActivity, GarminDay, Workout, WorkoutSet } from './types'

beforeAll(() => setZone('Europe/Madrid'))
afterAll(() => setZone(null))

const at = (text: string) => new Date(`${text}+01:00`).getTime()

const workout = (id: string, when: string, over: Partial<Workout> = {}) =>
  ({
    id,
    type: 'weights',
    created_at: at(when),
    finished_at: at(when) + 52 * 60_000,
    deleted_at: null,
    ...over,
  }) as Workout

const set = (workoutId: string, n: number, weight: number | null, over = {}) =>
  ({
    id: `${workoutId}-${n}`,
    workout_id: workoutId,
    exercise_id: 'press',
    position: 1,
    set_no: n,
    weight,
    reps: 10,
    seconds: null,
    deleted_at: null,
    ...over,
  }) as WorkoutSet

const press = { id: 'press', name: 'Chest press' } as Exercise

describe('weekGroups', () => {
  const now = at('2027-01-06T12:00:00')
  const list = [
    workout('a', '2027-01-04T08:00:00'),
    workout('b', '2027-01-03T23:00:00'),
    workout('c', '2026-12-28T00:10:00'),
    workout('d', '2026-12-20T08:00:00'),
    workout('e', '2025-12-29T08:00:00'),
  ]

  it('names this week and last week, then the dates, across New Year', () => {
    const groups = weekGroups(list, now, 1)
    expect(groups.map((g) => [g.label, g.workouts.map((w) => w.id)])).toEqual([
      ['This week', ['a']],
      ['Last week', ['b', 'c']],
      ['14–20 Dec', ['d']],
      ['29 Dec 2025–4 Jan 2026', ['e']],
    ])
  })

  it('names both months when a week spans two, and follows the week start', () => {
    const groups = weekGroups([workout('f', '2026-11-30T08:00:00')], now, 0)
    expect(groups[0]!.label).toBe('29 Nov–5 Dec')
  })
})

it('shortDay names the day in the chosen zone', () => {
  expect(shortDay(at('2026-12-28T00:10:00'))).toBe('Mon 28 Dec')
  const now = at('2026-12-28T12:00:00')
  expect(shortDay(at('2026-12-20T12:00:00'), now)).toBe('Sun 20 Dec')
  expect(shortDay(at('2023-04-02T12:00:00'), now)).toBe('Sun 2 Apr 2023')
})

describe('burntParts', () => {
  const day = { id: 'd', date: '2026-12-28', active_kcal: 1000, deleted_at: null } as GarminDay
  const activity = (id: string, type: string, kcal: number) =>
    ({ id, type, kcal, bmr_kcal: 0, date: '2026-12-28', deleted_at: null }) as GarminActivity

  it('splits the active calories into moving, weights and cardio', () => {
    const activities = [
      activity('1', 'strength_training', 300),
      activity('2', 'running', 200),
      activity('3', 'walking', 100),
    ]
    expect(burntParts(day, activities, '2026-12-28')).toEqual({
      moving: 500,
      weights: 300,
      cardio: 200,
      total: 1000,
    })
  })

  const hand = (kcal: number, over: Partial<Workout> = {}) =>
    workout(`h${kcal}`, '2026-12-28T08:00:00', {
      type: 'spin',
      day: '2026-12-28',
      kcal,
      source: 'manual',
      garmin_activity_id: null,
      ...over,
    })

  it('counts hand-typed cardio once, on top of what Garmin recorded', () => {
    const activities = [activity('1', 'strength_training', 300), activity('2', 'running', 200)]
    const workouts = [
      hand(150),
      hand(200, { garmin_activity_id: '2' }),
      hand(90, { day: '2026-12-27' }),
      hand(80, { deleted_at: 1 }),
    ]
    expect(burntParts(day, activities, '2026-12-28', workouts)).toEqual({
      moving: 350,
      weights: 300,
      cardio: 350,
      total: 1000,
    })
  })

  it('never counts less than the workouts themselves', () => {
    const low = { ...day, active_kcal: 100 } as GarminDay
    expect(
      burntParts(low, [activity('1', 'strength_training', 300)], '2026-12-28', [hand(150)]),
    ).toEqual({ moving: 0, weights: 300, cardio: 150, total: 450 })
  })

  it('works on a day without Garmin', () => {
    expect(burntParts(undefined, [], '2026-12-28', [hand(150)])).toEqual({
      moving: 0,
      weights: 0,
      cardio: 150,
      total: 150,
    })
  })

  it('is unknown with neither', () => {
    expect(burntParts(undefined, [], '2026-12-28')).toBeNull()
  })
})

it('calendarMonths lays weeks oldest first under the month most of each lies in', () => {
  const months = calendarMonths(at('2027-01-06T12:00:00'), 1, 3)
  expect(months.map((m) => [m.month, m.weeks.map((w) => w[0])])).toEqual([
    ['2026-12', ['2026-12-21', '2026-12-28']],
    ['2027-01', ['2027-01-04']],
  ])
})

const workouts = [workout('old', '2026-12-21T08:00:00'), workout('new', '2026-12-28T08:00:00')]
const sets = [
  set('old', 1, 40),
  set('new', 1, 40),
  set('new', 2, 42.5),
  set('new', 3, null, { position: 2, exercise_id: 'plank', reps: null, seconds: 30 }),
]

it('exerciseRows lists each exercise with its sets and what improved', () => {
  const plank = { id: 'plank', name: 'Plank' } as Exercise
  expect(exerciseRows('new', [press, plank], sets, workouts)).toEqual([
    {
      position: 1,
      exerciseId: 'press',
      name: 'Chest press',
      sets: ['40 × 10', '42.5 × 10'],
      gain: '+2.5 kg',
    },
    { position: 2, exerciseId: 'plank', name: 'Plank', sets: ['30 s'], gain: null },
  ])
})

it('exerciseRows follows the order of the snapshot, not the slot numbers', () => {
  const swapped = { snapshot: { slots: [{ slot: 2 }, { slot: 1 }] } } as Partial<Workout>
  const list = [workouts[0]!, { ...workouts[1]!, ...swapped }]
  expect(exerciseRows('new', [press], sets, list).map((r) => r.position)).toEqual([2, 1])
})

describe('topLifts', () => {
  const now = at('2026-12-30T12:00:00')
  const lift = (id: string, over: Partial<Exercise> = {}) =>
    ({ id, name: id, level: 'main', top: 0, deleted_at: null, ...over }) as Exercise
  const done = (id: string, exercise: string, day: string) => ({
    w: workout(id, `${day}T08:00:00`),
    s: set(id, 1, 40, { exercise_id: exercise }),
  })
  const run = (exercises: Exercise[], log: ReturnType<typeof done>[]) =>
    topLifts(
      exercises,
      log.map((l) => l.w),
      log.map((l) => l.s),
      now,
    )

  it('puts the top lifts with history first, in their order', () => {
    const exercises = [lift('b', { top: 2 }), lift('a', { top: 1 }), lift('never', { top: 3 })]
    const log = [done('1', 'b', '2026-12-28'), done('2', 'a', '2026-01-05')]
    expect(run(exercises, log)).toEqual(['a', 'b'])
  })

  it('fills up with the main lifts most trained in the last eight weeks', () => {
    const exercises = [
      lift('once'),
      lift('twice'),
      lift('old'),
      lift('small', { level: 'small' }),
      lift('gone', { deleted_at: 1 }),
      lift('top', { top: 1 }),
    ]
    const log = [
      done('1', 'once', '2026-12-28'),
      done('2', 'twice', '2026-12-21'),
      done('3', 'twice', '2026-12-14'),
      done('4', 'old', '2026-09-01'),
      done('5', 'small', '2026-12-28'),
      done('6', 'gone', '2026-12-28'),
      done('7', 'top', '2026-12-28'),
    ]
    expect(run(exercises, log)).toEqual(['top', 'twice', 'once'])
  })

  it('shows ten at most', () => {
    const exercises = Array.from({ length: 12 }, (_, i) => lift(`e${i}`, { top: i + 1 }))
    const log = exercises.map((e, i) => done(String(i), e.id, '2026-12-28'))
    expect(run(exercises, log)).toHaveLength(10)
  })
})

it('lastSets lists the latest times an exercise was done', () => {
  expect(lastSets('press', workouts, sets, 1)).toEqual([
    { at: workouts[1]!.finished_at, sets: ['40 kg × 10', '42.5 kg × 10'] },
  ])
  expect(lastSets('press', workouts, sets, 5)).toHaveLength(2)
})

it('weightSeries is the best weight of each finished workout, oldest first', () => {
  expect(weightSeries('press', [...workouts].reverse(), sets)).toEqual([
    { at: workouts[0]!.finished_at, kg: 40 },
    { at: workouts[1]!.finished_at, kg: 42.5 },
  ])
})

it('workoutTiles keeps only what is known, in one order', () => {
  const w = { minutes: 39, kcal: 130.6, distance_m: 5200 } as Workout
  expect(workoutTiles(w)).toEqual([
    { label: 'Time', value: '39 min' },
    { label: 'Burnt', value: '131 kcal' },
    { label: 'Distance', value: '5.2 km' },
  ])
})

describe('liftSeries', () => {
  const list = [workout('a', '2027-01-04T08:00:00'), workout('b', '2027-01-06T08:00:00')]

  it('takes the heaviest set of each workout', () => {
    const sets = [set('a', 1, 40), set('a', 2, 45), set('b', 1, 50)]
    const { unit, points } = liftSeries('press', list, sets)
    expect(unit).toBe('kg')
    expect(points.map((p) => p.value)).toEqual([45, 50])
  })

  it('takes the reps without weights, and the seconds without reps', () => {
    const reps = [set('a', 1, null, { reps: 8 }), set('a', 2, null, { reps: 12 })]
    expect(liftSeries('press', list, reps)).toMatchObject({ unit: 'reps' })
    expect(liftSeries('press', list, reps).points[0]!.value).toBe(12)
    const held = [set('a', 1, null, { reps: null, seconds: 45 })]
    expect(liftSeries('press', list, held)).toMatchObject({ unit: 's' })
    expect(liftSeries('press', list, held).points[0]!.value).toBe(45)
    expect(liftSeries('press', list, []).points).toEqual([])
  })
})

describe('liftTrend', () => {
  const today = '2027-03-31'
  const on = (ago: number, value: number) => ({
    date: new Date(Date.parse(today) - ago * 86_400_000).toISOString().slice(0, 10),
    value,
  })

  it('compares the best of the last 28 days with the 28 before', () => {
    expect(liftTrend([on(40, 50), on(3, 52.5)], today, 2.5)).toBe('up')
    expect(liftTrend([on(40, 50), on(30, 55), on(20, 57.5), on(3, 40)], today, 2.5)).toBe('up')
    expect(liftTrend([on(40, 50), on(3, 47.5)], today, 2.5)).toBe('down')
    expect(liftTrend([on(40, 50), on(3, 51)], today, 2.5)).toBe('same')
    expect(liftTrend([on(28, 50), on(27, 52.5)], today, 2.5)).toBe('up')
  })

  it('calls under five per cent the same for reps and seconds', () => {
    expect(liftTrend([on(40, 60), on(3, 62)], today, null)).toBe('same')
    expect(liftTrend([on(40, 60), on(3, 63)], today, null)).toBe('up')
    expect(liftTrend([on(40, 10), on(3, 9)], today, null)).toBe('down')
  })

  it('looks back from the last day trained when a window is empty', () => {
    expect(liftTrend([on(130, 40), on(100, 45)], today, 2.5)).toBe('up')
    expect(liftTrend([on(40, 50), on(30, 45)], today, 2.5)).toBe('same')
    expect(liftTrend([on(70, 50), on(2, 45)], today, 2.5)).toBe('same')
    expect(liftTrend([on(2, 45)], today, 2.5)).toBe('same')
    expect(liftTrend([], today, 2.5)).toBe('same')
  })
})
