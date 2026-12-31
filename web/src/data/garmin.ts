/** The Garmin account of whoever uses this page. The key goes to the server and never comes back. */
import { useSyncExternalStore } from 'react'
import { personHeaders } from '../lib/person'

export interface GarminAccount {
  connected: boolean
  /** When everything new was last fetched; null until it was once. */
  synced_at?: number | null
  /** Why the last try brought nothing: `refused` needs a new key, the rest passes by itself. */
  error?: 'refused' | 'busy' | 'unreachable' | 'unreadable' | null
  syncing?: boolean
}

const REFUSED: Record<string, string> = {
  refused: 'Garmin does not accept this key',
  busy: 'Garmin is busy. Try again in a few minutes.',
  unreachable: 'Garmin cannot be reached. Try again later.',
  unreadable: 'Garmin gave an answer Block cannot read',
}

const PATH = '/api/me/garmin'
const POLL_MS = 2000
/** How old an answer may be before a page that shows it asks again. */
const FRESH_MS = 60_000

/** `fetched` runs when figures have arrived on the server, so that the device pulls them. */
export function makeGarmin(
  fetched: () => void,
  fetcher: typeof fetch = (...a) => fetch(...a),
  wait: (run: () => void, ms: number) => unknown = setTimeout,
) {
  /** null until the server has answered once. */
  let account: GarminAccount | null = null
  let asked = -Infinity
  let polling = false
  const listeners = new Set<() => void>()

  function take(next: GarminAccount) {
    const done = account?.syncing && !next.syncing
    account = next
    listeners.forEach((fn) => fn())
    if (done) fetched()
    if (next.syncing && !polling) {
      polling = true
      wait(() => {
        polling = false
        void refresh()
      }, POLL_MS)
    }
  }

  async function request(method: string, path = PATH, body?: unknown): Promise<string | null> {
    asked = Date.now()
    let res: Response
    try {
      res = await fetcher(path, {
        method,
        headers: { 'Content-Type': 'application/json', ...personHeaders() },
        ...(body !== undefined && { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(40_000),
      })
    } catch {
      return 'Changing this needs a connection'
    }
    const answer = (await res.json().catch(() => null)) as
      (Partial<GarminAccount> & { error?: string }) | null
    if (res.ok && typeof answer?.connected === 'boolean') {
      take(answer as GarminAccount)
      return null
    }
    return REFUSED[String(answer?.error)] ?? 'Could not save the change'
  }

  async function refresh() {
    const refused = await request('GET')
    // Lost while it was fetching: look again, so the page does not stay on "Fetching".
    if (refused && account?.syncing) take(account)
  }

  return {
    get: () => account,
    subscribe(fn: () => void) {
      listeners.add(fn)
      if (Date.now() - asked > FRESH_MS) void refresh()
      return () => listeners.delete(fn)
    },
    refresh,
    /** Each gives null when it did, else what to say. */
    connect: (key: string) => request('PUT', PATH, { key }),
    disconnect: () => request('DELETE'),
    syncNow: () => request('POST', `${PATH}/sync`),
  }
}

export type GarminStore = ReturnType<typeof makeGarmin>

export const useGarminAccount = (garmin: GarminStore) =>
  useSyncExternalStore(garmin.subscribe, garmin.get, garmin.get)
