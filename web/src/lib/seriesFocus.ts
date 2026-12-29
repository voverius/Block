import type { Ghost } from '../data/tracking'

/** A recurrence ghost occurrence that opened its series' task panel. */
export interface SeriesFocus {
  /** The occurrence that was tapped, to open on its own from the panel's Repeat section. */
  ghost: Ghost | null
}

let pending: (SeriesFocus & { itemId: string }) | null = null

/** Ask the task panel for `itemId` to scroll to its Repeat section when it opens. */
export function askSeriesFocus(itemId: string, ghost: SeriesFocus['ghost'] = null): void {
  pending = { itemId, ghost }
}

/** Takes the request made for `itemId` (once); null when the panel opened another way. */
export function takeSeriesFocus(itemId: string): SeriesFocus | null {
  const p = pending
  pending = null
  return p && p.itemId === itemId ? { ghost: p.ghost } : null
}
