/** Asks the server who may use Block here, and moves this device to that person. */
import {
  PEOPLE_KEY,
  PERSON_KEY,
  changedElsewhere,
  hasChoice,
  isPerson,
  person,
  storedPeople,
} from '../lib/person'
import type { Person } from '../lib/person'
import { loginUrlOf } from './sync'

interface Hooks {
  /** Stop syncing: nothing more leaves this page. */
  stop: () => void
  /** Show the choice of person. */
  choose: (people: Person[]) => void
}

let hooks: Hooks = { stop: () => undefined, choose: () => undefined }
export const onSession = (h: Hooks) => (hooks = h)

/**
 * `stay`: nothing to do; `reload`: a person was stored that this page was not loaded for;
 * `unknown`: the server could not say; `signed-out`: nobody is signed in and none is stored.
 */
export type Verdict = 'stay' | 'reload' | 'choose' | 'unknown' | 'signed-out'

interface Answer {
  login?: boolean
  signed_in?: boolean
  people?: unknown
}

/** The session, asked without a person; null when the server cannot say. */
async function ask(fetcher: typeof fetch, timeoutMs: number): Promise<Answer | null> {
  try {
    const res = await fetcher('/api/auth/session', {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    const body = (await res.json()) as Answer | null
    return typeof body?.login === 'boolean' ? body : null
  } catch {
    return null
  }
}

/** Stores a JSON value for the device; false when it did not stick (no reload then). */
function keep(key: string, value: unknown): boolean {
  try {
    const text = JSON.stringify(value)
    localStorage.setItem(key, text)
    return localStorage.getItem(key) === text
  } catch {
    return false
  }
}

function settle(answer: Answer | null): { verdict: Verdict; people: Person[] } {
  const stay = { verdict: 'stay' as const, people: [] }
  if (!answer) return { verdict: 'unknown', people: [] }
  // Another tab chose while this was on its way: that choice is newer than the answer.
  if (changedElsewhere()) return stay
  // Signed out says nothing about who this is: keep what the device knows.
  if (answer.login && !answer.signed_in) {
    return hasChoice() ? stay : { verdict: 'signed-out', people: [] }
  }
  const people = Array.isArray(answer.people) ? answer.people.filter(isPerson) : []
  keep(PEOPLE_KEY, people)
  if (!people.length) {
    return keep(PERSON_KEY, 'single') && person ? { verdict: 'reload', people } : stay
  }
  const found = people.length === 1 ? people[0] : people.find((p) => p.id === person?.id)
  if (!found) return { verdict: 'choose', people }
  const moved = found.id !== person?.id || found.owner !== person.owner
  return keep(PERSON_KEY, found) && moved ? { verdict: 'reload', people } : stay
}

/** Asks, and acts on the answer: at the first open of an unknown device, and on a running page. */
export async function recheck(fetcher: typeof fetch = fetch, timeoutMs = 10_000): Promise<Verdict> {
  const { verdict, people } = settle(await ask(fetcher, timeoutMs))
  if (verdict !== 'reload' && verdict !== 'choose') return verdict
  hooks.stop()
  if (verdict === 'reload') location.reload()
  else hooks.choose(people)
  return verdict
}

/**
 * The first open of a device with no stored choice. `wait`: it holds no data either and nobody
 * can say whose it is, so nothing may be written yet; `signin`: the same, until someone signs
 * in; `done`: the answer already acted.
 */
export async function firstOpen(
  synced: boolean,
  fetcher: typeof fetch = fetch,
): Promise<'start' | 'wait' | 'signin' | 'done'> {
  const verdict = await recheck(fetcher, 4000)
  if (verdict === 'reload' || verdict === 'choose') return 'done'
  // The other tab chose: load again as that person, not as the owner this page was loaded for.
  if (changedElsewhere()) {
    hooks.stop()
    location.reload()
    return 'done'
  }
  if (synced) return 'start'
  if (verdict === 'signed-out') return 'signin'
  return verdict === 'unknown' ? 'wait' : 'start'
}

/**
 * Where signing in starts. Only a refused request names it, and it may be on another host; none
 * when the server cannot say, leaving the address of this one.
 */
export async function loginUrl(fetcher: typeof fetch = fetch): Promise<string | undefined> {
  try {
    const res = await fetcher('/api/sync?since=0', { signal: AbortSignal.timeout(4000) })
    return res.status === 401 ? await loginUrlOf(res) : undefined
  } catch {
    return undefined
  }
}

/** Settings › Switch: the choice again. */
export const askWho = () => hooks.choose(storedPeople())

/** The person picked on screen. Unsent edits stay in the copy of the person who made them. */
export function switchTo(next: Person): void {
  hooks.stop()
  if (keep(PERSON_KEY, next)) location.reload()
}

/** Reloads this tab once another one has switched; a frozen tab hears of it when shown. */
export function watchOtherTabs(): void {
  const look = () => {
    if (!changedElsewhere()) return
    hooks.stop()
    location.reload()
  }
  window.addEventListener('storage', look)
  window.addEventListener('pageshow', look)
  document.addEventListener('visibilitychange', look)
}
