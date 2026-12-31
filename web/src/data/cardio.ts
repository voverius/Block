/**
 * Cardio is never tracked here: it comes from Garmin or is typed in afterwards. Kinds are any
 * word, and a day's open Gym block is filled the way finishing a workout fills it.
 */
import { store as defaultStore, type Store } from './store'
import { tracking as defaultTracking, type makeTracking } from './tracking'
import { makeActions } from './actions'
import { undoStack } from '../lib/undo'
import { isClosed } from '../lib/status'
import { uuidv5 } from '../lib/uuid5'
import { uuidv7 } from '../lib/uuid'
import { wallToMs, zoneAddDays, zoneDayKey, zoneDayStart } from '../lib/zone'
import type { Item, Workout } from '../lib/types'

const USUAL = [
  ...['run', 'treadmill', 'spin', 'bike', 'swim', 'row', 'elliptical', 'stairs', 'hike'],
  ...['padel', 'tennis', 'football', 'yoga'],
]

/** A typed or stored kind: `Trail run` is `trail_run`. */
export const kindOf = (typed: string) => typed.trim().toLowerCase().replace(/\s+/g, '_')

/** Garmin's type keys as plain kinds; the first match wins, an unknown one stays as it is. */
const GARMIN: [RegExp, string][] = [
  [/treadmill/, 'treadmill'],
  [/run/, 'run'],
  [/indoor_cycling|spin|virtual_ride/, 'spin'],
  [/cycl|bik/, 'bike'],
  [/swim/, 'swim'],
  [/row/, 'row'],
  [/elliptical/, 'elliptical'],
  [/stair/, 'stairs'],
  [/hik/, 'hike'],
  [/pad+el/, 'padel'],
  [/tennis/, 'tennis'],
  [/soccer|football/, 'football'],
  [/yoga/, 'yoga'],
]

export const garminKind = (type: string) => GARMIN.find(([match]) => match.test(type))?.[1] ?? type

/** Kinds Garmin and a person may name differently for one outing. */
export function kindFamily(kind: string): string {
  const k = garminKind(kind)
  return k === 'treadmill' ? 'run' : k === 'spin' ? 'bike' : k
}

/** The kinds done lately, newest first, then the usual ones. */
export function cardioKinds(workouts: Workout[]): string[] {
  const recent = workouts
    .filter((w) => w.deleted_at === null && w.type !== 'weights')
    .sort((a, b) => (b.finished_at ?? 0) - (a.finished_at ?? 0))
    .map((w) => w.type)
  return [...new Set([...recent, ...USUAL])]
}

export interface CardioDeps {
  store: Store
  tracking: Pick<ReturnType<typeof makeTracking>, 'ghosts'>
  actions: Pick<ReturnType<typeof makeActions>, 'setStatus'>
}

const RECORD_NAMESPACE = 'b10c4e00-5b0e-5000-8000-0000000000d2'

/** The open Gym task of the day `at` falls on, without making one. */
async function gymTaskOn({ store, tracking }: CardioDeps, at: number) {
  const { db } = store
  const lists = (await db.containers.toArray()).filter(
    (c) => c.deleted_at === null && !c.archived && c.name.trim().toLowerCase() === 'gym',
  )
  const ids = new Set(lists.map((c) => c.id))
  const from = zoneDayStart(at)
  const to = zoneAddDays(from, 1)
  const open = (i: Item) => i.deleted_at === null && !i.archived && !isClosed(i.status)
  for (const id of ids) {
    const planned = (await db.items.where('container_id').equals(id).toArray())
      .filter((i) => {
        const start = i.start_at ?? i.due_at
        const end = i.due_at ?? i.start_at
        return open(i) && start !== null && end !== null && start < to && end >= from
      })
      .sort((a, b) => (a.start_at ?? a.due_at)! - (b.start_at ?? b.due_at)!)[0]
    if (planned) return planned
  }
  // A repeating Gym task still on an earlier day, with this day one of its coming days.
  for (const g of await tracking.ghosts(from, to)) {
    if (g.at >= to) continue
    const head = await db.items.get(g.headId)
    if (!head || !ids.has(head.container_id) || !open(head)) continue
    return store.update('items', head.id, { start_at: g.start_at, due_at: g.due_at })
  }
  return undefined
}

/**
 * Completes the day's Gym task for a cardio and sets its block to the workout's times. A task
 * that repeats by reopening has moved on by then, so a finished copy keeps this occurrence.
 * Returns the task the workout hangs on, `''` when the day had none.
 */
export async function fillGym(
  deps: CardioDeps,
  w: Pick<Workout, 'id' | 'created_at' | 'finished_at'>,
): Promise<string> {
  const { store, actions } = deps
  const item = await gymTaskOn(deps, w.created_at)
  if (!item) return ''
  const span = { start_at: w.created_at, due_at: w.finished_at }
  await actions.setStatus(item.id, 'complete')
  const after = (await store.db.items.get(item.id))!
  if (isClosed(after.status)) {
    await store.update('items', item.id, span)
    return item.id
  }
  const id = uuidv5(w.id, RECORD_NAMESPACE)
  await store.createItem({
    id,
    container_id: item.container_id,
    parent_item_id: item.parent_item_id,
    name: item.name,
    ...span,
  })
  await actions.setStatus(id, 'complete')
  return id
}

export interface CardioInput {
  kind: string
  /** YYYY-MM-DD, today or earlier. */
  day: string
  minutes: number
  km?: number | null
  kcal?: number | null
  /** The minute of the day it began; null when emptied, left out when untouched. */
  start?: number | null
}

