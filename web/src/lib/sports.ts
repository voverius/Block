/**
 * Sports rules: which workout is next, what a set starts from and what improved. Everything is
 * derived from the logged workouts; nothing keeps a counter of its own.
 */
import { finds } from './search'
import { weekRange } from './home'
import { uuidv5 } from './uuid5'
import type {
  CardioSettings,
  Exercise,
  ExerciseKit,
  ExerciseMark,
  TemplateExercise,
  Workout,
  WorkoutPlan,
  WorkoutSet,
  WorkoutSnapshot,
  WorkoutTemplate,
} from './types'

const NAMESPACE = 'b10c4e00-5b0e-5000-8000-0000000000d1'

/** The task Start makes: the same on every device for one list and day. */
export const taskUuid = (listId: string, day: string, n: number) =>
  uuidv5(`task|${listId}|${day}|${n}`, NAMESPACE)

/** The workout of a task's occurrence day, so two devices starting it make one workout. */
export const workoutUuid = (taskId: string, day: string, n: number) =>
  uuidv5(`workout|${taskId}|${day}|${n}`, NAMESPACE)

export const setUuid = (workoutId: string, position: number, setNo: number) =>
  uuidv5(`set|${workoutId}|${position}|${setNo}`, NAMESPACE)

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

/**
 * The workout being logged, the latest if two devices left more than one. Only weights are logged
 * here.
 */
export const activeWorkout = (workouts: Workout[]): Workout | undefined =>
  live(workouts)
    .filter((w) => w.finished_at === null && w.type === 'weights')
    .sort((a, b) => b.created_at - a.created_at)[0]

/** Finished workouts that count, newest first; a weights one logged here needs a done set. */
export function finishedWorkouts(workouts: Workout[], sets: WorkoutSet[]): Workout[] {
  const withSets = new Set(live(sets).map((s) => s.workout_id))
  return live(workouts)
    .filter(
      (w) =>
        w.finished_at !== null &&
        (w.type !== 'weights' || w.source === 'garmin' || withSets.has(w.id)),
    )
    .sort((a, b) => b.finished_at! - a.finished_at!)
}

/**
 * The next weights workout: the one after the last finished one in its plan; Full body 1 when
 * there is none. Workouts outside the rotation neither come up nor move it.
 */
export function nextTemplate(
  templates: WorkoutTemplate[],
  plans: WorkoutPlan[],
  workouts: Workout[],
  sets: WorkoutSet[],
): WorkoutTemplate | undefined {
  const all = templates.filter((t) => t.in_rotation !== 0)
  // A deleted one still says where the plan was.
  const last = finishedWorkouts(workouts, sets)
    .map((w) => all.find((t) => t.id === w.template_id))
    .find((t) => t !== undefined)
  const planId = last?.plan_id ?? live(plans).sort((a, b) => a.position - b.position)[0]?.id
  const rotation = live(all)
    .filter((t) => t.plan_id === planId)
    .sort((a, b) => a.position - b.position)
  if (!last) return rotation[0]
  return rotation.find((t) => t.position > last.position) ?? rotation[0]
}

export function weekCount(
  workouts: Workout[],
  sets: WorkoutSet[],
  now: number,
  weekStart: 0 | 1,
): number {
  const { from, to } = weekRange(now, weekStart)
  // the target counts weights sessions, so cardio fills nothing
  return finishedWorkouts(workouts, sets).filter(
    (w) => w.type === 'weights' && w.finished_at! >= from && w.finished_at! < to,
  ).length
}

/** The listed exercise, or the one a workout's `variants` put in its place. */
export function exerciseFor(
  exerciseId: string,
  exercises: Exercise[],
  chosen: Workout['variants'],
): Exercise {
  const base = exercises.find((e) => e.id === exerciseId)!
  const id = chosen?.[base.movement]
  return exercises.find((e) => e.id === id && !e.deleted_at) ?? base
}

