/**
 * "Why this number": the thing asked about is its own button. A mouse over it shows the lines, a
 * click or tap keeps them, Escape or a press elsewhere closes them.
 */
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Popover } from './controls/Popover'
import './Why.css'

export interface WhyLine {
  label: string
  value: string
  /** A CSS colour for the value. */
  tone?: string
}

export function Why({
  title,
  lines,
  result,
  note,
  children,
  className = '',
  label,
}: {
  title: string
  lines: WhyLine[]
  result: WhyLine
  note?: string
  children: ReactNode
  className?: string
  /** The accessible name of the button. */
  label?: string
}) {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState<'hover' | 'pinned' | null>(null)
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined)
  const stay = () => clearTimeout(leaving.current)
  useEffect(() => stay, [])
  const enter = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    stay()
    setOpen((was) => was ?? 'hover')
  }
  // A moment's grace, so the pointer can cross to the box.
  const leave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    stay()
    leaving.current = setTimeout(() => setOpen((was) => (was === 'hover' ? null : was)), 150)
  }
  return (
    <>
      <button
        type="button"
        className={`why ${className}`.trim()}
        ref={anchor}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open !== null}
        onPointerEnter={enter}
        onPointerLeave={leave}
        onClick={() => {
          stay()
          setOpen((was) => (was === 'pinned' ? null : 'pinned'))
        }}
      >
        {children}
      </button>
      {open && (
        <Popover
          label={title}
          anchor={anchor}
          phone="popover"
          autoFocus={false}
          className="why-pop"
          onClose={() => setOpen(null)}
        >
          <div className="why-box" onPointerEnter={enter} onPointerLeave={leave}>
            <p className="why-title">{title}</p>
            {lines.map((l, i) => (
              <p key={i} className="why-line">
                <span>{l.label}</span>
                <span style={{ color: l.tone }}>{l.value}</span>
              </p>
            ))}
            <p className="why-line why-result">
              <span>{result.label}</span>
              <span style={{ color: result.tone }}>{result.value}</span>
            </p>
            {note && <p className="why-note">{note}</p>}
          </div>
        </Popover>
      )}
    </>
  )
}
