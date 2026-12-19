import { useMemo, useSyncExternalStore } from 'react'
import { parseRoute, ROUTE_EVENT, type Route } from './route'

const subscribe = (fn: () => void) => {
  window.addEventListener(ROUTE_EVENT, fn)
  window.addEventListener('popstate', fn)
  window.addEventListener('hashchange', fn)
  return () => {
    window.removeEventListener(ROUTE_EVENT, fn)
    window.removeEventListener('popstate', fn)
    window.removeEventListener('hashchange', fn)
  }
}

/** The route of the address bar; it follows Back, links and `router` moves. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  return useMemo(() => parseRoute(hash), [hash])
}
