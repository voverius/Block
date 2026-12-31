/** Asks the server who may use Block here, and moves this device to that person. */
import {
  NAMES_KEY,
  PEOPLE_KEY,
  PERSON_KEY,
  SIGNED_OUT,
  changedElsewhere,
  getAccount,
  hasChoice,
  isPerson,
  isSamePerson,
  isServed,
  namesIn,
  person,
  personHeaders,
  setServed,
  updateAccount,
} from '../lib/person'
import type { Person } from '../lib/person'
import { isLocked, setLocked } from '../lib/lock'
import { LOGIN_URL, isGated, webUrl, type Hold } from './sync'

interface Hooks {
  /** Stop syncing: nothing more leaves this page. */
  stop: () => void
  /** Show the choice of person; nobody has a name yet when the list is empty. */
  choose: (people: Person[]) => void
  /** Take everything off the screen and go to sign in, at `url` or in front of the server. */
  lock: (url: string | 'gate') => void
}

let hooks: Hooks = { stop: () => undefined, choose: () => undefined, lock: () => undefined }
export const onSession = (h: Hooks) => (hooks = h)

/**
 * `stay`: nothing to do; `reload`: a person was stored that this page was not loaded for;
 * `unknown`: the server could not say; `locked`: somebody has to sign in first.
 */
export type Verdict = 'stay' | 'reload' | 'choose' | 'unknown' | 'locked'

interface Answer {
  login?: boolean
  signed_in?: boolean
  /** Where to sign in, while nobody is. */
  login_url?: unknown
  email?: unknown
  password?: unknown
  google?: unknown
  people?: unknown
  names?: unknown
}

/** How whoever is signed in here signs in. */
function waysIn({ signed_in, email, password, google }: Answer) {
  if (!signed_in) return SIGNED_OUT
  const g = google as { url?: unknown; fixed?: unknown } | null | undefined
  return {
    signedIn: true,
    email: typeof email === 'string' ? email : null,
    password: password === true,
    google: typeof g?.url === 'string' ? { url: g.url, fixed: g.fixed === true } : null,
  }
}

