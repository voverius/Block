/**
 * Whose data this page holds. The choice is kept on the device and read once, when the page
 * loads: the database, the stored keys and the id sent to the server all come from that one
 * reading, so a page never sends one person's rows under another's id.
 */

export interface Person {
  id: string
  name: string
  owner: boolean
}

/** Kept for the device, never per person. `"single"`: the server serves one person. */
export const PERSON_KEY = 'block.person'
export const PEOPLE_KEY = 'block.people'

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

/** The person this page was loaded for; null on a single-person install. */
export const person: Person | null = stored()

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

/** The people this address offers, as last heard; empty on a single-person install. */
export function storedPeople(): Person[] {
  const v = parsed(PEOPLE_KEY)
  return Array.isArray(v) ? v.filter(isPerson) : []
}

/** Another tab has stored a different person since this page loaded. */
export const changedElsewhere = () => stored()?.id !== person?.id
