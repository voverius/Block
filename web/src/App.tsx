import { useCallback, useEffect, useState } from 'react'
import { useIsMobile, usePersisted } from './app'
import { CalendarView } from './ui/CalendarView'
import { Globals } from './ui/Globals'
import { ListView } from './ui/ListView'
import { Reports } from './ui/Reports'
import { Settings } from './ui/Settings'
import { Sidebar } from './ui/Sidebar'
import { TaskPanel } from './ui/TaskPanel'
import { SyncIndicator, TimerPill } from './ui/TopBar'
import { useTimerShortcuts } from './lib/timerShortcuts'
import { useReminderScheduler } from './lib/useReminders'

type View = 'calendar' | 'list' | 'reports' | 'settings'
const TABS: [View, string][] = [
  ['calendar', 'Calendar'], ['list', 'List'], ['reports', 'Reports'], ['settings', 'Settings'],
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
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  const select = (id: string | null) => {
    setSelected(id)
    setDrawer(false)
  }

  return (
    <div className="app">
      <header className="topbar">
        {mobile && (
          <button className="icon-btn menu" aria-label="Open sidebar" onClick={() => setDrawer(true)}>
            ☰
          </button>
        )}
        <strong className="brand">Block</strong>
        <TimerPill onOpen={setOpenId} />
        <span className="spacer" />
        <SyncIndicator />
      </header>
      <div className="body">
        {((!mobile && !sideHidden) || (mobile && drawer)) && (
          <>
            {mobile && <div className="scrim" onClick={() => setDrawer(false)} />}
            <div className={mobile ? 'drawer' : 'side-wrap'}>
              <Sidebar selected={selected} onSelect={select} />
            </div>
          </>
        )}
        <main className="content">
          <div className="tabs" role="tablist">
            {TABS.map(([v, l]) => (
              <button key={v} role="tab" aria-selected={view === v} className={view === v ? 'on' : ''}
                onClick={() => setView(v)}>{l}</button>
            ))}
          </div>
          <div className="view">
            {view === 'calendar' && (
              <CalendarView selected={selected} onOpen={setOpenId} onNotice={setNotice}
                onCreated={setSelected} onClearScope={() => select(null)} />
            )}
            {view === 'list' && <ListView selected={selected} onOpen={setOpenId} />}
            {view === 'reports' && <Reports />}
            {view === 'settings' && <Settings />}
          </div>
        </main>
      </div>
      {openId && <TaskPanel key={openId} itemId={openId} onClose={closePanel} onOpen={setOpenId} />}
      <Globals view={view} onView={setView} selected={selected} onSelect={select} onOpen={setOpenId}
        onToggleSidebar={() => (mobile ? setDrawer((d) => !d) : setSideHidden(!sideHidden))}
        onNotice={setNotice} />
      {notice && <div className="toast" role="alert">{notice}</div>}
    </div>
  )
}
