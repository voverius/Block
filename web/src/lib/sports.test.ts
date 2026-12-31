import { describe, expect, it } from 'vitest'
import {
  exerciseFor,
  cardioText,
  clampValue,
  countText,
  improvements,
  activeWorkout,
  shownExercise,
  weekText,
  workoutMinutes,
  nextTemplate,
  prefill,
  resumeAt,
  templateSlots,
  groupOf,
  weekCount,
  workoutUuid,
  setUuid,
  setText,
  workoutName,
  equipmentRank,
  exerciseHistory,
  filterExercises,
  mainMuscles,
  NO_FILTER,
  sameMovement,
  rankExercises,
} from './sports'
import type { Exercise, Workout, WorkoutSet } from './types'
import { exercises, plans, templateExercises, templates } from './sportsFixture'

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
const done = (id: string, templateId: string | null, at: number, over: Partial<Workout> = {}) =>
  ({
    id,
    task_id: 't',
    time_entry_id: null,
    template_id: templateId,
    type: templateId ? 'weights' : 'run',
    note: null,
    created_task: 0,
    variants: null,
    settings: null,
    snapshot: null,
    day: null,
    minutes: null,
    distance_m: null,
    kcal: null,
    garmin_activity_id: null,
    source: null,
    energy: null,
    tired: null,
    finished_at: at,
    ...stamp,
    created_at: at - 1,
    ...over,
  }) as Workout
const set = (
  workout: string,
  exercise: string,
  no: number,
  weight: number | null,
  reps: number | null,
  seconds: number | null = null,
): WorkoutSet => ({
  id: `${workout}-${exercise}-${no}`,
  workout_id: workout,
  exercise_id: exercise,
  position: 1,
  set_no: no,
  weight,
  reps,
  seconds,
  target: null,
  done_at: no,
  ...stamp,
})

const next = (workouts: Workout[], sets?: WorkoutSet[]) =>
  nextTemplate(templates, plans, workouts, sets ?? workouts.map((w) => set(w.id, 'x', 1, 1, 1)))
    ?.name

describe('rotation', () => {
  it('starts with Full body 1 and goes 1, 2, 3, 1', () => {
    expect(next([])).toBe('Full body 1')
    expect(next([done('a', 'fb1', 10)])).toBe('Full body 2')
    expect(next([done('a', 'fb1', 10), done('b', 'fb3', 20)])).toBe('Full body 1')
  })
  it('walks push, pull, legs and wraps after Legs 3', () => {
    expect(next([done('a', 'push1', 10)])).toBe('Pull 1')
    expect(next([done('a', 'legs1', 10)])).toBe('Push 2')
    expect(next([done('a', 'legs3', 10)])).toBe('Push 1')
  })
  it('follows the plan of the last finished weights workout, each keeping its place', () => {
    const history = [done('a', 'fb1', 10), done('b', 'push1', 20)]
    expect(next(history)).toBe('Pull 1')
    expect(next([...history, done('c', 'fb2', 30)])).toBe('Full body 3')
    expect(next([...history, done('c', null, 30)])).toBe('Pull 1')
  })
  it('ignores a running, discarded or empty workout, so it stays next', () => {
    const a = done('a', 'push1', 10)
    const running = done('b', 'pull1', 20, { finished_at: null })
    const gone = done('c', 'pull1', 30, { deleted_at: 31 })
    const empty = done('d', 'pull1', 40)
    expect(next([a, running, gone, empty], [set('a', 'x', 1, 1, 1)])).toBe('Pull 1')
  })
})

describe('slots and variants', () => {
  it('lists the workout in order with the machine exercise by default', () => {
    const slots = templateSlots('push1', templateExercises, exercises)
    expect(slots.map((s) => s.exercise.name)).toEqual(['Chest press', 'Plank'])
  })
  it('shows the listed exercise, unless this workout says otherwise', () => {
    expect(exerciseFor('chest', exercises, null).name).toBe('Chest press')
    expect(exerciseFor('chest', exercises, { chest_push: 'db-bench' }).name).toBe(
      'Dumbbell bench press',
    )
  })
})