/** The session, asked without a person; null when the server cannot say. */
async function ask(
  fetcher: typeof fetch,
  timeoutMs: number,
): Promise<Answer | null | 'unreachable' | 'gated'> {
  let res: Response
  try {
    res = await fetcher('/api/auth/session', {
      cache: 'no-store',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    return 'unreachable'
  }
  if (isGated(res)) return 'gated'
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

/** Keeps what the server says about the person of this page and the others, and shows it. */
function takeOver(found: Person, people: Person[], others = getAccount().names): boolean {
  const names = { ...others, ...Object.fromEntries(people.map((p) => [p.id, p.name])) }
  keep(PEOPLE_KEY, people)
  keep(NAMES_KEY, names)
  updateAccount({ person: found, people, names })
  return keep(PERSON_KEY, found)
}

function settle(answer: Answer | null): { verdict: Verdict; people: Person[] } {
  const stay = { verdict: 'stay' as const, people: [] }
  if (!answer) return { verdict: 'unknown', people: [] }
  updateAccount({ login: answer.login, ...waysIn(answer) })
  // Another tab chose while this was on its way: that choice is newer than the answer.
  if (changedElsewhere()) return stay
  // Signed out says nothing about who this is: keep what the device knows.
  if (answer.login && !answer.signed_in) return { verdict: 'locked', people: [] }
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
  if (isSamePerson(found)) {
    takeOver(found, people, namesIn(answer.names))
    return stay
  }
  return keep(PERSON_KEY, found) ? { verdict: 'reload', people } : stay
}

/** Counts the changes made here: an answer from before one is too old to go by. */
let changes = 0

/** Whether a server has said, or is about to say, who is here since the page loaded. */
let heard = false

async function check(fetcher: typeof fetch, timeoutMs: number) {
  heard = true
  let at = changes
  let asked = await ask(fetcher, timeoutMs)
  while (at !== changes) {
    at = changes
    asked = await ask(fetcher, timeoutMs)
  }
  const answer = typeof asked === 'string' ? null : asked
  heard = !!answer
  const settled = settle(answer)
  const { people } = settled
  const verdict: Verdict = asked === 'gated' ? 'locked' : settled.verdict
  if (verdict === 'locked') lock(answer ? webUrl(answer.login_url) : 'gate')
  else if (answer && !signedOut(answer)) unlock()
  setServed(verdict === 'stay' && lists(answer))
  if (verdict === 'reload' || verdict === 'choose') {
    hooks.stop()
    if (verdict === 'reload') location.reload()
    else hooks.choose(people)
  }
  return { asked, verdict }
}

const signedOut = (answer: Answer) => !!answer.login && !answer.signed_in

/** Whether this page knows that Block is closed: only one that does not has to leave. */
let closed = isLocked()

function unlock(): void {
  setLocked(false)
  closed = false
}

/** Closes Block on this device, in every tab. What was not sent stays in its owner's copy. */
function lock(url: string): void {
  closed = true
  setLocked(true)
  hooks.stop()
  hooks.lock(url)
}

/** Whether an answer names the person of this page. */
const lists = (answer: Answer | null) =>
  Array.isArray(answer?.people) && answer.people.some((p) => isPerson(p) && p.id === person?.id)

/** Asks, and acts on the answer: at the first open of an unknown device, and on a running page. */
export const recheck = async (
  fetcher: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<Verdict> => (await check(fetcher, timeoutMs)).verdict

/** Whether the server knows people, and with them the table of settings: older ones do not. */
export async function listsPeople(fetcher: typeof fetch = fetch): Promise<boolean> {
  const answer = await ask(fetcher, 10_000)
  return typeof answer !== 'string' && Array.isArray(answer?.people)
}

const CALM_MS = 5 * 60_000
/**
 * Hears of a new name, colour or person on a page that stays open: when it is shown again, and now
 * and then while it is. Anyone but the owner asks before every sync anyway.
 */
export function keepAsking(): void {
  const look = () => {
    if (document.visibilityState === 'visible') void recheck()
  }
  document.addEventListener('visibilitychange', look)
  setInterval(look, CALM_MS)
}

let ending = false
/**
 * A request was refused for want of a sign-in, or this browser has just signed out: asks who is
 * signed in and closes Block unless somebody is. Without an answer the refusal counts.
 */
export async function sessionEnded(fetcher: typeof fetch = fetch): Promise<void> {
  if (ending) return
  ending = true
  updateAccount({ login: true, ...SIGNED_OUT })
  const verdict = await recheck(fetcher, 4000)
  if (verdict === 'unknown') lock(LOGIN_URL)
  ending = false
}

/** Asks who is here after a sync, on a page that has not been told yet. */
export const catchUp = () => void (heard || recheck())

/**
 * Asks whether the server serves the person of this page, who is not the owner; null when it
 * does, else what to show while nothing syncs. Asked before every sync, so it goes on by itself
 * once the server answers, and stops when an older one takes its place.
 */
export async function confirmPerson(fetcher: typeof fetch = fetch): Promise<Hold | null> {
  const { asked } = await check(fetcher, 10_000)
  if (isServed()) return null
  if (asked === 'unreachable') return { state: 'offline', error: 'No connection' }
  if (asked === 'gated') return { state: 'gated', error: 'Sign-in needed' }
  if (asked && signedOut(asked)) {
    return { state: 'signed-out', loginUrl: webUrl(asked.login_url) }
  }
  return { state: 'error', error: `This server has no data of ${person?.name}` }
}

/**
 * Asks who is here before a page shows anything. Without an answer a device that knows its person
 * opens with its own copy, unless it is `locked`. `wait`: it holds no data and nobody can say
 * whose it is, so nothing may be written yet; `done`: the answer already acted. `synced`: whether
 * a device that knows nobody holds data all the same, from before there were people.
 */
export async function firstOpen(
  synced: boolean,
  fetcher: typeof fetch = fetch,
): Promise<'start' | 'wait' | 'locked' | 'done'> {
  const known = hasChoice()
  if (known && navigator.onLine === false) return isLocked() ? 'locked' : 'start'
  const verdict = await recheck(fetcher, known ? 3000 : 4000)
  if (verdict === 'reload' || verdict === 'choose' || verdict === 'locked') return 'done'
  // The other tab chose: load again as that person, not as the owner this page was loaded for.
  if (changedElsewhere()) {
    hooks.stop()
    location.reload()
    return 'done'
  }
  if (verdict === 'unknown' && isLocked()) return 'locked'
  if (known || synced) return 'start'
  return verdict === 'unknown' ? 'wait' : 'start'
}

/** Changes the name or colour of the person of this page. */
export const saveMe = (
  change: { name?: string; color?: string },
  fetcher: typeof fetch = fetch,
) => {
  const headers = { 'Content-Type': 'application/json' }
  return changeMe('/api/me', { method: 'PATCH', headers, body: JSON.stringify(change) }, fetcher)
}

/** Gives the person of this page a picture, or takes theirs away. */
export const savePicture = (picture: Blob | null, fetcher: typeof fetch = fetch) =>
  changeMe('/api/me/picture', { method: picture ? 'PUT' : 'DELETE', body: picture }, fetcher)

/**
 * Changes the person of this page, which only the server can: null when it did, else what to say.
 */
async function changeMe(
  url: string,
  init: { method: string; headers?: Record<string, string>; body: BodyInit | null },
  fetcher: typeof fetch,
): Promise<string | null> {
  let res: Response
  try {
    res = await fetcher(url, {
      ...init,
      headers: { ...init.headers, ...personHeaders() },
      signal: AbortSignal.timeout(10_000),
    })
  } catch {
    return 'Changing this needs a connection'
  }
  const body = (await res.json().catch(() => null)) as { error?: unknown; person?: unknown } | null
  if (res.status === 401) return 'Sign in first'
  if (res.status === 409 && body?.error === 'name') return 'Someone else has that name'
  if (res.status === 409) void recheck(fetcher)
  const me = body?.person
  if (!res.ok || !isPerson(me) || !isSamePerson(me)) return 'Could not save the change'
  changes++
  const { people } = getAccount()
  const known = people.some((p) => p.id === me.id)
  takeOver(me, known ? people.map((p) => (p.id === me.id ? me : p)) : [me])
  return null
}

/**
 * The person picked on screen; `single`: the owner, who has no name yet. Unsent edits stay in the
 * copy of the person who made them.
 */
export function switchTo(next: Person | 'single'): void {
  if (!keep(PERSON_KEY, next)) return
  hooks.stop()
  location.reload()
}

/**
 * Reloads this tab once another one has switched or signed out, before anything more shows; a
 * frozen tab, or a page the Back button brings back, hears of it when shown.
 */
export function watchOtherTabs(): void {
  const look = () => {
    if (!changedElsewhere() && (closed || !isLocked())) return
    hooks.stop()
    location.reload()
  }
  window.addEventListener('storage', look)
  window.addEventListener('pageshow', look)
  document.addEventListener('visibilitychange', look)
}
