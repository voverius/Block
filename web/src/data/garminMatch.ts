/**
 * Garmin's activities become workouts, or give their figures to one already there. Strength goes
 * to the day's logged workout; cardio to one added by hand of the same day, kind family and
 * session, else it stands by itself (typed after it, `cardio.add` does the same). Ids are derived,
 * so repeat runs and two devices make nothing twice. What is older than 14 days only fills the
 * history: it touches no task and no workout that is there.
 */
import { store as defaultStore } from './store'
import { tracking as defaultTracking } from './tracking'
import { makeActions } from './actions'
import {
  EMPTY_CARDIO,
  fillGym,
  garminKind,
  kindFamily,
  sameOuting,
  type CardioDeps,
} from './cardio'
import { undoStack } from '../lib/undo'
import { uuidv5 } from '../lib/uuid5'
import { addDays } from '../lib/food'
import { wallToMs, zoneDayKey } from '../lib/zone'
import type { GarminActivity, TimeEntry, Workout } from '../lib/types'

/** An activity Garmin gave a type; without one there is nothing to match by. */
type Activity = GarminActivity & { type: string }

const NAMESPACE = 'b10c4e00-5b0e-5000-8000-0000000000d3'
const DAYS = 14

const standaloneId = (a: Activity) => uuidv5(`activity|${a.id}`, NAMESPACE)

/** Garmin's local start, "YYYY-MM-DD HH:MM:SS", in the Settings zone. */
function startOf(a: Activity): number {
  const [y, mo, d, h, min, s] = a.start.split(/\D+/).map(Number)
  return wallToMs(y!, mo! - 1, d!, h, min, s)
}

const endOf = (a: Activity) => startOf(a) + Math.round(a.seconds ?? 0) * 1000

/** What Garmin knows; a figure it lacks leaves what was there. */
function figures(a: Activity, w?: Workout) {
  const round = (n: number | null, scale: number, old: number | null) =>
    n === null ? old : Math.round(n / scale)
  return {
    minutes: round(a.seconds, 60, w?.minutes ?? null),
    // what it burnt above resting, the figure Burnt counts
    kcal: round(a.kcal === null ? null : a.kcal - (a.bmr_kcal ?? 0), 1, w?.kcal ?? null),
    distance_m: round(a.distance_m, 1, w?.distance_m ?? null),
  }
}

function timeEntry(a: Activity, id: string, itemId: string): TimeEntry {
  const start_at = startOf(a)
  const end_at = endOf(a)
  return {
    id,
    item_id: itemId,
    start_at,
    end_at,
    duration_ms: end_at - start_at,
    description: null,
    billable: 0,
    source: 'garmin',
    created_at: start_at,
    updated_at: a.updated_at,
    deleted_at: null,
  }
}

const entryId = (a: Activity) => uuidv5(`entry|${a.id}`, NAMESPACE)

/** Gives a workout that is already there Garmin's times, figures, block and time entry. */
async function attach(deps: CardioDeps, a: Activity, w: Workout) {
  const { store } = deps
  const times = { created_at: startOf(a), finished_at: endOf(a) }
  let task_id = w.task_id
  if (!task_id && w.type !== 'weights') task_id = await fillGym(deps, { ...w, ...times })
  const item = task_id ? await store.db.items.get(task_id) : undefined
  const entries: TimeEntry[] = []
  if (item && item.deleted_at === null) {
    await store.update('items', item.id, {
      start_at: times.created_at,
      due_at: times.finished_at,
    })
    const old = w.time_entry_id ? await store.db.time_entries.get(w.time_entry_id) : undefined
    const entry = timeEntry(a, w.time_entry_id ?? entryId(a), item.id)
    entries.push({ ...entry, ...(old && { created_at: old.created_at }), updated_at: store.now() })
  }
  const row: Workout = {
    ...w,
    ...times,
    ...figures(a, w),
    task_id,
    time_entry_id: entries[0]?.id ?? w.time_entry_id,
    garmin_activity_id: a.id,
    day: a.date,
    updated_at: store.now(),
  }
  await store.putAll({ workouts: [row], time_entries: entries })
}

const isStrength = (a: Activity) => a.type.includes('strength')

/** The workout of an activity Garmin alone knows about. */
const standalone = (a: Activity): Workout => ({
  ...EMPTY_CARDIO,
  ...figures(a),
  id: standaloneId(a),
  task_id: '',
  type: isStrength(a) ? 'weights' : garminKind(a.type),
  day: a.date,
  garmin_activity_id: a.id,
  source: 'garmin',
  created_at: startOf(a),
  // Older than any edit or delete made to it, which therefore wins on every device.
  updated_at: a.updated_at,
  finished_at: endOf(a),
})

