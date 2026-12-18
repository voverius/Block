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
