import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { backStack } from './backStack'
import {
  inLayer,
  shouldDismissOnScroll,
  swallowNextClick,
  wheelOverFixedLayerCloses,
} from '../../lib/dismiss'

/**
 * One stack for every floating layer (popover, menu, sheet, dialog): Escape and outside
 * presses reach only the newest layer, whatever order the listeners were added in.
 */
interface Layer {
  id: number
  el: () => Element | null
  anchor?: () => Element | null
  onEscape?: () => void
  onOutside?: () => void
}

const stack: Layer[] = []
let seq = 0

/** Layers drawn by older code that handle their own keys and presses. */
const LEGACY = '.cm:not([data-layer]), .pop:not([data-layer]), .slash-menu, .slash-anchor'

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return
  // An open slash menu takes the key first (it closes only itself).
  if (document.querySelector('.slash-menu, .slash-anchor')) return
  // A field with a draft reverts it first (DateInput, TimeInput, inline edits).
  if ((e.target as Element | null)?.closest?.('[data-keeps-escape]')) return
  const top = [...stack].reverse().find((l) => l.onEscape)
  if (!top) return
  e.preventDefault()
  e.stopImmediatePropagation()
  top.onEscape!()
}

function onDown(e: PointerEvent) {
  const t = e.target as Element | null
  if (!t || t.closest?.('.ui-toast')) return
  let k = -1
  for (let i = stack.length - 1; i >= 0; i--) {
    const l = stack[i]!
    if (l.el()?.contains(t) || l.anchor?.()?.contains(t)) {
      k = i
      break
    }
  }
  if (k === stack.length - 1) return
  if (k < 0 && t.closest?.(LEGACY)) return
  // A press inside a lower layer closes everything above it; a press outside every layer
  // closes only the newest (a select's sheet over a dialog: the scrim tap keeps the dialog).
  const above = stack.slice(k + 1).filter((l) => l.onOutside)
  if (!above.length) return
  swallowNextClick(window, inLayer)
  for (const l of k < 0 ? above.slice(-1) : above.reverse()) l.onOutside!()
}

/** Registers a layer; returns its removal. */
export function pushLayer(layer: Omit<Layer, 'id'>): () => void {
  if (!stack.length) {
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
  }
  const entry = { ...layer, id: ++seq }
  stack.push(entry)
  return () => {
    const i = stack.indexOf(entry)
    if (i >= 0) stack.splice(i, 1)
    if (!stack.length) {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }
}

interface LayerOptions {
  ref: RefObject<Element | null>
  anchor?: RefObject<Element | null> | (() => Element | null)
  onEscape?: () => void
  onOutside?: () => void
  /** Registers a history entry so Android Back closes the layer (sheets and dialogs). */
  onBack?: () => boolean | void
  active?: boolean
}

/** Joins the layer stack while mounted (and `active`). Handlers may change between renders. */
export function useLayer({
  ref,
  anchor,
  onEscape,
  onOutside,
  onBack,
  active = true,
}: LayerOptions) {
  const h = useRef({ onEscape, onOutside, onBack })
  h.current = { onEscape, onOutside, onBack }
  const hasBack = !!onBack
  useEffect(() => {
    if (!active) return
    const getAnchor = typeof anchor === 'function' ? anchor : () => anchor?.current ?? null
    const off = pushLayer({
      el: () => ref.current,
      anchor: getAnchor,
      onEscape: () => h.current.onEscape?.(),
      onOutside: () => h.current.onOutside?.(),
    })
    // Deferred, so React's development double mount does not leave a stray history entry.
    let release: (() => void) | undefined
    const t = hasBack
      ? setTimeout(() => (release = backStack.push(() => h.current.onBack?.())))
      : undefined
    return () => {
      off()
      clearTimeout(t)
      release?.()
    }
    // The anchor and element are read through refs at event time.
  }, [active, hasBack]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Returns focus to what had it before the layer opened (its trigger) when the layer closes,
 * unless focus has already moved somewhere else on purpose.
 */
export function useFocusReturn(ref: RefObject<HTMLElement | null>, active = true) {
  useLayoutEffect(() => {
    if (!active) return
    const before = document.activeElement as HTMLElement | null
    const root = ref.current
    return () => {
      const now = document.activeElement
      const lost = !now || now === document.body || !!root?.contains(now)
      if (lost && before?.isConnected) before.focus({ preventScroll: true })
    }
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Scrolling the page behind a floating layer closes it, so the layer never floats away from
 * its anchor. A wheel over a short fixed layer closes it too instead of being swallowed.
 */
export function useDismissOnScroll(
  ref: RefObject<HTMLElement | null>,
  onClose: () => void,
  /** The trigger: only scrolling something that holds it closes the layer. */
  trigger?: () => Element | null,
) {
  const getTrigger = useRef(trigger)
  getTrigger.current = trigger
  useEffect(() => {
    const onScroll = (e: Event) => {
      const t = getTrigger.current?.() ?? undefined
      if (shouldDismissOnScroll(ref.current, e.target, t)) onClose()
    }
    const onWheel = (e: WheelEvent) => {
      const el = ref.current
      if (
        el &&
        el.contains(e.target as Node) &&
        wheelOverFixedLayerCloses(el, e.target as Element as HTMLElement, (b) =>
          /auto|scroll/.test(getComputedStyle(b as HTMLElement).overflowY),
        )
      ) {
        onClose()
      }
    }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('wheel', onWheel, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('wheel', onWheel)
    }
  }, [ref, onClose])
}

/** Keeps Tab inside `ref` (dialogs and sheets). */
export function trapTab(
  e: { key: string; shiftKey: boolean; preventDefault(): void },
  root: HTMLElement,
) {
  if (e.key !== 'Tab') return
  const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.closest('[hidden]'),
  )
  if (!items.length) return
  const [first, last] = [items[0]!, items[items.length - 1]!]
  const at = document.activeElement
  if (e.shiftKey && (at === first || !root.contains(at))) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && at === last) {
    e.preventDefault()
    first.focus()
  }
}

export const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), ' +
  '[tabindex]:not([tabindex="-1"])'
