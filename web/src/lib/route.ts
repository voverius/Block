/**
 * Hash routes: every destination, location and open task has an address, so a reload keeps the
 * place, links work and the browser or Android Back button steps back through the app.
 *
 *   #/calendar  #/today  #/timer (phones)  #/budget  #/reports  #/settings[/<section>]
 *   #/library[/<page>]
 *   #/desk[/<questionId>]
 *   #/folders[/<kind>/<containerId>[/view/<viewId>]]
 *   any of them followed by /task/<itemId> for the task panel opened over it
 */
import { mayOpen, PAGES, type Dest } from './pages'
import { isOwner } from './person'
import { buildContainerTree, containerKind, type ContainerKind, type ContainerNode } from './tree'
import type { Container } from './types'

export type SettingsAt = 'account' | 'appearance' | 'calendar' | 'labour' | 'sync'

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

/** The pages of Settings in their order, and the page of the app that each belongs to. */
const SECTIONS: { at: SettingsAt; page: Dest }[] = [
  { at: 'account', page: 'settings' },
  { at: 'appearance', page: 'settings' },
  { at: 'calendar', page: 'settings' },
  { at: 'labour', page: 'budget' },
  { at: 'sync', page: 'settings' },
]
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

const partsOf = (hash: string) =>
  hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean).map(dec)
const destIn = (parts: string[]) => PAGES.find((p) => p.dest === parts[0])?.dest

/** The pages of Settings that this person has. */
export const settingsPages = (owner = isOwner): SettingsAt[] =>
  SECTIONS.filter((s) => mayOpen(s.page, owner)).map((s) => s.at)

/** Whether an address leads to a page that this person does not have. */
export function closedPage(hash: string, owner = isOwner): boolean {
  const dest = destIn(partsOf(hash))
  return !!dest && !mayOpen(dest, owner)
}

/** The route of a location hash; anything unknown, or not for this person, lands on Overview. */
export function parseRoute(hash: string, owner = isOwner): Route {
  const parts = partsOf(hash)
  const r: Route = { ...ROOT }
  const t = parts.indexOf('task')
  if (t >= 0) {
    r.taskId = parts[t + 1] ?? null
    parts.splice(t, 2)
  }
  const dest = destIn(parts)
  if (!dest || !mayOpen(dest, owner)) return r
  r.dest = dest
  if (dest === 'settings') {
    r.settingsAt = settingsPages(owner).find((at) => at === parts[1]) ?? null
  }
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

/**
 * Where the `home` setting leads, and its name. A page that this person does not have, the Desk
 * where there is none (`hasDesk`), or a location that is gone or archived, means Overview; `null`
 * containers (not loaded yet) keep the location until that can be told.
 */
export function homeTarget(
  home: string,
  containers: Container[] | null,
  hasDesk: boolean,
  owner = isOwner,
): { to: Partial<Route> & { dest: Dest }; name: string } {
  const overview = { to: { dest: 'today' as const }, name: 'Overview' }
  const page = PAGES.find((p) => p.home === home)
  const there = page && mayOpen(page.dest, owner) && (page.dest !== 'desk' || hasDesk)
  if (page) return there ? { to: { dest: page.dest }, name: page.label } : overview
  const id = home.slice('loc:'.length)
  if (!containers) return { to: { dest: 'folders', locationId: id, kind: 'list' }, name: '' }
  const place = homePlaces(containers).find((p) => p.id === id)
  if (!place) return overview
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
