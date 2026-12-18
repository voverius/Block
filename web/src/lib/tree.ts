import type { Container } from './types'

const live = (c: Container) => c.deleted_at === null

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

export function buildContainerTree(containers: Container[], showArchived: boolean): ContainerNode[] {
  const visible = containers.filter((c) => live(c) && (showArchived || !c.archived))
  const kids = new Map<string | null, Container[]>()
  for (const c of visible) {
    const list = kids.get(c.parent_id) ?? []
    list.push(c)
    kids.set(c.parent_id, list)
  }
  const build = (parent: string | null): ContainerNode[] =>
    (kids.get(parent) ?? []).sort(byOrder).map((container) => ({
      container, children: build(container.id),
    }))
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
