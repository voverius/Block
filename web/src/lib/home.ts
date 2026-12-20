import { addDays, dayStart, itemSpan } from './calendar'
import { wall } from './zone'
import { formatDuration } from './format'
import { containerPath, liveContainerIds, archivedIds } from './tree'
import { DEFAULT_RULE, futureOccurrences, occurrenceId, type RecurrenceRule } from './recurrence'
import { entryTrackedMs, overlapMs } from './report'
import { isClosed } from './status'
import { isSeriesMember } from './recurrenceInfer'
import type { Container, Item, Recurrence, TimeEntry } from './types'

/** A not yet created occurrence of a recurring task (see `tracking.ghosts`). */
export interface GhostLike {
  key: string
  seriesId: string
  headId: string
  start_at: number | null
  due_at: number | null
  name: string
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

/** The last local day a task is due on (an all day span ends at the next midnight). */
export function dueDay(i: Pick<Item, 'start_at' | 'due_at'>): number | null {
  const span = itemSpan(i)
  return span ? dayStart(span.end - 1) : null
}

export interface Due {
  overdue: Item[]
  today: Item[]
}

/** Open tasks due before today (oldest first) and due today. */
export function overdueAndToday(items: Item[], scope: Scope, now: number): Due {
  const today = dayStart(now)
  const out: Due = { overdue: [], today: [] }
  for (const i of openItems(items, scope)) {
    if (i.due_at === null) continue
    const d = dueDay(i)
    if (d === null) continue
    if (d < today) out.overdue.push(i)
    else if (d === today) out.today.push(i)
  }
  const byDue = (a: Item, b: Item) => a.due_at! - b.due_at! || a.name.localeCompare(b.name)
  out.overdue.sort(byDue)
  out.today.sort(byDue)
  return out
}

/** Whole days between an item's due day and today; 0 when it is not late. */
export function daysOverdue(i: Pick<Item, 'start_at' | 'due_at'>, now: number): number {
  const d = dueDay(i)
  return d === null ? 0 : Math.max(0, Math.round((dayStart(now) - d) / 86_400_000))
}

/** Dates after moving an overdue task so that it ends today; length and time of day are kept. */
export function dateToToday(
  i: Pick<Item, 'start_at' | 'due_at'>,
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
  /** Tracked on the task itself during the day asked for (blocks only). */
  trackedMs: number
}

const timed = (i: Pick<Item, 'start_at' | 'due_at'>) => {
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
    if (i.deleted_at !== null || i.archived || i.status === 'cancelled') continue
    if (!scope.keeps(i.container_id)) continue
    const s = timed(i)
    if (!s || overlapMs(s.start, s.end, day, to) === 0) continue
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
      trackedMs: trackedOn(i.id),
    })
  }
  for (const g of ghosts) {
    const head = heads.get(g.headId)
    const s = timed(g)
    if (!head || !s || !scope.keeps(head.container_id)) continue
    if (overlapMs(s.start, s.end, day, to) === 0) continue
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
    })
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end || a.name.localeCompare(b.name))
}

/** The first open block that starts after `now`. */
export const nextBlock = (blocks: Block[], now: number): Block | undefined =>
  blocks.find((b) => !b.closed && b.start > now)

export interface DaySummary {
  plannedMs: number
  trackedMs: number
}

