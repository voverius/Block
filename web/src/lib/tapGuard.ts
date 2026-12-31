/**
 * One tap, one action. A double tap must not log two sets, nor carry over to the button that
 * appears in the same place: after `arm`, taps on the button last tapped, or close to the tap,
 * are swallowed for a moment. Taps elsewhere go through at once, and nothing is greyed.
 */
const HOLD_MS = 700
const SPOT_PX = 48
/** A screen change later than this after a tap was not the tap's doing. */
const LED_MS = 3000

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

interface Spot {
  x: number
  y: number
  box: Box | null
}

const hit = (held: Spot, x: number, y: number) =>
  Math.hypot(x - held.x, y - held.y) <= SPOT_PX ||
  (held.box !== null &&
    x >= held.box.left &&
    x <= held.box.right &&
    y >= held.box.top &&
    y <= held.box.bottom)

export function createTapGuard(clock: () => number = Date.now) {
  let last: (Spot & { at: number }) | null = null
  let held: (Spot & { until: number }) | null = null
  return {
    /** A tap; true when it is to be ignored. */
    tap(x: number, y: number, box: Box | null = null): boolean {
      const at = clock()
      if (held && at < held.until && hit(held, x, y)) return true
      last = { x, y, box, at }
      return false
    },
    /** The last tap did something: hold its spot, counting from now. */
    arm() {
      const at = clock()
      if (last && at - last.at < LED_MS) held = { ...last, until: at + HOLD_MS }
    },
    /** A tap that only changes pages: nothing is held, neither before it nor after. */
    forget() {
      last = held = null
    },
  }
}

export const tapGuard = createTapGuard()

// Capture on the window, ahead of React and of the app's own bars.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'click',
    (e) => {
      // Moving between pages logs and starts nothing: the tab bar and the menu are never guarded.
      const moves = (e.target as Element).closest('.sp-tabs, [role="menuitemradio"]')
      if (moves) return tapGuard.forget()
      // Read now: the screen may have changed by the time the guard is armed.
      const box = (e.target as Element).closest('button, a')?.getBoundingClientRect() ?? null
      // A click from the keyboard carries no point: it lands in the middle of its button.
      const keyed = e.detail === 0 && box
      const x = keyed ? (box.left + box.right) / 2 : e.clientX
      const y = keyed ? (box.top + box.bottom) / 2 : e.clientY
      if (!tapGuard.tap(x, y, box)) return
      e.preventDefault()
      e.stopPropagation()
    },
    true,
  )
}
