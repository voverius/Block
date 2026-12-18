import { isClosed } from './calendar'
import { containerLabel } from './tree'
import type { Container, Item } from './types'

export interface Partition {
  unscheduled: Item[]
  overdue: Item[]
}

/** Right panel lists: undated tasks (closed ones too, as ClickUp) and open overdue tasks. */
export function partitionTasks(items: Item[], scope: Set<string> | null, now: number): Partition {
  const unscheduled: Item[] = []
  const overdue: Item[] = []
  for (const i of items) {
    if (i.deleted_at !== null || i.archived || (scope && !scope.has(i.container_id))) continue
    if (i.start_at === null && i.due_at === null) unscheduled.push(i)
    else if (i.due_at !== null && i.due_at < now && !isClosed(i.status)) overdue.push(i)
  }
  return { unscheduled, overdue }
}

export type SortKey = 'status' | 'name' | 'created' | 'priority'
const STATUS_ORDER: Record<string, number> = { todo: 0, in_progress: 1, complete: 2, cancelled: 3 }

export function sortTasks(list: Item[], key: SortKey, dir: 'asc' | 'desc'): Item[] {
  const name = (a: Item, b: Item) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())
  const cmp = (a: Item, b: Item): number => {
    if (key === 'name') return name(a, b)
    if (key === 'created') return a.created_at - b.created_at || name(a, b)
    if (key === 'priority') return (a.priority ?? 9) - (b.priority ?? 9) || name(a, b)
    return (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9) || name(a, b)
  }
  const s = dir === 'asc' ? 1 : -1
  return [...list].sort((a, b) => s * cmp(a, b))
}

export interface Hit {
  kind: 'item' | 'container'
  id: string
  label: string
  hint: string
}

/** Command palette search over live tasks and containers. Every word must match. */
export function searchAll(
  query: string,
  items: Item[],
  containers: Container[],
  limit = 30,
): Hit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const liveC = containers.filter((c) => c.deleted_at === null)
  const score = (text: string): number | null => {
    const t = text.toLowerCase()
    if (!words.every((w) => t.includes(w))) return null
    return t.startsWith(words[0]!) ? 0 : t.includes(` ${words[0]!}`) ? 1 : 2
  }
  const out: { hit: Hit; s: number }[] = []
  for (const c of liveC) {
    const s = score(c.name)
    if (s !== null) {
      const path = containerLabel(liveC, c.id)
      out.push({ s: s - 0.5, hit: { kind: 'container', id: c.id, label: c.name, hint: path } })
    }
  }
  const byId = new Map(liveC.map((c) => [c.id, c]))
  for (const i of items) {
    if (i.deleted_at !== null || !byId.has(i.container_id)) continue
    const s = score(i.name)
    if (s !== null) {
      out.push({
        s,
        hit: { kind: 'item', id: i.id, label: i.name, hint: containerLabel(liveC, i.container_id) },
      })
    }
  }
  return out
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map((o) => o.hit)
}
