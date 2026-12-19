import { useCallback, useEffect, useState } from 'react'
import { useContainers, useIsMobile, usePersisted } from './app'
import { Home } from './ui/Home'
import { CalendarView } from './ui/CalendarView'
import { Globals, openPalette } from './ui/Globals'
import { LocationView } from './ui/LocationView'
import { Reports } from './ui/Reports'
import { Settings } from './ui/Settings'
import { Sidebar, SpaceAvatar } from './ui/Sidebar'
import { TaskPanel } from './ui/TaskPanel'
import { Tooltips } from './ui/Tooltip'
import { SyncIndicator, TimerFab } from './ui/TimerFab'
import { useTimerShortcuts } from './lib/timerShortcuts'
import { useReminderScheduler } from './lib/useReminders'
import { containerPath } from './lib/tree'
import { requestCalendarDay } from './lib/calendarGoto'
import {
  CalendarDays,
  ChartColumn,
  Folder,
  House,
  ListChecks,
  Menu,
  Search,
  Settings as Gear,
} from './ui/icons'

/** 'list' is the selected location with its imported views; the rest open from the rail. */
type View = 'home' | 'calendar' | 'list' | 'reports' | 'settings'
export function App() {
  const mobile = useIsMobile()
  // Home is where the app opens; the other views are reached from it.
  const [view, setView] = useState<View>('home')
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
    if (id !== null) setView('list')
    setDrawer(false)
  }
  const go = (v: View) => {
    setView(v)
    setDrawer(false)
  }
  const toggleSidebar = () => (mobile ? setDrawer((d) => !d) : setSideHidden(!sideHidden))

  return (
    <div className="app">
      <div className="frame">
        {!mobile && (
          <nav className="rail" aria-label="Apps">
            <button
              className="rail-btn"
              aria-label="Toggle sidebar"
              title="Toggle sidebar"
              onClick={toggleSidebar}
            >
              <Menu size={18} />
            </button>
            <button
              className={`rail-btn${view === 'home' ? ' home' : ''}`}
              aria-label="Home"
              title="Home"
              onClick={() => setView('home')}
            >
              <House size={18} />
            </button>
            <button
              className={`rail-btn${view === 'calendar' ? ' on' : ''}`}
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
            <SyncIndicator onClick={() => setView('settings')} />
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
                {mobile ? (
                  <>
                    <nav className="drawer-nav" aria-label="Apps">
                      <button className="dn-btn" onClick={() => go('home')}>
                        <House size={18} /> Home
                      </button>
                      <button className="dn-btn" onClick={() => go('calendar')}>
                        <CalendarDays size={18} /> Planner
                      </button>
                      <button className="dn-btn" onClick={() => go('reports')}>
                        <ChartColumn size={18} /> Time Reporting
                      </button>
                      <button
                        className="dn-btn"
                        onClick={() => {
                          setDrawer(false)
                          openPalette()
                        }}
                      >
                        <Search size={18} /> Search
                      </button>
                      <button className="dn-btn" onClick={() => go('settings')}>
                        <Gear size={18} /> Settings
                      </button>
                    </nav>
                    <div className="drawer-body">
                      <Sidebar selected={selected} onSelect={select} onCollapse={toggleSidebar} />
                    </div>
                  </>
                ) : (
                  <Sidebar selected={selected} onSelect={select} onCollapse={toggleSidebar} />
                )}
              </div>
            </>
          )}
          <main className="content">
            <LocationHeader
              selected={selected}
              mobile={mobile}
              title={view === 'home' ? 'Home' : null}
              onMenu={() => setDrawer(true)}
              onSettings={() => setView('settings')}
              onView={setView}
            />
            <div className="view">
              {view === 'home' && (
                <Home
                  onOpen={setOpenId}
                  onCalendar={(day) => {
                    requestCalendarDay(day)
                    setView('calendar')
                  }}
                />
              )}
              {view === 'calendar' && (
                <CalendarView
                  selected={selected}
                  onOpen={setOpenId}
                  onNotice={setNotice}
                  onCreated={setSelected}
                  onClearScope={() => select(null)}
                />
              )}
              {view === 'list' && <LocationView selected={selected} onOpen={setOpenId} />}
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
      <TimerFab onOpen={setOpenId} />
      {notice && (
        <div className="toast" role="alert">
          {notice}
        </div>
      )}
      <Tooltips />
    </div>
  )
}

function LocationHeader({
  selected,
  mobile,
  title,
  onMenu,
  onSettings,
  onView,
}: {
  selected: string | null
  mobile: boolean
  title: string | null
  onMenu: () => void
  onSettings: () => void
  onView: (v: View) => void
}) {
  const containers = useContainers()
  const path =
    selected && !title
      ? containerPath(containers, selected)
          .map((id) => containers.find((c) => c.id === id))
          .filter((c) => !!c)
      : []
  return (
    <div className="loc-head">
      {mobile && (
        <button className="loc-btn loc-menu" aria-label="Open sidebar" onClick={onMenu}>
          <Menu size={16} />
        </button>
      )}
      <nav className="loc-crumbs" aria-label="Location">
        {path.length === 0 && <span className="loc-name">{title ?? 'All Tasks'}</span>}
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
      {mobile && (
        <div className="loc-tools">
          <button className="loc-btn" aria-label="Home" title="Home" onClick={() => onView('home')}>
            <House size={16} />
          </button>
          <button
            className="loc-btn"
            aria-label="Calendar"
            title="Calendar"
            onClick={() => onView('calendar')}
          >
            <CalendarDays size={16} />
          </button>
          <button
            className="loc-btn"
            aria-label="Time Reporting"
            title="Time Reporting"
            onClick={() => onView('reports')}
          >
            <ChartColumn size={16} />
          </button>
          <button className="loc-btn" aria-label="Search" title="Search" onClick={openPalette}>
            <Search size={16} />
          </button>
          <SyncIndicator onClick={onSettings} />
          <button className="loc-btn" aria-label="Settings" title="Settings" onClick={onSettings}>
            <Gear size={16} />
          </button>
        </div>
      )}
    </div>
  )
}
