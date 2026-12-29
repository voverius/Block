import { addDays, dateHasClock, dayStart, itemSpan, type Span } from './calendar'
import { wall } from './zone'
import { formatDuration } from './format'
import { containerPath, liveContainerIds, archivedIds } from './tree'
import { futureOccurrences, normalizeRule, type RecurrenceRule } from './recurrence'
import { entryTrackedMs, overlapMs } from './report'
import { isClosed } from './status'
import { isSeriesMember } from './recurrenceInfer'
import { clockText, type Settings } from './settings'
import type { Container, Item, Recurrence, TimeEntry } from './types'

/** A not yet created occurrence of a recurring task (see `tracking.ghosts`). */
export interface GhostLike {
  key: string
  seriesId: string
  headId: string
  start_at: number | null
  due_at: number | null
  name: string
  start_has_time?: Item['start_has_time']
  due_has_time?: Item['due_has_time']
  clickup_id?: Item['clickup_id']
}

export interface HomeData {
  containers: Container[]
  items: Item[]
  entries: TimeEntry[]
  recurrences: Recurrence[]
}

export const ALL = 'all'
export const NO_SPACE_COLOR = '#7b7b7b'

/** Where each task lives: its top level space and colour, or nothing for dead locations. */
export interface Scope {
  spaces: Container[]
  /** The space id the filter keeps, or null for all spaces. */
  space: string | null
  spaceOf: (containerId: string) => Container | undefined
  keeps: (containerId: string) => boolean
  color: (containerId: string) => string
  /** "Folder / List" below the space, or the space name for a task directly in it. */
  where: (containerId: string) => string
}

export function makeScope(containers: Container[], filter: string): Scope {
  const live = liveContainerIds(containers)
  const hidden = archivedIds(containers)
  const byId = new Map(containers.map((c) => [c.id, c]))
  const spaces = containers
    .filter((c) => c.parent_id === null && live.has(c.id) && !c.archived)
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
  const space = spaces.some((s) => s.id === filter) ? filter : null
  const spaceOf = (id: string): Container | undefined => {
    if (!live.has(id) || hidden.has(id)) return undefined
    const root = containerPath(containers, id)[0]
    return root ? byId.get(root) : undefined
  }
  return {
    spaces,
    space,
    spaceOf,
    keeps: (id) => {
      const s = spaceOf(id)
      return !!s && (space === null || s.id === space)
    },
    color: (id) => spaceOf(id)?.color ?? NO_SPACE_COLOR,
    where: (id) => {
      const path = containerPath(containers, id).map((p) => byId.get(p)?.name ?? '')
      return (path.length > 1 ? path.slice(1) : path).join(' / ')
    },
  }
}

/** Open, live tasks inside the filtered space. */
export function openItems(items: Item[], scope: Scope): Item[] {
  return items.filter(
    (i) =>
      i.deleted_at === null && !i.archived && !isClosed(i.status) && scope.keeps(i.container_id),
  )
}

/** A task's dates with what says whether each has a clock time (see `dateHasClock`). */
type Dated = Pick<Item, 'start_at' | 'due_at' | 'start_has_time' | 'due_has_time' | 'clickup_id'>

/** The last Settings-zone day a task is due on (an all day span ends at the next midnight). */
export function dueDay(i: Dated): number | null {
  const span = itemSpan(i)
  if (!span) return null
  // A marker's end is its own moment; a span's end is exclusive (the next midnight).
  return dayStart(span.point ? span.start : span.end - 1)
}

export interface Due {
  overdue: Item[]
  today: Item[]
}

/**
 * The moment a task turns late: its due time when it has one, else the next Settings-zone midnight
 * after its last day. Null without a due date (a start date alone never makes a task late).
 */
export function deadlineOf(i: Dated): number | null {
  if (i.due_at === null) return null
  if (dateHasClock(i, 'due')) return i.due_at
  const span = itemSpan(i)
  return span ? span.end : null
}

/** Ids of the tasks that belong to a live series (see `isSeriesMember`); stopped ones do not. */
export function recurringIds(
  items: readonly Pick<Item, 'id' | 'start_at' | 'due_at'>[],
  recurrences: readonly Recurrence[],
): Set<string> {
  const live = recurrences.filter(
    (r) => r.deleted_at === null && !(r.rule as { dismissed?: boolean } | null)?.dismissed,
  )
  const out = new Set<string>()
  for (const i of items) if (live.some((r) => isSeriesMember(r, i))) out.add(i.id)
  return out
}

