/** Asks the server who may use Block here, and moves this device to that person. */
import {
  PEOPLE_KEY,
  PERSON_KEY,
  changedElsewhere,
  hasChoice,
  isPerson,
  isServed,
  person,
  setServed,
  storedPeople,
} from '../lib/person'
import type { Person } from '../lib/person'
import { loginUrlOf, type Hold } from './sync'

interface Hooks {
  /** Stop syncing: nothing more leaves this page. */
  stop: () => void
  /** Show the choice of person; nobody has a name yet when the list is empty. */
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

/** The session, asked without a person; null when the server cannot say, or is out of reach. */
async function ask(
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<Answer | null | 'unreachable'> {
  let res: Response
  try {
    res = await fetcher('/api/auth/session', {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    return 'unreachable'
  }
  if (!res.ok) return null
  try {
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
  // Someone taken off the server keeps this device's copy: whoever is left is asked for, never
  // opened. The owner is always there, under a new id once the database was replaced.
  const known = !person || person.owner || people.some((p) => p.id === person?.id)
  if (!known && !answer.signed_in) return { verdict: 'choose', people }
  if (!people.length) {
    return keep(PERSON_KEY, 'single') && person ? { verdict: 'reload', people } : stay
  }
  const found = people.length === 1 ? people[0] : people.find((p) => p.id === person?.id)
  if (!found) return { verdict: 'choose', people }
  const moved = found.id !== person?.id || found.owner !== person.owner
  return keep(PERSON_KEY, found) && moved ? { verdict: 'reload', people } : stay
}

async function check(fetcher: typeof fetch, timeoutMs: number) {
  const asked = await ask(fetcher, timeoutMs)
  const answer = asked === 'unreachable' ? null : asked
  const { verdict, people } = settle(answer)
  setServed(verdict === 'stay' && lists(answer))
  if (verdict === 'reload' || verdict === 'choose') {
    hooks.stop()
    if (verdict === 'reload') location.reload()
    else hooks.choose(people)
  }
  return { asked, verdict }
}

/** Whether an answer names the person of this page. */
const lists = (answer: Answer | null) =>
  Array.isArray(answer?.people) && answer.people.some((p) => isPerson(p) && p.id === person?.id)

/** Asks, and acts on the answer: at the first open of an unknown device, and on a running page. */
export const recheck = async (
  fetcher: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<Verdict> => (await check(fetcher, timeoutMs)).verdict

/**
 * Asks whether the server serves the person of this page, who is not the owner; null when it
 * does, else what to show while nothing syncs. Asked before every sync, so it goes on by itself
 * once the server answers, and stops when an older one takes its place.
 */
export async function confirmPerson(fetcher: typeof fetch = fetch): Promise<Hold | null> {
  const { asked } = await check(fetcher, 10_000)
  if (isServed()) return null
  if (asked === 'unreachable') return { state: 'offline', error: 'No connection' }
  if (asked?.login && !asked.signed_in) {
    return { state: 'signed-out', loginUrl: await loginUrl(fetcher) }
  }
  return { state: 'error', error: `This server has no data of ${person?.name}` }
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

/**
 * The person picked on screen; `single`: the owner, who has no name yet. Unsent edits stay in the
 * copy of the person who made them.
 */
export function switchTo(next: Person | 'single'): void {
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
