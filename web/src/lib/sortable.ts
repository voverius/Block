/** Where a dragged or keyed item lands among several lists. */

/** The items of each list, in order; the order of the lists is the left to right one. */
export type Lists = Record<string, string[]>

/** A place in `list`, counted as it looks now; `replace` takes the place of the item there. */
export interface Drop {
  list: string
  index: number
  replace: boolean
}

/** The share of an item at each end that inserts beside it when its middle replaces. */
const EDGE = 0.3

/** Over an item: how far along it the pointer is, from 0 to 1, says what the drop does. */
export function dropOnItem(list: string, index: number, at: number, canReplace: boolean): Drop {
  if (canReplace && at > EDGE && at < 1 - EDGE) return { list, index, replace: true }
  return { list, index: at < 0.5 ? index : index + 1, replace: false }
}

/** The lists after `id` is dropped; an id from outside all lists is added. */
export function applyDrop(lists: Lists, id: string, drop: Drop): Lists {
  const target = lists[drop.list]
  if (!target) return lists
  if (drop.replace && target[drop.index] === id) return lists
  const from = target.indexOf(id)
  const at = from >= 0 && from < drop.index ? drop.index - 1 : drop.index
  const out: Lists = {}
  for (const [name, items] of Object.entries(lists)) out[name] = items.filter((x) => x !== id)
  out[drop.list]!.splice(at, drop.replace ? 1 : 0, id)
  return out
}

export const sameLists = (a: Lists, b: Lists) => JSON.stringify(a) === JSON.stringify(b)

/** An arrow key on an item's grip: up and down within its list, left and right across. */
export function keyDrop(lists: Lists, id: string, key: string): Drop | null {
  const names = Object.keys(lists)
  const n = names.findIndex((name) => lists[name]!.includes(id))
  if (n < 0) return null
  const list = names[n]!
  const i = lists[list]!.indexOf(id)
  if (key === 'ArrowUp' && i > 0) return { list, index: i - 1, replace: false }
  if (key === 'ArrowDown' && i < lists[list]!.length - 1) {
    return { list, index: i + 2, replace: false }
  }
  const side = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0
  const next = side ? names[n + side] : undefined
  if (next === undefined) return null
  return { list: next, index: Math.min(i, lists[next]!.length), replace: false }
}
