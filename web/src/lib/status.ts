import type { Status } from './types'

export interface StatusInfo {
  key: Status
  label: string
  color: string
  closed: boolean
}

/** Picker order of the owner's ClickUp: open statuses first, then the closed ones. */
export const STATUSES: StatusInfo[] = [
  { key: 'todo', label: 'TO DO', color: '#87909e', closed: false },
  { key: 'in_progress', label: 'IN PROGRESS', color: '#4194f6', closed: false },
  { key: 'cancelled', label: 'CANCELLED', color: '#d21e24', closed: true },
  { key: 'complete', label: 'COMPLETE', color: '#2c8c5e', closed: true },
]

const info = (s: Status): StatusInfo => STATUSES.find((x) => x.key === s) ?? STATUSES[0]!

export const statusLabel = (s: Status) => info(s).label
export const statusPillColor = (s: Status) => info(s).color
export const isClosed = (s: Status) => info(s).closed

/** The status after `s` in picker order; null at the end. */
export function advance(s: Status): Status | null {
  const i = STATUSES.findIndex((x) => x.key === s)
  return STATUSES[i + 1]?.key ?? null
}

/** The check button: complete, or reopen a complete task as to do. */
export const toggleComplete = (s: Status): Status => (s === 'complete' ? 'todo' : 'complete')

export function statusStamps(
  s: Status,
  now: number,
): { closed_at: number | null; done_at: number | null } {
  return { closed_at: isClosed(s) ? now : null, done_at: s === 'complete' ? now : null }
}

/** A status definition of a space, folder or list (the `statuses` table). */
export interface StatusRow {
  container_id: string
  name: string
  color: string | null
  type: string | null
  position: number
  deleted_at: number | null
}

/** Done-type names that mean the work was dropped (the importer's list). */
const ABANDONED = /^(migrated|rejected|skipped|declined|abandoned|won'?t do)$/

/** Block's status for a ClickUp status name and type; the importer applies the same rules. */
export function mapStatus(name: string, type: string | null): Status {
  const n = name.trim().toLowerCase()
  if (n === 'cancelled' || n === 'canceled') return 'cancelled'
  if (type === 'done') return ABANDONED.test(n) ? 'cancelled' : 'complete'
  if (type === 'closed') return 'complete'
  if (type === 'custom' || n === 'in progress') return 'in_progress'
  return 'todo'
}

/** The status rows in force at the end of `path` (space first): the deepest container with any. */
export function rowsForPath(rows: StatusRow[], path: string[]): StatusRow[] {
  for (const id of [...path].reverse()) {
    const own = rows.filter((r) => r.container_id === id && r.deleted_at === null)
    if (own.length) return own.sort((a, b) => a.position - b.position)
  }
  return []
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Colour of a status inside a container's status rows. A task's own ClickUp status wins while
 * it still maps to the task's status; otherwise the row named like the status, then the first
 * row mapping to it; then the built-in colour.
 */
export function statusColorIn(
  rows: StatusRow[],
  status: Status,
  sourceStatus: string | null,
): string {
  const matching = rows.filter((r) => r.color && mapStatus(r.name, r.type) === status)
  const own = sourceStatus ? matching.find((r) => sameName(r.name, sourceStatus)) : undefined
  const named = matching.find((r) => sameName(r.name, info(status).label))
  const row = own ?? named ?? matching[0]
  return row ? rowColor(row) : statusPillColor(status)
}

/** A status row's colour: the Cancelled status is always red, the rest keep their own. */
export function rowColor(row: Pick<StatusRow, 'name' | 'color'>): string {
  const n = row.name.trim().toLowerCase()
  if (n === 'cancelled' || n === 'canceled') return '#D21E24'
  return row.color ?? '#87909e'
}

/** The row a task sits in: its own source status while it still maps to the status. */
export function currentRowOf(
  rows: StatusRow[],
  status: Status,
  sourceStatus: string | null,
): StatusRow | undefined {
  const all = sequence(rows)
  const matching = all.filter((r) => mapStatus(r.name, r.type) === status)
  const own = sourceStatus ? matching.find((r) => sameName(r.name, sourceStatus)) : undefined
  return own ?? matching[0]
}

/**
 * The calendar's quick status menu: the list's own statuses in order, without active ones
 * (In progress and the like) unless the task is in one.
 */
export function calendarStatusChoices(
  rows: StatusRow[],
  status: Status,
  sourceStatus: string | null,
): StatusRow[] {
  const current = currentRowOf(rows, status, sourceStatus)
  return sequence(rows).filter((r) => r.type !== 'custom' || r === current)
}

export type StatusPalette = Record<Status, string>

export function statusPalette(rows: StatusRow[]): StatusPalette {
  return {
    todo: statusColorIn(rows, 'todo', null),
    in_progress: statusColorIn(rows, 'in_progress', null),
    cancelled: statusColorIn(rows, 'cancelled', null),
    complete: statusColorIn(rows, 'complete', null),
  }
}

/** A location's statuses in sequence, or the built-in ones when it has none. */
export function sequence(rows: StatusRow[]): StatusRow[] {
  const live = rows.filter((r) => r.deleted_at === null)
  if (live.length) return [...live].sort((a, b) => a.position - b.position)
  return STATUSES.map((x, position) => ({
    container_id: '',
    name: x.label,
    color: null,
    type: x.closed ? 'closed' : position === 0 ? 'open' : 'custom',
    position,
    deleted_at: null,
  }))
}

/** The task view's status picker: ClickUp's Active, Done and Closed groups, each in sequence. */
export function statusGroups(rows: StatusRow[]): { title: string; rows: StatusRow[] }[] {
  const all = sequence(rows)
  const groups = [
    { title: 'Active', rows: all.filter((r) => r.type !== 'done' && r.type !== 'closed') },
    { title: 'Done', rows: all.filter((r) => r.type === 'done') },
    { title: 'Closed', rows: all.filter((r) => r.type === 'closed') },
  ]
  return groups.filter((g) => g.rows.length > 0)
}

/** The status after `name` in the picker's order; null at the end. */
export function nextStatusName(rows: StatusRow[], name: string): string | null {
  const all = statusGroups(rows).flatMap((g) => g.rows)
  const at = all.findIndex((r) => sameName(r.name, name))
  return at < 0 ? null : (all[at + 1]?.name ?? null)
}

/** The status the check button closes a task with. */
export const closingStatusName = (rows: StatusRow[]): string =>
  (
    sequence(rows).find((r) => r.type === 'closed' && mapStatus(r.name, r.type) === 'complete') ??
    sequence(rows).find((r) => mapStatus(r.name, r.type) === 'complete')
  )?.name ?? 'COMPLETE'

/** The status the check button reopens a task with: the first one. */
export const openingStatusName = (rows: StatusRow[]): string => sequence(rows)[0]?.name ?? 'TO DO'