export interface Slot {
  /** The slot number: stable, and not the place in the order after a swap. */
  position: number
  sets: number
  reps_min: number
  reps_max: number
  weight: number | null
  exercise: Exercise
  closed: boolean
}

/** A template's exercises, for a preview and for Start. */
export function templateSlots(
  templateId: string,
  templateExercises: TemplateExercise[],
  exercises: Exercise[],
  chosen: Workout['variants'] = null,
): Slot[] {
  return live(templateExercises)
    .filter((t) => t.template_id === templateId)
    .sort((a, b) => a.position - b.position)
    .filter((t) => exercises.some((e) => e.id === t.exercise_id))
    .map((t) => ({
      position: t.position,
      sets: t.sets,
      reps_min: t.reps_min,
      reps_max: t.reps_max,
      weight: t.weight,
      exercise: exerciseFor(t.exercise_id, exercises, chosen),
      closed: false,
    }))
}

export interface SlotSource {
  templateExercises: TemplateExercise[]
  exercises: Exercise[]
}

export function snapshotOf(
  template: Pick<WorkoutTemplate, 'id' | 'name' | 'type'> | undefined,
  { templateExercises, exercises }: SlotSource,
  chosen: Workout['variants'] = null,
): WorkoutSnapshot {
  const slots = template ? templateSlots(template.id, templateExercises, exercises, chosen) : []
  return {
    name: template?.name ?? 'Workout',
    group: template?.type ?? '',
    next: Math.max(0, ...slots.map((s) => s.position)) + 1,
    slots: slots.map((s) => ({
      slot: s.position,
      exercise_id: s.exercise.id,
      sets: s.sets,
      reps_min: s.reps_min,
      reps_max: s.reps_max,
      weight: s.weight,
    })),
  }
}

/** The exercises of a logged workout in the order shown; an older row reads its template. */
export function slotsOf(
  workout: Pick<Workout, 'snapshot' | 'template_id' | 'variants'>,
  { templateExercises, exercises }: SlotSource,
): Slot[] {
  if (!workout.snapshot) {
    return templateSlots(workout.template_id ?? '', templateExercises, exercises, workout.variants)
  }
  return workout.snapshot.slots.flatMap((s) => {
    const exercise = exercises.find((e) => e.id === s.exercise_id)
    if (!exercise) return []
    const { slot: position, sets, reps_min, reps_max, weight, closed = false } = s
    return [{ position, sets, reps_min, reps_max, weight, exercise, closed }]
  })
}

/** The slot numbers that have sets, in the order shown. */
export function loggedPositions(
  workout: Pick<Workout, 'id' | 'snapshot'> | undefined,
  sets: WorkoutSet[],
): number[] {
  const used = new Set(
    live(sets)
      .filter((s) => s.workout_id === workout?.id)
      .map((s) => s.position),
  )
  const order = workout?.snapshot?.slots.map((s) => s.slot) ?? []
  const place = (position: number) => {
    const at = order.indexOf(position)
    return at < 0 ? order.length + position : at
  }
  return [...used].sort((a, b) => place(a) - place(b))
}

export const setsAt = (workoutId: string, position: number, sets: WorkoutSet[]) =>
  live(sets)
    .filter((s) => s.workout_id === workoutId && s.position === position)
    .sort((a, b) => a.set_no - b.set_no)

/** The first set number without a row; `sets + 1` when the exercise is complete or closed. */
export function nextSetNo(slot: Slot, workoutId: string, sets: WorkoutSet[]): number {
  if (slot.closed) return slot.sets + 1
  const taken = new Set(setsAt(workoutId, slot.position, sets).map((s) => s.set_no))
  let n = 1
  while (n <= slot.sets && taken.has(n)) n++
  return n
}

/** The exercise to open: the first with a set left, else the last. */
export function resumeAt(slots: Slot[], workoutId: string, sets: WorkoutSet[]): number {
  const i = slots.findIndex((s) => nextSetNo(s, workoutId, sets) <= s.sets)
  return i < 0 ? Math.max(0, slots.length - 1) : i
}

