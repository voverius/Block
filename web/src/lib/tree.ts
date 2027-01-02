import { fixedRanks } from './fixedLists'
import type { Container } from './types'

const live = (c: Container) => c.deleted_at === null

export type ContainerKind = 'space' | 'folder' | 'list'

export function containerKind(c: Container, hasKids: boolean): ContainerKind {
  return c.parent_id === null ? 'space' : (c.source_kind ?? (hasKids ? 'folder' : 'list'))
}

/** A list's colour: its own, else its space's; null for an unknown id (design-r8 C12). */
export function listColor(containers: Container[], id: string): string | null {
  const own = containers.find((c) => c.id === id)
  return own ? (own.color ?? spaceOf(containers, id)?.color ?? null) : null
}

/** Spaces hold folders and lists, folders hold lists, lists hold only tasks. */
export function canCreate(parent: ContainerKind, child: 'folder' | 'list'): boolean {
  return parent === 'space' || (parent === 'folder' && child === 'list')
}

export interface Contents {
  folders: number
  lists: number
  tasks: number
}

/** What deleting a container takes with it: live folders, lists and tasks below (and in) it. */
export function containerContents(
  containers: Container[],
  items: { container_id: string; deleted_at: number | null }[],
  id: string,
): Contents {
  const liveAll = containers.filter(live)
  const below = [...descendantIds(liveAll, id)]
  const parents = new Set(liveAll.map((x) => x.parent_id))
  const out: Contents = { folders: 0, lists: 0, tasks: 0 }
  for (const cid of below) {
    const x = liveAll.find((y) => y.id === cid)!
    if (containerKind(x, parents.has(x.id)) === 'folder') out.folders += 1
    else out.lists += 1
  }
  const holders = new Set([id, ...below])
  out.tasks = items.filter((i) => i.deleted_at === null && holders.has(i.container_id)).length
  return out
}

export function spaceOf(containers: Container[], id: string): Container | undefined {
  const byId = new Map(containers.map((c) => [c.id, c]))
  let cur = byId.get(id)
  const seen = new Set<string>()
  while (cur && cur.parent_id && !seen.has(cur.id)) {
    seen.add(cur.id)
    const next = byId.get(cur.parent_id)
    if (!next) break
    cur = next
  }
  return cur
}

export function descendantIds(containers: Container[], id: string): Set<string> {
  const out = new Set<string>()
  const queue = [id]
  while (queue.length) {
    const cur = queue.pop()!
    for (const c of containers) {
      if (c.parent_id === cur && !out.has(c.id)) {
        out.add(c.id)
        queue.push(c.id)
      }
    }
  }
  return out
}

/** The lists whose tasks may be all day: the compulsory ones and, for a folder, all below it. */
export function allDayLists(containers: Container[]): Set<string> {
  const out = new Set<string>()
  for (const id of fixedRanks(containers).keys()) {
    out.add(id)
    descendantIds(containers, id).forEach((d) => out.add(d))
  }
  return out
}

/** Whether the person has a space at all, an archived one too. */
export function hasSpaces(containers: Container[]): boolean {
  return containers.some((c) => c.parent_id === null && live(c))
}

/**
 * A space or folder without a list anywhere below, so no task can be added in it. Archived
 * lists count: their tasks still show there.
 */
export function lacksLists(containers: Container[], id: string): boolean {
  const alive = liveContainerIds(containers)
  const here = containers.find((c) => c.id === id)
  if (!here || !alive.has(id) || here.archived) return false
  const parents = new Set(containers.filter(live).map((c) => c.parent_id))
  const kindOf = (c: Container) => containerKind(c, parents.has(c.id))
  if (kindOf(here) === 'list') return false
  const below = descendantIds(containers, id)
  return !containers.some((c) => below.has(c.id) && alive.has(c.id) && kindOf(c) === 'list')
}

/** Ids from the top level space down to the container. */
export function containerPath(containers: Container[], id: string): string[] {
  const byId = new Map(containers.map((c) => [c.id, c]))
  const path: string[] = []
  let cur = byId.get(id)
  while (cur && !path.includes(cur.id)) {
    path.unshift(cur.id)
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined
  }
  return path
}

export interface ContainerNode {
  container: Container
  children: ContainerNode[]
}

const byOrder = (a: Container, b: Container) =>
  a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/**
 * The explorer tree, with the compulsory lists first in their space. Deleted, archived and ClickUp-hidden containers never appear, nor
 * anything below them.
 */