/**
 * Open tasks that are late (most recently missed first) and open tasks due today that are not
 * late yet (timed ones first, by time). A recurring task whose due day is before today is a
 * past occurrence, not an obligation: it is left out. Nothing is listed twice.
 */
export function overdueAndToday(
  items: Item[],
  scope: Scope,
  now: number,
  recurring: ReadonlySet<string> = new Set(),
): Due {
  const today = dayStart(now)
  const out: Due = { overdue: [], today: [] }
  for (const i of openItems(items, scope)) {
    const late = deadlineOf(i)
    const d = dueDay(i)
    if (late === null || d === null) continue
    if (late <= now) {
      if (d < today && recurring.has(i.id)) continue
      out.overdue.push(i)
    } else if (d === today) out.today.push(i)
  }
  const name = (a: Item, b: Item) => a.name.localeCompare(b.name)
  out.overdue.sort((a, b) => deadlineOf(b)! - deadlineOf(a)! || name(a, b))
  const rank = (i: Item) => (dateHasClock(i, 'due') ? i.due_at! : Infinity)
  out.today.sort((a, b) => (rank(a) === rank(b) ? name(a, b) : rank(a) < rank(b) ? -1 : 1))
  return out
}

/**
 * How late an open task is: `Overdue · 7:15` for a time earlier today, `2 days overdue` from
 * an earlier day; null when it is not late. `short` leaves the word out, for a list that is
 * already headed Overdue: `7:15`, `2 days`.
 */
export function lateText(
  i: Dated,
  now: number,
  fmt: Settings['timeFormat'],
  short = false,
): string | null {
  const late = deadlineOf(i)
  if (late === null || late > now) return null
  const days = daysOverdue(i, now)
  if (days > 0) return `${days} ${days === 1 ? 'day' : 'days'}${short ? '' : ' overdue'}`
  if (i.due_at === null || !dateHasClock(i, 'due')) return 'Overdue'
  return `${short ? '' : 'Overdue · '}${clockText(i.due_at, fmt)}`
}

/** Amber date: an open task whose due date or time has passed. Lists and Home share it. */
export function isPastDue(i: Pick<Item, 'due_at' | 'status'>, now: number): boolean {
  return i.due_at !== null && i.due_at < now && !isClosed(i.status)
}

/** Whole days between an item's due day and today; 0 when it is not late. */
export function daysOverdue(i: Dated, now: number): number {
  const d = dueDay(i)
  return d === null ? 0 : Math.max(0, Math.round((dayStart(now) - d) / 86_400_000))
}

/** Dates after moving an overdue task so that it ends today; length and time of day are kept. */
export function dateToToday(
  i: Dated,
  now: number,
): { start_at: number | null; due_at: number | null } | null {
  const d = dueDay(i)
  if (d === null) return null
  const days = Math.round((dayStart(now) - d) / 86_400_000)
  if (days <= 0) return null
  const shift = (ms: number | null) => (ms === null ? null : addDays(ms, days))
  return { start_at: shift(i.start_at), due_at: shift(i.due_at) }
}

export interface Block {
  /** The task id, or the ghost key of a not yet created occurrence. */
  key: string
  itemId: string | null
  ghost: GhostLike | null
  name: string
  containerId: string
  start: number
  end: number
  closed: boolean
  /** The task's status; null for a ghost occurrence. */
  status: Item['status'] | null
  /** The task's ClickUp status name, for the exact status colour. */
  sourceStatus?: string | null
  /** Tracked on the task itself during the day asked for (blocks only). */
  trackedMs: number
  /** A single timed date: a marker at `start` (= `end`), as the Calendar draws it. */
  point?: 'start' | 'due'
}

/** A timed span touches the day; a marker when its moment is inside it. */
const onDay = (s: Span, day: number, to: number) =>
  s.point ? s.start >= day && s.start < to : overlapMs(s.start, s.end, day, to) > 0

const timed = (
  i: Pick<Item, 'start_at' | 'due_at' | 'start_has_time' | 'due_has_time' | 'clickup_id'>,
) => {
  const s = itemSpan(i)
  return s && !s.allDay ? s : null
}

