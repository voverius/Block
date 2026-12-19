import { addDays, dayStart, itemSpan } from './calendar'
import { containerPath, liveContainerIds, archivedIds } from './tree'
import { DEFAULT_RULE, futureOccurrences, occurrenceId, type RecurrenceRule } from './recurrence'
import { entryTrackedMs, overlapMs } from './report'
import { isClosed } from './status'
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

/** Planned (blocks clipped to the day) and tracked (all entries in the scope) for one day. */
export function daySummary(
  data: Pick<HomeData, 'items' | 'entries'>,
  blocks: Block[],
  scope: Scope,
  day: number,
  now: number,
): DaySummary {
  const range = { from: day, to: addDays(day, 1) }
  const plannedMs = blocks.reduce((a, b) => a + overlapMs(b.start, b.end, range.from, range.to), 0)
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

/** The local week around `now`, starting on `weekStart` (1 Monday, 0 Sunday). */
export function weekRange(now: number, weekStart: 0 | 1 = 1): { from: number; to: number } {
  const d = new Date(now)
  const back = (d.getDay() + 7 - weekStart) % 7
  const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()]
  return {
    from: new Date(y, m, day - back).getTime(),
    to: new Date(y, m, day - back + 7).getTime(),
  }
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
    if (!scope.keeps(head.container_id)) continue
    const rule = readRule(r)
    const headAt = head.start_at ?? head.due_at
    let done = 0
    let total = 0
    // Completed tasks of the series: the head and its created occurrences share name and list.
    const same = data.items.filter(
      (i) =>
        i.deleted_at === null &&
        !i.archived &&
        i.status === 'complete' &&
        i.container_id === head.container_id &&
        i.name.trim().toLowerCase() === head.name.trim().toLowerCase(),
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

/** Today's timeline: pixels per hour, and the least a block is drawn tall. */
export const HOUR_PX = 56
export const MIN_BLOCK_PX = 20

const MIN_MS = 60_000

/** The minutes of the day a timeline shows. */
export interface TimelineWindow {
  fromMin: number
  toMin: number
}

/**
 * Minutes on the local wall clock of `day` (0 to 1440), not minutes elapsed since midnight:
 * on a daylight saving day those differ by an hour, and labels, blocks and the now line all
 * read the wall clock. Before the day gives 0, after it 1440.
 */
function minutesIn(ms: number, day: number): number {
  if (ms <= day) return 0
  if (ms >= addDays(day, 1)) return 1440
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 + d.getMilliseconds() / MIN_MS
}

/**
 * The window of the day: the working hours (whole hours), widened to hold every block, or the
 * full 24 hours.
 */
export function timelineWindow(
  work: { start: number; end: number },
  blocks: Pick<Block, 'start' | 'end'>[],
  day: number,
  full = false,
): TimelineWindow {
  if (full) return { fromMin: 0, toMin: 1440 }
  let from = Math.floor(work.start / 60) * 60
  let to = Math.ceil(work.end / 60) * 60
  for (const b of blocks) {
    from = Math.min(from, Math.floor(minutesIn(b.start, day) / 60) * 60)
    to = Math.max(to, Math.ceil(minutesIn(b.end, day) / 60) * 60)
  }
  return { fromMin: Math.max(0, from), toMin: Math.min(1440, Math.max(to, from + 60)) }
}

export const windowHeight = (w: TimelineWindow, pxPerHour = HOUR_PX) =>
  ((w.toMin - w.fromMin) / 60) * pxPerHour

/** Offset in pixels of a moment inside the window; null when it is not on the day. */
export function timeTop(
  ms: number,
  day: number,
  w: TimelineWindow,
  pxPerHour = HOUR_PX,
): number | null {
  const next = addDays(day, 1)
  if (ms < day || ms >= next) return null
  return ((minutesIn(ms, day) - w.fromMin) / 60) * pxPerHour
}

export interface Placed<T> {
  block: T
  top: number
  height: number
  /** Column inside a group of overlapping blocks, and how many columns the group has. */
  col: number
  cols: number
}

/** Blocks positioned and sized by their times; overlapping blocks share the width. */
export function placeBlocks<T extends Pick<Block, 'start' | 'end'>>(
  blocks: T[],
  day: number,
  w: TimelineWindow,
  pxPerHour = HOUR_PX,
): Placed<T>[] {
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
    const top = ((minutesIn(b.start, day) - w.fromMin) / 60) * pxPerHour
    const bottom = ((minutesIn(b.end, day) - w.fromMin) / 60) * pxPerHour
    if (b.start >= groupEnd) flush()
    let col = ends.findIndex((e) => e <= b.start)
    if (col < 0) col = ends.length
    ends[col] = b.end
    groupEnd = Math.max(groupEnd, b.end)
    group.push({ block: b, top, height: Math.max(MIN_BLOCK_PX, bottom - top), col, cols: 1 })
  }
  flush()
  return out
}

/** The label of an hour in the timeline gutter: "7:00" or "7 am". */
export const hourText = (hour: number, h24: boolean) =>
  h24 ? `${hour}:00` : `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`

/** The parts of the window outside working time: all of it on a day off. */
export function shadedRanges(
  w: TimelineWindow,
  work: { days: number[]; start: number; end: number },
  day: number,
): TimelineWindow[] {
  if (!work.days.includes(new Date(day).getDay())) return [w]
  const out: TimelineWindow[] = []
  if (w.fromMin < work.start) out.push({ fromMin: w.fromMin, toMin: Math.min(work.start, w.toMin) })
  if (w.toMin > work.end) out.push({ fromMin: Math.max(work.end, w.fromMin), toMin: w.toMin })
  return out
}

/** Where the timeline opens: an hour before now inside working hours, else the window's top. */
export function timelineScroll(
  now: number,
  day: number,
  w: TimelineWindow,
  work: { start: number; end: number },
  pxPerHour = HOUR_PX,
): number {
  const nowMin = minutesIn(now, day)
  const from = nowMin >= work.start && nowMin < work.end ? nowMin - 60 : work.start
  return Math.max(0, ((from - w.fromMin) / 60) * pxPerHour)
}
