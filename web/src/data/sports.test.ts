import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Table } from 'dexie'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeTracking } from './tracking'
import { makeActions } from './actions'
import { makeSports } from './sports'
import { DEFAULT_RULE } from '../lib/recurrence'
import { exercises, plans, templateExercises, templates } from '../lib/sportsFixture'
import { activeWorkout, nextTemplate, slotsOf, withMarks, workoutName } from '../lib/sports'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()
const MIN = 60_000
let clock = at(28, 18)
let n = 0
let store: Store
let tr: ReturnType<typeof makeTracking>
let sports: ReturnType<typeof makeSports>
let undos: Array<() => Promise<void>>
let offered: Map<number, string>
const quiet = { push: () => {} }

beforeEach(async () => {
  clock = at(28, 18)
  n = 0
  undos = []
  offered = new Map()
  const db = new BlockDB(`sp${Math.random()}`)
  const ids = () => `id${++n}`
  store = makeStore(db, () => clock, ids)
  tr = makeTracking(store, ids, quiet, () => {})
  tr.register()
  sports = makeSports(store, tr, makeActions(store, quiet as never), {
    push: (label, run) => {
      const id = undos.push(run)
      offered.set(id, label)
      return id
    },
    remove: (id) => void offered.delete(id),
  })
  await store.put('exercises', exercises)
  await store.put('workout_plans', plans)
  await store.put('workout_templates', templates)
  await store.put('template_exercises', templateExercises)
})

const db = () => store.db
async function rows<T>(table: Table<T, never> | Table<T, string>): Promise<T[]> {
  const all = (await table.toArray()) as T[]
  return all.filter((r) => (r as { deleted_at: number | null }).deleted_at === null)
}

async function gym() {
  const space = await store.createContainer({ name: 'Health', parent_id: null })
  return store.createContainer({ name: 'Gym', parent_id: space.id })
}

async function planned(listId: string, day = 28) {
  return store.createItem({
    container_id: listId,
    name: 'Gym',
    start_at: at(day, 19),
    due_at: at(day, 20),
  })
}

const logSet = (workout: string, no = 1) =>
  sports.saveSet(workout, 1, no, {
    exerciseId: 'chest',
    weight: 40,
    reps: 10,
    seconds: null,
    target: 8,
  })

describe('Start', () => {
  it('uses the planned Gym task of today and starts no timer', async () => {
    const list = await gym()
    const task = await planned(list.id)
    const id = await sports.start({ templateId: 'push1' })
    expect(await rows(db().items)).toHaveLength(1)
    expect(await db().workouts.get(id)).toMatchObject({
      task_id: task.id,
      template_id: 'push1',
      type: 'weights',
      created_task: 0,
      finished_at: null,
    })
    expect(await db().time_entries.count()).toBe(0)
    expect((await db().workouts.get(id))!.time_entry_id).toBeNull()
  })

  it('creates the Gym task, the list and the rating fields when nothing is there', async () => {
    const id = await sports.start({ templateId: 'push1' })
    const w = (await db().workouts.get(id))!
    expect(w).toMatchObject({ type: 'weights', created_task: 1 })
    const task = (await db().items.get(w.task_id))!
    expect(task).toMatchObject({ name: 'Gym', start_at: clock })
    expect((await db().containers.get(task.container_id))!.name).toBe('Gym')
    expect((await rows(db().field_defs)).map((d) => d.name).sort()).toEqual(['Energy', 'Tired'])
  })

  it('gives the same ids on two devices', async () => {
    const list = await gym()
    await planned(list.id)
    const task = (await rows(db().items))[0]!
    const id = await sports.start({ templateId: 'push1' })
    const { workoutUuid } = await import('../lib/sports')
    expect(id).toBe(workoutUuid(task.id, '2026-12-28', 0))
  })

  it('continues the running workout instead of making a second one', async () => {
    const a = await sports.start({ templateId: 'push1' })
    clock += MIN
    expect(await sports.start({ templateId: 'legs1' })).toBe(a)
    expect(await rows(db().workouts)).toHaveLength(1)
  })

  it('leaves a running timer alone, through Finish and Discard', async () => {
    const list = await gym()
    const other = await store.createItem({ container_id: list.id, name: 'Emails' })
    await tr.startTimer(other.id)
    const before = await db().time_entries.toArray()
    const first = await sports.start({ templateId: 'push1' })
    await logSet(first)
    await sports.finish(first)
    await sports.discard(await sports.start({ templateId: 'pull1' }))
    expect(await db().time_entries.toArray()).toEqual(before)
  })

  it('makes a second workout on the same day', async () => {
    const a = await sports.start({ templateId: 'push1' })
    await logSet(a)
    await sports.finish(a)
    clock += 60 * MIN
    const b = await sports.start({ templateId: 'pull1' })
    expect(b).not.toBe(a)
    expect(await rows(db().workouts)).toHaveLength(2)
    expect(await rows(db().items)).toHaveLength(2)
  })
})

