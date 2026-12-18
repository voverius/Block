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

/** Block's status for a ClickUp status name and type; the importer applies the same rules. */
export function mapStatus(name: string, type: string | null): Status {
  const n = name.trim().toLowerCase()
  if (n === 'cancelled' || n === 'canceled') return 'cancelled'
  if (type === 'done' || type === 'closed') return 'complete'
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
  return (own ?? named ?? matching[0])?.color ?? statusPillColor(status)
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
