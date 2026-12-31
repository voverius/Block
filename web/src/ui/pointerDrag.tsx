import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { dropsOnRelease, edgeSpeed, gestureOnMove } from '../lib/listDnd'

/** The task being dragged and where the pointer is. */
export interface Dragging {
  id: string
  label: string
  x: number
  y: number
}

interface Handlers {
  /** The pointer moved (or the page scrolled under it): find the drop target at x, y. */
  onMove: (id: string, x: number, y: number) => void
  /** The pointer was released over the current target. */
  onDrop: (id: string) => void
  /** Escape, a cancelled pointer or a drop outside: forget the target. */
  onCancel: () => void
}

/** How long a finger rests on a task before it lifts for dragging. */
const LONG_PRESS_MS = 300

const scrollers = (x: number, y: number): HTMLElement[] => {
  const out: HTMLElement[] = []
  for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
    if (!(el instanceof HTMLElement)) continue
    const s = getComputedStyle(el)
    const sy = /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight
    const sx = /(auto|scroll)/.test(s.overflowX) && el.scrollWidth > el.clientWidth
    if (sx || sy) out.push(el)
  }
  return out
}

/**
 * Pointer-event drag and drop for mouse and touch. A mouse drags after moving a few pixels; a
 * finger drags after a long press and scrolls as usual when it moves sooner. While dragging,
 * scrollers under the pointer scroll near their edges, Escape cancels and the click that ends
 * the drag is swallowed.
 */
export function usePointerDrag(h: Handlers) {
  const [drag, setDrag] = useState<Dragging | null>(null)
  const handlers = useRef(h)
  useLayoutEffect(() => {
    handlers.current = h
  })
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanup.current?.(), [])

  const begin = (
    e: PointerEvent,
    id: string,
    label: string,
    mouseHandle?: string,
    atOnce = false,
  ) => {
    const t = e.target as Element
    // Presses inside portalled popovers, on fields, or (for a mouse) off the handle stay clicks.
    if (!(e.currentTarget as Element).contains(t)) return
    if (t.closest('input, textarea, select, [contenteditable="true"]')) return
    if (e.pointerType === 'mouse' && (e.button !== 0 || (mouseHandle && !t.closest(mouseHandle)))) {
      return
    }
    cleanup.current?.()
    // A grip of its own (`touch-action: none`) needs no long press to tell a drag from a scroll.
    const type = atOnce ? 'mouse' : e.pointerType
    const start = { x: e.clientX, y: e.clientY }
    let last = start
    let active = false
    let frame = 0
    let timer = 0

    const move = (x: number, y: number) => {
      last = { x, y }
      setDrag({ id, label, x, y })
      handlers.current.onMove(id, x, y)
    }
    const lift = () => {
      active = true
      document.body.classList.add('dnd-active')
      if (type !== 'mouse') navigator.vibrate?.(10)
      move(last.x, last.y)
      const tick = () => {
        let moved = false
        for (const el of scrollers(last.x, last.y)) {
          const r = el.getBoundingClientRect()
          const dy = edgeSpeed(last.y, r.top, r.bottom)
          const dx = edgeSpeed(last.x, r.left, r.right)
          if (dy || dx) {
            const before = el.scrollTop + el.scrollLeft
            el.scrollBy(dx, dy)
            if (el.scrollTop + el.scrollLeft !== before) moved = true
          }
        }
        if (moved) handlers.current.onMove(id, last.x, last.y)
        frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    }
    const end = () => {
      clearTimeout(timer)
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('contextmenu', onContextMenu, true)
      window.removeEventListener('touchmove', onTouchMove)
      document.body.classList.remove('dnd-active')
      cleanup.current = null
      setDrag(null)
    }
    const swallowClick = () => {
      const stop = (ev: Event) => {
        ev.stopPropagation()
        ev.preventDefault()
      }
      window.addEventListener('click', stop, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', stop, true), 0)
    }
    const onPointerMove = (ev: globalThis.PointerEvent) => {
      if (active) return move(ev.clientX, ev.clientY)
      last = { x: ev.clientX, y: ev.clientY }
      const g = gestureOnMove(type, Math.hypot(ev.clientX - start.x, ev.clientY - start.y))
      if (g === 'start') lift()
      if (g === 'abort') end()
    }
    const onPointerUp = (ev: globalThis.PointerEvent) => {
      const distance = Math.hypot(ev.clientX - start.x, ev.clientY - start.y)
      if (dropsOnRelease(type, active, distance)) {
        // The target is where the pointer is released, whatever the last move reported.
        last = { x: ev.clientX, y: ev.clientY }
        handlers.current.onMove(id, last.x, last.y)
        handlers.current.onDrop(id)
        swallowClick()
      }
      end()
    }
    const onPointerCancel = () => {
      if (active) handlers.current.onCancel()
      end()
    }
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      if (active) handlers.current.onCancel()
      end()
    }
    // A long press would also open the row menu or the system menu: the drag wins.
    const onContextMenu = (ev: Event) => {
      if (type === 'mouse' && !active) return end()
      ev.preventDefault()
      ev.stopPropagation()
    }
    // Once lifted, the finger drags instead of scrolling the page.
    const onTouchMove = (ev: TouchEvent) => {
      if (active && ev.cancelable) ev.preventDefault()
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('contextmenu', onContextMenu, true)
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    if (type !== 'mouse') timer = window.setTimeout(lift, LONG_PRESS_MS)
    cleanup.current = end
  }

  /**
   * Props for the element that starts a drag of `id`; with `mouseHandle`, a mouse drags only
   * from inside that selector (the grip) while a finger long-presses anywhere on the element.
   * With `atOnce` a finger drags like a mouse, for a grip that never scrolls.
   */
  const source = (id: string, label: string, mouseHandle?: string, atOnce?: boolean) => ({
    onPointerDown: (e: PointerEvent) => begin(e, id, label, mouseHandle, atOnce),
  })

  return { drag, source }
}

/** The dragged task's name, following the pointer. */
export function DragGhost({ drag }: { drag: Dragging | null }) {
  if (!drag) return null
  return createPortal(
    <div className="dnd-ghost" style={{ left: drag.x + 14, top: drag.y + 10 }} aria-hidden>
      {drag.label}
    </div>,
    document.body,
  )
}