it('falls back silently when the chosen variant was retired', () => {
  const left = exercises.map((e) => (e.id === 'db-bench' ? { ...e, deleted_at: 1 } : e))
  expect(exerciseFor('chest', left, { chest_push: 'db-bench' }).id).toBe('chest')
})

it('has nothing to continue in an unfinished cardio row', () => {
  const run = done('a', 'push1', 10, { type: 'run', finished_at: null })
  expect(activeWorkout([run])).toBeUndefined()
})

describe('prefill', () => {
  const chest = exercises.find((e) => e.id === 'chest')!
  const slot = { reps_min: 8, weight: null }
  const before = done('old', 'push1', 100)
  const history = [set('old', 'chest', 1, 40, 10), set('old', 'chest', 2, 40, 9)]

  it('uses the starting weight and says nothing about last time the first time', () => {
    expect(prefill(chest, slot, 'now', 1, [], [])).toEqual({
      values: { weight: 20, reps: 8, seconds: null },
      last: null,
    })
  })
  it('leaves an unknown weight empty, except for bodyweight', () => {
    const none = { ...chest, start_weight: null }
    expect(prefill(none, slot, 'now', 1, [], []).values.weight).toBeNull()
    const own = { ...none, kit: 'Bodyweight' as const }
    expect(prefill(own, slot, 'now', 1, [], []).values.weight).toBe(0)
  })
  it('takes the same set of the last finished workout', () => {
    expect(prefill(chest, slot, 'now', 2, history, [before]).values).toMatchObject({
      weight: 40,
      reps: 9,
    })
    expect(prefill(chest, slot, 'now', 3, history, [before]).last).toMatchObject({ reps: 9 })
  })
  it('prefers the previous set of this workout', () => {
    const today = [...history, set('now', 'chest', 1, 42.5, 8)]
    const got = prefill(chest, slot, 'now', 2, today, [before])
    expect(got.values).toMatchObject({ weight: 42.5, reps: 8 })
    expect(got.last).toMatchObject({ weight: 40, reps: 9 })
  })
  it('fills only what the measure needs', () => {
    const plank = exercises.find((e) => e.id === 'plank')!
    expect(prefill(plank, slot, 'now', 1, [], []).values).toEqual({
      weight: null,
      reps: null,
      seconds: 30,
    })
  })
})

describe('progress', () => {
  const slots = templateSlots('push1', templateExercises, exercises)
  it('resumes at the first exercise with a set left', () => {
    expect(resumeAt(slots, 'now', [])).toBe(0)
    const all = [1, 2, 3].map((n) => ({ ...set('now', 'chest', n, 1, 1), position: 1 }))
    expect(resumeAt(slots, 'now', all)).toBe(1)
  })
  it('reports only exercises that improved over last time', () => {
    const history = [done('old', 'push1', 100)]
    const sets = [
      set('old', 'chest', 1, 40, 10),
      set('old', 'plank', 1, null, null, 30),
      set('now', 'chest', 1, 42.5, 8),
      set('now', 'plank', 1, null, null, 30),
    ]
    expect(improvements('now', exercises, sets, history)).toEqual([
      { name: 'Chest press', gain: '+2.5 kg' },
    ])
    const reps = [sets[0]!, sets[1]!, set('now', 'chest', 1, 40, 12)]
    reps.push(set('now', 'plank', 1, null, null, 45))
    expect(improvements('now', exercises, reps, history)).toEqual([
      { name: 'Chest press', gain: '+2 reps' },
      { name: 'Plank', gain: '+15 s' },
    ])
  })
})

it('counts this week: weights sessions only, as the target does', () => {
  const now = new Date(2026, 11, 30, 12).getTime()
  const day = (d: number) => new Date(2026, 11, d, 12).getTime()
  const list = [
    done('a', 'push1', day(27)),
    done('b', 'push1', day(28)),
    done('c', null, day(29)),
    done('d', 'push1', day(29), { finished_at: null }),
  ]
  const sets = [set('a', 'x', 1, 1, 1), set('b', 'x', 1, 1, 1)]
  // 'c' is cardio and fills no bar
  expect(weekCount(list, sets, now, 1)).toBe(1)
})

