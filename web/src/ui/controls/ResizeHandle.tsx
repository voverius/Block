import { useRef, useState } from 'react'
import { dragWidth, keyWidth } from './resize'

interface Props {
  /** Accessible name, e.g. "Resize Name column". */
  label: string
  width: number
  min: number
  max: number
  /** Every change while dragging or with the arrow keys. */
  onResize: (width: number) => void
  /** The drag ended (persist the width here). */
  onCommit?: (width: number) => void
  /** Double-click: fit the column to its content. */
  onAutoFit?: () => void
  /** Height of the full-table line shown while dragging, in px. */
  lineHeight?: number
}

/**
 * Column resize handle (design-system 7): an 8px hit zone straddling the header's right edge
 * (place it in a `position: relative` header cell). Hover shows a 2px accent line; dragging
 * shows it across the table with a width readout. Arrow keys resize too. Hidden on touch.
 */
export function ColumnResizeHandle({
  label,
  width,
  min,
  max,
  onResize,
  onCommit,
  onAutoFit,
  lineHeight,
}: Props) {
  const start = useRef<{ x: number; w: number } | null>(null)
  const [dragging, setDragging] = useState(false)
  return (
    <div
      className={`ui-col-resize${dragging ? ' dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.preventDefault()
        e.stopPropagation()
        e.currentTarget.setPointerCapture?.(e.pointerId)
        start.current = { x: e.clientX, w: width }
        setDragging(true)
      }}
      onPointerMove={(e) => {
        const s = start.current
        if (s) onResize(dragWidth(s.w, s.x, e.clientX, min, max))
      }}
      onPointerUp={(e) => {
        const s = start.current
        start.current = null
        setDragging(false)
        if (s) onCommit?.(dragWidth(s.w, s.x, e.clientX, min, max))
      }}
      onPointerCancel={() => {
        start.current = null
        setDragging(false)
      }}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onAutoFit?.()
      }}
      onKeyDown={(e) => {
        const w = keyWidth(width, e.key, e.shiftKey, min, max)
        if (w === null) return
        e.preventDefault()
        onResize(w)
        onCommit?.(w)
      }}
    >
      {dragging && (
        <>
          <span className="ui-col-resize-line" style={{ height: lineHeight }} />
          <span className="ui-col-resize-readout">{width}px</span>
        </>
      )}
    </div>
  )
}
