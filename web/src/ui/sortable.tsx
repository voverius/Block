/**
 * Sorting across several lists by mouse, long press or the arrow keys on an item's grip.
 *
 *   const sort = useSortable({ lists, onDrop: (id, drop) => save(applyDrop(lists, id, drop)) })
 *   <ul {...sort.list('left')}>
 *     <li {...sort.item(id, name)}><button {...sort.grip(id, name)}><Grip /></button></li>
 *   </ul>
 *   <DragGhost drag={sort.drag} />
 *
 * `source` makes something outside the lists draggable into them. Its id must not be one of
 * theirs; it reaches `onDrop` as given.
 */
import { useRef, useState, type KeyboardEvent } from 'react'
import { applyDrop, dropOnItem, keyDrop, sameLists, type Drop, type Lists } from '../lib/sortable'
import { usePointerDrag } from './pointerDrag'

export { DragGhost } from './pointerDrag'
export { applyDrop, type Drop, type Lists }

interface Options {
  lists: Lists
  onDrop: (id: string, drop: Drop) => void
  /** Whether `id` may land in `list`; everywhere unless said otherwise. */
  canDrop?: (id: string, list: string) => boolean
  /** Whether a drop on the middle of `target` replaces it; nowhere unless said otherwise. */
  canReplace?: (id: string, target: string) => boolean
}

export function useSortable({ lists, onDrop, canDrop, canReplace }: Options) {
  const [over, setOver] = useState<Drop | null>(null)
  const target = useRef<Drop | null>(null)

  const allowed = (id: string, drop: Drop | null) => {
    if (!drop || canDrop?.(id, drop.list) === false) return null
    return sameLists(lists, applyDrop(lists, id, drop)) ? null : drop
  }

  /** The place under the pointer: by the item there, else by how many sit before it. */
  const find = (id: string, x: number, y: number): Drop | null => {
    const under = document.elementFromPoint(x, y)
    // The gap shown for the drop is the current target.
    if (under?.closest('[data-sort-gap]')) return target.current
    const box = under?.closest<HTMLElement>('[data-sort-list]')
    const list = box?.dataset.sortList
    const items = list === undefined ? undefined : lists[list]
    if (!box || list === undefined || !items) return null
    const across = box.dataset.sortAxis === 'x'
    const along = (el: Element) => {
      const r = el.getBoundingClientRect()
      return across ? (x - r.left) / r.width : (y - r.top) / r.height
    }
    const hit = under!.closest<HTMLElement>('[data-sort-item]')
    const at = hit ? items.indexOf(hit.dataset.sortItem!) : -1
    if (hit && at >= 0) {
      const other = items[at]!
      return dropOnItem(list, at, along(hit), other !== id && !!canReplace?.(id, other))
    }
    // The dragged item may itself be following the pointer: the others say where this is.
    const others = [...box.querySelectorAll<HTMLElement>('[data-sort-item]')].filter(
      (el) => el.dataset.sortItem !== id,
    )
    const before = others.filter((el) => along(el) > 0.5).length
    const next = others[before]?.dataset.sortItem
    return { list, index: next ? items.indexOf(next) : items.length, replace: false }
  }

  const aim = (drop: Drop | null) => {
    target.current = drop
    setOver(drop)
  }
  const { drag, source } = usePointerDrag({
    onMove: (id, x, y) => aim(allowed(id, find(id, x, y))),
    onDrop: (id) => {
      const drop = target.current
      aim(null)
      if (drop) onDrop(id, drop)
    },
    onCancel: () => aim(null),
  })

  const onKey = (id: string) => (e: KeyboardEvent<HTMLElement>) => {
    const drop = keyDrop(lists, id, e.key)
    if (!drop) return
    e.preventDefault()
    if (!allowed(id, drop)) return
    onDrop(id, drop)
    // An item that changes lists is a new element: the focus follows it.
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-sort-item="${CSS.escape(id)}"] [data-sort-grip]`)
        ?.focus(),
    )
  }

  const mark = (id: string) => {
    if (!over) return undefined
    const items = lists[over.list]!
    if (items[over.index] === id) return over.replace ? 'replace' : 'before'
    const last = over.index === items.length && items[items.length - 1] === id
    return last ? 'after' : undefined
  }

  return {
    drag,
    over,
    /** Props of a list's element; `x` for a list laid out in a row. */
    list: (name: string, axis: 'x' | 'y' = 'y') => ({
      'data-sort-list': name,
      'data-sort-axis': axis,
      'data-sort-over': over?.list === name || undefined,
    }),
    /** Props of an item's element: a finger lifts it anywhere, a mouse by its grip. */
    item: (id: string, label: string) => ({
      'data-sort-item': id,
      'data-sort-drop': mark(id),
      'data-sort-lifted': drag?.id === id || undefined,
      ...source(id, label, '[data-sort-grip]'),
    }),
    grip: (id: string, label: string) => ({
      type: 'button' as const,
      'data-sort-grip': true,
      'aria-label': `Move ${label}`,
      onKeyDown: onKey(id),
    }),
    source: (id: string, label: string) => source(id, label),
  }
}