describe('Finish', () => {
  it('completes the task, sets its block from Start to Finish and makes no time entry', async () => {
    const list = await gym()
    const task = await planned(list.id)
    const id = await sports.start({ templateId: 'push1' })
    clock += 52 * MIN
    await logSet(id)
    await sports.finish(id)
    expect(await db().items.get(task.id)).toMatchObject({
      status: 'complete',
      start_at: at(28, 18),
      due_at: at(28, 18, 52),
    })
    expect(await db().time_entries.count()).toBe(0)
    expect((await db().workouts.get(id))!.finished_at).toBe(clock)
  })

  it('writes Energy and Tired to the Gym fields on Save', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.finish(id)
    await sports.rate(id, { energy: 4, tired: 2 })
    const w = (await db().workouts.get(id))!
    const defs = await rows(db().field_defs)
    const value = async (name: string) =>
      (await db().field_values.get([w.task_id, defs.find((d) => d.name === name)!.id]))?.value
    expect([await value('Energy'), await value('Tired')]).toEqual([4, 2])
    expect(w).toMatchObject({ energy: 4, tired: 2 })
  })

  it('keeps early sets', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.finish(id)
    expect(await rows(db().workout_sets)).toHaveLength(1)
    const next = nextTemplate(
      templates,
      plans,
      await db().workouts.toArray(),
      await db().workout_sets.toArray(),
    )
    expect(next?.name).toBe('Pull 1')
  })

  it.each(['reopen', 'create'] as const)(
    'keeps the finished block of a repeating (%s) Gym task and moves the series on',
    async (action) => {
      const list = await gym()
      const task = await planned(list.id)
      await tr.setRecurrence(task.id, { ...DEFAULT_RULE, unit: 'week', action })
      const id = await sports.start({ templateId: 'push1' })
      clock += 30 * MIN
      await logSet(id)
      await sports.finish(id)
      const w = (await db().workouts.get(id))!
      expect(await db().items.get(w.task_id)).toMatchObject({
        status: 'complete',
        start_at: at(28, 18),
        due_at: at(28, 18, 30),
      })
      const open = (await rows(db().items)).filter((i) => i.status !== 'complete')
      expect(open).toHaveLength(1)
      expect(open[0]!.start_at).toBe(new Date(2027, 0, 4, 19).getTime())
      expect(await db().time_entries.count()).toBe(0)
    },
  )
})

describe('Finish with nothing logged', () => {
  it('leaves a weights workout and its task open', async () => {
    const id = await sports.start({ templateId: 'push1' })
    expect(await sports.finish(id)).toBe(false)
    const w = (await db().workouts.get(id))!
    expect(w.finished_at).toBeNull()
    expect((await db().items.get(w.task_id))!.status).not.toBe('complete')
  })
})

