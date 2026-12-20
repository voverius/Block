import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { router } from './lib/route'
import { useRoute } from './lib/useRoute'
import type { Dest } from './lib/route'
import { useContainers, useIsMobile, usePersisted } from './app'
import { Home } from './ui/Home'
import { CalendarView } from './ui/CalendarView'
import { Globals, openPalette } from './ui/Globals'
import { LocationView } from './ui/LocationView'
import { Reports } from './ui/Reports'
import { Budget } from './ui/Budget'
import { Settings } from './ui/Settings'
import { isTouchDevice } from './lib/touch'
import { Sidebar, SpaceAvatar } from './ui/Sidebar'
import { TaskPanel } from './ui/TaskPanel'
import { Tooltips } from './ui/Tooltip'
import { SyncIndicator, TimerBarItem, TimerControl } from './ui/TimerFab'
import { ReminderHost } from './ui/ReminderDialog'
import { HeaderSlotContext } from './ui/PageHeader'
import { useTimerShortcuts } from './lib/timerShortcuts'
import { useReminderScheduler, useSeriesScheduler } from './lib/useReminders'
import { NOTICE_EVENT } from './ui/ItemMenu'
import { ToastHost, showToast } from './ui/controls'
import { containerKind, containerPath } from './lib/tree'
import type { SettingsSection } from './ui/Settings'
import {
  CalendarCheck,
  CalendarDays,
  ChartColumn,
  Folder,
  FolderTree,
  ListChecks,
  Menu,
  Search,
  Settings as Gear,
  Wallet,
} from './ui/icons'

const TITLES: Partial<Record<View, string>> = {
  home: 'Today',
  calendar: 'Calendar',
  reports: 'Reports',
  budget: 'Budget',
  settings: 'Settings',
}

const VIEW_OF: Record<Dest, View> = {
  calendar: 'calendar',
  today: 'home',
  folders: 'list',
  budget: 'budget',
  reports: 'reports',
  settings: 'settings',
}
const DEST_OF: Record<View, Dest> = {
  calendar: 'calendar',
  home: 'today',
  list: 'folders',
  budget: 'budget',
  reports: 'reports',
  settings: 'settings',
}

/** 'list' is the selected location with its imported views; the rest open from the rail. */
type View = 'home' | 'calendar' | 'list' | 'reports' | 'budget' | 'settings'

/** The five destinations, in the order of the rail and the phone's bottom bar. */
const NAV: { view: View; label: string; Icon: typeof CalendarDays }[] = [
  { view: 'calendar', label: 'Calendar', Icon: CalendarDays },
  { view: 'home', label: 'Today', Icon: CalendarCheck },
  { view: 'list', label: 'Folders', Icon: FolderTree },
  { view: 'budget', label: 'Budget', Icon: Wallet },
  { view: 'reports', label: 'Reports', Icon: ChartColumn },
]

