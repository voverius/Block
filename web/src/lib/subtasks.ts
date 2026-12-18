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
