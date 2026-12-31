/**
 * Sports actions: Start, log sets, swap and add exercises, Finish and Discard, and workouts and
 * exercises of one's own. A logged workout hangs on a Gym task and keeps its own start and finish;
 * it starts no timer and makes no time entry.
 */
import { store as defaultStore, type Store } from './store'
import { tracking as defaultTracking, type makeTracking } from './tracking'
import { makeActions } from './actions'
import { undoStack } from '../lib/undo'
import {
  activeWorkout,
  setsAt,
  setUuid,
  snapshotOf,
  taskUuid,
  withMarks,
  workoutUuid,
} from '../lib/sports'
import { dropDownOptions, encodeDropDown, ratingMax, relevantDefs } from '../lib/fields'
import { containerPath } from '../lib/tree'
import { isClosed } from '../lib/status'
import { uuidv5 } from '../lib/uuid5'
import { uuidv7 } from '../lib/uuid'
import { zoneAddDays, zoneDayKey, zoneDayStart } from '../lib/zone'
import type {
  Container,
  Exercise,
  FieldDef,
  Flag,
  Item,
  SnapshotSlot,
  Workout,
  WorkoutSet,
  WorkoutSnapshot,
  WorkoutTemplate,
} from '../lib/types'

export interface Choice {
  templateId: string
}

export interface TemplateRow {
  /** The row being kept; none for an added exercise. */
  id?: string
  exercise_id: string
  sets: number
  reps_min: number
  reps_max: number
  weight: number | null
}

export type ExerciseInput = { id?: string } & Pick<
  Exercise,
  | 'name'
  | 'muscles'
  | 'day'
  | 'half'
  | 'kit'
  | 'measure'
  | 'guide_url'
  | 'image'
  | 'rest_seconds'
  | 'weight_step'
>

export interface TemplateInput {
  /** None for a new workout. */
  id?: string
  name: string
  group: string
  /** In the order done. */
  exercises: TemplateRow[]
}
export type Rating = 'energy' | 'tired'

export interface RatingField {
  def: FieldDef
  max: number
}

export interface SetInput {
  exerciseId: string
  weight: number | null
  reps: number | null
  seconds: number | null
  target: number | null
}

export type Target = Pick<SnapshotSlot, 'sets' | 'reps_min' | 'reps_max'>

export const NEW_TARGET: Target = { sets: 3, reps_min: 8, reps_max: 12 }

const HOUR = 3_600_000
const RECORD_NAMESPACE = 'b10c4e00-5b0e-5000-8000-0000000000d2'
const RATINGS: Record<Rating, string> = { energy: 'Energy', tired: 'Tired' }
const RATING_TYPES = ['rating', 'emoji', 'number', 'drop_down']

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

interface Undo {
  push(label: string, run: () => Promise<void>, loud?: boolean): number
  remove(id: number): void
}

