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

export type Side = 'top' | 'bottom'

/** The edge a phone sheet opens from: the one nearest the control that opened it. */
export const sheetSide = (anchor: Rect | null, height: number): Side =>
  anchor && anchor.top + anchor.height / 2 < height / 2 ? 'top' : 'bottom'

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
 * A picker opened from a control (design-r9): its top-left 4px under the control, same left
 * edge, so the pointer is already on the first option. Without room below it moves up only as
 * far as needed and still touches the control; it may cover what is under the control.
 */
export function placeUnder(anchor: Rect, box: Size, vp: Size, gap = 4): Placement {
  const room = vp.height - 2 * MARGIN
  const h = Math.min(box.height, room)
  const natural = anchor.bottom + gap
  const top = Math.max(MARGIN, Math.min(natural, vp.height - MARGIN - h))
  const width = Math.max(box.width, anchor.width)
  const left = Math.max(MARGIN, Math.min(anchor.left, vp.width - MARGIN - width))
  return { left, top, side: 'below', maxHeight: vp.height - MARGIN - top }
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

/**
 * A menu opened by pointer (a stripe, a block, a right-click; design-r8 A): its top-left corner
 * at the pointer with no gap. A side without room flips the box to the pointer's other side;
 * when neither side fits it shifts just enough to keep the 8px margin.
 */
export function placeAtPoint(x: number, y: number, box: Size, vp: Size) {
  const fitsRight = x + box.width <= vp.width - MARGIN
  const left = fitsRight
    ? x
    : x - box.width >= MARGIN
      ? x - box.width
      : Math.max(MARGIN, vp.width - MARGIN - box.width)
  const below = vp.height - MARGIN - y
  const above = y - MARGIN
  if (box.height <= below) return { left, top: y, maxHeight: below }
  if (box.height <= above) return { left, top: y - box.height, maxHeight: above }
  const top = Math.max(MARGIN, vp.height - MARGIN - box.height)
  return { left, top, maxHeight: vp.height - MARGIN - top }
}
