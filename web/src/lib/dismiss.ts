/** Minimal shape of a DOM node for containment checks, so the logic is testable without a DOM. */
export interface Containing {
  contains(node: unknown): boolean
}

/**
 * Whether a scroll or wheel event should close a floating layer: only when it happens outside
 * the layer. Scrolling a long menu itself must keep it open.
 */
export function shouldDismissOnScroll(layer: Containing | null, target: unknown): boolean {
  if (!layer) return false
  return !layer.contains(target)
}

/**
 * Whether a wheel event over the layer should pass through as a close: true when the layer has
 * nothing to scroll, so the gesture would otherwise be swallowed by a fixed box.
 */
export function wheelOverFixedLayerCloses(scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight <= clientHeight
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
export const inLayer = (t: unknown): boolean => !!(t as Element | null)?.closest?.('.pop, .cm')
