import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import { SlidersHorizontal } from '../icons'
import { RunningDot, TimerBarItem } from '../TimerFab'
import { Mark } from './Rail'
import type { NavEntry, NavView } from './useNav'

/**
 * The phone's bar: up to four groups with the logo, which opens Home, between them. A tap on a
 * group goes straight to the page last used there, and while you are in one its pages stand in a
 * row above the bar, so any other of them is one tap away. The row leaves with the header. Holding
 * a finger on the bar arranges it, as does the button at the end of the row.
 */
export function BottomBar({
  groups,
  active,
  onGo,
  onGroup,
  onCustomize,
  home,
  mark,
}: {
  groups: NavView[]
  active: string | null
  onGo: (key: string) => void
  onGroup: (group: NavView) => void
  onCustomize: () => void
  home: { label: string; on: boolean; go: () => void }
  mark: ReactNode
}) {
  const here = groups.find((g) => g.entries.some((e) => e.key === active))
  // A home that has its own place in the bar is lit there, never twice.
  const homeOn = home.on && !here
  const hold = useHold(onCustomize)
  const half = Math.ceil(groups.length / 2)
  const button = (g: NavView) => {
    const [first] = g.entries
    if (g.entries.length === 1 && first!.key === 'timer' && g.label === first!.label) {
      return <TimerBarItem key={g.id} on={here === g} onClick={() => onGo('timer')} />
    }
    const lone = g.entries.length === 1
    return (
      <button
        key={g.id}
        type="button"
        className={`bn-btn${here === g ? ' on' : ''}`}
        aria-current={here === g ? (lone ? 'page' : 'true') : undefined}
        aria-haspopup={lone && first!.key === 'routines' ? 'dialog' : undefined}
        onClick={() => (lone ? onGo(first!.key) : onGroup(g))}
      >
        <span className="bn-ico">
          {g.icon(20)}
          {g.entries.some((e) => e.key === 'timer') && <RunningDot />}
          <Mark entries={g.entries} />
        </span>
        <span className="bn-name">{g.label}</span>
      </button>
    )
  }
  return (
    <>
      {here && here.entries.length > 1 && (
        <Strip key={here.id} group={here} active={active} onGo={onGo} onCustomize={onCustomize} />
      )}
      <nav className="bottom-nav" aria-label="Apps" {...hold}>
        {groups.slice(0, half).map(button)}
        <button
          type="button"
          className={`bn-btn bn-logo${homeOn ? ' on' : ''}`}
          aria-label={home.label}
          aria-current={homeOn ? 'page' : undefined}
          onClick={home.go}
        >
          {mark}
        </button>
        {groups.slice(half).map(button)}
      </nav>
    </>
  )
}

const HOLD_MS = 500

/** A finger resting on the bar; the tap that would follow does nothing. */
function useHold(act: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const from = useRef({ x: 0, y: 0 })
  const held = useRef(false)
  const stop = () => clearTimeout(timer.current)
  useEffect(() => stop, [])
  return {
    onPointerDown: (e: PointerEvent) => {
      held.current = false
      from.current = { x: e.clientX, y: e.clientY }
      stop()
      timer.current = setTimeout(() => {
        held.current = true
        navigator.vibrate?.(10)
        act()
      }, HOLD_MS)
    },
    onPointerMove: (e: PointerEvent) => {
      if (Math.hypot(e.clientX - from.current.x, e.clientY - from.current.y) > 10) stop()
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClickCapture: (e: { stopPropagation: () => void; preventDefault: () => void }) => {
      if (!held.current) return
      held.current = false
      e.stopPropagation()
      e.preventDefault()
    },
  }
}

function Strip({
  group,
  active,
  onGo,
  onCustomize,
}: {
  group: NavView
  active: string | null
  onGo: (key: string) => void
  onCustomize: () => void
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const on = ref.current?.querySelector<HTMLElement>('.on')
    if (!on || !ref.current) return
    ref.current.scrollLeft = on.offsetLeft - (ref.current.clientWidth - on.offsetWidth) / 2
  }, [active])
  const row = (e: NavEntry) => (
    <button
      key={e.key}
      type="button"
      className={`bn-page${active === e.key ? ' on' : ''}`}
      aria-current={active === e.key ? 'page' : undefined}
      onClick={() => onGo(e.key)}
    >
      <span className="bn-ico">
        {e.icon(16)}
        {e.key === 'timer' && <RunningDot />}
      </span>
      {e.label}
      <Mark entries={[e]} />
    </button>
  )
  return (
    <div className="bn-strip">
      <nav aria-label={group.label} ref={ref}>
        {group.entries.map(row)}
      </nav>
      <button
        type="button"
        className="bn-arrange"
        aria-label="Customize bar"
        title="Customize bar"
        onClick={onCustomize}
      >
        <SlidersHorizontal size={16} />
      </button>
    </div>
  )
}
