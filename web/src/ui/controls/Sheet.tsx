import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, X } from '../icons'
import { trapTab, useFocusReturn, useLayer } from './layers'
import { NestBody, useNested } from './nest'

interface SheetProps {
  /** Accessible name. */
  label: string
  /** The 48px title row; none when absent. */
  title?: string
  /** A control at the right end of the title row. */
  aside?: ReactNode
  onClose: () => void
  /** A page below the root (a submenu): shows a back arrow; Escape and Android Back go back. */
  onBack?: () => void
  /** An X at the right of the title row. */
  closeX?: boolean
  children: ReactNode
  className?: string
}

/** Distance a downward swipe on the handle or title must travel to close the sheet. */
const SWIPE_CLOSE = 80

/**
 * Phone bottom sheet (design-system 12): scrim behind, grab handle, 48px title row, rows of
 * 44px, at most 85vh. It closes on a scrim tap, a swipe down, Escape or Android Back; a page
 * below the root goes back one step instead.
 */
export function Sheet({
  label,
  title,
  aside,
  onClose,
  onBack,
  closeX,
  children,
  className = '',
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
    // a field that asked for the focus keeps it
    const inside = ref.current?.contains(document.activeElement)
    if (!inside) ref.current?.focus({ preventScroll: true })
  }, [])

  const swipe = {
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture?.(e.pointerId)
      setDrag({ from: e.clientY, dy: 0 })
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (drag) setDrag({ ...drag, dy: Math.max(0, e.clientY - drag.from) })
    },
    onPointerUp: () => {
      if (drag && drag.dy > SWIPE_CLOSE) onClose()
      setDrag(null)
    },
    onPointerCancel: () => setDrag(null),
  }

  return createPortal(
    <div className="ui-sheet-scrim">
      <div
        ref={ref}
        className={`ui-sheet ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-layer=""
        tabIndex={-1}
        style={drag?.dy ? { transform: `translateY(${drag.dy}px)`, transition: 'none' } : undefined}
        onKeyDown={(e) => ref.current && trapTab(e, ref.current)}
      >
        <div className="ui-sheet-grab" {...swipe}>
          <span className="ui-sheet-handle" />
        </div>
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
            {aside && <span onPointerDown={(e) => e.stopPropagation()}>{aside}</span>}
            {closeX && (
              <button
                type="button"
                className="btn ghost ui-icon-btn ui-sheet-x"
                aria-label="Close"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={onClose}
              >
                <X size={22} />
              </button>
            )}
          </div>
        )}
        <div className="ui-sheet-body">
          <NestBody nested={nested} setNested={setNested} backRow={false}>
            {children}
          </NestBody>
        </div>
      </div>
    </div>,
    document.body,
  )
}