export interface SetValues {
  weight: number | null
  reps: number | null
  seconds: number | null
}

const FIRST_SECONDS = 30

const valuesOf = (s: SetValues): SetValues => ({
  weight: s.weight,
  reps: s.reps,
  seconds: s.seconds,
})

/** The same set of the last finished workout with this exercise, else its last set. */
function lastTime(
  exerciseId: string,
  workoutId: string,
  setNo: number,
  sets: WorkoutSet[],
  workouts: Workout[],
): WorkoutSet | undefined {
  const mine = live(sets).filter((s) => s.exercise_id === exerciseId)
  const before = live(workouts)
    .filter((w) => w.id !== workoutId && w.finished_at !== null)
    .sort((a, b) => b.finished_at! - a.finished_at!)
  for (const w of before) {
    const done = mine.filter((s) => s.workout_id === w.id).sort((a, b) => a.set_no - b.set_no)
    if (done.length) return done.find((s) => s.set_no === setNo) ?? done.at(-1)
  }
  return undefined
}

/**
 * The exercises as one person has them. They are everyone's, so deleting one only marks it hidden
 * for whoever did, and it then reads as deleted. The same list comes back when nothing is hidden.
 */
export function withMarks(exercises: Exercise[], marks: ExerciseMark[]): Exercise[] {
  const hidden = new Map(
    live(marks).flatMap((m) => (m.hidden ? [[m.exercise_id, m.updated_at] as const] : [])),
  )
  if (!hidden.size || !exercises.length) return exercises
  return exercises.map((e) =>
    hidden.has(e.id) ? { ...e, deleted_at: e.deleted_at ?? hidden.get(e.id)! } : e,
  )
}

/** What a set starts from, and what "Last time" says (null the first time). */
export function prefill(
  exercise: Exercise,
  slot: Pick<Slot, 'reps_min' | 'weight'>,
  workoutId: string,
  setNo: number,
  sets: WorkoutSet[],
  workouts: Workout[],
): { values: SetValues; last: SetValues | null } {
  const last = lastTime(exercise.id, workoutId, setNo, sets, workouts)
  const today = live(sets)
    .filter((s) => s.workout_id === workoutId && s.exercise_id === exercise.id)
    .sort((a, b) => b.done_at - a.done_at)[0]
  const from = today ?? last
  const m = exercise.measure
  const values = from
    ? valuesOf(from)
    : {
        // Unknown stays empty; bodyweight work starts with nothing added.
        weight:
          m === 'weight_reps'
            ? (slot.weight ?? exercise.start_weight ?? (exercise.kit === 'Bodyweight' ? 0 : null))
            : null,
        reps: m === 'seconds' ? null : slot.reps_min,
        seconds: m === 'seconds' ? FIRST_SECONDS : null,
      }
  return { values, last: last ? valuesOf(last) : null }
}

const best = (sets: WorkoutSet[]) =>
  [...sets].sort(
    (a, b) =>
      (b.weight ?? 0) - (a.weight ?? 0) ||
      (b.reps ?? 0) - (a.reps ?? 0) ||
      (b.seconds ?? 0) - (a.seconds ?? 0),
  )[0]!

export interface Gain {
  name: string
  gain: string
}

