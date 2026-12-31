/**
 * Hash routes: every destination, location and open task has an address, so a reload keeps the
 * place, links work and the browser or Android Back button steps back through the app.
 *
 *   #/calendar  #/today  #/timer (phones)  #/budget  #/reports  #/settings[/calendar|labour|sync]
 *   #/library[/<page>]
 *   #/desk[/<questionId>]
 *   #/folders[/<kind>/<containerId>[/view/<viewId>]]
 *   any of them followed by /task/<itemId> for the task panel opened over it
 */
import { HOME_PAGES } from './settings'
import { buildContainerTree, containerKind, type ContainerKind, type ContainerNode } from './tree'
import type { Container } from './types'

export type Dest =
  | 'calendar'
  | 'today'
  | 'timer'
  | 'folders'
  | 'budget'
  | 'reports'
  | 'library'
  | 'desk'
  | 'settings'
export type SettingsAt = 'calendar' | 'labour' | 'sync'

/** The Library's pages; `home` has no name in the address. */
export const LIBRARY_PAGES = [
  'home',
  'books',
  'get',
  'read',
  'tv',
  'tv-get',
  'tv-new',
  'watched',
  'ranking',
] as const
export type LibraryPage = (typeof LIBRARY_PAGES)[number]

export interface Route {
  dest: Dest
  /** The space, folder or list of the Folders destination. */
  locationId: string | null
  /** Its container kind as written in the address (space, folder or list). */
  kind: string
  viewId: string | null
  settingsAt: SettingsAt | null
  libraryAt: LibraryPage | null
  /** The question a link to the Desk names. */
  deskAt: string | null
  taskId: string | null
}

const DESTS: Dest[] = [
  'calendar',
  'today',
  'timer',
  'folders',
  'budget',
  'reports',
  'library',
  'desk',
  'settings',
]
const SECTIONS: SettingsAt[] = ['calendar', 'labour', 'sync']
const KINDS = ['space', 'folder', 'list']

export const ROOT: Route = {
  dest: 'today',
  locationId: null,
  kind: 'list',
  viewId: null,
  settingsAt: null,
  libraryAt: null,
  deskAt: null,
  taskId: null,
}

const dec = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** The route of a location hash; anything unknown lands on Home. */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean).map(dec)
  const r: Route = { ...ROOT }
  const t = parts.indexOf('task')
  if (t >= 0) {
    r.taskId = parts[t + 1] ?? null
    parts.splice(t, 2)
  }
  const dest = DESTS.find((d) => d === parts[0])
  if (!dest) return r
  r.dest = dest
  if (dest === 'settings') r.settingsAt = SECTIONS.find((s) => s === parts[1]) ?? null
  if (dest === 'library') r.libraryAt = LIBRARY_PAGES.find((p) => p === parts[1]) ?? null
  if (dest === 'desk') r.deskAt = parts[1] ?? null
  if (dest === 'folders') {
    let i = 1
    if (KINDS.includes(parts[i] ?? '')) r.kind = parts[i++]!
    if (parts[i] && parts[i] !== 'view') r.locationId = parts[i++]!
    if (parts[i] === 'view' && parts[i + 1]) r.viewId = parts[i + 1]!
  }
  return r
}

/** The hash of a route, the inverse of `parseRoute`. */
export function formatRoute(r: Partial<Route> & { dest: Dest }): string {
  const e = encodeURIComponent
  let path = `/${r.dest}`
  if (r.dest === 'settings' && r.settingsAt) path += `/${r.settingsAt}`
  if (r.dest === 'library' && r.libraryAt && r.libraryAt !== 'home') path += `/${r.libraryAt}`
  if (r.dest === 'desk' && r.deskAt) path += `/${e(r.deskAt)}`
  if (r.dest === 'folders' && r.locationId) {
    path += `/${r.kind ?? 'list'}/${e(r.locationId)}`
    if (r.viewId) path += `/view/${e(r.viewId)}`
  }
  if (r.taskId) path += `/task/${e(r.taskId)}`
  return `#${path}`
}