export function App() {
  const mobile = useIsMobile()
  const containers = useContainers()
  // The address says where we are; the calendar is where the app opens.
  const route = useRoute()
  const view = VIEW_OF[route.dest]
  const settingsAt = route.settingsAt ?? undefined
  const [remembered, setSelected] = usePersisted<string | null>('block.selected', null)
  const selected = route.locationId ?? remembered
  const openId = route.taskId
  const [drawer, setDrawer] = useState(false)
  // The spaces explorer is a panel of the explorer view only; its open state is remembered.
  const [explorerOpen, setExplorerOpen] = usePersisted('block.explorerOpen', true)
  const [notice, setNotice] = useState<string | null>(null)
  const closePanel = useCallback(() => router.closeTask(), [])
  const setOpenId = useCallback((id: string | null) => {
    if (id) router.openTask(id)
    else router.closeTask()
  }, [])
  const setView = useCallback((v: View) => {
    router.go({ dest: DEST_OF[v] })
  }, [])
  // Pages put their own controls into the header slot and may replace the title.
  const [slotEl, setSlotEl] = useState<HTMLElement | null>(null)
  const [pageTitle, setPageTitle] = useState<string | null>(null)
  const slot = useMemo(() => ({ el: slotEl, setTitle: setPageTitle }), [slotEl])
  useTimerShortcuts()
  useReminderScheduler(setNotice)
  useSeriesScheduler()

  // Notices are toasts: one at a time with the undo toasts (design-system 15).
  useEffect(() => {
    if (!notice) return
    showToast({ text: notice })
    setNotice(null)
  }, [notice])
  useEffect(() => {
    // An old `?task=<id>` link, and the bare address, become hash routes (kept in place).
    const id = new URLSearchParams(window.location.search).get('task')
    if (id) {
      history.replaceState(null, '', window.location.pathname + `#/calendar`)
      router.openTask(id)
    } else if (!window.location.hash) {
      history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search + '#/calendar',
      )
    }
  }, [])
  useEffect(() => {
    // A folder reached by address is the one remembered next time.
    if (route.locationId && route.locationId !== remembered) setSelected(route.locationId)
  }, [route.locationId, remembered, setSelected])
  useEffect(() => {
    const show = (e: Event) => setNotice((e as CustomEvent<string>).detail)
    window.addEventListener(NOTICE_EVENT, show)
    return () => window.removeEventListener(NOTICE_EVENT, show)
  }, [])
  useEffect(() => {
    const go = () => setView('reports')
    window.addEventListener('block:go-reports', go)
    return () => window.removeEventListener('block:go-reports', go)
  })
  useEffect(() => {
    const go = (e: Event) => {
      router.go({
        dest: 'settings',
        settingsAt: (e as CustomEvent<SettingsSection | undefined>).detail ?? null,
      })
    }
    window.addEventListener('block:go-settings', go)
    return () => window.removeEventListener('block:go-settings', go)
  })
  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  const select = (id: string) => {
    setSelected(id)
    const c = containers.find((x) => x.id === id)
    router.go({
      dest: 'folders',
      locationId: id,
      kind: c
        ? containerKind(
            c,
            containers.some((k) => k.parent_id === id),
          )
        : 'list',
    })
    setDrawer(false)
  }
  const openSettings = (at?: SettingsSection) => {
    router.go({ dest: 'settings', settingsAt: at ?? null })
  }
  const goFolders = () => (selected ? select(selected) : setView('list'))
  /** The Folders button: enter the explorer (panel open), or show and hide the panel in it. */
  const toggleExplorer = () => {
    if (mobile) {
      // Phone (area B, #129): Folders is the full-page tree; a list opens from it on tap.
      setDrawer(false)
      router.go({ dest: 'folders' })
      return
    }
    if (view !== 'list') {
      goFolders()
      setExplorerOpen(true)
    } else setExplorerOpen(!explorerOpen)
  }
  const collapse = () => (mobile ? setDrawer(false) : setExplorerOpen(false))
  const showPanel = !mobile && view === 'list' && explorerOpen
  /** Phone Folders without a location: the tree is the page. */
  const treePage = mobile && view === 'list' && !route.locationId

  return (
    <div className="app">
      <div className="frame">
        {!mobile && (
          <nav className="rail" aria-label="Apps">
            {NAV.map(({ view: v, label, Icon }) => (
              <button
                key={v}
                className={`rail-btn${view === v ? ' on' : ''}`}
                aria-label={label}
                title={label}
                aria-current={view === v ? 'page' : undefined}
                onClick={v === 'list' ? toggleExplorer : () => setView(v)}
              >
                <Icon size={18} />
              </button>
            ))}
            <span className="spacer" />
            <button
              className={`rail-btn${view === 'settings' ? ' on' : ''}`}
              aria-label="Settings"
              title="Settings"
              aria-current={view === 'settings' ? 'page' : undefined}
              onClick={() => openSettings()}
            >
              <Gear size={18} />
            </button>
          </nav>
        )}
        <div className="shell">
          {(showPanel || (mobile && drawer)) && (
            <>
              {mobile && <div className="scrim" onClick={() => setDrawer(false)} />}
              <div className={mobile ? 'drawer' : 'side-wrap'}>
                <Sidebar selected={selected} onSelect={select} onCollapse={collapse} />
              </div>
            </>
          )}
          <main className="content">
            <LocationHeader
              selected={treePage ? null : selected}
              mobile={mobile}
              title={
                pageTitle ??
                TITLES[view] ??
                (treePage ? 'Folders' : null) ??
                // The open Folders panel already names the page.
                (showPanel && !selected ? '' : null)
              }
              onMenu={view === 'list' && !treePage ? () => setDrawer(true) : undefined}
              onSettings={openSettings}
              onSelect={select}
              onOpen={setOpenId}
              slotRef={setSlotEl}
            />
            <HeaderSlotContext.Provider value={slot}>
              <div className="view">
                {view === 'home' && <Home onOpen={setOpenId} />}
                {view === 'calendar' && <CalendarView onOpen={setOpenId} onNotice={setNotice} />}
                {treePage && (
                  <div className="folders-page">
                    <Sidebar selected={selected} onSelect={select} />
                  </div>
                )}
                {view === 'list' &&
                  !treePage &&
                  (selected ? (
                    <LocationView
                      selected={selected}
                      onOpen={setOpenId}
                      viewId={route.viewId}
                      onViewChange={(viewId, replace) =>
                        router.go(
                          { ...route, dest: 'folders', locationId: selected, viewId, taskId: null },
                          replace,
                        )
                      }
                    />
                  ) : (
                    <p className="empty-view">Pick a space, folder or list in the explorer.</p>
                  ))}
                {view === 'reports' && <Reports />}
                {view === 'budget' && <Budget />}
                {view === 'settings' && <Settings focus={settingsAt} />}
              </div>
            </HeaderSlotContext.Provider>
          </main>
        </div>
      </div>
      {openId && (
        <TaskPanel
          key={openId}
          itemId={openId}
          onClose={closePanel}
          onOpen={setOpenId}
          onNavigate={(id) => {
            select(id)
            closePanel()
          }}
        />
      )}
      <Globals
        view={view}
        onView={setView}
        selected={selected}
        onSelect={select}
        onOpen={setOpenId}
        onToggleExplorer={toggleExplorer}
        onNotice={setNotice}
      />
      {mobile && (
        <BottomNav view={view} onView={setView} onFolders={toggleExplorer} onOpen={setOpenId} />
      )}
      <ReminderHost />
      <ToastHost />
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
  onSelect,
  onOpen,
  slotRef,
}: {
  selected: string | null
  mobile: boolean
  title: string | null
  onMenu?: () => void
  onSettings: (at?: SettingsSection) => void
  onSelect: (id: string) => void
  onOpen: (id: string) => void
  slotRef: (el: HTMLElement | null) => void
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
      {mobile && onMenu && (
        <button className="loc-btn loc-menu" aria-label="Open sidebar" onClick={onMenu}>
          <Menu size={16} />
        </button>
      )}
      <nav className="loc-crumbs" aria-label="Location">
        {path.length === 0 && title !== '' && (
          <span className="loc-name">{title ?? 'Folders'}</span>
        )}
        {path.map((c, i) => (
          <span key={c.id} className="loc-crumb">
            {i > 0 && (
              <span className="loc-slash" aria-hidden>
                /
              </span>
            )}
            <button
              className={`loc-crumb-btn${i === path.length - 1 ? ' loc-name' : ''}`}
              aria-current={i === path.length - 1 ? 'page' : undefined}
              onClick={() => onSelect(c.id)}
            >
              {i === 0 ? (
                <SpaceAvatar space={c} size={18} />
              ) : c.source_kind === 'folder' ? (
                <Folder size={14} className="muted" />
              ) : (
                <ListChecks size={14} style={{ color: path[0]?.color ?? undefined }} />
              )}
              <span>{c.name}</span>
            </button>
          </span>
        ))}
      </nav>
      {!mobile && (
        <>
          <div className="page-slot" ref={slotRef} />
          <SyncIndicator onClick={() => onSettings('sync')} />
          <TimerControl onOpen={onOpen} />
          <button className="search-pill" aria-label="Search" onClick={openPalette}>
            <Search size={14} />
            <span>Search</span>
            {!isTouchDevice((q) => window.matchMedia(q)) && <kbd>Ctrl K</kbd>}
          </button>
        </>
      )}
      {mobile && (
        <div className="loc-tools">
          {/* Page actions (e.g. Reports' Export and Add period) sit here, not in a row below. */}
          <div className="page-slot" ref={slotRef} />
          <SyncIndicator onClick={() => onSettings('sync')} />
          <button className="loc-btn" aria-label="Search" title="Search" onClick={openPalette}>
            <Search size={16} />
          </button>
          <button
            className="loc-btn"
            aria-label="Settings"
            title="Settings"
            onClick={() => onSettings()}
          >
            <Gear size={16} />
          </button>
        </div>
      )}
    </div>
  )
}

/** Phone navigation: the five destinations, labelled, in the order of the desktop rail. */
function BottomNav({
  view,
  onView,
  onFolders,
  onOpen,
}: {
  view: View
  onView: (v: View) => void
  onFolders: () => void
  onOpen: (id: string) => void
}) {
  return (
    <nav className="bottom-nav" aria-label="Apps">
      {NAV.map(({ view: v, label, Icon }, i) => (
        <Fragment key={v}>
          {i === 2 && <TimerBarItem onOpen={onOpen} />}
          <button
            className={`bn-btn${view === v ? ' on' : ''}`}
            aria-current={view === v ? 'page' : undefined}
            onClick={v === 'list' ? onFolders : () => onView(v)}
          >
            <Icon size={20} />
            <span>{label}</span>
          </button>
        </Fragment>
      ))}
    </nav>
  )
}
