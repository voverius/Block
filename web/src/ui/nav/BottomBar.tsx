import { useEffect, useRef, type ReactNode } from 'react'
import { RunningDot, TimerBarItem } from '../TimerFab'
import { Mark } from './Rail'
import type { NavEntry, NavView } from './useNav'

/**
 * The phone's bar: up to four groups with the logo, which opens Home, between them. A tap on a
 * group goes straight to the page last used there, and while you are in one its pages stand in a
 * row above the bar, so any other of them is one tap away. The row leaves with the header.
 */
export function BottomBar({
  groups,
  active,
  onGo,
  onGroup,
  home,
  mark,
}: {
  groups: NavView[]
  active: string | null
  onGo: (key: string) => void
  onGroup: (group: NavView) => void
  home: { label: string; on: boolean; go: () => void }
  mark: ReactNode
}) {
  const here = groups.find((g) => g.entries.some((e) => e.key === active))
  // A home that has its own place in the bar is lit there, never twice.
  const homeOn = home.on && !here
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
        <Strip key={here.id} group={here} active={active} onGo={onGo} />
      )}
      <nav className="bottom-nav" aria-label="Apps">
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

function Strip({
  group,
  active,
  onGo,
}: {
  group: NavView
  active: string | null
  onGo: (key: string) => void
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
    <nav className="bn-strip" aria-label={group.label} ref={ref}>
      {group.entries.map(row)}
    </nav>
  )
}
