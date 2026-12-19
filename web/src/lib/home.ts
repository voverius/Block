import { addDays, dayStart, itemSpan } from './calendar'
import { containerPath, liveContainerIds, archivedIds } from './tree'
import { DEFAULT_RULE, futureOccurrences, occurrenceId, type RecurrenceRule } from './recurrence'
import { entryTrackedMs, overlapMs, rangeFor } from './report'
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

/** Tracked time of the current week (Monday first) per space, and the total. */
export function weekBySpace(
  data: Pick<HomeData, 'items' | 'entries'>,
  scope: Scope,
  now: number,
): { rows: WeekRow[]; totalMs: number } {
  const range = rangeFor('week', now)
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
 * Recurring series with their occurrences this week (Monday first). An occurrence counts as
 * done when its task is complete, or when the series moved on past it (a reopened task keeps no
 * history, so a skipped occurrence reads as done too).
 */
export function routines(data: HomeData, scope: Scope, now: number): Routine[] {
  const week = rangeFor('week', now)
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
    if (rule.trigger === 'complete') {
      // After completion rules have no calendar: this week's task only.
      const d = dueDay(head)
      const inWeek = d !== null && d >= week.from && d < week.to
      const closedNow = head.done_at !== null && head.done_at >= week.from && head.done_at < week.to
      total = (inWeek && !isClosed(head.status) ? 1 : 0) + (closedNow ? 1 : 0)
      done = closedNow ? 1 : 0
    } else {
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
        if (own) done += own.status === 'complete' ? 1 : 0
        else if (headAt !== null && dayStart(t) < dayStart(headAt)) done += 1
        else if (
          headAt !== null &&
          dayStart(t) === dayStart(headAt) &&
          head.status === 'complete'
        ) {
          done += 1
        }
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

export interface DayCount {
  day: number
  blocks: number
  due: number
}

/**
 * Today and the six days after it: timed blocks (tasks and ghosts) and open tasks due without
 * a time of day (timed ones are already counted as blocks).
 */
export function nextDays(
  data: Pick<HomeData, 'items' | 'entries'>,
  ghosts: GhostLike[],
  scope: Scope,
  now: number,
  n = 7,
): DayCount[] {
  const today = dayStart(now)
  const open = openItems(data.items, scope)
  return Array.from({ length: n }, (_, k) => {
    const day = addDays(today, k)
    const blocks = blocksOn(data, ghosts, scope, day, now).filter((b) => !b.closed).length
    const due = open.filter((i) => !timed(i) && dueDay(i) === day).length
    return { day, blocks, due }
  })
}