/** Timed blocks (tasks and ghost occurrences) that touch the day, in time order. */
export function blocksOn(
  data: Pick<HomeData, 'items' | 'entries'>,
  ghosts: GhostLike[],
  scope: Scope,
  day: number,
  now: number,
): Block[] {
  const to = addDays(day, 1)
  const range = { from: day, to }
  const heads = new Map(data.items.map((i) => [i.id, i]))
  const trackedOn = (id: string | null) =>
    id === null
      ? 0
      : data.entries.reduce((a, e) => (e.item_id === id ? a + entryTrackedMs(e, range, now) : a), 0)
  const out: Block[] = []
  for (const i of data.items) {
    if (i.deleted_at !== null || i.archived) continue
    if (!scope.keeps(i.container_id)) continue
    const s = timed(i)
    if (!s || !onDay(s, day, to)) continue
    out.push({
      key: i.id,
      itemId: i.id,
      ghost: null,
      name: i.name,
      containerId: i.container_id,
      start: s.start,
      end: s.end,
      closed: isClosed(i.status),
      status: i.status,
      sourceStatus: i.source_status,
      trackedMs: trackedOn(i.id),
      ...(s.point ? { point: s.point } : {}),
    })
  }
  for (const g of ghosts) {
    const head = heads.get(g.headId)
    const s = timed(g)
    if (!head || !s || !scope.keeps(head.container_id)) continue
    if (!onDay(s, day, to)) continue
    out.push({
      key: g.key,
      itemId: null,
      ghost: g,
      name: g.name,
      containerId: head.container_id,
      start: s.start,
      end: s.end,
      closed: false,
      status: null,
      trackedMs: 0,
      ...(s.point ? { point: s.point } : {}),
    })
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end || a.name.localeCompare(b.name))
}

/** The first open block that starts after `now`. */
export const nextBlock = (blocks: Block[], now: number): Block | undefined =>
  blocks.find((b) => !b.closed && b.start > now)

export type NowState = { kind: 'now' | 'next'; block: Block } | { kind: 'none'; block: null }

/** What the Now card shows: the open block running now, else the next one, else nothing. */
export function nowState(blocks: Block[], now: number): NowState {
  const run = blocks.find((b) => !b.closed && b.start <= now && now < b.end)
  if (run) return { kind: 'now', block: run }
  const next = nextBlock(blocks, now)
  return next ? { kind: 'next', block: next } : { kind: 'none', block: null }
}

export interface WeekRow {
  /** The space id; null for time without a task. */
  id: string | null
  name: string
  color: string
  ms: number
}

/** The week around `now` in the Settings zone, starting on `weekStart` (1 Monday, 0 Sunday). */
export function weekRange(now: number, weekStart: 0 | 1 = 1): { from: number; to: number } {
  const from = addDays(dayStart(now), -((wall(now).wd + 7 - weekStart) % 7))
  return { from, to: addDays(from, 7) }
}

/** Tracked time of the current week per space, and the total. */
export function weekBySpace(
  data: Pick<HomeData, 'items' | 'entries'>,
  scope: Scope,
  now: number,
  weekStart: 0 | 1 = 1,
): { rows: WeekRow[]; totalMs: number } {
  const range = weekRange(now, weekStart)
  const place = new Map(data.items.map((i) => [i.id, i.container_id]))
  const bySpace = new Map<string, number>()
  let none = 0
  for (const e of data.entries) {
    const ms = entryTrackedMs(e, range, now)
    if (ms === 0) continue
    const c = e.item_id === null ? undefined : place.get(e.item_id)
    const s = c === undefined ? undefined : scope.spaceOf(c)
    if (!s) none += ms
    else bySpace.set(s.id, (bySpace.get(s.id) ?? 0) + ms)
  }
  const rows: WeekRow[] = scope.spaces
    .filter((s) => scope.space === null || s.id === scope.space)
    .map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color ?? NO_SPACE_COLOR,
      ms: bySpace.get(s.id) ?? 0,
    }))
  if (scope.space === null && none > 0) {
    rows.push({ id: null, name: 'No task', color: NO_SPACE_COLOR, ms: none })
  }
  // Rows show whole minutes; the total is the sum of what the rows show.
  for (const r of rows) r.ms = Math.floor(r.ms / 60_000) * 60_000
  return { rows, totalMs: rows.reduce((a, r) => a + r.ms, 0) }
}