/** Planned (task blocks clipped to the day, no ghosts) and tracked (all entries in scope). */
export function daySummary(
  data: Pick<HomeData, 'items' | 'entries'>,
  blocks: Block[],
  scope: Scope,
  day: number,
  now: number,
): DaySummary {
  const range = { from: day, to: addDays(day, 1) }
  const plannedMs = blocks.reduce(
    (a, b) => (b.ghost ? a : a + overlapMs(b.start, b.end, range.from, range.to)),
    0,
  )
  const place = new Map(data.items.map((i) => [i.id, i.container_id]))
  let trackedMs = 0
  for (const e of data.entries) {
    const c = e.item_id === null ? undefined : place.get(e.item_id)
    // Entries without a task only count when no space is picked.
    if (e.item_id === null ? scope.space !== null : c === undefined || !scope.keeps(c)) continue
    trackedMs += entryTrackedMs(e, range, now)
  }
  return { plannedMs, trackedMs }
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

const readRule = (r: Recurrence): RecurrenceRule => ({ ...DEFAULT_RULE, ...(r.rule as object) })

/**
 * Recurring series with their occurrences this week (from the week start setting). An occurrence counts as
 * done when its task is complete, or when the series moved on past it (a reopened task keeps no
 * history, so a skipped occurrence reads as done too).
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
    const headAt = head.start_at ?? head.due_at
    let done = 0
    let total = 0
    // Completed tasks of the series: its head, linked tasks and created occurrences, never a
    // task that only shares the name.
    const same = data.items.filter(
      (i) =>
        i.deleted_at === null && !i.archived && i.status === 'complete' && isSeriesMember(r, i),
    )
    if (rule.trigger === 'complete') {
      // After completion rules have no calendar: this week's completions and the open task.
      const d = dueDay(head)
      const inWeek = d !== null && d >= week.from && d < week.to
      const closed = same.filter(
        (i) => i.done_at !== null && i.done_at >= week.from && i.done_at < week.to,
      )
      done = closed.length
      total = (inWeek && !isClosed(head.status) ? 1 : 0) + done
    } else {
      const doneDays = new Set(
        same.map((i) => i.start_at ?? i.due_at).map((t) => (t === null ? -1 : dayStart(t))),
      )
      const times = futureOccurrences({
        rule,
        anchorAt: r.anchor_at,
        headAt: r.anchor_at - 1,
        generated: 0,
        from: week.from,
        to: week.to - 1,
      })
      for (const t of times) {
        total += 1
        const own = byId.get(occurrenceId(r.id, t))
        if (own?.status === 'complete' || doneDays.has(dayStart(t))) done += 1
        else if (own) continue
        else if (headAt !== null && dayStart(t) < dayStart(headAt)) done += 1
      }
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

/**
 * Minutes on the wall clock of `day` in the Settings zone (0 to 1440), not minutes elapsed since
 * midnight: on a daylight saving day those differ by an hour, and labels, blocks and the now line
 * all read the wall clock. Before the day gives 0, after it 1440.
 */
function minutesIn(ms: number, day: number): number {
  if (ms <= day) return 0
  if (ms >= addDays(day, 1)) return 1440
  const w = wall(ms)
  return w.h * 60 + w.min + w.s / 60 + w.ms / MIN_MS
}

/** Offset in pixels of a moment on the whole-day grid; null when it is not on the day. */
export function timeTop(ms: number, day: number, pxPerHour: number): number | null {
  if (ms < day || ms >= addDays(day, 1)) return null
  return (minutesIn(ms, day) / 60) * pxPerHour
}

export interface Placed<T> {
  block: T
  top: number
  height: number
  /** Column inside a group of overlapping blocks, and how many columns the group has. */
  col: number
  cols: number
}

/**
 * Blocks positioned by their times on the whole-day grid; overlapping blocks share the width. A
 * block shorter than the minimum height counts as lasting that long, so it never hides under
 * the next one.
 */
export function placeBlocks<T extends Pick<Block, 'start' | 'end'>>(
  blocks: T[],
  day: number,
  pxPerHour: number,
): Placed<T>[] {
  const minMs = (MIN_BLOCK_PX / pxPerHour) * 3_600_000
  const sorted = [...blocks].sort((a, b) => a.start - b.start || a.end - b.end)
  const out: Placed<T>[] = []
  let group: Placed<T>[] = []
  let groupEnd = -Infinity
  const ends: number[] = []
  const flush = () => {
    for (const p of group) p.cols = ends.length
    out.push(...group)
    group = []
    ends.length = 0
  }
  for (const b of sorted) {
    const top = (minutesIn(b.start, day) / 60) * pxPerHour
    const bottom = (minutesIn(b.end, day) / 60) * pxPerHour
    const end = Math.max(b.end, b.start + minMs)
    if (b.start >= groupEnd) flush()
    let col = ends.findIndex((e) => e <= b.start)
    if (col < 0) col = ends.length
    ends[col] = end
    groupEnd = Math.max(groupEnd, end)
    group.push({ block: b, top, height: Math.max(MIN_BLOCK_PX, bottom - top), col, cols: 1 })
  }
  flush()
  return out
}

/** The share (0 to 1) of a block's planned time that was tracked on it. */
export function trackedShare(b: Pick<Block, 'start' | 'end' | 'trackedMs'>): number {
  const planned = b.end - b.start
  return planned > 0 ? Math.min(1, b.trackedMs / planned) : 0
}

type Work = { days: number[]; start: number; end: number }

/** The parts of the day outside working time: all of it on a day off. */
export function shadedRanges(work: Work, day: number): TimelineWindow[] {
  if (!work.days.includes(wall(day).wd)) return [{ fromMin: 0, toMin: 1440 }]
  const out: TimelineWindow[] = []
  if (work.start > 0) out.push({ fromMin: 0, toMin: work.start })
  if (work.end < 1440) out.push({ fromMin: work.end, toMin: 1440 })
  return out
}

/**
 * The gutter labels: every hour, plus the working start and end (strong) on a working day. An
 * hour within half an hour of an off-the-hour boundary is dropped so labels never touch.
 */
export function gutterLabels(work: Work, day: number): { min: number; strong: boolean }[] {
  const bounds = work.days.includes(wall(day).wd) ? [work.start, work.end] : []
  const out: { min: number; strong: boolean }[] = []
  for (let h = 0; h < 24; h++) {
    const min = h * 60
    const near = bounds.some((b) => b !== min && Math.abs(b - min) <= 30)
    if (!near) out.push({ min, strong: bounds.includes(min) })
  }
  for (const b of bounds) if (b % 60 !== 0 && b < 1440) out.push({ min: b, strong: true })
  return out.sort((a, b) => a.min - b.min)
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The page title: "Today · Sat 19 Dec" (day of the Settings zone). */
export function todayTitle(now: number): string {
  const w = wall(now)
  return `Today · ${WEEKDAYS[w.wd]} ${w.d} ${MONTHS[w.m]}`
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

/** A stretch of tracked time on the Today timeline, clipped to the day. */
export interface TrackedSpan {
  key: string
  itemId: string | null
  containerId: string | null
  /** The task's name, or `No task`. */
  name: string
  start: number
  end: number
}

/**
 * Today's tracked time as it happened (screens §3: tracked against the plan), the running timer
 * up to now; entries of tasks outside the space filter are left out.
 */
export function trackedSpans(
  entries: readonly TimeEntry[],
  items: readonly Pick<Item, 'id' | 'container_id' | 'name'>[],
  scope: Pick<Scope, 'keeps'>,
  day: number,
  now: number,
): TrackedSpan[] {
  const next = addDays(day, 1)
  const byId = new Map(items.map((i) => [i.id, i]))
  const out: TrackedSpan[] = []
  for (const e of entries) {
    if (e.deleted_at !== null) continue
    const start = Math.max(e.start_at, day)
    const end = Math.min(e.end_at ?? now, next)
    if (end <= start) continue
    const item = e.item_id ? byId.get(e.item_id) : undefined
    const containerId = item?.container_id ?? null
    if (containerId !== null && !scope.keeps(containerId)) continue
    const name = item?.name ?? 'No task'
    out.push({ key: e.id, itemId: e.item_id, containerId, name, start, end })
  }
  return out.sort((a, b) => a.start - b.start)
}
