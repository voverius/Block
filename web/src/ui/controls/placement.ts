export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}
export interface Size {
  width: number
  height: number
}
export interface Placement {
  left: number
  top: number
  side: 'below' | 'above' | 'right'
  /** The box scrolls inside this height, so it never covers its trigger. */
  maxHeight: number
}

/** Below this much room under the trigger a popover opens above it (design-system 12). */
export const FLIP_BELOW = 240
const MARGIN = 8

/** A zero-size rect at a point: the anchor of a context menu. */
export const pointRect = (x: number, y: number): Rect => ({
  left: x,
  top: y,
  right: x,
  bottom: y,
  width: 0,
  height: 0,
})

/**
 * Popover and menu placement: below the trigger, start-aligned, `gap` apart; above it when
 * less than 240px is left below and there is more room above; shifted sideways to stay 8px
 * inside the viewport. The height is capped to the chosen side, so the trigger stays visible.
 */
export function placePopover(anchor: Rect, box: Size, vp: Size, gap = 4): Placement {
  const below = vp.height - MARGIN - (anchor.bottom + gap)
  const above = anchor.top - gap - MARGIN
  const flip = above > below && (below < FLIP_BELOW || below < box.height)
  const maxHeight = Math.max(0, flip ? above : below)
  const h = Math.min(box.height, maxHeight)
  const top = flip ? anchor.top - gap - h : anchor.bottom + gap
  const left = Math.max(MARGIN, Math.min(anchor.left, vp.width - MARGIN - box.width))
  return { left, top, side: flip ? 'above' : 'below', maxHeight }
}

/**
 * Beside the trigger: right of it, vertically centred on it and kept inside the viewport, so
 * the rows under a property stay readable while it is edited. Below it (placePopover) when the
 * right has no room.
 */
export function placeBeside(anchor: Rect, box: Size, vp: Size, gap = 8): Placement {
  if (vp.width - MARGIN - (anchor.right + gap) < box.width) return placePopover(anchor, box, vp)
  const centred = Math.round(anchor.top + anchor.height / 2 - box.height / 2)
  const top = Math.max(MARGIN, Math.min(centred, vp.height - MARGIN - box.height))
  return { left: anchor.right + gap, top, side: 'right', maxHeight: vp.height - 2 * MARGIN }
}

/**
 * Submenu placement (design-system 12): beside the parent, never over it. Left edge at the
 * parent's right edge + 4px, the first entry level with the hovered `item` (`inset` is the
 * menu's padding and border); on the parent's left side when the right has no room.
 */
export function placeSubmenu(parent: Rect, item: Rect, box: Size, vp: Size, gap = 4, inset = 5) {
  const rightRoom = vp.width - MARGIN - (parent.right + gap)
  const leftRoom = parent.left - gap - MARGIN
  let left: number
  if (box.width <= rightRoom) left = parent.right + gap
  else if (box.width <= leftRoom) left = parent.left - gap - box.width
  else left = rightRoom >= leftRoom ? vp.width - MARGIN - box.width : MARGIN
  const top = Math.max(MARGIN, Math.min(item.top - inset, vp.height - MARGIN - box.height))
  return { left: Math.max(MARGIN, left), top }
}
