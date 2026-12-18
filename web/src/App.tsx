import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useContainers, useIsMobile, usePersisted } from './app'
import { CalendarView } from './ui/CalendarView'
import { Globals, openPalette } from './ui/Globals'
import { ListView } from './ui/ListView'
import { Reports } from './ui/Reports'
import { Settings } from './ui/Settings'
import { Sidebar, SpaceAvatar } from './ui/Sidebar'
import { TaskPanel } from './ui/TaskPanel'
import { Tooltips } from './ui/Tooltip'
import { SyncIndicator, TimerChip } from './ui/TopBar'
import { useTimerShortcuts } from './lib/timerShortcuts'
import { useReminderScheduler } from './lib/useReminders'
import { containerPath } from './lib/tree'
import {
  CalendarDays,
  CalendarTile,
  ChartColumn,
  ChevronDown,
  Folder,
  House,
  ListChecks,
  Menu,
  Search,
  Settings as Gear,
  SquarePen,
} from './ui/icons'

type View = 'calendar' | 'list' | 'reports' | 'settings'
const TABS: [View, string, ReactNode][] = [
  ['calendar', 'Calendar', <CalendarTile key="c" />],
  ['list', 'List', <ListChecks key="l" size={16} />],
  ['reports', 'Time Reporting', <ChartColumn key="r" size={16} />],
]
const PINS: [View, string, ReactNode][] = [
  ['calendar', 'Time Blocking: Weekly', <CalendarDays key="c" size={14} />],
  ['list', 'Tasks', <ListChecks key="l" size={14} />],
  ['reports', 'Time Reporting', <ChartColumn key="r" size={14} />],
]

