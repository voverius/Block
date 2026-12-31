/**
 * Whose data this page holds. The choice is kept on the device and read once, when the page
 * loads: the database, the stored keys and the id sent to the server all come from that one
 * reading, so a page never sends one person's rows under another's id. Their name and colour
 * are live: they follow the server and other tabs without a reload.
 */

export interface Person {
  id: string
  name: string
  owner: boolean
  /** A name of `ACCENTS`; missing on a device that last heard an older server. */
  color?: string
  /** The hash of their picture, which `pictureUrl` turns into its address. */
  picture?: string | null
}

/** Kept for the device, never per person. `"single"`: the server serves one person. */
export const PERSON_KEY = 'block.person'
export const PEOPLE_KEY = 'block.people'
export const NAMES_KEY = 'block.names'

function parsed(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown
  } catch {
    return null
  }
}

export const isPerson = (v: unknown): v is Person =>
  typeof (v as Person | null)?.id === 'string' && typeof (v as Person).name === 'string'

const stored = (): Person | null => {
  const v = parsed(PERSON_KEY)
  return isPerson(v) ? v : null
}

/** Whether this device has been told who uses it (or that there is only one person). */
export const hasChoice = () => parsed(PERSON_KEY) !== null

/** The people this address offers, as last heard; empty on a single-person install. */
function storedPeople(): Person[] {
  const v = parsed(PEOPLE_KEY)
  return Array.isArray(v) ? v.filter(isPerson) : []
}

export const namesIn = (v: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries((v ?? {}) as object).filter(
      (pair): pair is [string, string] => typeof pair[1] === 'string',
    ),
  )

/** The person this page was loaded for; null while an install has one person without a name. */
export let person: Person | null = stored()

export interface Account {
  person: Person | null
  people: Person[]
  /** The name of everyone here by id, also of those this browser cannot be. */
  names: Record<string, string>
  /** Whether this browser is signed in: never where Block asks nobody to. */
  signedIn: boolean
  /** Whether Block asks to sign in here, as last heard. */
  login: boolean
  /** The Google account linked to the person signed in here. */
  email: string | null
  /** Whether they have a password. */
  password: boolean
  /** Where a Google account can be linked, and whether the server fixes it; null without Google. */
  google: { url: string; fixed: boolean } | null
}
/** What is known of the account while nobody is signed in. */
export const SIGNED_OUT = { signedIn: false, email: null, password: false, google: null } as const
let account: Account = {
  person,
  people: storedPeople(),
  names: namesIn(parsed(NAMES_KEY)),
  login: false,
  ...SIGNED_OUT,
}
const listeners = new Set<() => void>()

export const getAccount = () => account
export function onAccount(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export function updateAccount(patch: Partial<Account>): void {
  const next = { ...account, ...patch }
  if (JSON.stringify(next) === JSON.stringify(account)) return
  account = next
  person = next.person
  listeners.forEach((l) => l())
}

/** Whether `p` is who this page was loaded for: the owner also from before they had a name. */
export const isSamePerson = (p: Person) =>
  person ? p.id === person.id && p.owner === person.owner : p.owner

/** The owner keeps the names Block has always used, as does a single-person install. */
export const isOwner = !person || person.owner

export const dbName = isOwner ? 'block' : `block-${person!.id}`

/** A localStorage key (or lock name) of this person. */
export const scopedKey = (key: string) => (isOwner ? key : `${person!.id}:${key}`)

let served = isOwner
/**
 * Whether anything of this person may go to the server or be taken from it. A server older than
 * people has only the owner's data and would mix it with anyone else's, so everyone but the owner
 * waits until the server has said that it serves them.
 */
export const isServed = () => served
export const setServed = (yes: boolean) => void (served = isOwner || yes)

export const personHeaders = (id: string | undefined = person?.id): Record<string, string> =>
  id ? { 'X-Block-Person': id } : {}

/**
 * Whether another tab has stored a different person since this page loaded. What it stored about
 * the same one is taken over.
 */
export function changedElsewhere(): boolean {
  const now = stored()
  if (now && isSamePerson(now)) {
    updateAccount({ person: now, people: storedPeople(), names: namesIn(parsed(NAMES_KEY)) })
    return false
  }
  return now?.id !== person?.id
}