export interface Added {
  /** The row the cardio is in. */
  id: string
  /** Set when it went into a session Garmin had already brought. */
  keepBoth: (() => Promise<string>) | null
}

/** A row with every column a cardio does not use left empty. */
export const EMPTY_CARDIO = {
  time_entry_id: null,
  template_id: null,
  note: null,
  created_task: 0 as const,
  variants: null,
  settings: null,
  snapshot: null,
  energy: null,
  tired: null,
  deleted_at: null,
}

/** How far apart two starts of one session may be. */
const NEAR = 30 * 60_000

/** A typed start is a whole minute; the noon placeholder is nobody's time. */
const startTyped = (w: Pick<Workout, 'day' | 'created_at' | 'finished_at'>) =>
  w.finished_at !== noonOf(w.day!) && w.created_at % 60_000 === 0

/**
 * Whether a typed cardio and what Garmin brought are one session. With a start typed, only the
 * time says: the two overlap, or start within half an hour of each other. Without one: no length
 * typed, lengths within a quarter, or times that overlap. A cardio without a time sits at noon,
 * a placeholder which says nothing about when it was.
 */
export function sameOuting(
  typed: Pick<Workout, 'day' | 'minutes' | 'created_at' | 'finished_at'>,
  garmin: { start: number; end: number; minutes: number | null },
): boolean {
  const overlaps =
    Math.min(typed.finished_at!, garmin.end) > Math.max(typed.created_at, garmin.start)
  if (startTyped(typed)) return overlaps || Math.abs(typed.created_at - garmin.start) <= NEAR
  if (typed.minutes === null || garmin.minutes === null) return true
  if (Math.abs(typed.minutes - garmin.minutes) <= garmin.minutes / 4) return true
  return typed.finished_at !== noonOf(typed.day!) && overlaps
}

const minuteOf = (day: string, minute: number) => {
  const [y, m, d] = day.split('-').map(Number)
  return wallToMs(y!, m! - 1, d!, 0, minute)
}

const noonOf = (day: string) => minuteOf(day, 12 * 60)

/** True for the noon a past day's cardio stands at when nobody said when it was. */
export const madeUpTime = (
  w: Pick<Workout, 'type' | 'day' | 'finished_at' | 'garmin_activity_id'>,
) => w.type !== 'weights' && !w.garmin_activity_id && !!w.day && w.finished_at === noonOf(w.day)

/**
 * Start and end of a typed cardio. Left untouched it ends now if it is today's; emptied, or on a
 * past day, it has no time and stands at noon. A real one ending at noon is kept a millisecond
 * off it, and a start nobody typed a millisecond off the whole minute.
 */
function span({ day, minutes, start }: CardioInput, now: number) {
  const long = minutes * 60_000
  if (typeof start !== 'number') {
    const noon = noonOf(day)
    const end = start === undefined && day === zoneDayKey(now) ? now : noon
    const from = end - long
    return { created_at: end !== noon && from % 60_000 === 0 ? from + 1 : from, finished_at: end }
  }
  const from = minuteOf(day, start)
  const end = from + long
  return { created_at: from, finished_at: end === noonOf(day) ? end + 1 : end }
}

export function makeCardio(
  store: Store,
  tracking: CardioDeps['tracking'],
  actions: CardioDeps['actions'],
) {
  /** The day's session Garmin brought which this one is, if no typed cardio went into it yet. */
  async function broughtBy(row: Workout): Promise<Workout | undefined> {
    const far = (w: Workout) => Math.abs((w.minutes ?? 0) - row.minutes!)
    return (await store.db.workouts.toArray())
      .filter(
        (w) =>
          w.deleted_at === null &&
          w.source === 'garmin' &&
          w.day === row.day &&
          kindFamily(w.type) === kindFamily(row.type) &&
          sameOuting(row, { start: w.created_at, end: w.finished_at!, minutes: w.minutes }),
      )
      .sort((a, b) => far(a) - far(b) || a.id.localeCompare(b.id))[0]
  }

  /**
   * A cardio done, typed in afterwards. One Garmin already brought stays one row, which takes
   * in what only the typed one knows; `keepBoth` then makes it two after all. `separate` is a
   * row of its own that no import merges: it has no `source`.
   */
  async function add(input: CardioInput, separate = false): Promise<Added> {
    const { kind, day, minutes, km = null, kcal = null } = input
    const now = store.now()
    const id = uuidv7()
    const row: Workout = {
      ...EMPTY_CARDIO,
      id,
      task_id: '',
      type: kindOf(kind),
      day,
      minutes,
      distance_m: km === null ? null : Math.round(km * 1000),
      kcal,
      garmin_activity_id: null,
      source: separate ? null : 'manual',
      ...span(input, now),
      updated_at: now,
    }
    const there = separate ? undefined : await broughtBy(row)
    if (there) {
      await store.update('workouts', there.id, {
        source: 'manual',
        distance_m: there.distance_m ?? row.distance_m,
        kcal: there.kcal ?? row.kcal,
      })
      const keepBoth = async () => {
        const { distance_m, kcal } = there
        await store.update('workouts', there.id, { source: 'garmin', distance_m, kcal })
        return (await add(input, true)).id
      }
      return { id: there.id, keepBoth }
    }
    await store.put('workouts', [row])
    const task_id = await fillGym({ store, tracking, actions }, row)
    if (task_id) await store.update('workouts', id, { task_id })
    return { id, keepBoth: null }
  }

  return { add }
}

export const cardio = makeCardio(
  defaultStore,
  defaultTracking,
  makeActions(defaultStore, { ...undoStack, push: () => 0 }),
)
