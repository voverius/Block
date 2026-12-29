/** Minimal shape of a DOM node for containment checks, so the logic is testable without a DOM. */
export interface Containing {
  contains(node: unknown): boolean
}

/**
 * Whether a scroll or wheel event should close a floating layer: only when it happens outside
 * every floating layer. Scrolling a long menu itself must keep it open.
 */
export function shouldDismissOnScroll(
  layer: Containing | null,
  target: unknown,
  trigger?: unknown,
): boolean {
  if (!layer || layer.contains(target)) return false
  // Only a scroller that moves the trigger takes the layer away from it (a calendar behind a
  // modal re-scrolling after an edit does not).
  const box = target as Partial<Containing> | null
  if (trigger && typeof box?.contains === 'function' && !box.contains(trigger)) return false
  // A list opened from inside the layer (a time list) floats in its own layer: it scrolling
  // is not the page moving away.
  const t = target as { closest?: (sel: string) => unknown } | null
  return !(typeof t?.closest === 'function' && t.closest('[data-layer]'))
}

interface Box {
  scrollHeight: number
  clientHeight: number
  parentElement: Box | null
}

/**
 * Whether a wheel event over the layer should pass through as a close: true when neither the
 * layer nor anything in it under the pointer has something to scroll, so the gesture would
 * otherwise be swallowed by a fixed box.
 */
export function wheelOverFixedLayerCloses(
  layer: Box,
  target: Box | null,
  scrolls: (el: Box) => boolean,
): boolean {
  for (let el = target; el && el !== layer; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && scrolls(el)) return false
  }
  return layer.scrollHeight <= layer.clientHeight
}

/**
 * Swallows the click that ends the press which closed a floating layer, as ClickUp's backdrop
 * does, so closing a menu never also presses what lies under it (a play button, a checkbox).
 * The next press or key disarms it; `keep` lets clicks inside another layer through.
 */
export function swallowNextClick(
  target: EventTarget,
  keep: (target: unknown) => boolean = () => false,
): void {
  const stop = (e: Event) => {
    disarm()
    if (keep(e.target)) return
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const capture = { capture: true }
  const disarm = () => {
    target.removeEventListener('click', stop, capture)
    target.removeEventListener('pointerdown', disarm, capture)
    target.removeEventListener('keydown', disarm, capture)
  }
  target.addEventListener('click', stop, capture)
  target.addEventListener('pointerdown', disarm, capture)
  target.addEventListener('keydown', disarm, capture)
}

/** A click inside a floating layer (popover, menu) is never swallowed. */
export const inLayer = (t: unknown): boolean =>
  !!(t as Element | null)?.closest?.('.pop, .cm, [data-layer]')