async function create(deps: CardioDeps, a: Activity) {
  const { store } = deps
  const row = standalone(a)
  const task_id = await fillGym(deps, row)
  const entries = task_id ? [timeEntry(a, entryId(a), task_id)] : []
  await store.putAll({
    workouts: [{ ...row, task_id, time_entry_id: entries[0]?.id ?? null }],
    time_entries: entries,
  })
}

const overlap = (a: Activity, w: Workout) =>
  Math.min(endOf(a), w.finished_at!) - Math.max(startOf(a), w.created_at)

/** The workout an activity belongs to, among those no activity has yet. */
function target(a: Activity, workouts: Workout[]): Workout | undefined {
  const strength = isStrength(a)
  const minutes = figures(a).minutes ?? 0
  return workouts
    .filter(
      (w) =>
        w.deleted_at === null &&
        w.finished_at !== null &&
        w.garmin_activity_id === null &&
        (strength
          ? w.type === 'weights' && zoneDayKey(w.created_at) === a.date
          : w.source === 'manual' &&
            w.day === a.date &&
            kindFamily(w.type) === kindFamily(a.type) &&
            sameOuting(w, { start: startOf(a), end: endOf(a), minutes: figures(a).minutes })),
    )
    .sort(
      (x, y) =>
        (strength
          ? overlap(a, y) - overlap(a, x)
          : Math.abs((x.minutes ?? 0) - minutes) - Math.abs((y.minutes ?? 0) - minutes)) ||
        x.id.localeCompare(y.id),
    )[0]
}

async function match(deps: CardioDeps, a: Activity) {
  const { store } = deps
  const workouts = await store.db.workouts.toArray()
  const holding = workouts.filter((w) => w.garmin_activity_id === a.id || w.id === standaloneId(a))
  if (!holding.length) {
    const found = target(a, workouts)
    if (found) await attach(deps, a, found)
    else if (!isStrength(a)) await create(deps, a)
    return
  }
  const live = holding.filter((w) => w.deleted_at === null)
  const alone = live.find((w) => w.id === standaloneId(a))
  let kept = live.find((w) => w !== alone)
  // Typed where Garmin's was not yet known, and only now seen beside the one Garmin made.
  if (!kept && alone?.source === 'garmin') kept = target(a, workouts)
  if (kept && alone) {
    await store.remove('workouts', alone.id)
    await attach(deps, a, {
      ...kept,
      task_id: kept.task_id || alone.task_id,
      time_entry_id: kept.time_entry_id ?? alone.time_entry_id,
    })
    return
  }
  // Garmin's figures may have been corrected since.
  const w = kept ?? alone
  if (!w) return
  const now = figures(a, w)
  if (Object.entries(now).some(([key, value]) => w[key as keyof typeof now] !== value)) {
    await store.update('workouts', w.id, now)
  }
}

let running: Promise<void> = Promise.resolve()

async function matchRecent(deps: CardioDeps) {
  const from = addDays(zoneDayKey(deps.store.now()), 1 - DAYS)
  const all = (await deps.store.db.garmin_activities.toArray())
    .filter(
      (a): a is Activity => a.type !== null && a.deleted_at === null && !a.type.includes('walk'),
    )
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
  await fillHistory(
    deps,
    all.filter((a) => a.date < from),
  )
  for (const a of all) if (a.date >= from) await match(deps, a)
}

/** Older activities that no workout has, unless one of that day and kind may be the same. */
async function fillHistory({ store }: CardioDeps, old: Activity[]) {
  const workouts = await store.db.workouts.toArray()
  const ids = new Set(workouts.flatMap((w) => [w.id, w.garmin_activity_id]))
  const outing = (day: string, kind: string) => `${day}|${kindFamily(kind)}`
  const logged = new Set(
    workouts
      .filter((w) => w.deleted_at === null && w.finished_at !== null && !w.garmin_activity_id)
      .map((w) => outing(w.day ?? zoneDayKey(w.created_at), w.type)),
  )
  const rows = old
    .filter((a) => !ids.has(a.id) && !ids.has(standaloneId(a)))
    .map(standalone)
    .filter((w) => !logged.has(outing(w.day!, w.type)))
  if (rows.length) await store.putAll({ workouts: rows })
}

/** One run at a time. */
export function matchGarmin(deps: CardioDeps): Promise<void> {
  running = running.catch(() => {}).then(() => matchRecent(deps))
  return running
}

const deps: CardioDeps = {
  store: defaultStore,
  tracking: defaultTracking,
  actions: makeActions(defaultStore, { ...undoStack, push: () => 0 }),
}

/** The app's own run, called after each successful sync and so never on stale data. */
export const matchNewActivities = () => matchGarmin(deps)
