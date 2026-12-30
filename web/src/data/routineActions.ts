/**
 * Routine actions (round 7). A routine sits on a recurrence series and stores only its goal and
 * its check-in history; the task, the recurrence and the timer stay the source of work. Every
 * task operation here reuses the existing recurrence workflow (status change, Skip to next date).
 *
 * `register()` hooks completion of ANY task of a routine's series (calendar, list, panel): the
 * outcome lands as one check-in on the day, so completing from another surface and tapping
 * Done today give the same single credit. Import this module once at app start so the hook runs.
 */
import { store as defaultStore, type Store } from './store'
import { tracking as defaultTracking, type makeTracking } from './tracking'
import { makeActions, type Actions } from './actions'
import { undoStack, type createUndo } from '../lib/undo'
import { isClosed } from '../lib/status'
import { primaryDate, normalizeRule } from '../lib/recurrence'
import { zoneDayKey } from '../lib/zone'
import {
  addDays,
  nextMonday,
  scheduledMask,
  weekStart,
  type CheckInState,
  type Ymd,
} from '../lib/routines'
import type { Item, Routine, RoutineCheckIn, RoutineTarget } from '../lib/types'
import type { RecurrenceRule } from '../lib/recurrence'

type Tracking = ReturnType<typeof makeTracking>
type Undo = ReturnType<typeof createUndo>

/** A routine's goal: N days a week, or the days of the repeat (or chosen days, Monday-first mask). */
export type TargetInput =
  { mode: 'weekly'; perWeek: number } | { mode: 'scheduled'; weekdays?: number }

/** What a one-tap action did. `already`: nothing to do (no duplicate credit); `none`: no routine. */
export type Outcome = 'completed' | 'recorded' | 'skipped' | 'cancelled' | 'already' | 'none'

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** Statuses that sit in the "complete" bucket but are not a successful day. */
const NOT_SUCCESS = /^(migrated|rejected|canceled|cancelled)$/i