describe('Delete set', () => {
  it('removes the set, with Undo', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.removeSet(id, 1, 1)
    expect(await rows(db().workout_sets)).toHaveLength(0)
    expect([...offered.values()]).toEqual(['Set deleted'])
    await undos[0]!()
    expect(await rows(db().workout_sets)).toHaveLength(1)
  })

  it('withdraws the Undo once the set is logged again', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.removeSet(id, 1, 1)
    await logSet(id)
    expect(offered.size).toBe(0)
  })

  it('withdraws the Undo when the workout is discarded', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.removeSet(id, 1, 1)
    await sports.discard(id)
    expect([...offered.values()]).toEqual(['Workout discarded'])
  })

  it('calls a removed cardio by its name, not a workout', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await store.update('workouts', id, { type: 'run' })
    await sports.discard(id)
    expect([...offered.values()]).toEqual(['Cardio deleted'])
  })
})

describe('Discard', () => {
  it('withdraws its Undo when a workout is started', async () => {
    await sports.discard(await sports.start({ templateId: 'push1' }))
    await sports.start({ templateId: 'push1' })
    expect(offered.size).toBe(0)
  })

  it('removes the workout, sets and the task Start made, with Undo', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    clock += MIN
    await sports.discard(id)
    for (const t of [db().workouts, db().workout_sets, db().items])
      expect(await rows(t as Table<unknown, string>)).toHaveLength(0)
    await undos[0]!()
    expect(activeWorkout(await db().workouts.toArray())?.id).toBe(id)
    expect(await rows(db().workout_sets)).toHaveLength(1)
    expect(await rows(db().items)).toHaveLength(1)
  })

  it('keeps a planned task, and can start over with no old sets', async () => {
    const list = await gym()
    const task = await planned(list.id)
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.discard(id)
    expect((await db().items.get(task.id))!.deleted_at).toBeNull()
    // A discarded id is never reused: a screen still holding the old row would close at once.
    expect(await sports.start({ templateId: 'push1' })).not.toBe(id)
    expect(await rows(db().workout_sets)).toHaveLength(0)
    expect(await rows(db().workouts)).toHaveLength(1)
  })
})

describe('a repeating Gym task', () => {
  it.each(['reopen', 'create'] as const)(
    'is used when today is one of its coming days (%s), with no second task',
    async (action) => {
      const list = await gym()
      const head = await planned(list.id, 21)
      await tr.setRecurrence(head.id, {
        ...DEFAULT_RULE,
        unit: 'week',
        weekdays: [1],
        timeMin: 19 * 60,
        action,
      })
      const id = await sports.start({ templateId: 'push1' })
      expect((await db().workouts.get(id))!.task_id).toBe(head.id)
      expect(await rows(db().items)).toHaveLength(1)
      await logSet(id)
      clock += 30 * MIN
      await sports.finish(id)
      const open = (await rows(db().items)).filter((i) => i.status !== 'complete')
      expect(open).toHaveLength(1)
      expect(open[0]!.due_at!).toBeGreaterThan(at(29, 0))
    },
  )
})

it('does not bring a discarded workout back beside a newer one', async () => {
  const first = await sports.start({ templateId: 'push1' })
  await logSet(first)
  await sports.discard(first)
  const second = await sports.start({ templateId: 'push1' })
  await undos[0]!()
  const all = await rows(db().workouts)
  expect(all.map((w) => w.id)).toEqual([second])
})

it('keeps everything a reload needs in the database', async () => {
  const id = await sports.start({ templateId: 'push1' })
  await logSet(id)
  await sports.swapExercise(id, 2, 'db-bench')
  const again = new BlockDB(db().name)
  expect(activeWorkout(await again.workouts.toArray())?.snapshot?.slots).toHaveLength(2)
  expect(await again.workout_sets.count()).toBe(1)
  again.close()
})

const slots = async (id: string) =>
  slotsOf((await db().workouts.get(id))!, {
    templateExercises: await db().template_exercises.toArray(),
    exercises: await db().exercises.toArray(),
  }).map((x) => [x.position, x.exercise.id, x.closed])

