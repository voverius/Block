import { Check, ChevronRight } from './icons'
import { isTouch } from '../lib/touch'
import {
  inLayer,
  shouldDismissOnScroll,
  swallowNextClick,
  wheelOverFixedLayerCloses,
} from '../lib/dismiss'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export interface MenuItem {
  label: string
  onClick?: () => void
  danger?: boolean
  disabled?: boolean
  hint?: string
  /** Opens a flyout instead of acting. */
  children?: MenuItem[]
  /** Draws a divider above this entry. */
  sep?: boolean
  /** Colour dot shown before the label. */
  dot?: string
  /** Leading icon. */
  icon?: ReactNode
  /** Shows a check mark: the current choice. */
  check?: boolean
}

interface Props {
  x: number
  y: number
  items: MenuItem[]
  chips?: { label: string; onClick: () => void }[]
  onClose: () => void
}

/** Closes on Escape before any other layer (task panel, modal) sees the key. */
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An open slash menu or picker takes the key first (it closes only itself).
      if (e.key === 'Escape' && !document.querySelector('.slash-menu, .slash-anchor')) {
        e.stopImmediatePropagation()
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
}

/** Keeps a fixed-position box inside the viewport. */
function useClamp<T extends HTMLElement = HTMLDivElement>(x: number, y: number) {
  const ref = useRef<T>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    setPos({
      left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
    })
  }, [x, y])
  return { ref, pos }
}

function useOutside(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        swallowNextClick(window, inLayer)
        onClose()
      }
    }
    document.addEventListener('mousedown', down, true)
    return () => document.removeEventListener('mousedown', down, true)
  }, [ref, onClose])
}

/**
 * Scrolling the page behind a floating layer closes it, so the layer never floats away from
 * its anchor. A wheel over a short fixed layer closes it too instead of being swallowed.
 */
export function useDismissOnScroll(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const onScroll = (e: Event) => {
      if (shouldDismissOnScroll(ref.current, e.target)) onClose()
    }
    const onWheel = (e: WheelEvent) => {
      const el = ref.current
      if (
        el &&
        el.contains(e.target as Node) &&
        wheelOverFixedLayerCloses(el.scrollHeight, el.clientHeight)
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

function Entries({ items, onClose }: { items: MenuItem[]; onClose: () => void }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <>
      {items.map((m, i) => (
        <div
          key={m.label}
          className={`cm-item-wrap${m.sep ? ' sep' : ''}`}
          onMouseEnter={() => setOpen(m.children ? i : null)}
        >
          <button
            type="button"
            role="menuitem"
            disabled={m.disabled}
            className={`cm-item${m.danger ? ' danger' : ''}`}
            onClick={() => {
              if (m.children) {
                setOpen(i)
                return
              }
              onClose()
              m.onClick?.()
            }}
          >
            {m.icon && <span className="cm-icon">{m.icon}</span>}
            {m.dot && <span className="cm-dot" style={{ background: m.dot }} />}
            <span className="cm-label">{m.label}</span>
            {m.check && <Check size={14} className="cm-check" />}
            {m.hint && !isTouch() && <span className="cm-hint">{m.hint}</span>}
            {m.children && <ChevronRight size={14} className="cm-hint" />}
          </button>
          {m.children && open === i && (
            <div className="cm cm-fly" role="menu">
              <Entries items={m.children} onClose={onClose} />
            </div>
          )}
        </div>
      ))}
    </>
  )
}

export function ContextMenu({ x, y, items, chips, onClose }: Props) {
  const { ref, pos } = useClamp(x, y)
  useOutside(ref, onClose)
  useDismissOnScroll(ref, onClose)
  useEscape(onClose)
  return (
    <div ref={ref} className="cm" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {chips && (
        <div className="cm-chips top">
          {chips.map((c) => (
            <button
              key={c.label}
              type="button"
              className="cm-chip"
              onClick={() => {
                onClose()
                c.onClick()
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
      <Entries items={items} onClose={onClose} />
    </div>
  )
}

interface PickerProps<T> {
  x: number
  y: number
  title: string
  options: T[]
  label: (o: T) => string
  dot?: (o: T) => string | undefined
  onPick: (o: T) => void
  onClose: () => void
}

/** Searchable single choice list in a floating box. */
export function Picker<T>({ x, y, title, options, label, dot, onPick, onClose }: PickerProps<T>) {
  const { ref, pos } = useClamp(x, y)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  useOutside(ref, onClose)
  useDismissOnScroll(ref, onClose)
  useEscape(onClose)
  const shown = options
    .filter((o) => label(o).toLowerCase().includes(q.toLowerCase()))
    .slice(0, 100)
  return (
    <div ref={ref} className="cm picker" style={pos}>
      <div className="cm-title">{title}</div>
      <input
        autoFocus
        placeholder="Search"
        aria-label={title}
        value={q}
        onChange={(e) => {
          setQ(e.target.value)
          setSel(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setSel(Math.min(sel + 1, shown.length - 1))
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            setSel(Math.max(sel - 1, 0))
          }
          if (e.key === 'Enter' && shown[sel]) {
            onClose()
            onPick(shown[sel])
          }
        }}
      />
      <div className="picker-list" role="listbox">
        {shown.map((o, i) => (
          <button
            key={label(o) + i}
            type="button"
            role="option"
            aria-selected={i === sel}
            className={`cm-item${i === sel ? ' on' : ''}`}
            onMouseEnter={() => setSel(i)}
            onClick={() => {
              onClose()
              onPick(o)
            }}
          >
            {dot?.(o) && <span className="cm-dot" style={{ background: dot(o) }} />}
            <span className="cm-label">{label(o)}</span>
          </button>
        ))}
        {!shown.length && <p className="muted small pad">No matches</p>}
      </div>
    </div>
  )
}

/** One line text popover (rename, quick create). Enter confirms, Escape cancels. */
export function TextPopover({
  x,
  y,
  title,
  initial,
  confirm,
  onSubmit,
  onClose,
  children,
}: {
  x: number
  y: number
  title: string
  initial: string
  confirm: string
  onSubmit: (v: string) => void
  onClose: () => void
  children?: ReactNode
}) {
  const { ref, pos } = useClamp<HTMLFormElement>(x, y)
  const [v, setV] = useState(initial)
  useOutside(ref, onClose)
  useDismissOnScroll(ref, onClose)
  useEscape(onClose)
  return (
    <form
      ref={ref}
      className="cm pop"
      style={pos}
      onSubmit={(e) => {
        e.preventDefault()
        if (v.trim()) {
          onClose()
          onSubmit(v.trim())
        }
      }}
    >
      <div className="cm-title">{title}</div>
      <input
        autoFocus
        aria-label={title}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
      />
      {children}
      <button type="submit" className="btn primary">
        {confirm}
      </button>
    </form>
  )
}
