/** True on a device without hover (a phone or tablet): keyboard hints mean nothing there. */
export const isTouch = (): boolean =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(hover: none)').matches

/** A tooltip text with its keyboard shortcut, left off on touch devices. */
export const withKeys = (label: string, keys: string): string =>
  isTouch() ? label : `${label} (${keys})`

/** True on touch-first devices (no hover or a coarse pointer), whatever the viewport width. */
export function isTouchDevice(mq: (q: string) => { matches: boolean }): boolean {
  return mq('(hover: none)').matches || mq('(pointer: coarse)').matches
}
