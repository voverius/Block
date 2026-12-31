/** Queued changes stay silent this long: a normal write syncs well within it. */
export const PENDING_QUIET_MS = 10_000

/**
 * The label of a sync state worth the user's attention, or null while all is well. Queued
 * changes count only once they have waited `PENDING_QUIET_MS` (`pendingFor`, when known).
 */
export function syncAlert(s: {
  state: string
  pending: number
  pendingFor?: number
}): { text: string; kind: 'wait' | 'bad' } | null {
  if (s.state === 'signed-out') return { text: 'Sign in', kind: 'wait' }
  if (s.state === 'offline') return { text: 'Offline', kind: 'bad' }
  if (s.state === 'gated') return { text: 'Sign in', kind: 'bad' }
  if (s.state === 'error') return { text: 'Sync failed', kind: 'bad' }
  const waited = s.pendingFor === undefined || s.pendingFor >= PENDING_QUIET_MS
  if (s.pending > 0 && waited) return { text: `${s.pending} pending`, kind: 'wait' }
  return null
}

/**
 * The state to show: edits made after the last run leave "synced" untrue until the next run
 * has sent them, so queued changes read as waiting, never as up to date.
 */
export function shownState(state: string, pending: number): string {
  return state === 'synced' && pending > 0 ? 'idle' : state
}