/** Each exercise whose best set beat the last time, in workout order. */
export function improvements(
  workoutId: string,
  exercises: Exercise[],
  sets: WorkoutSet[],
  workouts: Workout[],
): Gain[] {
  const order = loggedPositions(
    workouts.find((w) => w.id === workoutId),
    sets,
  )
  const mine = live(sets)
    .filter((s) => s.workout_id === workoutId)
    .sort((a, b) => order.indexOf(a.position) - order.indexOf(b.position))
  const out: Gain[] = []
  for (const id of new Set(mine.map((s) => s.exercise_id))) {
    const before = lastTime(id, workoutId, 1, sets, workouts)
    if (!before) continue
    const was = best(
      live(sets).filter((s) => s.exercise_id === id && s.workout_id === before.workout_id),
    )
    const now = best(mine.filter((s) => s.exercise_id === id))
    const name = exercises.find((e) => e.id === id)?.name ?? ''
    const weight = (now.weight ?? 0) - (was.weight ?? 0)
    const reps = (now.reps ?? 0) - (was.reps ?? 0)
    const seconds = (now.seconds ?? 0) - (was.seconds ?? 0)
    if (weight > 0) out.push({ name, gain: `+${+weight.toFixed(2)} kg` })
    else if (weight < 0) continue
    else if (reps > 0) out.push({ name, gain: `+${countText(reps, 'rep')}` })
    else if (seconds > 0) out.push({ name, gain: `+${seconds} s` })
  }
  return out
}

/** A cardio kind as shown: `trail_run` is "Trail run". */
export const cardioName = (kind: string) =>
  /^hiit$/i.test(kind) ? 'HIIT' : kind.charAt(0).toUpperCase() + kind.slice(1).replaceAll('_', ' ')

type Named = Pick<Workout, 'template_id'> & Partial<Pick<Workout, 'snapshot'>>

export const workoutName = (
  w: Named & Pick<Workout, 'type'>,
  templates: WorkoutTemplate[],
): string =>
  w.type === 'weights'
    ? (w.snapshot?.name ?? templates.find((t) => t.id === w.template_id)?.name ?? 'Workout')
    : cardioName(w.type)

/** The group of a weights workout, for its badge. */
export const groupOf = (w: Named, templates: WorkoutTemplate[]): string =>
  w.snapshot?.group ?? templates.find((t) => t.id === w.template_id)?.type ?? ''

/** Task id to the name of its workout, for the task panel and the calendar. */
export function workoutNames(
  workouts: Workout[],
  templates: WorkoutTemplate[],
): Map<string, string> {
  return new Map(live(workouts).map((w) => [w.task_id, workoutName(w, templates)]))
}

export function setText(s: SetValues): string {
  if (s.seconds !== null) return `${s.seconds} s`
  if (s.weight === null) return countText(s.reps ?? 0, 'rep')
  return `${s.weight} kg × ${s.reps}`
}

export const countText = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

/** Past the target the plain count, so "11 of 3" never reads as a fault. */
export const weekText = (count: number, goal: number) =>
  count > goal ? String(count) : `${count} of ${goal}`

export function cardioText(s: CardioSettings | null | undefined): string {
  const speed = s?.speed === undefined ? [] : [`${s.speed} km/h`]
  const incline = s?.incline === undefined ? [] : [`incline ${s.incline} %`]
  const resistance = s?.resistance === undefined ? [] : [`Resistance ${s.resistance}`]
  return [...speed, ...incline, ...resistance].join(', ')
}

/** Garmin's or the typed minutes; else start to finish by the workout's own times. */
export const workoutMinutes = (
  w: Pick<Workout, 'created_at' | 'finished_at'> & Partial<Pick<Workout, 'minutes'>>,
): number =>
  w.minutes ?? (w.finished_at === null ? 0 : Math.round((w.finished_at - w.created_at) / 60_000))

export const clampValue = (v: number, max: number) => +Math.min(max, Math.max(0, v)).toFixed(2)

/** A done set keeps the exercise it was logged with, whatever is chosen now. */
export const shownExercise = (chosen: Exercise, row: WorkoutSet | undefined, all: Exercise[]) =>
  (row && all.find((e) => e.id === row.exercise_id)) || chosen

/** Picked last: no load to speak of, or a band or ball. */
const ODD = /duck walk|band|wall sit|bird dog|fire hydrant|frog|medicine ball|donkey/i
/** Barbell lifts, some of which do not say so. */
const BARBELL = /barbell|trap bar|deadlift|front squat|good morning|close grip bench|^lying tri/i