export interface Routine {
  seriesId: string
  /** The series' current task; tapping a routine opens it. */
  itemId: string
  name: string
  containerId: string
  done: number
  total: number
}

const readRule = (r: Recurrence): RecurrenceRule => normalizeRule(r.rule)

/**
 * Recurring series with their occurrences this week (from the week start setting). Done counts the
 * series' completed tasks of the week, nothing else: a day the series moved past is not done.
 */
export function routines(
  data: HomeData,
  scope: Scope,
  now: number,
  weekStart: 0 | 1 = 1,
): Routine[] {
  const week = weekRange(now, weekStart)
  const byId = new Map(data.items.map((i) => [i.id, i]))
  const out: Routine[] = []
  for (const r of data.recurrences) {
    const head = byId.get(r.item_id)
    if (r.deleted_at !== null || !head || head.deleted_at !== null) continue
    if (readRule(r).dismissed) continue
    if (!scope.keeps(head.container_id)) continue
    const rule = readRule(r)
    let done: number
    let total: number
    // Completed tasks of the series: its head, linked tasks and created occurrences, never a
    // task that only shares the name.
    const same = data.items.filter(
      (i) =>
        i.deleted_at === null && !i.archived && i.status === 'complete' && isSeriesMember(r, i),
    )
    if (rule.unit === 'days_after') {
      // After completion rules have no calendar: this week's completions and the open task.
      const d = dueDay(head)
      const inWeek = d !== null && d >= week.from && d < week.to
      const closed = same.filter(
        (i) => i.done_at !== null && i.done_at >= week.from && i.done_at < week.to,
      )
      done = closed.length
      total = (inWeek && !isClosed(head.status) ? 1 : 0) + done
    } else {
      // Only real completions count: a task finished late counts once, a day the series moved
      // past without anyone finishing it counts for nothing.
      const finished = same.filter((i) => {
        const t = i.done_at ?? i.start_at ?? i.due_at
        return t !== null && t >= week.from && t < week.to
      })
      const scheduled = futureOccurrences({
        rule,
        anchorAt: r.anchor_at,
        headAt: r.anchor_at - 1,
        generated: 0,
        from: week.from,
        to: week.to - 1,
      }).length
      total = Math.max(scheduled, finished.length)
      done = finished.length
    }
    if (total > 0) {
      out.push({
        seriesId: r.id,
        itemId: head.id,
        name: head.name,
        containerId: head.container_id,
        done,
        total,
      })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** The least a block is drawn tall (design-system 4.6). */
export const MIN_BLOCK_PX = 18

const MIN_MS = 60_000

/** The minutes of the day a timeline shows. */
export interface TimelineWindow {
  fromMin: number
  toMin: number
}

/** "in 40 min" below an hour, "in 1h 30m" above. */
export function untilText(ms: number): string {
  if (ms >= 3_600_000) return `in ${formatDuration(ms)}`
  return `in ${Math.max(1, Math.floor(ms / MIN_MS))} min`
}

/** The spaces with a block, a due task or an overdue task today (ids, in space order). */
export function activeSpaces(
  data: Pick<HomeData, 'items' | 'entries'>,
  ghosts: GhostLike[],
  scope: Scope,
  day: number,
  now: number,
): string[] {
  const ids = new Set<string>()
  const add = (containerId: string) => {
    const s = scope.spaceOf(containerId)
    if (s) ids.add(s.id)
  }
  for (const b of blocksOn(data, ghosts, scope, day, now)) add(b.containerId)
  const due = overdueAndToday(data.items, scope, now)
  for (const i of [...due.overdue, ...due.today]) add(i.container_id)
  return scope.spaces.map((s) => s.id).filter((id) => ids.has(id))
}

const FAMILIES: Record<string, string> = {
  '#e8a3ac': 'rose',
  '#e6b48a': 'orange',
  '#d9c874': 'yellow',
  '#86c4a2': 'green',
  '#98b6e8': 'blue',
  '#b6a6e8': 'violet',
  '#e0a6cb': 'pink',
}

/** The past-colour family of a block fill (the `--block-past-*` tokens); grey otherwise. */
export const pastFamily = (fill: string): string => FAMILIES[fill.toLowerCase()] ?? 'grey'