describe('the workout as it was at Start', () => {
  it('keeps the name, group and exercises with numbered slots', async () => {
    const id = await sports.start({ templateId: 'push1' })
    expect((await db().workouts.get(id))!.snapshot).toEqual({
      name: 'Push 1',
      group: 'Push',
      next: 3,
      slots: ['chest', 'plank'].map((exercise_id, i) => ({
        slot: i + 1,
        exercise_id,
        sets: 3,
        reps_min: 8,
        reps_max: 12,
        weight: null,
      })),
    })
  })

  it('is left alone when its template is edited or deleted', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.finish(id)
    await store.update('workout_templates', 'push1', { name: 'Other', type: 'Legs' })
    await store.remove('template_exercises', 'te0')
    await store.remove('workout_templates', 'push1')
    const w = (await db().workouts.get(id))!
    expect(workoutName(w, await db().workout_templates.toArray())).toBe('Push 1')
    expect(await slots(id)).toEqual([
      [1, 'chest', false],
      [2, 'plank', false],
    ])
  })

  it('is written to an older workout before its template changes', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await store.update('workouts', id, { snapshot: null })
    await sports.freeze('push1')
    await store.remove('template_exercises', 'te0')
    expect((await slots(id)).map((x) => x[1])).toEqual(['chest', 'plank'])
  })
})

it('freezes an older workout with the exercise it was logged with', async () => {
  const old = await sports.start({ templateId: 'push1' })
  await logSet(old)
  await sports.finish(old)
  await store.update('workouts', old, { snapshot: null, variants: null })
  clock += 1000 * MIN
  const later = await sports.start({ templateId: 'push1' })
  await sports.swapExercise(later, 1, 'db-bench')
  await sports.freeze('push1')
  expect((await slots(old)).map((x) => x[1])).toEqual(['chest', 'plank'])
})

describe('Swap and Add', () => {
  it('asks the new exercise for the sets left, and for one when none is', async () => {
    const id = await sports.start({ templateId: 'push1' })
    const sets = async (slot: number) =>
      (await db().workouts.get(id))!.snapshot!.slots.find((s) => s.slot === slot)!.sets
    const all = await sets(1)
    await logSet(id)
    await sports.swapExercise(id, 1, 'db-bench')
    expect(await sets(3)).toBe(all - 1)
    for (let n = 1; n < all; n++) {
      await sports.saveSet(id, 3, n, {
        exerciseId: 'db-bench',
        weight: 20,
        reps: 8,
        seconds: null,
        target: 8,
      })
    }
    await sports.swapExercise(id, 3, 'chest')
    expect(await sets(4)).toBe(1)
  })

  it('keeps the set done and starts the new exercise at set 1 in a new slot', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    expect(await sports.swapExercise(id, 1, 'db-bench')).toBe(3)
    expect(await slots(id)).toEqual([
      [1, 'chest', true],
      [3, 'db-bench', false],
      [2, 'plank', false],
    ])
    await sports.saveSet(id, 3, 1, {
      exerciseId: 'db-bench',
      weight: 20,
      reps: 8,
      seconds: null,
      target: 8,
    })
    const sets = await rows(db().workout_sets)
    expect(new Set(sets.map((s) => s.id)).size).toBe(2)
    expect(sets.map((s) => [s.exercise_id, s.position, s.set_no]).sort()).toEqual([
      ['chest', 1, 1],
      ['db-bench', 3, 1],
    ])
    expect((await db().workouts.get(id))!.variants).toBeNull()
  })

  it('replaces an untouched slot, never reusing a number or an Undo', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await logSet(id)
    await sports.removeSet(id, 1, 1)
    await sports.swapExercise(id, 1, 'db-bench')
    await sports.swapExercise(id, 3, 'chest')
    expect(await slots(id)).toEqual([
      [4, 'chest', false],
      [2, 'plank', false],
    ])
    expect(offered.size).toBe(0)
  })

  it('adds an exercise at the end, also to a workout without a snapshot', async () => {
    const id = await sports.start({ templateId: 'push1' })
    await store.update('workouts', id, { snapshot: null })
    expect(await sports.addExercise(id, 'db-bench')).toBe(3)
    expect((await slots(id)).map((x) => x[1])).toEqual(['chest', 'plank', 'db-bench'])
  })
})

