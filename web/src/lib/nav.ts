/**
 * The navigation as each person arranges it: groups of pages, parts of the Library and pinned
 * locations. The desktop rail shows every group and the phone's bar the first four. Items are
 * written as
 *   `today`, `calendar`, ... (the `dest` of a page), `library/books` and `library/tv`, `routines`,
 *   and `loc:<containerId>` for a space, folder or list
 */
import { mayOpen, PAGES, type Dest } from './pages'
import type { LibraryPage, Route } from './route'

export interface NavGroup {
  id: string
  /** Empty: the group is called what its first item is called, and shows its icon. */
  name: string
  icon: string
  items: string[]
}
export interface NavLayout {
  groups: NavGroup[]
  /** Pages taken out on purpose. A page in neither place is new, and shows at the end. */
  hidden: string[]
}

/** Nothing arranged yet: the default of this version applies. */
export const NO_NAV: NavLayout = { groups: [], hidden: [] }
export const isNoNav = (nav: NavLayout) => !nav.groups.length && !nav.hidden.length

/** How many groups fit in the phone's bar beside the logo. */
export const BAR_GROUPS = 4

const DESTS = PAGES.filter((p) => p.place !== 'foot').map((p) => p.dest as string)
/** What everyone has somewhere unless they take it out. */
const STANDARD = [...DESTS, 'routines']
/** Offered, but only shown to who asks for it. */
export const LIBRARY_PARTS = ['library/books', 'library/tv'] as const

const isItem = (v: unknown): v is string =>
  typeof v === 'string' &&
  (STANDARD.includes(v) || (LIBRARY_PARTS as readonly string[]).includes(v) || /^loc:./.test(v))

const pageOf = (item: string) => PAGES.find((p) => p.dest === item.split('/')[0])

/** On the desktop the timer is a popover and the routines are a card of the Overview. */
export const phoneOnly = (item: string) => item === 'routines' || pageOf(item)?.place === 'phone'

/** Whether an item can be shown to this person here. */
export function mayShow(
  item: string,
  has: { desk: boolean; location: (id: string) => boolean; owner?: boolean },
): boolean {
  if (item.startsWith('loc:')) return has.location(item.slice(4))
  if (item === 'routines') return true
  const dest = item.split('/')[0] as Dest
  return mayOpen(dest, has.owner) && (dest !== 'desk' || has.desk)
}

const lone = (item: string): NavGroup => ({ id: item, name: '', icon: '', items: [item] })

/** The owner has enough pages for groups; anyone else's fit side by side. */
export const defaultNav = (owner: boolean): NavLayout => ({
  groups: owner
    ? [
        { id: 'plan', name: 'Plan', icon: 'calendar', items: ['today', 'calendar', 'folders'] },
        lone('timer'),
        { id: 'money', name: 'Money', icon: 'wallet', items: ['budget', 'reports'] },
        lone('library'),
        lone('desk'),
        lone('routines'),
      ]
    : ['today', 'calendar', 'folders', 'timer', 'routines'].map(lone),
  hidden: [],
})

/** A stored arrangement with everything unreadable left out and every item in one place only. */
export function normalizeNav(raw: unknown): NavLayout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const seen = new Set<string>()
  const items = (v: unknown) =>
    (Array.isArray(v) ? v : []).filter(isItem).filter((i) => !seen.has(i) && !!seen.add(i))
  const ids = new Set<string>()
  const groups = (Array.isArray(r.groups) ? r.groups : []).flatMap((g: unknown): NavGroup[] => {
    const { id, name, icon, items: own } = (g ?? {}) as Record<string, unknown>
    if (typeof id !== 'string' || !id || ids.has(id)) return []
    ids.add(id)
    return [
      {
        id,
        name: typeof name === 'string' ? name.slice(0, 40) : '',
        icon: typeof icon === 'string' ? icon : '',
        items: items(own),
      },
    ]
  })
  const hidden = items(r.hidden)
  return groups.length || hidden.length ? { groups, hidden } : NO_NAV
}

/** What applies: the person's arrangement with the pages it does not know, or the default. */
export function fullNav(stored: NavLayout, owner: boolean): NavLayout {
  if (isNoNav(stored)) return defaultNav(owner)
  const known = new Set([...stored.hidden, ...stored.groups.flatMap((g) => g.items)])
  const parts = LIBRARY_PARTS.some((p) => known.has(p))
  const added = STANDARD.filter(
    (i) => !known.has(i) && (i === 'routines' || mayOpen(i as Dest, owner)),
  ).filter((i) => !(i === 'library' && parts))
  const taken = new Set(stored.groups.map((g) => g.id))
  return {
    ...stored,
    groups: [
      ...stored.groups,
      ...added.map((i) => ({ ...lone(i), id: taken.has(i) ? `${i}-page` : i })),
    ],
  }
}

/** The groups with only the items that `show` lets through, and no empty ones. */
export const shownGroups = (nav: NavLayout, show: (item: string) => boolean): NavGroup[] =>
  nav.groups.map((g) => ({ ...g, items: g.items.filter(show) })).filter((g) => g.items.length > 0)

/** The phone's bar: the first groups, without a page of its own that the logo opens already. */
export const barGroups = (shown: NavGroup[], home: string | null): NavGroup[] =>
  shown.filter((g) => !(g.items.length === 1 && g.items[0] === home)).slice(0, BAR_GROUPS)

