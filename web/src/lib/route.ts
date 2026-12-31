/**
 * Hash routes: every destination, location and open task has an address, so a reload keeps the
 * place, links work and the browser or Android Back button steps back through the app.
 *
 *   #/calendar  #/today  #/timer (phones)  #/budget  #/reports  #/settings[/<section>]
 *   #/library[/<page>]
 *   #/desk[/<questionId>]
 *   #/folders[/<kind>/<containerId>[/view/<viewId>]]
 *   #/sports[/workouts[/new|/<templateId>[/edit]]|/history|/log/<workoutId>|/done/<workoutId>]
 *   #/sports/exercises[/<exerciseId>]
 *   #/food[/day/<date>|/recipes|/new|/plan|/library|/dishes|
 *        /yolo/<date>|/new/<date>]
 *   #/food/recipe|edit|cook|entry/<id>
 *   any of them followed by /task/<itemId> for the task panel opened over it
 */
import { mayOpen, PAGES, type Dest } from './pages'
import { isOwner } from './person'
import { buildContainerTree, containerKind, type ContainerKind, type ContainerNode } from './tree'
import type { Container } from './types'

export type SettingsAt = 'calendar' | 'labour' | 'sync' | 'account'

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
/** The full-screen pages of Sports; null is the Sports screen itself. */
export type SportsPage =
  'workouts' | 'new' | 'view' | 'edit' | 'history' | 'log' | 'done' | 'exercises' | 'exercise'
/** The pages under the Food screen; `day`, `yolo`: a past day and its yolo figure. */
export type FoodPage =
  | 'day'
  | 'recipes'
  | 'new'
  | 'recipe'
  | 'edit'
  | 'cook'
  | 'entry'
  | 'yolo'
  | 'plan'
  | 'library'
  | 'dishes'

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
  sportsPage: SportsPage | null
  workoutId: string | null
  /** The workout template of `view` and `edit`. */
  templateId: string | null
  exerciseId: string | null
  foodPage: FoodPage | null
  /** The recipe, meal, entry or date of the Food page. */
  foodId: string | null
}

/** The sections of Settings that have an address, and the page that one belongs to. */
const SECTIONS: { at: SettingsAt; page: Dest }[] = [
  { at: 'calendar', page: 'settings' },
  { at: 'labour', page: 'budget' },
  { at: 'sync', page: 'settings' },
  { at: 'account', page: 'settings' },
]
const KINDS = ['space', 'folder', 'list']
const FOOD_ALONE: FoodPage[] = ['recipes', 'new', 'plan', 'library', 'dishes']
const FOOD_WITH_ID: FoodPage[] = ['day', 'new', 'recipe', 'edit', 'cook', 'entry', 'yolo']

