import { inLayer, swallowNextClick } from '../lib/dismiss'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Menu, type MenuItem } from './controls/Menu'
import { useDismissOnScroll, useLayer } from './controls/layers'

export type { MenuItem }
export { useDismissOnScroll }

interface Props {
  x: number
  y: number
  items: MenuItem[]
  chips?: { label: string; onClick: () => void }[]
  onClose: () => void
}

/**
 * Closes on Escape before any other layer (task panel, modal) sees the key: the layer joins
 * the shared stack of `./controls`, so only the newest open layer closes.
 */
export function useEscape(onClose: () => void) {
  const ref = useRef<Element | null>(null)
  useLayer({ ref, onEscape: onClose })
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

/** Right-click menu at a point: the shared `Menu` (submenus beside it, a sheet on phones). */
export function ContextMenu({ x, y, items, chips, onClose }: Props) {
  const header = chips && (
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
  )
  return <Menu anchor={{ x, y }} items={items} label="Actions" header={header} onClose={onClose} />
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
