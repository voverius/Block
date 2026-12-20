/** Keys that move the active entry of a list, menu or listbox. */
export const NAV_KEYS = ['ArrowDown', 'ArrowUp', 'Home', 'End']

/**
 * The entry `key` moves to from `index` in a list of `count`: arrows step and wrap, Home and End
 * jump; disabled entries are skipped. Null for other keys or when nothing can be active.
 */
export function moveIndex(
  index: number,
  key: string,
  count: number,
  disabled: (i: number) => boolean,
): number | null {
  if (!NAV_KEYS.includes(key) || count === 0) return null
  const order = Array.from({ length: count }, (_, i) => i).filter((i) => !disabled(i))
  if (!order.length) return null
  if (key === 'Home') return order[0]!
  if (key === 'End') return order[order.length - 1]!
  const down = key === 'ArrowDown'
  if (index < 0) return down ? order[0]! : order[order.length - 1]!
  const next = down ? order.find((i) => i > index) : [...order].reverse().find((i) => i < index)
  return next ?? (down ? order[0]! : order[order.length - 1]!)
}

export type MenuIntent =
  | { type: 'move'; index: number }
  | { type: 'activate' }
  | { type: 'open' }
  | { type: 'back' }
  | { type: 'close' }
  | null

export interface MenuKeyContext {
  index: number
  count: number
  disabled: (i: number) => boolean
  hasSub: (i: number) => boolean
  /** The keys go to a submenu (or a sheet page below the root). */
  nested: boolean
}

/**
 * What a key does in a menu (design-system 12): arrows move, Enter or Space act on the entry
 * or open its submenu, → opens a submenu, ← and Escape leave a submenu, Escape and Tab close.
 */
export function menuIntent(key: string, c: MenuKeyContext): MenuIntent {
  const moved = moveIndex(c.index, key, c.count, c.disabled)
  if (moved !== null) return { type: 'move', index: moved }
  const usable = c.index >= 0 && c.index < c.count && !c.disabled(c.index)
  if (key === 'Enter' || key === ' ') {
    if (!usable) return null
    return c.hasSub(c.index) ? { type: 'open' } : { type: 'activate' }
  }
  if (key === 'ArrowRight') return usable && c.hasSub(c.index) ? { type: 'open' } : null
  if (key === 'ArrowLeft') return c.nested ? { type: 'back' } : null
  if (key === 'Escape') return c.nested ? { type: 'back' } : { type: 'close' }
  if (key === 'Tab') return { type: 'close' }
  return null
}
