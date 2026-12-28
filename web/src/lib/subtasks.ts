interface Kid {
  id: string
  parent_item_id: string | null
  position: number
}

/**
 * Position that puts `id` before or after `targetId` among their common parent's subtasks;
 * null when that leaves the order as it is or the two have different parents.
 */
export function subtaskPosition(
  items: Kid[],
  id: string,
  targetId: string,
  zone: 'before' | 'after',
): number | null {
  const moving = items.find((i) => i.id === id)
  const target = items.find((i) => i.id === targetId)
  if (!moving || !target || id === targetId || moving.parent_item_id !== target.parent_item_id) {
    return null
  }
  const sibs = items
    .filter((i) => i.parent_item_id === target.parent_item_id)
    .sort((a, b) => a.position - b.position)
  const rest = sibs.filter((i) => i.id !== id)
  const at = rest.findIndex((i) => i.id === targetId) + (zone === 'after' ? 1 : 0)
  if (at === sibs.indexOf(moving)) return null
  const before = rest[at - 1]
  const after = rest[at]
  if (before && after) return (before.position + after.position) / 2
  if (before) return before.position + 1
  return after ? after.position - 1 : 1
}

interface Task {
  id: string
  parent_item_id: string | null
  container_id: string
  status: string
  archived: number
  deleted_at: number | null
}

const shown = (i: Task) => i.deleted_at === null && !i.archived

/** True when `parentId` is `id` itself or one of its subtasks, at any depth. */
export function wouldCycle(items: Task[], id: string, parentId: string): boolean {
  const byId = new Map(items.map((i) => [i.id, i]))
  const seen = new Set<string>()
  for (
    let cur: string | null = parentId;
    cur !== null;
    cur = byId.get(cur)?.parent_item_id ?? null
  ) {
    if (cur === id) return true
    if (seen.has(cur)) return false
    seen.add(cur)
  }
  return false
}

/** Tasks of the same list that `id` can become a subtask of: never itself or its subtasks. */
export function parentCandidates<T extends Task>(items: T[], id: string): T[] {
  const me = items.find((i) => i.id === id)
  if (!me) return []
  return items.filter(
    (i) => shown(i) && i.container_id === me.container_id && !wouldCycle(items, id, i.id),
  )
}

export interface Progress {
  done: number
  total: number
  open: number
}

/** Closed and total subtasks below `parentId`, nested ones included. */
export function subtaskProgress<T extends Task>(
  items: T[],
  parentId: string,
  isClosed: (status: T['status']) => boolean,
): Progress {
  const kids = new Map<string, T[]>()
  for (const i of items) {
    if (!shown(i) || i.parent_item_id === null) continue
    const list = kids.get(i.parent_item_id)
    if (list) list.push(i)
    else kids.set(i.parent_item_id, [i])
  }
  let done = 0
  let total = 0
  const seen = new Set<string>([parentId])
  const walk = (id: string) => {
    for (const k of kids.get(id) ?? []) {
      if (seen.has(k.id)) continue
      seen.add(k.id)
      total += 1
      if (isClosed(k.status)) done += 1
      walk(k.id)
    }
  }
  walk(parentId)
  return { done, total, open: total - done }
}