/** The spaces, folders and lists that can be home, in explorer order, named by their path. */
export function homePlaces(containers: Container[]) {
  const out: { id: string; path: string; kind: ContainerKind; container: Container }[] = []
  const walk = (nodes: ContainerNode[], above: string) => {
    for (const { container, children } of nodes) {
      const path = above + container.name
      const kind = containerKind(container, children.length > 0)
      out.push({ id: container.id, path, kind, container })
      walk(children, `${path} / `)
    }
  }
  walk(buildContainerTree(containers), '')
  return out
}

const PAGE_DEST = {
  overview: 'today',
  calendar: 'calendar',
  budget: 'budget',
  reports: 'reports',
  library: 'library',
  desk: 'desk',
}

/**
 * Where the `home` setting leads, and its name. A location that is gone or archived means
 * Overview; `null` containers (not loaded yet) keep the location until that can be told.
 */
export function homeTarget(
  home: string,
  containers: Container[] | null,
): { to: Partial<Route> & { dest: Dest }; name: string } {
  const page = HOME_PAGES.find((p) => p.value === home)
  if (page) return { to: { dest: PAGE_DEST[page.value] as Dest }, name: page.label }
  const id = home.slice('loc:'.length)
  if (!containers) return { to: { dest: 'folders', locationId: id, kind: 'list' }, name: '' }
  const place = homePlaces(containers).find((p) => p.id === id)
  if (!place) return { to: { dest: 'today' }, name: 'Overview' }
  return { to: { dest: 'folders', locationId: id, kind: place.kind }, name: place.container.name }
}

/** The slice of `window` the router drives; tests pass a fake. */
export interface Env {
  location: { hash: string; pathname: string; search: string }
  history: {
    state: unknown
    pushState(state: unknown, title: string, url: string): void
    replaceState(state: unknown, title: string, url: string): void
    back(): void
    go(delta: number): void
  }
  dispatchEvent(e: Event): boolean
}

export const ROUTE_EVENT = 'block:route'

/** Moves between routes; `openTask` and `closeTask` keep the Back button honest. */
export function makeRouter(env: Env) {
  const base = () => env.location.pathname + env.location.search
  const current = () => parseRoute(env.location.hash)
  const write = (hash: string, replace: boolean, state: unknown) => {
    if (replace) env.history.replaceState(state, '', base() + hash)
    else env.history.pushState(state, '', base() + hash)
    env.dispatchEvent(new Event(ROUTE_EVENT))
  }
  /** Goes to a place; the open task is closed. */
  function go(to: Partial<Route> & { dest: Dest }, replace = false) {
    const hash = formatRoute(to)
    if (hash === env.location.hash) return
    write(hash, replace, null)
  }
  /** Task entries stacked over the place: 1 for a pushed task, more for opened subtasks. */
  const depth = () => {
    const st = env.history.state as { task?: boolean; depth?: number } | null
    return st?.task === true ? (st.depth ?? 1) : 0
  }
  /**
   * Opens a task over the current place with one history entry, so Back closes it. Moving to
   * another task while one is open replaces that entry instead of stacking more; a subtask
   * (`nested`) stacks one, so Back returns to its parent task.
   */
  function openTask(id: string, nested = false) {
    const cur = current()
    if (cur.taskId === id) return
    const d = depth()
    const stack = cur.taskId === null || (nested && d > 0)
    // A task opened by a link has no entry of its own to go back over (depth 0).
    const next = cur.taskId === null ? 1 : stack ? d + 1 : d
    write(
      formatRoute({ ...cur, taskId: id }),
      !stack,
      next > 0 ? { task: true, depth: next } : null,
    )
  }
  /** Closes the task panel: steps Back over every task entry pushed, else drops it in place. */
  function closeTask() {
    const cur = current()
    if (cur.taskId === null) return
    const d = depth()
    if (d > 0) env.history.go(-d)
    else write(formatRoute({ ...cur, taskId: null }), true, null)
  }
  /** Swaps the shown location or view without adding history (a remembered choice). */
  function patch(p: Partial<Route>) {
    write(formatRoute({ ...current(), ...p }), true, env.history.state)
  }
  return { go, openTask, closeTask, patch, current }
}

export const router =
  typeof window === 'undefined' ? (undefined as never) : makeRouter(window as unknown as Env)
