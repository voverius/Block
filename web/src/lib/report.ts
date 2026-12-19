import { itemSpan } from './calendar'
import type { Container, Item, TimeEntry } from './types'

export const NO_TASK_ID = 'no-task'

export interface Range {
  from: number
  to: number
}

export function overlapMs(aS: number, aE: number, bS: number, bE: number): number {
  return Math.max(0, Math.min(aE, bE) - Math.max(aS, bS))
}

export function entryTrackedMs(entry: TimeEntry, range: Range, now: number): number {
  if (entry.deleted_at !== null) return 0
  return overlapMs(entry.start_at, entry.end_at ?? now, range.from, range.to)
}

export function plannedMs(item: Item, range: Range): number {
  if (item.deleted_at !== null || item.start_at === null || item.due_at === null) return 0
  const span = itemSpan(item)
  if (!span || span.allDay) return 0
  return overlapMs(item.start_at, item.due_at, range.from, range.to)
}

export type RangeKind = 'week' | 'month' | 'year'

export function rangeFor(kind: RangeKind, anchor: number): Range {
  const d = new Date(anchor)
  const y = d.getFullYear()
  const m = d.getMonth()
  if (kind === 'year')
    return { from: new Date(y, 0, 1).getTime(), to: new Date(y + 1, 0, 1).getTime() }
  if (kind === 'month')
    return { from: new Date(y, m, 1).getTime(), to: new Date(y, m + 1, 1).getTime() }
  const back = (d.getDay() + 6) % 7
  const from = new Date(y, m, d.getDate() - back)
  return { from: from.getTime(), to: new Date(y, m, d.getDate() - back + 7).getTime() }
}

export interface ReportNode {
  id: string
  kind: 'container' | 'item'
  name: string
  depth: number
  trackedMs: number
  plannedMs: number
  /** Tracked on the item itself, without subtasks (items only). */
  ownTrackedMs: number
  /** Share of the parent's tracked time (of the grand total for roots). */
  pct: number
  children: ReportNode[]
}

interface Data {
  containers: Container[]
  items: Item[]
  entries: TimeEntry[]
}

export function buildReport(data: Data, range: Range, now: number): ReportNode[] {
  const containers = data.containers.filter((c) => c.deleted_at === null)
  const items = data.items.filter((i) => i.deleted_at === null)
  const cIds = new Set(containers.map((c) => c.id))
  const iIds = new Set(items.map((i) => i.id))

  const tracked = new Map<string, number>()
  let noTaskMs = 0
  for (const e of data.entries) {
    if (e.item_id === null || !iIds.has(e.item_id)) {
      noTaskMs += entryTrackedMs(e, range, now)
      continue
    }
    tracked.set(e.item_id, (tracked.get(e.item_id) ?? 0) + entryTrackedMs(e, range, now))
  }

  const subItems = new Map<string, Item[]>()
  const topItems = new Map<string, Item[]>()
  for (const i of items) {
    if (i.parent_item_id && iIds.has(i.parent_item_id) && i.parent_item_id !== i.id) {
      push(subItems, i.parent_item_id, i)
    } else if (cIds.has(i.container_id)) {
      push(topItems, i.container_id, i)
    }
  }
  const subContainers = new Map<string | null, Container[]>()
  for (const c of containers) {
    const parent = c.parent_id && cIds.has(c.parent_id) ? c.parent_id : null
    push(subContainers, parent, c)
  }

  const itemNode = (i: Item, depth: number, seen: Set<string>): ReportNode => {
    const kids = seen.has(i.id)
      ? []
      : (subItems.get(i.id) ?? []).map((s) => itemNode(s, depth + 1, new Set(seen).add(i.id)))
    const own = tracked.get(i.id) ?? 0
    return finish({
      id: i.id,
      kind: 'item',
      name: i.name,
      depth,
      ownTrackedMs: own,
      trackedMs: own + sum(kids, 'trackedMs'),
      plannedMs: plannedMs(i, range) + sum(kids, 'plannedMs'),
      pct: 0,
      children: kids,
    })
  }
  const containerNode = (c: Container, depth: number, seen: Set<string>): ReportNode => {
    const next = new Set(seen).add(c.id)
    const kids = [
      ...(subContainers.get(c.id) ?? [])
        .filter((s) => !next.has(s.id))
        .map((s) => containerNode(s, depth + 1, next)),
      ...(topItems.get(c.id) ?? []).map((i) => itemNode(i, depth + 1, new Set())),
    ]
    return finish({
      id: c.id,
      kind: 'container',
      name: c.name,
      depth,
      ownTrackedMs: 0,
      trackedMs: sum(kids, 'trackedMs'),
      plannedMs: sum(kids, 'plannedMs'),
      pct: 0,
      children: kids,
    })
  }

  const roots = (subContainers.get(null) ?? []).map((c) => containerNode(c, 0, new Set()))
  roots.push({
    id: NO_TASK_ID,
    kind: 'container',
    name: 'No task',
    depth: 0,
    ownTrackedMs: 0,
    trackedMs: noTaskMs,
    plannedMs: 0,
    pct: 0,
    children: [],
  })
  return finish({
    id: '',
    kind: 'container',
    name: '',
    depth: -1,
    ownTrackedMs: 0,
    trackedMs: sum(roots, 'trackedMs'),
    plannedMs: sum(roots, 'plannedMs'),
    pct: 0,
    children: roots,
  }).children
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const list = m.get(k) ?? []
  list.push(v)
  m.set(k, list)
}

const sum = (nodes: ReportNode[], key: 'trackedMs' | 'plannedMs') =>
  nodes.reduce((a, n) => a + n[key], 0)

/** Drop empty children, order by tracked time and set each child's share. */
function finish(node: ReportNode): ReportNode {
  node.children = node.children
    .filter((c) => c.trackedMs > 0 || c.plannedMs > 0)
    .sort(
      (a, b) =>
        b.trackedMs - a.trackedMs || b.plannedMs - a.plannedMs || a.name.localeCompare(b.name),
    )
  for (const c of node.children) c.pct = node.trackedMs > 0 ? c.trackedMs / node.trackedMs : 0
  return node
}

export function flattenReport(nodes: ReportNode[], expanded: Set<string>): ReportNode[] {
  const out: ReportNode[] = []
  const walk = (list: ReportNode[]) => {
    for (const n of list) {
      out.push(n)
      if (expanded.has(n.id)) walk(n.children)
    }
  }
  walk(nodes)
  return out
}
