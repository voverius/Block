/** The search of the page on screen, typed in the app header in place of the search for everything. */
import { useLayoutEffect, useSyncExternalStore } from 'react'

interface PageSearch {
  /** What the field says it searches; null leaves the header its own search. */
  label: string | null
  query: string
}

const NONE: PageSearch = { label: null, query: '' }
let now = NONE
const listeners = new Set<() => void>()
const set = (next: PageSearch) => {
  now = next
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export const setPageQuery = (query: string) => set({ ...now, query })
export const usePageSearchState = () => useSyncExternalStore(subscribe, () => now)

/** Takes over the header's search while shown. Another `place` starts without words. */
export function usePageSearch(place: string, label: string | null) {
  const { query } = usePageSearchState()
  useLayoutEffect(() => {
    set({ label, query: '' })
    return () => set(NONE)
  }, [place, label])
  return [query, setPageQuery] as const
}
