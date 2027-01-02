import { useEffect, useState } from 'react'

/**
 * The phone's app header slides away while scrolling down and returns on scrolling up. A page's
 * second toolbar row (`.page-sub`) leaves and returns with it, unless it is in use.
 */
export interface HeadState {
  top: number
  /** Where the current direction started. */
  turn: number
  away: boolean
}

/** A direction counts once the page moved this far in it. */
const MOVE = 12
/** The phone header's height. */
const HEADER = 52
/** In use: focused by keys or typing, an open menu or sheet, or a search with text. */
const HELD =
  ':has(:focus-visible, [aria-expanded="true"], input[placeholder]:not(:placeholder-shown))'
/** A page's search in the header that is being typed in, or narrows what the page shows. */
const SEARCHING = '.app-head .ah-field:has(:focus, input:not(:placeholder-shown))'

/**
 * `gives` is the height handed to the page when the header leaves: a page that would then
 * barely scroll keeps it, or it would come and go by itself.
 */
export function headStep(
  s: HeadState,
  top: number,
  max: number,
  gives: number = HEADER,
): HeadState {
  if (top <= 0) return { top: 0, turn: 0, away: false }
  // The taller page clamps the scroll at its end; that is not the user scrolling up.
  if (top < s.top && top >= max - 1) return { ...s, top, turn: top }
  const down = top > s.top
  const turned = down ? s.turn > s.top : s.turn < s.top
  const turn = turned ? s.top : s.turn
  const moved = top - turn
  const room = max >= gives + MOVE
  const away = moved >= MOVE && (s.away || room) ? true : moved <= -MOVE ? false : s.away
  return { top, turn, away }
}

/** Scrolling this long after a touch or wheel is still the user's (momentum). */
const MOMENTUM = 1500

/**
 * True while the header is away. It follows whichever part of the page scrolls (each view has
 * its own), only for the user's own scrolling; another `place` brings the header back.
 */
export function useHeadAway(on: boolean, place: string): boolean {
  const [away, setAway] = useState(false)
  useEffect(() => {
    setAway(false)
    if (!on) return
    const seen = new WeakMap<Element, HeadState>()
    let shown = true
    // Nobody has scrolled yet: a page that opens at its own place keeps the header.
    let input = -Infinity
    const touched = () => {
      input = performance.now()
    }
    const onScroll = (e: Event) => {
      const el = e.target
      if (!(el instanceof HTMLElement) || !el.closest('.shell > .content')) return
      const top = Math.round(el.scrollTop)
      const max = el.scrollHeight - el.clientHeight
      const was = seen.get(el) ?? { top: 0, turn: 0, away: false }
      if (top === was.top) return
      if (shown && document.querySelector(SEARCHING)) {
        seen.set(el, { top, turn: top, away: false })
        return
      }
      if (performance.now() - input > MOMENTUM) {
        seen.set(el, { top, turn: top, away: !shown })
        return
      }
      input = performance.now()
      const row = el.closest('.shell > .content')?.querySelector<HTMLElement>(':scope > .page-sub')
      // Settled while the header is here, then kept until it is back.
      if (row && shown) {
        row.classList.toggle('held', row.matches(HELD))
        row.style.setProperty('--sub-h', `${row.offsetHeight}px`)
      }
      // The Library's first row leaves too: its own filters stay instead.
      const bar = el.closest('.view-library')?.querySelector<HTMLElement>(':scope > .page-bar')
      // So does the row of pages above the phone's bar.
      const strip = document.querySelector<HTMLElement>('.bn-strip')
      const gives =
        HEADER +
        (strip?.offsetHeight ?? 0) +
        (row && !row.classList.contains('held') ? row.offsetHeight : 0) +
        (bar?.offsetHeight ?? 0)
      const next = headStep({ ...was, away: !shown }, top, max, gives)
      seen.set(el, next)
      if (next.away === !shown) return
      shown = !next.away
      setAway(next.away)
    }
    const opts = { capture: true, passive: true } as const
    const inputs = ['touchstart', 'touchmove', 'wheel'] as const
    for (const t of inputs) document.addEventListener(t, touched, opts)
    document.addEventListener('scroll', onScroll, opts)
    return () => {
      for (const t of inputs) document.removeEventListener(t, touched, opts)
      document.removeEventListener('scroll', onScroll, opts)
    }
  }, [on, place])
  return away
}