it('derives the same ids on every device', () => {
  expect(workoutUuid('task', '2026-12-28', 0)).toBe(workoutUuid('task', '2026-12-28', 0))
  expect(workoutUuid('task', '2026-12-28', 0)).not.toBe(workoutUuid('task', '2026-12-28', 1))
  expect(setUuid('w', 1, 2)).not.toBe(setUuid('w', 2, 1))
})

describe('words', () => {
  it('names a workout by its template or cardio type', () => {
    expect(workoutName({ type: 'weights', template_id: 'push1' }, templates)).toBe('Push 1')
    expect(workoutName({ type: 'treadmill', template_id: null }, templates)).toBe('Treadmill')
  })

  it('says a set in the way its exercise is measured', () => {
    expect(setText({ weight: 42.5, reps: 10, seconds: null })).toBe('42.5 kg × 10')
    expect(setText({ weight: null, reps: 12, seconds: null })).toBe('12 reps')
    expect(setText({ weight: null, reps: null, seconds: 45 })).toBe('45 s')
  })
})

describe('correcting a set', () => {
  it('keeps the exercise the set was logged with', () => {
    const chest = exercises.find((e) => e.id === 'chest')!
    const row = set('now', 'db-bench', 1, 16, 9)
    expect(shownExercise(chest, row, exercises).id).toBe('db-bench')
    expect(shownExercise(chest, undefined, exercises).id).toBe('chest')
  })
})

describe('wording', () => {
  it('says one in the singular', () => {
    expect(countText(1, 'set')).toBe('1 set')
    expect(countText(0, 'set')).toBe('0 sets')
    expect(setText({ weight: null, reps: 1, seconds: null })).toBe('1 rep')
  })

  it('shows the plain count once the week target is passed', () => {
    expect([weekText(2, 3), weekText(3, 3), weekText(11, 3)]).toEqual(['2 of 3', '3 of 3', '11'])
  })

  it('writes a cardio setting, or nothing', () => {
    expect(cardioText({ speed: 6.5, incline: 2 })).toBe('6.5 km/h, incline 2 %')
    expect(cardioText({ resistance: 8 })).toBe('Resistance 8')
    expect(cardioText(null)).toBe('')
  })
})

it('times a workout from its own start to its finish', () => {
  const w = { ...done('a', 'push1', 52 * 60_000 + 1000), created_at: 1000 }
  expect(workoutMinutes(w)).toBe(52)
})

it('keeps typed numbers within reason', () => {
  expect(clampValue(123456, 999)).toBe(999)
  expect(clampValue(-3, 999)).toBe(0)
  expect(clampValue(42.556, 999)).toBe(42.56)
})

it('leaves workouts outside the rotation out of Up next', () => {
  const own = { ...templates[0]!, id: 'own', plan_id: 'ppl', in_rotation: 0 as const, position: 2 }
  const list = [done('a', 'push1', 100), done('b', 'own', 200)]
  const sets = list.map((w) => set(w.id, 'x', 1, 1, 1))
  expect(nextTemplate([own, ...templates], plans, list, sets)?.name).toBe('Pull 1')
})

it('follows the plan on from a deleted workout', () => {
  const gone = templates.map((t) => (t.id === 'push1' ? { ...t, deleted_at: 5 } : t))
  const list = [done('a', 'push1', 100)]
  expect(nextTemplate(gone, plans, list, [set('a', 'x', 1, 1, 1)])?.name).toBe('Pull 1')
})

it('names any typed cardio kind and reads the group', () => {
  expect(workoutName({ type: 'padel', template_id: null }, templates)).toBe('Padel')
  expect(groupOf({ template_id: 'push1' }, templates)).toBe('Push')
})

