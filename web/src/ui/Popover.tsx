import { inLayer, swallowNextClick } from '../lib/dismiss'
import { isTouch } from '../lib/touch'
import { useDismissOnScroll } from './ContextMenu'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

interface Props {
  onClose: () => void
  children: ReactNode
  className?: string
  label: string
}

/**
 * Floating layer anchored under its parent element. Esc and outside clicks close only this
 * layer: the key is swallowed in the capture phase so the task view underneath stays open, and
 * the closing click never reaches what lies under it.
 */
export function Popover({ onClose, children, className = '', label }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  // A popover that grows after opening (a section unfolds) moves up to stay inside the screen.
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      const fit = Math.max(8, window.innerHeight - 8 - r.height)
      if (r.bottom > window.innerHeight - 8 && fit < r.top) setPos((p) => p && { ...p, top: fit })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useLayoutEffect(() => {
    const el = ref.current
    const anchor = el?.parentElement
    if (!el || !anchor) return
    const a = anchor.getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const left = Math.max(8, Math.min(a.left, window.innerWidth - w - 8))
    const below = a.bottom + 4
    const top = below + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 4) : below
    setPos({ left, top })
  }, [])

  useDismissOnScroll(ref, onClose)

  // Hidden until positioned, so autoFocus cannot take effect at mount: focus the field now.
  // Not on touch: the soft keyboard would cover the list being picked from.
  useEffect(() => {
    if (pos && !isTouch())
      ref.current?.querySelector<HTMLElement>('input[autofocus], input:not([type])')?.focus()
  }, [pos !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      e.preventDefault()
      onClose()
    }
    const onDown = (e: MouseEvent) => {
      const el = ref.current
      if (el && !el.contains(e.target as Node) && !el.parentElement?.contains(e.target as Node)) {
        swallowNextClick(window, inLayer)
        onClose()
      }
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onDown)
    }
  }, [onClose])

  return (
    <div
      ref={ref}
      className={`pop ${className}`}
      role="dialog"
      aria-label={label}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
    >
      {children}
    </div>
  )
}
