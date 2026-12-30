/** Whether the local mirror holds the server's data yet: a fresh device has nothing to show. */
export type DataState = 'loading' | 'ready' | 'failed'

/**
 * `lastSync` is the time of the last completed pull (null: never; undefined: not read yet).
 * Until the first pull the empty tables are not the user's data, so pages show a loading state
 * instead of €0 or "No time tracked"; if that first sync cannot finish, a failure state.
 */
export function dataState(lastSync: number | null | undefined, sync: string): DataState {
  if (lastSync) return 'ready'
  return sync === 'offline' || sync === 'error' || sync === 'signed-out' ? 'failed' : 'loading'
}
