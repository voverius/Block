/** The label of a sync state worth the user's attention, or null while all is well. */
export function syncAlert(s: {
  state: string
  pending: number
}): { text: string; kind: 'wait' | 'bad' } | null {
  if (s.state === 'offline') return { text: 'Offline', kind: 'bad' }
  if (s.state === 'error') return { text: 'Sync failed', kind: 'bad' }
  if (s.pending > 0) return { text: `${s.pending} pending`, kind: 'wait' }
  return null
}

/**
 * The state to show: edits made after the last run leave "synced" untrue until the next run
 * has sent them, so queued changes read as waiting, never as up to date.
 */
export function shownState(state: string, pending: number): string {
  return state === 'synced' && pending > 0 ? 'idle' : state
}