/**
 * How handy an exercise is when another is taken: 0 a machine, cable or dumbbell, 1 a barbell,
 * 2 bodyweight, 3 the oddities.
 */
export function equipmentRank(e: Pick<Exercise, 'name' | 'variant' | 'measure'>): number {
  if (ODD.test(e.name)) return 3
  if (e.variant === 'machine') return 0
  if (e.measure !== 'weight_reps') return 2
  if (/dumbbell|kettlebell/i.test(e.name)) return 0
  return BARBELL.test(e.name) ? 1 : 0
}

/**
 * The order to offer exercises in. With `like`, the same movement comes first and then the same
 * main muscle; then the ones used before, the handiest equipment and the name.
 */
export function rankExercises(
  exercises: Exercise[],
  used: ReadonlySet<string>,
  like?: Exercise,
): Exercise[] {
  const main = like?.muscles[0]
  const key = (e: Exercise) => [
    like && e.movement === like.movement ? 0 : 1,
    main && e.muscles[0] === main ? 0 : 1,
    used.has(e.id) ? 0 : 1,
    equipmentRank(e),
  ]
  return [...exercises].sort((a, b) => {
    const [x, y] = [key(a), key(b)]
    const at = x.findIndex((v, i) => v !== y[i])
    return at < 0 ? a.name.localeCompare(b.name) : x[at]! - y[at]!
  })
}

/** The equipment toggles and what each takes in; the rest shows only with none of them on. */
export const KIT_GROUPS = ['Machine', 'Cable', 'Free weights', 'Bodyweight'] as const
export type KitGroup = (typeof KIT_GROUPS)[number]

const KITS: Record<KitGroup, readonly ExerciseKit[]> = {
  Machine: ['Machine', 'Smith machine'],
  Cable: ['Cable'],
  'Free weights': ['Barbell', 'Dumbbell', 'Kettlebell'],
  Bodyweight: ['Bodyweight'],
}

/** What the catalogue is narrowed by. */
export interface ExerciseFilter {
  text: string
  kits: readonly KitGroup[]
}

export const NO_FILTER: ExerciseFilter = { text: '', kits: [] }

export function filterExercises(exercises: Exercise[], f: ExerciseFilter): Exercise[] {
  const has = finds(f.text)
  const kits = new Set(f.kits.flatMap((group) => KITS[group]))
  return exercises.filter(
    (e) => (!kits.size || kits.has(e.kit)) && has(`${e.name} ${e.muscles.join(' ')}`),
  )
}

export const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

/** A workout's main muscles in words, the first three: "Chest, shoulders, triceps". */
export function mainMuscles(exercises: Pick<Exercise, 'muscles'>[]): string {
  const all = new Set(exercises.flatMap((e) => e.muscles.slice(0, 1)))
  return capital([...all].slice(0, 3).join(', '))
}

/** For each of a workout's exercises, the earlier one with the same movement. */
export function sameMovement(exercises: Pick<Exercise, 'name' | 'movement'>[]): (string | null)[] {
  return exercises.map(
    (e, i) => exercises.slice(0, i).find((x) => x.movement === e.movement)?.name ?? null,
  )
}

/** The best set of each finished workout with this exercise, oldest first. */
export function exerciseHistory(
  exerciseId: string,
  workouts: Workout[],
  sets: WorkoutSet[],
): { at: number; set: SetValues }[] {
  const mine = live(sets).filter((s) => s.exercise_id === exerciseId)
  return finishedWorkouts(workouts, sets)
    .reverse()
    .flatMap((w) => {
      const done = mine.filter((s) => s.workout_id === w.id)
      return done.length ? [{ at: w.finished_at!, set: valuesOf(best(done)) }] : []
    })
}

export const usedExercises = (sets: WorkoutSet[]) =>
  new Set(sets.filter((s) => !s.deleted_at).map((s) => s.exercise_id))