export function makeSports(
  store: Store,
  tracking: Pick<ReturnType<typeof makeTracking>, 'ghosts'>,
  actions: Pick<ReturnType<typeof makeActions>, 'createChild' | 'setStatus'>,
  undo: Undo = undoStack,
) {
  const { db, now } = store
  /** Undo entries still on offer, withdrawn once they could no longer be kept. */
  const discards = new Set<number>()
  const deletions = new Map<string, { workoutId: string; entry: number }>()

  function withdraw(setId: string) {
    const d = deletions.get(setId)
    if (!d) return
    undo.remove(d.entry)
    deletions.delete(setId)
  }

  /** The Gym list by name, made the way the app makes lists when there is none. */
  async function gymList(): Promise<Container> {
    const all = live(await db.containers.toArray()).filter((c) => !c.archived)
    const named = all.filter((c) => c.name.trim().toLowerCase() === 'gym')
    const found =
      named.find((c) => c.source_kind === 'list') ??
      named.find((c) => !all.some((k) => k.parent_id === c.id))
    if (found) return found
    let space = all.filter((c) => c.parent_id === null).sort((a, b) => a.position - b.position)[0]
    if (!space) {
      space = await store.createContainer({ name: 'Sports', parent_id: null })
      await store.seedStatuses(space.id)
    }
    return actions.createChild(space.id, 'Gym', 'list')
  }

  async function fieldsOf(listId: string): Promise<FieldDef[]> {
    const [containers, defs, locations] = await Promise.all([
      db.containers.toArray(),
      db.field_defs.toArray(),
      db.field_locations.toArray(),
    ])
    const scope = new Set([listId, ...containerPath(containers, listId)])
    return relevantDefs(live(defs), scope, new Set(), new Set(), locations)
  }

  const named = (defs: FieldDef[], name: string) =>
    defs.find((d) => d.name.trim().toLowerCase() === name.toLowerCase())

  async function ensureFields(listId: string) {
    const defs = await fieldsOf(listId)
    for (const name of Object.values(RATINGS)) {
      if (named(defs, name)) continue
      await store.createFieldDef({
        container_id: listId,
        name,
        type: 'rating',
        config: { count: 5 },
      })
    }
  }

  /** The ratings a task's list can hold; one with a field of another kind is left out. */
  async function ratingFields(taskId: string): Promise<Partial<Record<Rating, RatingField>>> {
    const item = await db.items.get(taskId)
    if (!item) return {}
    const defs = await fieldsOf(item.container_id)
    const out: Partial<Record<Rating, RatingField>> = {}
    for (const [key, name] of Object.entries(RATINGS) as [Rating, string][]) {
      const def = named(defs, name)
      if (!def || !RATING_TYPES.includes(def.type)) continue
      const max =
        def.type === 'drop_down'
          ? dropDownOptions(def).length
          : def.type === 'number'
            ? 5
            : ratingMax(def)
      if (max > 0) out[key] = { def, max: Math.min(5, max) }
    }
    return out
  }

  const dayOf = (item: Item) => zoneDayKey(item.start_at ?? item.due_at ?? now())

  /** Today's open Gym task, else a new one for now. */
  async function todaysTask(listId: string): Promise<{ task: Item; created: boolean }> {
    const t = now()
    const today = zoneDayStart(t)
    const tomorrow = zoneAddDays(today, 1)
    const open = (i: Item) => i.deleted_at === null && !i.archived && !isClosed(i.status)
    const planned = (await db.items.where('container_id').equals(listId).toArray())
      .filter((i) => {
        const from = i.start_at ?? i.due_at
        const to = i.due_at ?? i.start_at
        return open(i) && from !== null && to !== null && from < tomorrow && to >= today
      })
      .sort((a, b) => (a.start_at ?? a.due_at)! - (b.start_at ?? b.due_at)!)[0]
    if (planned) return { task: planned, created: false }
    // A repeating Gym task still on an earlier day, with today drawn as one of its coming days:
    // it is brought to today, so that finishing it moves the series past today.
    for (const g of await tracking.ghosts(today, tomorrow)) {
      if (g.at >= tomorrow) continue
      const head = await db.items.get(g.headId)
      if (!head || head.container_id !== listId || !open(head)) continue
      const dates = { start_at: g.start_at, due_at: g.due_at }
      return { task: (await store.update('items', head.id, dates))!, created: false }
    }
    const dates = { start_at: t, due_at: t + HOUR }
    for (let n = 0; ; n++) {
      const id = taskUuid(listId, zoneDayKey(t), n)
      const old = await db.items.get(id)
      if (!old) {
        const task = await store.createItem({ id, container_id: listId, name: 'Gym', ...dates })
        return { task, created: true }
      }
      if (old.deleted_at === null) continue
      const task = await store.update('items', id, {
        ...dates,
        status: 'todo',
        source_status: null,
        closed_at: null,
        done_at: null,
        deleted_at: null,
      })
      return { task: task!, created: true }
    }
  }

  const slotSource = async () => ({
    templateExercises: await db.template_exercises.toArray(),
    exercises: withMarks(await db.exercises.toArray(), await db.exercise_marks.toArray()),
  })

  /** A workout's snapshot; an older row gets one from its template and the sets it has. */
  async function snapshotFor(w: Workout): Promise<WorkoutSnapshot> {
    if (w.snapshot) return w.snapshot
    const template = await db.workout_templates.get(w.template_id ?? '')
    const snapshot = snapshotOf(template, await slotSource(), w.variants)
    const sets = await db.workout_sets.where('workout_id').equals(w.id).toArray()
    // What was logged wins over a variant remembered since.
    const slots = snapshot.slots.map((s) => ({
      ...s,
      exercise_id: setsAt(w.id, s.slot, sets)[0]?.exercise_id ?? s.exercise_id,
    }))
    return { ...snapshot, slots }
  }

  /** Before a template changes or goes: keeps what its older workouts were. */
  async function freeze(templateId: string) {
    for (const w of live(await db.workouts.toArray())) {
      if (w.template_id !== templateId || w.snapshot) continue
      await store.update('workouts', w.id, { snapshot: await snapshotFor(w) })
    }
  }

  const count = (n: number) => Math.min(999, Math.max(1, Math.round(n) || 1))

  /** A workout's main muscles, as the old list of words. */
  async function musclesOf(rows: TemplateRow[]): Promise<string> {
    const found = await db.exercises.bulkGet(rows.map((r) => r.exercise_id))
    const words = [...new Set(found.flatMap((e) => e?.muscles.slice(0, 1) ?? []))].join(', ')
    return words.charAt(0).toUpperCase() + words.slice(1)
  }

  /** A new workout or the edit of one. Past workouts stay as they were. Returns its id. */
  async function saveTemplate(input: TemplateInput, undoText?: string): Promise<string> {
    const old = input.id ? await db.workout_templates.get(input.id) : undefined
    if (old) await freeze(old.id)
    const all = await db.workout_templates.toArray()
    const t = now()
    let template: WorkoutTemplate
    if (old) template = old
    else {
      // An own workout sits in an existing plan, outside its rotation.
      const plan = live(await db.workout_plans.toArray()).sort((a, b) => a.position - b.position)[0]
      template = {
        id: uuidv7(),
        plan_id: plan!.id,
        type: '',
        name: '',
        muscles: '',
        position: Math.max(0, ...all.map((x) => x.position)) + 1,
        in_rotation: 0,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }
    }
    const group = input.group.trim()
    const before = live(
      await db.template_exercises.where('template_id').equals(template.id).toArray(),
    )
    const rows = input.exercises.map((r, i) => {
      const kept = before.find((x) => x.id === r.id)
      const reps_min = count(r.reps_min)
      return {
        id: kept?.id ?? uuidv7(),
        template_id: template.id,
        exercise_id: r.exercise_id,
        position: i + 1,
        sets: Math.min(20, count(r.sets)),
        reps_min,
        reps_max: Math.max(reps_min, count(r.reps_max)),
        weight: r.weight,
        auto_raise: kept?.auto_raise ?? (0 as const),
        created_at: kept?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      }
    })
    const gone = before
      .filter((x) => !rows.some((r) => r.id === x.id))
      .map((x) => ({ ...x, updated_at: t, deleted_at: t }))
    await store.putAll({
      workout_templates: [
        {
          ...template,
          name: input.name.trim() || group || 'Workout',
          type: group,
          muscles: await musclesOf(input.exercises),
          updated_at: t,
        },
      ],
      template_exercises: [...rows, ...gone],
    })
    if (undoText) {
      const added = rows.filter((r) => !before.some((x) => x.id === r.id))
      undo.push(
        undoText,
        async () => {
          const u = now()
          const drop = <T>(row: T) => ({ ...row, updated_at: u, deleted_at: u })
          await store.putAll({
            workout_templates: [old ? { ...old, updated_at: u } : drop(template)],
            template_exercises: [
              ...before.map((r) => ({ ...r, updated_at: u })),
              ...added.map(drop),
            ],
          })
        },
        true,
      )
    }
    return template.id
  }

  /** The same exercises as a workout of one's own. */
  async function copyTemplate(templateId: string): Promise<string | undefined> {
    const source = await db.workout_templates.get(templateId)
    if (!source) return
    const exercises = live(
      await db.template_exercises.where('template_id').equals(templateId).toArray(),
    )
      .sort((a, b) => a.position - b.position)
      .map(({ exercise_id, sets, reps_min, reps_max, weight }) => ({
        exercise_id,
        sets,
        reps_min,
        reps_max,
        weight,
      }))
    return saveTemplate({ name: `${source.name} copy`, group: source.type, exercises })
  }

  /** Removes a workout from the list, with Undo. Logged ones keep what they were. */
  async function deleteTemplate(templateId: string) {
    await freeze(templateId)
    const rows = live(await db.template_exercises.where('template_id').equals(templateId).toArray())
    for (const r of rows) await store.remove('template_exercises', r.id)
    await store.remove('workout_templates', templateId)
    undo.push(
      'Workout deleted',
      async () => {
        await store.update('workout_templates', templateId, { deleted_at: null })
        for (const r of rows) {
          await store.update('template_exercises', r.id, { deleted_at: null })
        }
      },
      true,
    )
  }

  /**
   * A new exercise or the edit of one. A new one with a name already there is that exercise.
   * Returns its id.
   */
  async function saveExercise(input: ExerciseInput): Promise<string> {
    const { id, ...fields } = input
    const name = fields.name.trim()
    if (id) {
      await store.update('exercises', id, { ...fields, name })
      return id
    }
    const same = live(await db.exercises.toArray()).find(
      (e) => e.name.toLowerCase() === name.toLowerCase(),
    )
    if (same) {
      // One this person hid is back in their lists.
      if ((await db.exercise_marks.get(same.id))?.hidden) await hide(same.id, 0)
      return same.id
    }
    const own = uuidv7()
    const t = now()
    await store.put('exercises', [
      {
        ...fields,
        id: own,
        name,
        movement: own,
        variant: fields.kit === 'Machine' ? 'machine' : 'free',
        start_weight: null,
        level: 'small',
        top: 0,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      },
    ])
    return own
  }

  async function hide(exerciseId: string, hidden: Flag) {
    const t = now()
    const old = await db.exercise_marks.get(exerciseId)
    await store.put('exercise_marks', [
      {
        exercise_id: exerciseId,
        hidden,
        created_at: old?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      },
    ])
  }

  /**
   * Takes an exercise out of this person's list and workouts, with Undo. Logged ones keep it, and
   * so does everyone else.
   */
  async function deleteExercise(exerciseId: string) {
    const rows = live(await db.template_exercises.toArray()).filter(
      (r) => r.exercise_id === exerciseId,
    )
    for (const id of new Set(rows.map((r) => r.template_id))) await freeze(id)
    for (const r of rows) await store.remove('template_exercises', r.id)
    await hide(exerciseId, 1)
    undo.push(
      'Exercise deleted',
      async () => {
        await hide(exerciseId, 0)
        for (const r of rows) {
          await store.update('template_exercises', r.id, { deleted_at: null })
        }
      },
      true,
    )
  }

  /**
   * Another exercise for one slot, in this workout only. An untouched slot is replaced; one with
   * sets done keeps them and is closed, and the new exercise follows it. Returns the slot that now
   * holds the exercise.
   */
  async function swapExercise(
    workoutId: string,
    slot: number,
    exerciseId: string,
  ): Promise<number | undefined> {
    const w = await db.workouts.get(workoutId)
    if (!w) return
    const snapshot = await snapshotFor(w)
    const i = snapshot.slots.findIndex((s) => s.slot === slot)
    const old = snapshot.slots[i]
    if (!old || old.closed || old.exercise_id === exerciseId) return old?.slot
    const rows = await db.workout_sets.where('workout_id').equals(workoutId).toArray()
    // A set deleted here must not come back into a slot that is closed or gone.
    for (const r of rows) if (r.position === slot) withdraw(r.id)
    const done = setsAt(workoutId, slot, rows)
    const { sets, reps_min, reps_max } = old
    // What is left of the old one; at least one set when all were done.
    const target = { sets: Math.max(1, sets - done.length), reps_min, reps_max, weight: null }
    const fresh = { slot: snapshot.next, exercise_id: exerciseId, ...target }
    const kept = done.length ? [{ ...old, sets: done.at(-1)!.set_no, closed: true }] : []
    const slots = snapshot.slots.toSpliced(i, 1, ...kept, fresh)
    await store.update('workouts', workoutId, {
      snapshot: { ...snapshot, next: fresh.slot + 1, slots },
    })
    return fresh.slot
  }

  /** One more exercise at the end of this workout. Returns its slot. */
  async function addExercise(
    workoutId: string,
    exerciseId: string,
    target: Target = NEW_TARGET,
  ): Promise<number | undefined> {
    const w = await db.workouts.get(workoutId)
    if (!w) return
    const snapshot = await snapshotFor(w)
    const slot = snapshot.next
    const added = { slot, exercise_id: exerciseId, ...target, weight: null }
    await store.update('workouts', workoutId, {
      snapshot: { ...snapshot, next: slot + 1, slots: [...snapshot.slots, added] },
    })
    return slot
  }

  /** The running workout, else a new one on today's Gym task. */
  async function start(choice: Choice): Promise<string> {
    discards.forEach((entry) => undo.remove(entry))
    discards.clear()
    const active = activeWorkout(await db.workouts.toArray())
    if (active && (await db.items.get(active.task_id))?.deleted_at === null) return active.id
    const list = await gymList()
    await ensureFields(list.id)
    const { task, created } = await todaysTask(list.id)
    let id: string
    let old: Workout | undefined
    for (let n = 0; ; n++) {
      id = workoutUuid(task.id, dayOf(task), n)
      old = await db.workouts.get(id)
      if (!old || (old.deleted_at === null && old.finished_at === null)) break
    }
    const t = now()
    const template = await db.workout_templates.get(choice.templateId)
    const snapshot = template ? snapshotOf(template, await slotSource()) : null
    await store.put('workouts', [
      {
        id,
        task_id: task.id,
        time_entry_id: null,
        template_id: choice.templateId,
        type: 'weights',
        note: null,
        created_task: created ? 1 : 0,
        variants: null,
        settings: null,
        snapshot,
        day: null,
        minutes: null,
        distance_m: null,
        kcal: null,
        garmin_activity_id: null,
        source: null,
        energy: null,
        tired: null,
        finished_at: null,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      },
    ])
    return id
  }

  /** Set done, or a correction of a done set. */
  async function saveSet(workoutId: string, position: number, setNo: number, v: SetInput) {
    const id = setUuid(workoutId, position, setNo)
    withdraw(id)
    const old = await db.workout_sets.get(id)
    const t = now()
    const kept = old && old.deleted_at === null ? old : undefined
    await store.put('workout_sets', [
      {
        id,
        workout_id: workoutId,
        exercise_id: v.exerciseId,
        position,
        set_no: setNo,
        weight: v.weight,
        reps: v.reps,
        seconds: v.seconds,
        target: v.target,
        done_at: kept?.done_at ?? t,
        created_at: kept?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      },
    ])
  }

  async function removeSet(workoutId: string, position: number, setNo: number) {
    const id = setUuid(workoutId, position, setNo)
    await store.remove('workout_sets', id)
    const entry = undo.push(
      'Set deleted',
      async () => void (await store.update('workout_sets', id, { deleted_at: null })),
      true,
    )
    deletions.set(id, { workoutId, entry })
  }

  /**
   * Completes the Gym task and puts its block from Start to Finish. A task that repeats by
   * reopening has moved on by then, so a finished copy keeps this occurrence.
   */
  async function finish(workoutId: string): Promise<boolean> {
    const w = await db.workouts.get(workoutId)
    if (!w) return false
    if (w.finished_at !== null) return true
    // A workout with nothing logged is not one done: Discard is its only way out.
    const logged = await db.workout_sets.where('workout_id').equals(workoutId).toArray()
    if (!live(logged).length) return false
    const t = now()
    await store.update('workouts', workoutId, { finished_at: t })
    const item = await db.items.get(w.task_id)
    if (!item || item.deleted_at !== null) return true
    const span = { start_at: w.created_at, due_at: t }
    const repeats = live(await db.recurrences.where('item_id').equals(item.id).toArray()).length
    // Already moved on (finished by hand mid-workout): finishing again would skip a week.
    const movedOn =
      repeats > 0 && (item.start_at ?? item.due_at ?? t) >= zoneAddDays(zoneDayStart(t), 1)
    if (!movedOn && !isClosed(item.status)) await actions.setStatus(item.id, 'complete')
    const after = (await db.items.get(item.id))!
    if (isClosed(after.status)) {
      await store.update('items', item.id, span)
      return true
    }
    const id = uuidv5(workoutId, RECORD_NAMESPACE)
    await store.createItem({
      id,
      container_id: item.container_id,
      parent_item_id: item.parent_item_id,
      name: item.name,
      ...span,
    })
    await actions.setStatus(id, 'complete')
    if (w.time_entry_id) await store.update('time_entries', w.time_entry_id, { item_id: id })
    await store.update('workouts', workoutId, { task_id: id })
    return true
  }

  async function rate(workoutId: string, ratings: Partial<Record<Rating, number>>) {
    const w = await db.workouts.get(workoutId)
    if (!w) return
    const fields = await ratingFields(w.task_id)
    for (const [key, n] of Object.entries(ratings) as [Rating, number][]) {
      const def = fields[key]?.def
      if (!def) continue
      const option = def.type === 'drop_down' ? dropDownOptions(def)[n - 1] : undefined
      const value = option ? encodeDropDown(def, option.id) : n
      await store.setFieldValue(w.task_id, def.id, value)
    }
    await store.update('workouts', workoutId, ratings)
  }

  /** Removes the workout, its sets and the block Start made for it. Undo restores. */
  async function discard(workoutId: string) {
    const w = await db.workouts.get(workoutId)
    if (!w) return
    const sets: WorkoutSet[] = live(
      await db.workout_sets.where('workout_id').equals(workoutId).toArray(),
    )
    // Only an entry the workout owns; a timer is never touched.
    const owned = w.time_entry_id ? await db.time_entries.get(w.time_entry_id) : undefined
    const entries = owned?.end_at && !owned.deleted_at ? [owned] : []
    const task = w.created_task ? await db.items.get(w.task_id) : undefined
    // One write: a row at a time redraws the calendar after each, seconds on a phone.
    const t = now()
    const drop = <T>(row: T) => ({ ...row, updated_at: t, deleted_at: t })
    await store.putAll({
      workout_sets: sets.map(drop),
      time_entries: entries.map(drop),
      workouts: [drop(w)],
      items: task ? [drop(task)] : [],
    })
    for (const [setId, d] of deletions) if (d.workoutId === workoutId) withdraw(setId)
    const entry = undo.push(
      w.type === 'weights' ? 'Workout discarded' : 'Cardio deleted',
      async () => {
        // A workout started since then stands: two on one task would each own it.
        const since = live(await db.workouts.toArray())
        const taken = (k: Workout) =>
          k.finished_at === null || (w.task_id !== '' && k.task_id === w.task_id)
        if (since.some(taken)) return
        const u = now()
        // The rows as they are now: a sync may have written them since.
        const back = <T extends object>(rows: (T | undefined)[]) =>
          rows.flatMap((r) => (r ? [{ ...r, deleted_at: null, updated_at: u }] : []))
        await store.putAll({
          items: back(task ? [await db.items.get(task.id)] : []),
          workouts: back([await db.workouts.get(workoutId)]),
          workout_sets: back(await db.workout_sets.bulkGet(sets.map((s) => s.id))),
          time_entries: back(await db.time_entries.bulkGet(entries.map((e) => e.id))),
        })
      },
      true,
    )
    discards.add(entry)
  }

  return {
    start,
    freeze,
    swapExercise,
    addExercise,
    saveSet,
    removeSet,
    saveTemplate,
    copyTemplate,
    deleteTemplate,
    saveExercise,
    deleteExercise,
    finish,
    rate,
    discard,
    ratingFields,
  }
}

// Finishing completes the task quietly: the Done screen says it, not a toast with its own Undo.
export const sports = makeSports(
  defaultStore,
  defaultTracking,
  makeActions(defaultStore, { ...undoStack, push: () => 0 }),
)