/** The item of the `home` setting, and the setting of an item; null where there is none. */
export const itemOfHome = (home: string): string | null =>
  home.startsWith('loc:') ? home : (PAGES.find((p) => p.home === home)?.dest ?? null)
export const homeOfItem = (item: string): string | null =>
  item.startsWith('loc:') ? item : (PAGES.find((p) => p.dest === item)?.home ?? null)

export const libraryPart = (page: LibraryPage | null): (typeof LIBRARY_PARTS)[number] | null =>
  page === 'ranking'
    ? null
    : page?.startsWith('tv') || page === 'watched'
      ? 'library/tv'
      : 'library/books'

/**
 * The one item that is current: the most exact of those shown. `path` leads from the space to the
 * open location, so a list lights itself, else the pinned folder or space it is in, else Folders.
 */
export function activeItem(
  shown: readonly string[],
  route: Pick<Route, 'dest' | 'libraryAt'>,
  path: string[],
): string | null {
  const has = (i: string | null | undefined) => (i && shown.includes(i) ? i : null)
  if (route.dest === 'folders') {
    const pinned = [...path].reverse().find((id) => shown.includes(`loc:${id}`))
    return pinned ? `loc:${pinned}` : has('folders')
  }
  if (route.dest === 'library') {
    return has(libraryPart(route.libraryAt)) ?? has('library') ?? null
  }
  return has(route.dest)
}

const without = (nav: NavLayout, item: string): NavLayout => ({
  groups: nav.groups.map((g) => ({ ...g, items: g.items.filter((i) => i !== item) })),
  hidden: nav.hidden.filter((i) => i !== item),
})

/** `next` without the group that `item` left empty, when nobody named it. */
function tidy(was: NavLayout, next: NavLayout, item: string): NavLayout {
  const from = was.groups.find((g) => g.items.includes(item))
  return {
    ...next,
    groups: next.groups.filter((g) => g.id !== from?.id || g.name || g.icon || g.items.length > 0),
  }
}

const insert = <T>(list: T[], at: number, v: T): T[] =>
  at < 0 ? [...list, v] : [...list.slice(0, at), v, ...list.slice(at)]

/** Puts an item into a group, before another one or at its end. */
export function placeItem(
  nav: NavLayout,
  item: string,
  group: string,
  before: string | null = null,
): NavLayout {
  if (before === item) return nav
  const rest = without(nav, item)
  const groups = rest.groups.map((g) =>
    g.id === group
      ? { ...g, items: insert(g.items, before ? g.items.indexOf(before) : -1, item) }
      : g,
  )
  return tidy(nav, { ...rest, groups }, item)
}

/** Takes an item out. A pinned location leaves nothing behind; a page is remembered as hidden. */
export function hideItem(nav: NavLayout, item: string): NavLayout {
  const rest = tidy(nav, without(nav, item), item)
  return STANDARD.includes(item) ? { ...rest, hidden: [...rest.hidden, item] } : rest
}

/** Shows an item in a group of its own: a page in its usual order, anything else at the end. */
export const showItem = (nav: NavLayout, item: string, id: string): NavLayout => {
  const rest = without(nav, item)
  const order = STANDARD.indexOf(item.split('/')[0]!)
  const later = (g: NavGroup) =>
    g.items.length > 0 && g.items.every((i) => STANDARD.indexOf(i.split('/')[0]!) > order)
  const at = order < 0 ? -1 : rest.groups.findIndex(later)
  return { ...rest, groups: insert(rest.groups, at, { ...lone(item), id }) }
}

export function placeGroup(nav: NavLayout, id: string, before: string | null): NavLayout {
  const group = nav.groups.find((g) => g.id === id)
  if (!group || before === id) return nav
  const rest = nav.groups.filter((g) => g.id !== id)
  const at = before ? rest.findIndex((g) => g.id === before) : -1
  return { ...nav, groups: insert(rest, at, group) }
}

export const editGroup = (
  nav: NavLayout,
  id: string,
  patch: Partial<Pick<NavGroup, 'name' | 'icon'>>,
): NavLayout => ({
  ...nav,
  groups: nav.groups.map((g) => (g.id === id ? { ...g, ...patch } : g)),
})

export const addGroup = (nav: NavLayout, id: string, name: string): NavLayout => ({
  ...nav,
  groups: [...nav.groups, { id, name, icon: '', items: [] }],
})

/** Deletes a group and takes out what it held. */
export function removeGroup(nav: NavLayout, id: string): NavLayout {
  const items = nav.groups.find((g) => g.id === id)?.items ?? []
  const rest = items.reduce(hideItem, nav)
  return { ...rest, groups: rest.groups.filter((g) => g.id !== id) }
}

/**
 * One step up or down with the keys: past its neighbour, or into the next group over the edge.
 * `shown` is what the person sees, so a page that is not there for them is never in the way.
 */
export function stepItem(
  nav: NavLayout,
  item: string,
  by: -1 | 1,
  show: (item: string) => boolean,
): NavLayout {
  const at = nav.groups.findIndex((g) => g.items.includes(item))
  const group = nav.groups[at]
  if (!group) return nav
  const seen = group.items.filter(show)
  const i = seen.indexOf(item)
  if (by < 0 && i > 0) return placeItem(nav, item, group.id, seen[i - 1])
  if (by > 0 && i < seen.length - 1) return placeItem(nav, item, group.id, seen[i + 2] ?? null)
  const next = nav.groups[at + by]
  if (!next) return nav
  return placeItem(nav, item, next.id, by > 0 ? (next.items.find(show) ?? null) : null)
}
