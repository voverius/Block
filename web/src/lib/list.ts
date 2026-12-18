import { STATUSES } from './status'
import type { Item, Status } from './types'

export interface ListNode {
  item: Item
  children: ListNode[]
  count: number
}
export interface StatusGroup {
  status: Status
  roots: ListNode[]
}

const byPosition = (a: Item, b: Item) => a.position - b.position || a.name.localeCompare(b.name)

/** ClickUp list grouping: top level tasks by status (picker order), subtasks nested below. */
export function groupByStatus(rows: Item[]): StatusGroup[] {
  const ids = new Set(rows.map((r) => r.id))
  const kids = new Map<string, Item[]>()
  for (const r of rows) {
    if (r.parent_item_id && ids.has(r.parent_item_id)) {
      kids.set(r.parent_item_id, [...(kids.get(r.parent_item_id) ?? []), r])
    }
  }
  const build = (item: Item, depth: number): ListNode => {
    const children =
      depth > 12 ? [] : (kids.get(item.id) ?? []).sort(byPosition).map((k) => build(k, depth + 1))
    return { item, children, count: children.reduce((n, c) => n + 1 + c.count, 0) }
  }
  const roots = rows.filter((r) => !r.parent_item_id || !ids.has(r.parent_item_id)).sort(byPosition)
  return STATUSES.map((s) => ({
    status: s.key,
    roots: roots.filter((r) => r.status === s.key).map((r) => build(r, 0)),
  })).filter((g) => g.roots.length > 0)
}