export function App() {
  const mobile = useIsMobile()
  const [view, setView] = usePersisted<View>('block.view', 'calendar')
  const [selected, setSelected] = usePersisted<string | null>('block.selected', null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [drawer, setDrawer] = useState(false)
  const [sideHidden, setSideHidden] = usePersisted('block.sidebarHidden', false)
  const [notice, setNotice] = useState<string | null>(null)
  const closePanel = useCallback(() => setOpenId(null), [])
  useTimerShortcuts()
  useReminderScheduler(setNotice)

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(t)
  }, [notice])
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('task')
    if (id) setOpenId(id)
  }, [])
  useEffect(() => {
    const go = () => setView('reports')
    window.addEventListener('block:go-reports', go)
    return () => window.removeEventListener('block:go-reports', go)
  })
  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  const select = (id: string | null) => {
    setSelected(id)
    setDrawer(false)
  }
  const toggleSidebar = () => (mobile ? setDrawer((d) => !d) : setSideHidden(!sideHidden))

  return (
    <div className="app">
      <header className="topbar">
        <div className="tb-row">
          <div className="tb-left">
            {mobile ? (
              <button className="tb-icon" aria-label="Open sidebar" onClick={() => setDrawer(true)}>
                <Menu size={16} />
              </button>
            ) : (
              <button
                className="ws-switch"
                aria-label="Toggle sidebar"
                title="Toggle sidebar"
                onClick={toggleSidebar}
              >
                <span className="ws-logo" aria-hidden>
                  B
                </span>
                <ChevronDown size={14} className="ws-chev" />
              </button>
            )}
            <button
              className="tb-icon"
              aria-label="Calendar"
              title="Calendar"
              onClick={() => setView('calendar')}
            >
              <CalendarDays size={16} />
            </button>
          </div>
          <button className="search-pill" onClick={openPalette} aria-label="Search (Ctrl K)">
            <Search size={14} />
            <span>Search</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="tb-right">
            <button
              className="tb-icon"
              aria-label="Create task"
              title="Create task"
              onClick={() => window.dispatchEvent(new Event('block:create-task'))}
            >
              <SquarePen size={16} />
            </button>
            <TimerChip onOpen={setOpenId} />
            <SyncIndicator />
            <button
              className={`avatar-btn${view === 'settings' ? ' on' : ''}`}
              aria-label="Settings"
              title="Settings"
              onClick={() => setView('settings')}
            >
              N
            </button>
          </div>
        </div>
        {!mobile && (
          <nav className="pins" aria-label="Pinned">
            {PINS.map(([v, label, icon]) => (
              <button
                key={label}
                className={`pin${view === v ? ' on' : ''}`}
                onClick={() => setView(v)}
              >
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </nav>
        )}
      </header>
      <div className="frame">
        {!mobile && (
          <nav className="rail" aria-label="Apps">
            <button
              className={`rail-btn${view !== 'settings' ? ' home' : ''}`}
              aria-label="Home"
              title="Home"
              onClick={() => setView('calendar')}
            >
              <House size={18} />
            </button>
            <button
              className="rail-btn"
              aria-label="Planner"
              title="Planner"
              onClick={() => setView('calendar')}
            >
              <CalendarDays size={18} />
            </button>
            <button
              className="rail-btn"
              aria-label="Time Reporting"
              title="Time Reporting"
              onClick={() => setView('reports')}
            >
              <ChartColumn size={18} />
            </button>
            <span className="spacer" />
            <button
              className={`rail-btn${view === 'settings' ? ' on' : ''}`}
              aria-label="Settings"
              title="Settings"
              onClick={() => setView('settings')}
            >
              <Gear size={18} />
            </button>
          </nav>
        )}
        <div className="shell">
          {((!mobile && !sideHidden) || (mobile && drawer)) && (
            <>
              {mobile && <div className="scrim" onClick={() => setDrawer(false)} />}
              <div className={mobile ? 'drawer' : 'side-wrap'}>
                <Sidebar selected={selected} onSelect={select} onCollapse={toggleSidebar} />
              </div>
            </>
          )}
          <main className="content">
            <LocationHeader selected={selected} />
            <div className="tabs" role="tablist">
              {TABS.map(([v, l, icon]) => (
                <button
                  key={v}
                  role="tab"
                  aria-selected={view === v}
                  className={view === v ? 'on' : ''}
                  onClick={() => setView(v)}
                >
                  {icon}
                  <span>{l}</span>
                </button>
              ))}
            </div>
            <div className="view">
              {view === 'calendar' && (
                <CalendarView
                  selected={selected}
                  onOpen={setOpenId}
                  onNotice={setNotice}
                  onCreated={setSelected}
                  onClearScope={() => select(null)}
                />
              )}
              {view === 'list' && <ListView selected={selected} onOpen={setOpenId} />}
              {view === 'reports' && <Reports />}
              {view === 'settings' && <Settings />}
            </div>
          </main>
        </div>
      </div>
      {openId && <TaskPanel key={openId} itemId={openId} onClose={closePanel} onOpen={setOpenId} />}
      <Globals
        view={view}
        onView={setView}
        selected={selected}
        onSelect={select}
        onOpen={setOpenId}
        onToggleSidebar={toggleSidebar}
        onNotice={setNotice}
      />
      {notice && (
        <div className="toast" role="alert">
          {notice}
        </div>
      )}
      <Tooltips />
    </div>
  )
}

function LocationHeader({ selected }: { selected: string | null }) {
  const containers = useContainers()
  const path = selected
    ? containerPath(containers, selected)
        .map((id) => containers.find((c) => c.id === id))
        .filter((c) => !!c)
    : []
  return (
    <div className="loc-head">
      <nav className="loc-crumbs" aria-label="Location">
        {path.length === 0 && <span className="loc-name">All Tasks</span>}
        {path.map((c, i) => (
          <span key={c.id} className="loc-crumb">
            {i > 0 && (
              <span className="loc-slash" aria-hidden>
                /
              </span>
            )}
            {i === 0 ? (
              <SpaceAvatar space={c} size={18} />
            ) : c.source_kind === 'folder' ? (
              <Folder size={14} className="muted" />
            ) : (
              <ListChecks size={14} style={{ color: path[0]?.color ?? undefined }} />
            )}
            <span className={i === path.length - 1 ? 'loc-name' : ''}>{c.name}</span>
          </span>
        ))}
      </nav>
    </div>
  )
}
