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