describe('the order exercises are offered in', () => {
  const of = (
    name: string,
    variant: 'machine' | 'free',
    muscle = 'quads',
    measure: 'weight_reps' | 'reps' = 'weight_reps',
  ) => ({ id: name, name, variant, measure, muscles: [muscle], movement: 'squat' }) as Exercise

  it('knows the equipment of those whose name does not say', () => {
    const rank = (name: string, measure: 'weight_reps' | 'reps' = 'weight_reps') =>
      equipmentRank(of(name, 'free', 'quads', measure))
    expect(
      ['Goblet squat', 'Bulgarian split squat', 'Dumbbell deadlift'].map((n) => rank(n)),
    ).toEqual([0, 0, 0])
    expect(
      ['Front squat', 'Good morning', 'Close grip bench press', 'Romanian deadlift'].map((n) =>
        rank(n),
      ),
    ).toEqual([1, 1, 1, 1])
    expect(rank('Lying triceps extension')).toBe(1)
    expect(rank('Pull-up', 'reps')).toBe(2)
    expect(['Duck walk', 'Mini-band air squat', 'Wall sit'].map((n) => rank(n, 'reps'))).toEqual([
      3, 3, 3,
    ])
  })

  it('puts the same movement first, then the same muscle, then what was used', () => {
    const list = [
      { ...of('Lunge', 'free'), movement: 'lunge' },
      of('Barbell squat', 'free'),
      { ...of('Calf raise', 'machine', 'calves'), movement: 'calf' },
      { ...of('Sissy squat', 'free', 'glutes'), movement: 'squat' },
    ]
    const names = rankExercises(list, new Set(['Calf raise']), of('Leg press', 'machine'))
    expect(names.map((e) => e.name)).toEqual([
      'Barbell squat',
      'Sissy squat',
      'Lunge',
      'Calf raise',
    ])
  })

  it('puts the same muscle first, then what was used, then what is handy', () => {
    const list = [
      of('Duck walk', 'free', 'quads', 'reps'),
      of('Barbell squat', 'free'),
      of('Chest press', 'machine', 'chest'),
      of('Bodyweight squat', 'free', 'quads', 'reps'),
      of('Hack squat', 'machine'),
      of('Front squat', 'free'),
    ]
    const names = rankExercises(list, new Set(['Front squat']), of('Leg press', 'machine')).map(
      (e) => e.name,
    )
    expect(names).toEqual([
      'Front squat',
      'Hack squat',
      'Barbell squat',
      'Bodyweight squat',
      'Duck walk',
      'Chest press',
    ])
  })
})

describe('the catalogue', () => {
  const [chest] = exercises
  const of = (name: string, patch: Partial<Exercise>): Exercise => ({
    ...chest!,
    id: name,
    name,
    movement: name,
    ...patch,
  })
  const list = [
    of('Chest press', { muscles: ['chest', 'triceps'], kit: 'Machine', movement: 'press' }),
    of('Cable curl', { muscles: ['biceps'], day: 'Pull', kit: 'Cable', movement: 'curl' }),
    of('Leg press', { muscles: ['quads'], day: 'Legs', half: 'Lower', kit: 'Machine' }),
    of('Rope curl', { muscles: ['biceps'], day: 'Pull', kit: 'Cable', movement: 'curl' }),
  ]
  const names = (f: Partial<typeof NO_FILTER>) =>
    filterExercises(list, { ...NO_FILTER, ...f }).map((e) => e.name)

  it('filters by search and any of the equipment toggles', () => {
    expect(names({})).toHaveLength(4)
    expect(names({ kits: ['Cable'], text: 'rope' })).toEqual(['Rope curl'])
    expect(names({ kits: ['Machine', 'Cable'] })).toHaveLength(4)
    expect(names({ kits: ['Free weights'] })).toEqual([])
    expect(names({ text: 'tricep' })).toEqual(['Chest press'])
  })

  it('names the earlier exercise with the same movement', () => {
    expect(sameMovement([list[1]!, list[0]!, list[3]!])).toEqual([null, null, 'Cable curl'])
  })

  it('names up to three main muscles, each once', () => {
    expect(mainMuscles([...list, of('Raise', { muscles: ['shoulders'] })])).toBe(
      'Chest, biceps, quads',
    )
    expect(mainMuscles([])).toBe('')
  })

  it('has the best set of each finished workout, oldest first', () => {
    const history = exerciseHistory(
      'chest',
      [done('b', 'push1', 200), done('a', 'push1', 100)],
      [set('a', 'chest', 1, 20, 8), set('a', 'chest', 2, 25, 6), set('b', 'chest', 1, 22.5, 10)],
    )
    expect(history.map((h) => [h.at, h.set.weight, h.set.reps])).toEqual([
      [100, 25, 6],
      [200, 22.5, 10],
    ])
  })
})