export function makeRoutineActions(
  store: Store,
  tracking: Tracking,
  actions: Actions,
  undo: Undo = undoStack,
) {
  const { db } = store
  const today = (): Ymd => zoneDayKey(store.now())
  const live = <T extends { deleted_at: number | null }>(row: T | undefined): T | undefined =>
    row && row.deleted_at === null ? row : undefined

  function targetRow(
    routineId: string,
    from: Ymd,
    input: TargetInput,
    rule: RecurrenceRule | null,
    old?: RoutineTarget,
  ): RoutineTarget {
    let per_week: number | null = null
    let weekdays = 0
    if (input.mode === 'weekly') {
      if (!Number.isInteger(input.perWeek) || input.perWeek < 1 || input.perWeek > 7)
        throw new Error('Choose 1 to 7 days a week')
      per_week = input.perWeek
    } else {
      weekdays = input.weekdays ?? (rule ? (scheduledMask(rule) ?? 0) : 0)
      if (weekdays < 1 || weekdays > 127)
        throw new Error('This repeat has no fixed days: choose N days per week instead')
    }
    const t = store.now()
    return {
      routine_id: routineId,
      effective_from: from,
      mode: input.mode,
      per_week,
      weekdays,
      created_at: old?.created_at ?? t,
      updated_at: t,
      deleted_at: null,
    }
  }

  const ruleOf = async (seriesId: string): Promise<RecurrenceRule | null> => {
    const rec = await db.recurrences.get(seriesId)
    return rec ? normalizeRule(rec.rule) : null
  }

  /** Tracks the recurring task `itemId` as a routine; the routine of a series exists once. */
  async function createRoutine(itemId: string, target: TargetInput): Promise<Routine | null> {
    const rec = await tracking.recurrenceOf(itemId)
    if (!rec) return null
    const known = await db.routines.get(rec.id)
    if (known && known.deleted_at === null) return known
    const day = today()
    const t = store.now()
    const position = (await db.routines.toArray()).reduce((m, r) => Math.max(m, r.position), 0) + 1
    const routine: Routine = {
      id: rec.id,
      position: known?.position ?? position,
      started_on: day,
      pauses: [],
      archived: 0,
      created_at: known?.created_at ?? t,
      updated_at: t,
      deleted_at: null,
    }
    const version = targetRow(rec.id, weekStart(day), target, normalizeRule(rec.rule))
    await store.putAll({ routines: [routine], routine_targets: [version] })
    return routine
  }

  /** Makes a new recurring task and tracks it. `start_at`/`due_at` give the first calendar block (optional). */
  async function createRecurringRoutine(p: {
    containerId: string
    name: string
    rule: RecurrenceRule
    target: TargetInput
    start_at?: number | null
    due_at?: number | null
  }): Promise<Routine | null> {
    const item = await store.createItem({
      container_id: p.containerId,
      name: p.name,
      start_at: p.start_at ?? null,
      due_at: p.due_at ?? null,
    })
    await tracking.setRecurrence(item.id, p.rule)
    return createRoutine(item.id, p.target)
  }

  /** Sets a new goal from next Monday; returns that Monday. Earlier weeks keep their goal. */
  async function setTarget(routineId: string, input: TargetInput): Promise<Ymd | null> {
    const routine = live(await db.routines.get(routineId))
    if (!routine) return null
    const from = nextMonday(today())
    const old = await db.routine_targets.get([routineId, from])
    await store.put('routine_targets', [
      targetRow(routineId, from, input, await ruleOf(routineId), old),
    ])
    return from
  }

  async function patch(routineId: string, change: (r: Routine) => Partial<Routine> | null) {
    const routine = live(await db.routines.get(routineId))
    if (!routine) return
    const next = change(routine)
    if (next) await store.put('routines', [{ ...routine, ...next, updated_at: store.now() }])
  }

  const pause = (routineId: string) =>
    patch(routineId, (r) =>
      r.pauses.some((p) => p.to === null)
        ? null
        : { pauses: [...r.pauses, { from: today(), to: null }] },
    )

  /** Expected again from today: the open pause ends yesterday (or never existed). */
  const resume = (routineId: string) =>
    patch(routineId, (r) => {
      if (!r.pauses.some((p) => p.to === null)) return null
      const end = addDays(today(), -1)
      return {
        pauses: r.pauses.flatMap((p) =>
          p.to !== null ? [p] : p.from > end ? [] : [{ from: p.from, to: end }],
        ),
      }
    })

  const archive = (routineId: string, on = true) =>
    patch(routineId, (r) => ((r.archived === 1) === on ? null : { archived: on ? 1 : 0 }))

  // ---- check-ins ---------------------------------------------------------------------------

  interface Written {
    before: RoutineCheckIn | undefined
    row: RoutineCheckIn | null
  }

  /**
   * Stores one day's outcome. The row is unique per routine and date, so a repeat is a no-op.
   * A task-driven outcome never replaces a done day; an explicit correction (`override`) may.
   */
  async function write(
    routineId: string,
    date: Ymd,
    state: CheckInState,
    source: RoutineCheckIn['source'],
    itemId: string | null,
    override = false,
  ): Promise<Written> {
    const before = await db.routine_checkins.get([routineId, date])
    const cur = live(before)
    if (cur && cur.state === state) return { before, row: null }
    if (cur && cur.state === 'done' && !override) return { before, row: null }
    const t = store.now()
    const row: RoutineCheckIn = {
      routine_id: routineId,
      date,
      state,
      item_id: itemId,
      source,
      created_at: before?.created_at ?? t,
      updated_at: t,
      deleted_at: null,
    }
    await store.put('routine_checkins', [row])
    return { before, row }
  }

  /** Puts a day back as it was, unless something changed it since (then it is left alone). */
  async function revert(routineId: string, date: Ymd, w: Written) {
    if (!w.row) return
    const cur = await db.routine_checkins.get([routineId, date])
    if (!cur || cur.updated_at !== w.row.updated_at) return
    const t = store.now()
    await store.put('routine_checkins', [
      w.before ? { ...w.before, updated_at: t } : { ...cur, deleted_at: t, updated_at: t },
    ])
  }

  /** A history check-in: changes the routine only, never a task. Null for the future. */
  async function recordCheckIn(
    routineId: string,
    date: Ymd,
    state: CheckInState = 'done',
  ): Promise<RoutineCheckIn | null> {
    const routine = live(await db.routines.get(routineId))
    if (!routine || !DATE.test(date) || date > today()) return null
    const w = await write(routineId, date, state, 'manual', null, true)
    if (date < routine.started_on)
      await store.put('routines', [{ ...routine, started_on: date, updated_at: store.now() }])
    return w.row ?? live(w.before) ?? null
  }

  async function removeCheckIn(routineId: string, date: Ymd) {
    const cur = live(await db.routine_checkins.get([routineId, date]))
    if (cur) {
      const t = store.now()
      await store.put('routine_checkins', [{ ...cur, deleted_at: t, updated_at: t }])
    }
  }

  // ---- task-linked actions ------------------------------------------------------------------

  /** The routine's open task whose date is today or earlier: today's real occurrence. */
  async function realOccurrence(routineId: string): Promise<Item | null> {
    const rec = live(await db.recurrences.get(routineId))
    const item = rec ? live(await db.items.get(rec.item_id)) : undefined
    const at = item ? primaryDate(item) : null
    if (!item || at === null || isClosed(item.status) || item.archived) return null
    return zoneDayKey(at) <= today() ? item : null
  }

  // One action per routine at a time: a double tap waits, then finds nothing left to do.
  const busy = new Map<string, Promise<unknown>>()
  async function exclusive(routineId: string, run: () => Promise<Outcome>): Promise<Outcome> {
    const prior = busy.get(routineId)
    if (prior) {
      await prior.catch(() => undefined)
      return 'already'
    }
    const p = run()
    busy.set(routineId, p)
    try {
      return await p
    } finally {
      busy.delete(routineId)
    }
  }

  const active = async (routineId: string) => {
    const r = live(await db.routines.get(routineId))
    return r && !r.archived ? r : undefined
  }

  /**
   * Done today: completes today's real task through the recurrence workflow and records the
   * check-in first, so the dates advancing cannot lose it. Without a real occurrence today it
   * records history only. One undo step reverses both.
   */
  const doneToday = (routineId: string) =>
    exclusive(routineId, async () => {
      if (!(await active(routineId))) return 'none'
      const day = today()
      const item = await realOccurrence(routineId)
      if (!item) {
        const w = await write(routineId, day, 'done', 'manual', null)
        if (!w.row) return 'already'
        undo.push('Done today', () => revert(routineId, day, w))
        return 'recorded'
      }
      const cascade = await actions.planSubtasks([item.id])
      const restore = await actions.statusSnapshot(item.id)
      const w = await write(routineId, day, 'done', 'task', item.id)
      let to: Awaited<ReturnType<typeof actions.statusTarget>>
      try {
        to = await actions.statusTarget(item.id, 'complete')
        if (to) {
          await store.update('items', item.id, { source_status: to.source_status })
          await store.setStatus(item.id, to.status)
        }
      } catch (e) {
        await revert(routineId, day, w)
        throw e
      }
      const subtasks = to ? await cascade(item.id, to) : []
      undo.push('Done today', async () => {
        for (const r of [...subtasks].reverse()) await r()
        await restore()
        await revert(routineId, day, w)
      })
      return 'completed'
    })

  /** Skip today with the existing Skip to next date operation; records a skipped day. */
  const skipToday = (routineId: string) =>
    exclusive(routineId, async () => {
      if (!(await active(routineId))) return 'none'
      const day = today()
      const cur = live(await db.routine_checkins.get([routineId, day]))
      if (cur?.state === 'done') return 'already'
      const item = await realOccurrence(routineId)
      if (!item) {
        const w = await write(routineId, day, 'skipped', 'manual', null)
        if (!w.row) return 'already'
        undo.push('Skipped today', () => revert(routineId, day, w))
        return 'skipped'
      }
      const back = await tracking.skipToNext(item.id)
      if (!back) return 'none'
      const w = await write(routineId, day, 'skipped', 'task', item.id)
      undo.push('Skipped today', async () => {
        await back()
        await revert(routineId, day, w)
      })
      return 'skipped'
    })

  /** Cancels today's task and keeps the cancellation as the day's outcome (no credit). */
  const cancelToday = (routineId: string) =>
    exclusive(routineId, async () => {
      if (!(await active(routineId))) return 'none'
      const day = today()
      const cur = live(await db.routine_checkins.get([routineId, day]))
      if (cur?.state === 'done') return 'already'
      const item = await realOccurrence(routineId)
      if (!item) {
        const w = await write(routineId, day, 'cancelled', 'manual', null)
        if (!w.row) return 'already'
        undo.push('Cancelled today', () => revert(routineId, day, w))
        return 'cancelled'
      }
      const restore = await actions.statusSnapshot(item.id)
      const w = await write(routineId, day, 'cancelled', 'task', item.id)
      try {
        const to = await actions.statusTarget(item.id, 'cancelled')
        if (to) {
          await store.update('items', item.id, { source_status: to.source_status })
          await store.setStatus(item.id, to.status)
        }
      } catch (e) {
        await revert(routineId, day, w)
        throw e
      }
      undo.push('Cancelled today', async () => {
        await restore()
        await revert(routineId, day, w)
      })
      return 'cancelled'
    })

  /**
   * Completion hook: a task of a routine's series finished from any surface. Runs before the
   * recurrence moves the series on, so the task still identifies it. Migrated/Rejected are not
   * successful days; the same day is never credited twice.
   */
  async function onComplete(item: Item) {
    try {
      const rec = (await db.recurrences.where('item_id').equals(item.id).toArray()).find(
        (r) => r.deleted_at === null,
      )
      if (!rec || !(await active(rec.id))) return
      const state: CheckInState | null =
        item.status === 'cancelled'
          ? 'cancelled'
          : item.status === 'complete' && !NOT_SUCCESS.test((item.source_status ?? '').trim())
            ? 'done'
            : null
      if (state)
        await write(rec.id, zoneDayKey(item.closed_at ?? store.now()), state, 'task', item.id)
    } catch {
      // A failed check-in must never block finishing the task.
    }
  }

  let registered = false
  function register() {
    if (registered) return
    registered = true
    // First: tracking's hook then moves the series on after the check-in is safely written.
    store.hooks.complete.unshift(onComplete)
  }

  return {
    register,
    createRoutine,
    createRecurringRoutine,
    setTarget,
    pause,
    resume,
    archive,
    recordCheckIn,
    removeCheckIn,
    doneToday,
    skipToday,
    cancelToday,
  }
}

export type RoutineActions = ReturnType<typeof makeRoutineActions>

export const routineActions = makeRoutineActions(
  defaultStore,
  defaultTracking,
  makeActions(defaultStore),
)
routineActions.register()
