import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DeskMark } from '../desk/Desk'
import type { NavEntry, NavView } from './useNav'

/** Resting on a group opens it; leaving it allows for a corner cut on the way to its pages. */
const OPEN_MS = 80
const CLOSE_MS = 220

interface Props {
  groups: NavView[]
  /** The item that is current, and whether its page is the one shown. */
  active: string | null
  onGo: (key: string) => void
  /** Opens a group: the page last used there. */
  onGroup: (group: NavView) => void
}

/** Marks an item, or the closed group that holds it. */
export const Mark = ({ entries }: { entries: NavEntry[] }) =>
  entries.some((e) => e.key === 'desk') ? <DeskMark /> : null

/**
 * The desktop rail: one icon per group. The group you are in stays open with its pages under it;
 * any other shows them beside it while the pointer rests on it, and a click goes to the page last
 * used there.
 */
export function Rail({ groups, active, onGo, onGroup }: Props) {
  const [open, setOpen] = useState<{ id: string; left: number; top: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const later = (ms: number, next: typeof open) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setOpen(next), ms)
  }
  const enter = (id: string) => (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'touch') return
    const r = e.currentTarget.getBoundingClientRect()
    later(OPEN_MS, { id, left: r.right + 6, top: r.top })
  }
  const leave = () => later(CLOSE_MS, null)
  const close = () => {
    clearTimeout(timer.current)
    setOpen(null)
  }
  const pick = (go: () => void) => () => {
    close()
    go()
  }
  const item = (e: NavEntry, inside = false) => (
    <button
      key={e.key}
      type="button"
      className={`rail-btn${inside ? ' in' : ''}${active === e.key ? ' on' : ''}`}
      aria-label={e.label}
      aria-current={active === e.key ? 'page' : undefined}
      onClick={pick(() => onGo(e.key))}
    >
      {e.icon(inside ? 16 : 18)}
      <span className="rail-name">{e.label}</span>
      <Mark entries={[e]} />
    </button>
  )
  const shown = groups.find((g) => g.id === open?.id && g.entries.length > 1)
  return (
    <div className="rail-list" onScroll={close}>
      {groups.map((g) => {
        // A page alone goes by the name of its group, if it has one.
        if (g.entries.length === 1) {
          return item({ key: g.entries[0]!.key, label: g.label, icon: g.icon })
        }
        const here = g.entries.some((e) => e.key === active)
        return (
          <div
            key={g.id}
            className={`rail-group${here ? ' here' : ''}`}
            role="group"
            aria-label={g.label}
          >
            <button
              type="button"
              className="rail-btn"
              aria-label={g.label}
              aria-expanded={here || open?.id === g.id}
              onPointerEnter={enter(g.id)}
              onPointerLeave={leave}
              onClick={pick(() => onGroup(g))}
            >
              {g.icon(18)}
              <span className="rail-name">{g.label}</span>
              {!here && <Mark entries={g.entries} />}
            </button>
            {here && g.entries.map((e) => item(e, true))}
          </div>
        )
      })}
      {open && shown && (
        <Beside left={open.left} top={open.top}>
          <div
            className="rail-fly"
            role="group"
            aria-label={`Pages of ${shown.label}`}
            onPointerEnter={() => clearTimeout(timer.current)}
            onPointerLeave={leave}
          >
            <strong>{shown.label}</strong>
            {shown.entries.map((e) => (
              <button
                key={e.key}
                type="button"
                className={`rail-row${active === e.key ? ' on' : ''}`}
                onClick={pick(() => onGo(e.key))}
              >
                {e.icon(16)}
                <span>{e.label}</span>
                <Mark entries={[e]} />
              </button>
            ))}
          </div>
        </Beside>
      )}
    </div>
  )
}

/** Next to the rail, moved up where it would leave the window. */
function Beside({ left, top, children }: { left: number; top: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(top)
  useEffect(() => {
    const h = ref.current?.offsetHeight ?? 0
    setAt(Math.max(8, Math.min(top, window.innerHeight - h - 8)))
  }, [top, children])
  return createPortal(
    <div ref={ref} className="rail-beside" style={{ left, top: at }}>
      {children}
    </div>,
    document.body,
  )
}
