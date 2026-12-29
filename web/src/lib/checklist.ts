export interface CItem {
  id: string
  parent_id: string | null
  position: number
  resolved: 0 | 1
  name: string
}

const siblings = <T extends CItem>(items: T[], parent: string | null) =>
  items.filter((i) => i.parent_id === parent).sort((a, b) => a.position - b.position)

/** Depth-first rows, siblings ordered by position. */
export function flatten<T extends CItem>(items: T[]): { item: T; depth: number }[] {
  const out: { item: T; depth: number }[] = []
  const walk = (parent: string | null, depth: number) => {
    for (const item of siblings(items, parent)) {
      out.push({ item, depth })
      walk(item.id, depth + 1)
    }
  }
  walk(null, 0)
  return out
}

export function progress(items: CItem[]): { done: number; total: number } {
  return { done: items.filter((i) => i.resolved).length, total: items.length }
}

/**
 * Parent and position for `id` dropped at `index` among the new parent's other children.
 * Null when the target is the item itself or one of its descendants.
 */
export function moveTarget(
  items: CItem[],
  id: string,
  parent: string | null,
  index: number,
): { parent_id: string | null; position: number } | null {
  for (let p = parent; p !== null;) {
    if (p === id) return null
    p = items.find((i) => i.id === p)?.parent_id ?? null
  }
  const sibs = siblings(items, parent).filter((i) => i.id !== id)
  const before = sibs[index - 1]
  const after = sibs[index]
  let position: number
  if (before && after) position = (before.position + after.position) / 2
  else if (before) position = before.position + 1
  else if (after) position = after.position - 1
  else position = 1
  return { parent_id: parent, position }
}

/**
 * The parent of the item being added after Tab (`in`: under the last item at its level) or
 * Shift+Tab (`out`: one level up). Null is the top level.
 */
export function newItemParent(
  items: CItem[],
  parent: string | null,
  dir: 'in' | 'out',
): string | null {
  if (dir === 'out') {
    return parent === null ? null : (items.find((i) => i.id === parent)?.parent_id ?? null)
  }
  return siblings(items, parent).at(-1)?.id ?? parent
}