it('brings back every set and slot on Undo of Discard', async () => {
  const id = await sports.start({ templateId: 'push1' })
  await logSet(id)
  await logSet(id, 2)
  await sports.swapExercise(id, 1, 'db-bench')
  const before = [await rows(db().workout_sets), await rows(db().items), await slots(id)]
  await sports.discard(id)
  expect(await rows(db().workouts)).toHaveLength(0)
  await undos.at(-1)!()
  const after = [await rows(db().workout_sets), await rows(db().items), await slots(id)]
  const plain = (x: unknown) => JSON.stringify(x, (k, v) => (k === 'updated_at' ? 0 : v))
  expect(plain(after)).toBe(plain(before))
})

const row = (exercise_id: string, over = {}) => ({
  exercise_id,
  sets: 3,
  reps_min: 8,
  reps_max: 12,
  weight: null,
  ...over,
})

const exercisesOf = async (templateId: string) =>
  (await rows(db().template_exercises))
    .filter((t) => t.template_id === templateId)
    .sort((a, b) => a.position - b.position)
    .map((t) => [t.position, t.exercise_id])

describe('own workouts', () => {
  it('saves a new one outside the rotation, in an existing plan', async () => {
    const id = await sports.saveTemplate({
      name: ' Arms ',
      group: 'Arms',
      exercises: [row('plank'), row('db-bench', { sets: 0, reps_min: 12, reps_max: 6 })],
    })
    expect(await db().workout_templates.get(id)).toMatchObject({
      name: 'Arms',
      type: 'Arms',
      plan_id: 'fb',
      in_rotation: 0,
    })
    expect(await exercisesOf(id)).toEqual([
      [1, 'plank'],
      [2, 'db-bench'],
    ])
    const second = (await rows(db().template_exercises)).find((t) => t.exercise_id === 'db-bench')!
    expect(second).toMatchObject({ sets: 1, reps_min: 12, reps_max: 12 })
  })

  it('edits order and exercises, keeps the rotation and leaves past workouts alone', async () => {
    const past = await sports.start({ templateId: 'push1' })
    await store.update('workouts', past, { snapshot: null })
    await logSet(past)
    await sports.finish(past)
    await sports.saveTemplate({
      id: 'push1',
      name: 'Push A',
      group: 'Push',
      exercises: [row('plank', { id: 'te1' }), row('db-bench')],
    })
    expect(await db().workout_templates.get('push1')).toMatchObject({
      name: 'Push A',
      in_rotation: 1,
      plan_id: 'ppl',
    })
    expect(await exercisesOf('push1')).toEqual([
      [1, 'plank'],
      [2, 'db-bench'],
    ])
    expect((await slots(past)).map((x) => x[1])).toEqual(['chest', 'plank'])
    const w = (await db().workouts.get(past))!
    expect(workoutName(w, await db().workout_templates.toArray())).toBe('Push 1')
  })

  it('copies one as an own workout with the same exercises', async () => {
    const id = (await sports.copyTemplate('push1'))!
    expect(await db().workout_templates.get(id)).toMatchObject({
      name: 'Push 1 copy',
      type: 'Push',
      in_rotation: 0,
    })
    expect((await exercisesOf(id)).map((x) => x[1])).toEqual(['chest', 'plank'])
  })

  it('deletes with Undo, which brings back only what the delete removed', async () => {
    await sports.saveTemplate({
      id: 'push1',
      name: 'Push 1',
      group: 'Push',
      exercises: [row('chest', { id: 'te0' })],
    })
    await sports.deleteTemplate('push1')
    expect((await rows(db().workout_templates)).map((t) => t.id)).not.toContain('push1')
    expect([...offered.values()]).toEqual(['Workout deleted'])
    await undos.at(-1)!()
    expect((await rows(db().workout_templates)).map((t) => t.id)).toContain('push1')
    expect(await exercisesOf('push1')).toEqual([[1, 'chest']])
  })

  it('takes back the save made on leaving: the edit, or the whole new workout', async () => {
    const before = await db().workout_templates.get('push1')
    await sports.saveTemplate(
      { id: 'push1', name: 'Push B', group: 'Legs', exercises: [row('db-bench')] },
      'Workout saved',
    )
    expect([...offered.values()]).toEqual(['Workout saved'])
    await undos.at(-1)!()
    expect(await db().workout_templates.get('push1')).toMatchObject({
      name: before!.name,
      type: before!.type,
    })
    expect((await exercisesOf('push1')).map((x) => x[1])).toEqual(['chest', 'plank'])
    const made = await sports.saveTemplate(
      { name: 'Arms', group: 'Arms', exercises: [row('plank')] },
      'Workout saved',
    )
    await undos.at(-1)!()
    expect((await rows(db().workout_templates)).map((t) => t.id)).not.toContain(made)
    expect(await exercisesOf(made)).toEqual([])
  })

  it('discards a workout in one write, and Undo brings every set back', async () => {
    const id = await sports.start({ templateId: 'push1' })
    for (let no = 1; no <= 6; no++) await logSet(id, no)
    await sports.finish(id)
    let writes = 0
    const { putAll, remove } = store
    store.putAll = async (groups) => {
      writes++
      await putAll(groups)
    }
    store.remove = async (table, rowId) => {
      writes++
      await remove(table, rowId)
    }
    await sports.discard(id)
    expect(writes).toBe(1)
    expect(await rows(db().workouts)).toHaveLength(0)
    expect(await rows(db().workout_sets)).toHaveLength(0)
    expect(await rows(db().items)).toHaveLength(0)
    await undos.at(-1)!()
    expect(await rows(db().workouts)).toHaveLength(1)
    expect(await rows(db().workout_sets)).toHaveLength(6)
    expect(await rows(db().items)).toHaveLength(1)
    Object.assign(store, { putAll, remove })
  })

  const draft = {
    name: 'Floor press',
    muscles: ['chest', 'triceps'],
    day: 'Push' as const,
    half: 'Upper' as const,
    kit: 'Dumbbell' as const,
    measure: 'weight_reps' as const,
    guide_url: null,
    image: null,
    rest_seconds: 90,
    weight_step: 2.5,
  }

  it('saves a new exercise once per name, and edits it', async () => {
    const id = await sports.saveExercise(draft)
    expect((await db().exercises.get(id))!).toMatchObject({ ...draft, movement: id, top: 0 })
    expect(await sports.saveExercise({ ...draft, name: ' floor PRESS ' })).toBe(id)
    await sports.saveExercise({ ...draft, id, name: 'Floor press wide', rest_seconds: 120 })
    expect((await db().exercises.get(id))!).toMatchObject({
      name: 'Floor press wide',
      rest_seconds: 120,
      movement: id,
    })
  })

  const shown = async (id: string) =>
    withMarks(await db().exercises.toArray(), await db().exercise_marks.toArray()).some(
      (e) => e.id === id && e.deleted_at === null,
    )

  it('takes a deleted exercise out of workouts, not out of past ones, with Undo', async () => {
    const workout = await sports.start({ templateId: 'push1' })
    await db().workouts.update(workout, { snapshot: null })
    await sports.deleteExercise('chest')
    // The exercise is everyone's: only this person no longer has it.
    expect((await db().exercises.get('chest'))!.deleted_at).toBeNull()
    expect(await shown('chest')).toBe(false)
    expect(await exercisesOf('push1')).toEqual([[2, 'plank']])
    const past = (await db().workouts.get(workout))!
    expect(past.snapshot!.slots.map((s) => s.exercise_id)).toEqual(['chest', 'plank'])
    expect([...offered.values()]).toEqual(['Exercise deleted'])
    await undos.at(-1)!()
    expect(await shown('chest')).toBe(true)
    expect(await exercisesOf('push1')).toEqual([
      [1, 'chest'],
      [2, 'plank'],
    ])
  })

  it('brings a deleted exercise back when it is made again', async () => {
    const id = await sports.saveExercise(draft)
    await sports.deleteExercise(id)
    expect(await shown(id)).toBe(false)
    expect(await sports.saveExercise(draft)).toBe(id)
    expect(await shown(id)).toBe(true)
  })
})