export function buildContainerTree(containers: Container[]): ContainerNode[] {
  const out = unpickableIds(containers)
  const visible = containers.filter((c) => !out.has(c.id))
  const kids = new Map<string | null, Container[]>()
  for (const c of visible) {
    const list = kids.get(c.parent_id) ?? []
    list.push(c)
    kids.set(c.parent_id, list)
  }
  const ranks = fixedRanks(visible)
  const rank = (c: Container) => ranks.get(c.id) ?? Infinity
  const isFolder = (c: Container) =>
    c.parent_id !== null && (c.source_kind === 'folder' || (kids.get(c.id)?.length ?? 0) > 0)
  const build = (parent: string | null): ContainerNode[] =>
    (kids.get(parent) ?? [])
      .sort(
        (a, b) =>
          (rank(a) === rank(b) ? 0 : rank(a) - rank(b)) ||
          Number(isFolder(b)) - Number(isFolder(a)) ||
          byOrder(a, b),
      )
      .map((container) => ({ container, children: build(container.id) }))
  return build(null)
}

/** Archived containers and everything below them. */
export function archivedIds(containers: Container[]): Set<string> {
  const out = new Set<string>()
  for (const c of containers) {
    if (c.archived && c.deleted_at === null) {
      out.add(c.id)
      descendantIds(containers, c.id).forEach((d) => out.add(d))
    }
  }
  return out
}

/**
 * Containers pickers and search never offer: deleted, archived or ClickUp-hidden ones and
 * everything below them.
 */
export function unpickableIds(containers: Container[]): Set<string> {
  const out = archivedIds(containers)
  for (const c of containers) {
    if (c.deleted_at !== null || c.hidden) {
      out.add(c.id)
      descendantIds(containers, c.id).forEach((d) => out.add(d))
    }
  }
  return out
}

/** Where container `id` may move into: pickable containers other than it and its descendants. */
export function moveTargets(containers: Container[], id: string): Container[] {
  const out = unpickableIds(containers)
  out.add(id)
  descendantIds(containers, id).forEach((d) => out.add(d))
  return containers.filter((c) => !out.has(c.id))
}

export type DropPlace = 'before' | 'after' | 'inside'
export interface Reposition {
  id: string
  parent_id: string | null
  position: number
}

/**
 * Changes needed to drop `dragId` next to or into `targetId`: the dragged container plus any
 * sibling whose position shifts. Null when the drop is not allowed, as for a compulsory list; empty when nothing changes.
 */
export function planMove(
  containers: Container[],
  dragId: string,
  targetId: string,
  place: DropPlace,
): Reposition[] | null {
  const live_ = containers.filter(live)
  const drag = live_.find((c) => c.id === dragId)
  const target = live_.find((c) => c.id === targetId)
  if (!drag || !target || dragId === targetId) return null
  if (descendantIds(live_, dragId).has(targetId) || fixedRanks(live_).has(dragId)) return null
  const parent = place === 'inside' ? target.id : target.parent_id
  const dragIsSpace = drag.parent_id === null
  if ((parent === null) !== dragIsSpace) return null
  const sibs = live_.filter((c) => c.parent_id === parent && c.id !== dragId).sort(byOrder)
  const at =
    place === 'inside'
      ? sibs.length
      : sibs.findIndex((c) => c.id === targetId) + (place === 'after' ? 1 : 0)
  const order = [...sibs.slice(0, at), drag, ...sibs.slice(at)]
  const out: Reposition[] = []
  order.forEach((c, i) => {
    const position = i + 1
    if (c.parent_id !== parent || c.position !== position) {
      out.push({ id: c.id, parent_id: parent, position })
    }
  })
  return out
}

/** Containers that are not deleted and have no deleted ancestor. */
export function liveContainerIds(containers: Container[]): Set<string> {
  const dead = new Set<string>()
  for (const c of containers) {
    if (!live(c)) {
      dead.add(c.id)
      descendantIds(containers, c.id).forEach((d) => dead.add(d))
    }
  }
  return new Set(containers.filter((c) => !dead.has(c.id)).map((c) => c.id))
}

export function containerLabel(containers: Container[], id: string): string {
  const byId = new Map(containers.map((c) => [c.id, c]))
  return containerPath(containers, id)
    .map((p) => byId.get(p)?.name ?? '')
    .join(' / ')
}