export const ROOT: Route = {
  dest: 'today',
  locationId: null,
  kind: 'list',
  viewId: null,
  settingsAt: null,
  libraryAt: null,
  deskAt: null,
  taskId: null,
  sportsPage: null,
  workoutId: null,
  templateId: null,
  exerciseId: null,
  foodPage: null,
  foodId: null,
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
    const section = SECTIONS.find((s) => s.at === parts[1])
    if (section && mayOpen(section.page, owner)) r.settingsAt = section.at
  }
  if (dest === 'library') r.libraryAt = LIBRARY_PAGES.find((p) => p === parts[1]) ?? null
  if (dest === 'desk') r.deskAt = parts[1] ?? null
  if (dest === 'sports') {
    // `choose` is the old address of the Workouts page.
    if (parts[1] === 'choose') r.sportsPage = 'workouts'
    if (parts[1] === 'history') r.sportsPage = 'history'
    if (parts[1] === 'workouts') {
      r.sportsPage = 'workouts'
      if (parts[2] === 'new') r.sportsPage = 'new'
      else if (parts[2]) {
        r.sportsPage = parts[3] === 'edit' ? 'edit' : 'view'
        r.templateId = parts[2]
      }
    }
    if (parts[1] === 'exercises') {
      r.sportsPage = parts[2] ? 'exercise' : 'exercises'
      r.exerciseId = parts[2] ?? null
    }
    if ((parts[1] === 'log' || parts[1] === 'done') && parts[2]) {
      r.sportsPage = parts[1]
      r.workoutId = parts[2]
    }
  }
  if (dest === 'food') {
    const alone = FOOD_ALONE.find((p) => p === parts[1])
    const withId = FOOD_WITH_ID.find((p) => p === parts[1])
    if (alone) r.foodPage = alone
    if (withId && parts[2]) {
      r.foodPage = withId
      r.foodId = parts[2]
    }
  }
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
  if (r.dest === 'sports' && r.sportsPage) {
    const page = r.sportsPage
    if (page === 'log' || page === 'done' || page === 'history') {
      path += `/${page}`
      if (r.workoutId) path += `/${e(r.workoutId)}`
    } else if (page === 'exercises' || page === 'exercise') {
      path += '/exercises'
      if (page === 'exercise' && r.exerciseId) path += `/${e(r.exerciseId)}`
    } else {
      path += '/workouts'
      if (page === 'new') path += '/new'
      if ((page === 'view' || page === 'edit') && r.templateId) path += `/${e(r.templateId)}`
      if (page === 'edit') path += '/edit'
    }
  }
  if (r.dest === 'food' && r.foodPage) {
    path += `/${r.foodPage}`
    if (r.foodId) path += `/${e(r.foodId)}`
  }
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
  /** What an entry remembers: the address it was pushed from, if it was pushed here. */
  const entry = () =>
    env.history.state as {
      task?: boolean
      depth?: number
      from?: string
      blockLayer?: number
    } | null
  const origin = (from: string | undefined) => (from === undefined ? null : { from })
  /** Goes to a place; the open task is closed. */
  function go(to: Partial<Route> & { dest: Dest }, replace = false) {
    const hash = formatRoute(to)
    if (hash === env.location.hash) return
    write(hash, replace, origin(replace ? entry()?.from : env.location.hash))
  }
  /** Leaves a pop-up that is closing for a place: the place takes over the pop-up's entry. */
  function goFromPopup(to: Partial<Route> & { dest: Dest }) {
    if (entry()?.blockLayer === undefined) go(to)
    else write(formatRoute(to), true, origin(env.location.hash))
  }
  /** Returns to a place after finishing on a page: back if it lies behind, else in place. */
  function backTo(to: Partial<Route> & { dest: Dest }) {
    if (entry()?.from === formatRoute(to)) env.history.back()
    else go(to, true)
  }
  /** A page's back arrow: where this page was opened from, else `fallback`. */
  function back(fallback: () => void) {
    const from = entry()?.from
    if (from !== undefined && from !== env.location.hash) env.history.back()
    else fallback()
  }
  /** Task entries stacked over the place: 1 for a pushed task, more for opened subtasks. */
  const depth = () => {
    const st = entry()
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
    const from = origin(stack ? env.location.hash : entry()?.from)
    write(
      formatRoute({ ...cur, taskId: id }),
      !stack,
      next > 0 ? { task: true, depth: next, ...from } : from,
    )
  }
  /** Closes the task panel: steps Back over every task entry pushed, else drops it in place. */
  function closeTask() {
    const cur = current()
    if (cur.taskId === null) return
    const d = depth()
    if (d > 0) env.history.go(-d)
    else write(formatRoute({ ...cur, taskId: null }), true, origin(entry()?.from))
  }
  /** Swaps the shown location or view without adding history (a remembered choice). */
  function patch(p: Partial<Route>) {
    write(formatRoute({ ...current(), ...p }), true, env.history.state)
  }
  return { go, goFromPopup, backTo, back, openTask, closeTask, patch, current }
}

export const router =
  typeof window === 'undefined' ? (undefined as never) : makeRouter(window as unknown as Env)
