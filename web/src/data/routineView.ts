/**
 * Routine view model for the UI (round 7). `buildRoutineViews` is pure; `useRoutines()` is the
 * live hook. UI usage:
 *
 *   const routines = useRoutines()            // active, in position order; undefined while loading
 *   const all = useRoutines({ archived: true }) // include archived
 *   routines[i].stats.week.days               // 7 dots Mon..Sun: { date, state }
 *   routines[i].stats.week.label              // "2 / 3 this week" | "Paused"
 *   routines[i].stats.consistency             // % + label ("After your first full week")
 *   routines[i].stats.runLabel                // "3 weeks on target" | "Previous run: 3 weeks" | null
 *   routines[i].today                         // state of today and which one-tap actions apply
 *
 * Actions live in `routineActions` (data/routineActions.ts): doneToday, skipToday, cancelToday,
 * recordCheckIn, removeCheckIn, setTarget, pause/resume, archive, createRoutine.
 */
import { useLiveCached } from '../lib/sharedLive'
import { store as defaultStore, type Store } from './store'
import { containerPath } from '../lib/tree'
import { primaryDate } from '../lib/recurrence'
import { isClosed } from '../lib/status'
import { zoneDayKey } from '../lib/zone'
import {
  dayState,
  routineView,
  targetFor,
  weekStart,
  type CheckInState,
  type DayState,
  type RoutineStats,
  type TargetVersion,
  type WeekSummary,
  type Ymd,
  addDays,
  weekSummary,
} from '../lib/routines'
import type {
  Container,
  Item,
  Recurrence,
  Routine,
  RoutineCheckIn,
  RoutineTarget,
} from '../lib/types'

export interface RoutineViewModel {
  id: string
  /** Name of the series' current task (it may be a newer task in create mode). */
  name: string
  /** The series' current task, or null when it was deleted. */
  itemId: string | null
  containerId: string | null
  /** Space > folder > list names of the task. */
  listPath: string[]
  position: number
  startedOn: Ymd
  archived: boolean
  paused: boolean
  /** The recurrence was removed or the task deleted: no more occurrences. */
  seriesEnded: boolean
  /** Goal in force this week, and a change waiting for next Monday (null when none). */
  target: TargetVersion | null
  pendingTarget: TargetVersion | null
  stats: RoutineStats
  /** The last five weeks, this week first: the detail's date controls. */
  history: WeekSummary[]
  today: {
    state: DayState
    /** An open task dated today or earlier exists: Done/Skip/Cancel act on it. */
    hasRealOccurrence: boolean
    canDone: boolean
    canSkip: boolean
  }
  checkins: { date: Ymd; state: CheckInState; source: RoutineCheckIn['source'] }[]
}

interface Source {
  routines: Routine[]
  targets: RoutineTarget[]
  checkins: RoutineCheckIn[]
  recurrences: Recurrence[]
  items: Item[]
  containers: Container[]
}

const isLive = <T extends { deleted_at: number | null }>(r: T) => r.deleted_at === null
const lite = (t: RoutineTarget): TargetVersion => ({
  effective_from: t.effective_from,
  mode: t.mode,
  per_week: t.per_week,
  weekdays: t.weekdays,
})

export function buildRoutineViews(
  src: Source,
  today: Ymd,
  opts: { archived?: boolean } = {},
): RoutineViewModel[] {
  const items = new Map(src.items.map((i) => [i.id, i]))
  const out: RoutineViewModel[] = []
  for (const r of src.routines.filter(isLive)) {
    if (r.archived && !opts.archived) continue
    const rec = src.recurrences.find((x) => x.id === r.id)
    const item = rec ? items.get(rec.item_id) : undefined
    const task = item && isLive(item) ? item : undefined
    const targets = src.targets
      .filter((t) => t.routine_id === r.id && isLive(t))
      .map(lite)
      .sort((a, b) => a.effective_from.localeCompare(b.effective_from))
    const checkins = src.checkins
      .filter((c) => c.routine_id === r.id && isLive(c))
      .sort((a, b) => b.date.localeCompare(a.date))
    const data = {
      started_on: r.started_on,
      pauses: r.pauses,
      targets,
      checkins: checkins.map((c) => ({ date: c.date, state: c.state })),
    }
    const monday = weekStart(today)
    const at = task ? primaryDate(task) : null
    const real = !!task && at !== null && !isClosed(task.status) && zoneDayKey(at) <= today
    const state = dayState(data, today, today)
    const ended = !rec || !isLive(rec) || !task
    out.push({
      id: r.id,
      name: task?.name ?? item?.name ?? 'Deleted task',
      itemId: task?.id ?? null,
      containerId: task?.container_id ?? null,
      listPath: task
        ? containerPath(src.containers, task.container_id).map(
            (id) => src.containers.find((c) => c.id === id)?.name ?? '',
          )
        : [],
      position: r.position,
      startedOn: r.started_on,
      archived: r.archived === 1,
      paused: r.pauses.some((p) => p.to === null),
      seriesEnded: ended,
      target: targetFor(targets, monday),
      pendingTarget: targets.find((t) => t.effective_from > monday) ?? null,
      stats: routineView(data, today),
      history: Array.from({ length: 5 }, (_, i) =>
        weekSummary(data, addDays(monday, -7 * i), today),
      ),
      today: {
        state,
        hasRealOccurrence: real,
        canDone: !r.archived && state !== 'done' && state !== 'off',
        canSkip: !r.archived && state !== 'done' && state !== 'off' && state !== 'skipped',
      },
      checkins: checkins.map((c) => ({ date: c.date, state: c.state, source: c.source })),
    })
  }
  return out.sort((a, b) => a.position - b.position)
}

export function useRoutines(
  opts: { archived?: boolean; store?: Store; tick?: number } = {},
): RoutineViewModel[] | undefined {
  const { db } = opts.store ?? defaultStore
  const now = (opts.store ?? defaultStore).now
  return useLiveCached<RoutineViewModel[] | undefined>(
    `routines:${opts.archived ?? ''}:${opts.tick ?? ''}`,
    async () => {
      const [routines, targets, checkins, recurrences, items, containers] = await Promise.all([
        db.routines.toArray(),
        db.routine_targets.toArray(),
        db.routine_checkins.toArray(),
        db.recurrences.toArray(),
        db.items.toArray(),
        db.containers.toArray(),
      ])
      return buildRoutineViews(
        { routines, targets, checkins, recurrences, items, containers },
        zoneDayKey(now()),
        opts,
      )
    },
    [opts.archived, opts.tick],
    undefined,
  )
}
