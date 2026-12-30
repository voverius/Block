import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft } from '../icons'
import { trapTab, useFocusReturn, useLayer } from './layers'
import { NestBody, useNested } from './nest'
import { sheetSide, type Side } from './placement'

/** The side of a sheet's trigger; one inside another sheet follows that. A point has none. */
export function useSheetSide(anchor: RefObject<HTMLElement | null> | object | undefined): Side {
  const [side] = useState<Side>(() => {
    const el = anchor && 'current' in anchor ? (anchor.current as HTMLElement | null) : null
    const outer = el?.closest('.ui-sheet')
    if (outer) return outer.classList.contains('top') ? 'top' : 'bottom'
    return sheetSide(el?.getBoundingClientRect() ?? null, window.innerHeight)
  })
  return side
}

interface SheetProps {
  /** Accessible name. */
  label: string
  /** The 48px title row; none when absent. */
  title?: string
  onClose: () => void
  /** A page below the root (a submenu): shows a back arrow; Escape and Android Back go back. */
  onBack?: () => void
  children: ReactNode
  className?: string
  /** The edge it slides in from. */
  side?: Side
}

/** Distance a swipe towards the sheet's edge must travel to close it. */
const SWIPE_CLOSE = 80

/**
 * Phone sheet (design-system 12): scrim behind, grab handle, 48px title row, rows of 44px, at
 * most 85vh. It slides in from the edge its trigger is near, with the handle on its free side,
 * and closes on a scrim tap, a swipe back, Escape or Android Back; a page below the root goes
 * back one step instead.
 */
export function Sheet({
  label,
  title,
  onClose,
  onBack,
  children,
  className = '',
  side = 'bottom',
}: SheetProps) {
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null)
  const [nested, setNested] = useNested()
  const goBack = nested?.onBack ?? onBack
  const back = () => {
    if (nested) {
      nested.onBack()
      return false
    }
    if (onBack) {
      onBack()
      return false
    }
    onClose()
  }
  useLayer({ ref, onEscape: back, onOutside: onClose, onBack: back })
  useFocusReturn(ref)
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])

  const out = side === 'top' ? -1 : 1
  const swipe = {
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture?.(e.pointerId)
      setDrag({ from: e.clientY, dy: 0 })
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag) setDrag({ ...drag, dy: Math.max(0, out * (e.clientY - drag.from)) })
    },
    onPointerUp: () => {
      if (drag && drag.dy > SWIPE_CLOSE) onClose()
      setDrag(null)
    },
    onPointerCancel: () => setDrag(null),
  }

  const grab = (
    <div className="ui-sheet-grab" {...swipe}>
      <span className="ui-sheet-handle" />
    </div>
  )
  return createPortal(
    <div className={`ui-sheet-scrim${side === 'top' ? ' top' : ''}`}>
      <div
        ref={ref}
        className={`ui-sheet ${side} ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-layer=""
        tabIndex={-1}
        style={
          drag?.dy ? { transform: `translateY(${out * drag.dy}px)`, transition: 'none' } : undefined
        }
        onKeyDown={(e) => ref.current && trapTab(e, ref.current)}
      >
        {side === 'bottom' && grab}
        {(title || goBack) && (
          <div className="ui-sheet-title" {...swipe}>
            {goBack && (
              <button
                type="button"
                className="btn ghost ui-icon-btn"
                aria-label="Back"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={goBack}
              >
                <ChevronLeft size={20} />
              </button>
            )}
            <span className="ui-sheet-heading">{nested?.title ?? title}</span>
          </div>
        )}
        <div className="ui-sheet-body">
          <NestBody nested={nested} setNested={setNested} backRow={false}>
            {children}
          </NestBody>
        </div>
        {side === 'top' && grab}
      </div>
    </div>,
    document.body,
  )
}
