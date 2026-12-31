import { scopedKey } from './person'

/** Small helpers for UI state kept in localStorage (collapse and expand state, view options). */

type Reader = Pick<Storage, 'getItem'>
type Writer = Pick<Storage, 'setItem'>

const local = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** Stored JSON value, or `initial` when nothing usable is stored. */
export function readStored<T>(key: string, initial: T, storage: Reader | null = local()): T {
  try {
    const raw = storage?.getItem(scopedKey(key)) ?? null
    return raw === null ? initial : (JSON.parse(raw) as T)
  } catch {
    return initial
  }
}

export function writeStored<T>(key: string, value: T, storage: Writer | null = local()): void {
  try {
    storage?.setItem(scopedKey(key), JSON.stringify(value))
  } catch {
    /* quota or private mode: the state then lasts until reload */
  }
}

export function removeStored(key: string): void {
  try {
    localStorage.removeItem(scopedKey(key))
  } catch {
    /* nothing can be stored either */
  }
}

/** Key for state that belongs to one place: the selected location, or all tasks. */
export const locationKey = (base: string, selected: string | null): string =>
  `${base}.${selected ?? 'all'}`

/** The list with `id` removed when present, appended otherwise. */
export const toggleIn = (list: readonly string[], id: string): string[] =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id]
