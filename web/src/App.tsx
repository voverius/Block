import { Activity, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { closedPage, formatRoute, homeTarget, router } from './lib/route'
import { destOf, mayOpen, PAGES, viewOf, type Page, type View } from './lib/pages'
import { useLiveQuery } from 'dexie-react-hooks'
import { cachedSettings, useSettings } from './data/settings'
import { db } from './data/db'
import { useRoute } from './lib/useRoute'
import { focusSection } from './lib/settings'
import { useContainers, useDataState, useIsMobile, usePersisted, useSyncStatus } from './app'
import { matchNewActivities } from './data/garminMatch'
import { isOwner } from './lib/person'
import { askNewSpace } from './lib/newSpace'
import { Home } from './ui/Home'
import { CalendarView } from './ui/CalendarView'
import { Globals, openPalette } from './ui/Globals'
import { LocationView } from './ui/LocationView'
import { Reports } from './ui/Reports'
import { Budget } from './ui/Budget'
import { Library } from './ui/library/Library'
import { Desk, DeskMark } from './ui/desk/Desk'
import { DeskTitle, useDeskName } from './ui/desk/DeskTitle'
import { desk } from './data/desk'
import { keepNotices } from './lib/deskNotices'
import { useDesk } from './data/useDesk'
import { usePages } from './ui/usePages'
import { DataGate } from './ui/DataGate'
import { Food } from './ui/Food'
import { Sports } from './ui/Sports'
import { Settings } from './ui/Settings'
import { AccountButton } from './ui/AccountButton'
import { SwitchPerson } from './ui/Chooser'
import { isTouchDevice } from './lib/touch'
import { Sidebar, SpaceAvatar } from './ui/Sidebar'
import { TaskPanel } from './ui/TaskPanel'
import { Tooltips } from './ui/Tooltip'
import {
  ClickUpSync,
  openTrackTime,
  SyncIndicator,
  TimerBarItem,
  TimerControl,
} from './ui/TimerFab'
import { TrackTimePanel } from './ui/TrackTimePanel'
import { useHeadAway } from './lib/headAway'
import { RoutineDialogs } from './ui/RoutinesCard'
import { ReminderHost } from './ui/ReminderDialog'
import { PageSlotsContext } from './ui/PageHeader'
import { useTimerShortcuts } from './lib/timerShortcuts'
import { useReminderScheduler, useSeriesScheduler } from './lib/useReminders'
import { Menu as ActionMenu, ToastHost, showToast } from './ui/controls'
import { containerKind, containerPath } from './lib/tree'
import { useFieldAutomation } from './data/fieldAuto'
import type { SettingsSection } from './ui/Settings'
import {
  CalendarDays,
  Barbell,
  Folder,
  FolderTree,
  ListChecks,
  Menu,
  Repeat,
  Search,
  Settings as Gear,
} from './ui/icons'

/** What the header calls a page, where that is not its name in the navigation. */
const TITLES: Partial<Record<View, string | null>> = { timer: 'Track time', list: null }
const titleOf = (view: View) =>
  view in TITLES ? TITLES[view] : PAGES.find((p) => p.view === view)!.label

/** The rail's pages, which the phone menu follows. The Desk has the name its owner gave it. */
const useNav = () => {
  const pages = usePages()
  const name = useDeskName()
  return useMemo(
    () =>
      pages
        .filter((p) => p.place !== 'foot')
        .map((p) => (p.dest === 'desk' ? { ...p, label: name } : p)),
    [pages, name],
  )
}

/**
 * The bare address opens at home. This runs before the first render, from the cached settings,
 * so no other page paints first. Returns the home location, still to be checked.
 */
function openAtHome(): string | null {
  const { hash, pathname, search } = window.location
  // An old `?task=` link has its own way in.
  if (hash || new URLSearchParams(search).has('task')) return null
  const { to } = homeTarget(cachedSettings().home, null, desk.view().on)
  history.replaceState(null, '', pathname + search + formatRoute(to))
  return to.locationId ?? null
}
const launchedAt = openAtHome()

/** Takes Garmin's new activities into the workouts after each sync. */
function GarminMatch() {
  const { state, lastSync } = useSyncStatus()
  useEffect(() => {
    if (state === 'synced') void matchNewActivities()
  }, [state, lastSync])
  return null
}

export function App() {
  const mobile = useIsMobile()
  const nav = useNav()
  const rail = nav.filter((p) => !p.place)
  // The Desk is the owner's: nobody else's page asks for it, or keeps a notice of it on screen.
  useEffect(() => {
    if (mayOpen('desk')) return desk.start()
    void keepNotices([])
  }, [])
  const containers = useContainers()
  // The address says where we are; Home is where the app opens.
  const route = useRoute()
  // A link to a page that this person does not have opens Overview, and the address says so.
  useEffect(() => {
    if (closedPage(window.location.hash)) router.go({ dest: 'today', taskId: route.taskId }, true)
  }, [route])
  // Track time is a page on phones and a popover on the desktop, opened over the Overview.
  const misplaced = !mobile && route.dest === 'timer'
  const view = misplaced ? 'home' : viewOf(route.dest)
  useEffect(() => {
    if (!misplaced) return
    router.go({ dest: 'today' }, true)
    openTrackTime()
  }, [misplaced])
  const settingsAt = route.settingsAt ?? undefined
  const [remembered, setSelected] = usePersisted<string | null>('block.selected', null)
  const selected = route.locationId ?? remembered
  // Until the containers can say that the home location still exists, it is not drawn or kept.
  const [launch, setLaunch] = useState(launchedAt)
  const holding = launch !== null && route.locationId === launch
  const openId = route.taskId
  const [routines, setRoutines] = useState(false)
  const [switching, setSwitching] = useState(false)
  // The spaces explorer is a panel of the explorer view only; its open state is remembered.
  const [explorerOpen, setExplorerOpen] = usePersisted('block.explorerOpen', true)
  const [notice, setNotice] = useState<string | null>(null)
  const closePanel = useCallback(() => router.closeTask(), [])
  const setOpenId = useCallback((id: string | null) => {
    if (id) router.openTask(id)
    else router.closeTask()
  }, [])
  const setView = useCallback((v: View) => {
    router.go({ dest: destOf(v) })
  }, [])
  const [pageTitle, setPageTitle] = useState<string | null>(null)
  // Every view stays built once made, and the others are made while the app idles: switching
  // shows a finished page instead of building one.
  const [built, setBuilt] = useState<ReadonlySet<View>>(() => new Set([view]))
  const dataReady = useDataState() === 'ready'
  if (!built.has(view)) setBuilt(new Set([...built, view]))
  const stored = useLiveQuery(
    async () => (launch ? await db.tbl('containers').toArray() : undefined),
    [launch],
  )
  useEffect(() => {
    if (launch === null) return
    if (route.locationId === launch) {
      if (!stored || !dataReady) return
      const { to } = homeTarget(`loc:${launch}`, stored, false)
      if (to.locationId) router.patch({ kind: to.kind })
      else router.go(to, true)
    }
    setLaunch(null)
  }, [launch, route.locationId, stored, dataReady])
  useEffect(() => {
    const next = dataReady ? nav.find((n) => !n.place && !built.has(n.view)) : undefined
    if (!next) return
    const id = window.setTimeout(() => setBuilt((b) => new Set([...b, next.view])), 400)
    return () => window.clearTimeout(id)
  }, [built, dataReady, nav])
  useTimerShortcuts()
  useReminderScheduler(setNotice)
  useSeriesScheduler()
  useFieldAutomation()

  // Notices are toasts: one at a time with the undo toasts (design-system 15).
  useEffect(() => {
    if (!notice) return
    showToast({ text: notice })
    setNotice(null)
  }, [notice])
  useEffect(() => {
    // An old `?task=<id>` link becomes a hash route (kept in place).
    const id = new URLSearchParams(window.location.search).get('task')
    if (id) {
      history.replaceState(null, '', window.location.pathname + `#/today`)
      router.openTask(id)
    }
  }, [])
  useEffect(() => {
    // A folder reached by address is the one remembered next time.
    if (holding || !route.locationId || route.locationId === remembered) return
    setSelected(route.locationId)
  }, [holding, route.locationId, remembered, setSelected])
  useEffect(() => {
    if (!mobile) return
    const go = () => setView('timer')
    window.addEventListener('block:track-time', go)
    return () => window.removeEventListener('block:track-time', go)
  }, [mobile, setView])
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
  }
  const { home } = useSettings()
  const { on: hasDesk } = useDesk()
  const homeAt = useMemo(
    () => homeTarget(home, containers.length ? containers : null, hasDesk),
    [home, containers, hasDesk],
  )
  const homeLabel = `Block, open ${homeAt.name || 'home'}`
  const goHome = () => {
    if (homeAt.to.locationId) select(homeAt.to.locationId)
    else router.go(homeAt.to)
  }
  const atHome = homeAt.to.locationId
    ? view === 'list' && route.locationId === homeAt.to.locationId
    : view === viewOf(homeAt.to.dest)
  const openSettings = (at?: SettingsSection) => {
    // Already there by its address, and perhaps scrolled away.
    if (view === 'settings' && at && at === settingsAt) focusSection(document, at)
    router.go({ dest: 'settings', settingsAt: at ?? null })
  }
  const askWho = () => setSwitching(true)
  const goFolders = () => (selected ? select(selected) : setView('list'))
  /** The first space, asked for from the Overview: the Folders tree with its name field. */
  const newSpace = () => {
    askNewSpace()
    setExplorerOpen(true)
    router.go({ dest: 'folders' })
  }
  /** The Folders button: enter the explorer (panel open), or show and hide the panel in it. */
  const toggleExplorer = () => {
    if (mobile) {
      // Phone (area B, #129): Folders is the full-page tree; a list opens from it on tap.
      router.go({ dest: 'folders' })
      return
    }
    if (view !== 'list') {
      goFolders()
      setExplorerOpen(true)
    } else setExplorerOpen(!explorerOpen)
  }
  const showPanel = !mobile && view === 'list' && explorerOpen
  /** Phone Folders without a location: the tree is the page. */
  const treePage = mobile && view === 'list' && !route.locationId

  const title =
    pageTitle ??
    titleOf(view) ??
    (treePage || (showPanel && !selected) || !selected ? 'Folders' : null)
  const crumbs = view === 'list' && !treePage && !holding && selected && pageTitle === null
  const header = (
    <AppHeader
      mobile={mobile}
      place={`${view}/${route.locationId ?? ''}/${route.viewId ?? ''}/${route.libraryAt ?? ''}`}
      title={
        crumbs ? (
          <Crumbs selected={selected} onSelect={select} />
        ) : view === 'desk' ? (
          <DeskTitle />
        ) : (
          <h1 className="ah-name">{title}</h1>
        )
      }
      view={view}
      overviewAway={view === 'home' && !atHome}
      onView={setView}
      onFolders={toggleExplorer}
      onRoutines={() => setRoutines(true)}
      onSettings={openSettings}
      onSwitch={askWho}
      onOpen={setOpenId}
    />
  )
  const page = (v: View): ReactNode => {
    if (v === 'home') return <Home onOpen={setOpenId} onNotice={setNotice} onNewSpace={newSpace} />
    if (v === 'calendar') return <CalendarView onOpen={setOpenId} onNotice={setNotice} />
    if (v === 'reports') return <Reports />
    if (v === 'budget') return <Budget />
    if (v === 'library') return <Library page={route.libraryAt ?? 'home'} />
    if (v === 'sports') {
      if (route.dest === 'food') return <Food page={route.foodPage} id={route.foodId} />
      return (
        <Sports
          page={route.sportsPage}
          workoutId={route.workoutId}
          templateId={route.templateId}
          exerciseId={route.exerciseId}
        />
      )
    }
    if (v === 'timer') return <TrackTimePanel page onOpen={setOpenId} />
    if (holding) return null
    if (treePage)
      return (
        <div className="folders-page">
          <Sidebar selected={selected} onSelect={select} />
        </div>
      )
    if (!selected)
      return (
        <p className="empty-view">
          {containers.length
            ? 'Pick a space, folder or list in the explorer.'
            : 'Add a space in the explorer to start.'}
        </p>
      )
    return (
      <LocationView
        selected={selected}
        onOpen={setOpenId}
        onSelect={select}
        viewId={route.viewId}
        onViewChange={(viewId, replace) =>
          router.go(
            { ...route, dest: 'folders', locationId: selected, viewId, taskId: null },
            replace,
          )
        }
      />
    )
  }
  /** A phone's training pages fill the screen: no header, no bottom bar. */
  const fullScreen =
    mobile && view === 'sports' && (route.sportsPage === 'log' || route.sportsPage === 'done')
  const body = (
    <div className="shell">
      {showPanel && (
        <div className="side-wrap">
          <Sidebar
            selected={selected}
            onSelect={select}
            onCollapse={() => setExplorerOpen(false)}
          />
        </div>
      )}
      {[...built].map((v) => (
        <ViewFrame
          key={v}
          view={v}
          active={v === view}
          setTitle={setPageTitle}
          // Phones have no title in the header; a list names itself here.
          lead={mobile && crumbs ? <Crumbs selected={selected} onSelect={select} lastOnly /> : null}
        >
          {v === 'settings' ? (
            <Settings focus={settingsAt} onSwitch={askWho} />
          ) : v === 'desk' ? (
            <Desk linked={route.deskAt} titled={mobile} />
          ) : (
            <DataGate full={v === 'budget' || v === 'sports'}>{page(v)}</DataGate>
          )}
        </ViewFrame>
      ))}
    </div>
  )

  return (
    <div className="app">
      {!mobile && (
        <nav className="rail" aria-label="Apps">
          <button className="rail-mark" aria-label={homeLabel} title={homeLabel} onClick={goHome}>
            <BlockMark />
          </button>
          {rail.map(({ view: v, label, Icon }) => (
            <button
              key={v}
              className={`rail-btn${view === v ? ' on' : ''}`}
              aria-label={label}
              title={label}
              aria-current={view === v ? 'page' : undefined}
              onClick={v === 'list' ? toggleExplorer : () => setView(v)}
            >
              <Icon size={18} />
              {v === 'desk' && <DeskMark />}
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
          <AccountButton
            className="rail-btn"
            onProfile={() => openSettings('account')}
            onSwitch={askWho}
          />
        </nav>
      )}
      <div className="app-col">
        {!fullScreen && header}
        {body}
        {mobile && !fullScreen && (
          <BottomNav
            view={view}
            onView={setView}
            onFolders={toggleExplorer}
            home={{ label: homeLabel, on: atHome, go: goHome }}
          />
        )}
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
      {routines && <RoutineDialogs onClose={() => setRoutines(false)} onOpenTask={setOpenId} />}
      {switching && <SwitchPerson onClose={() => setSwitching(false)} />}
      <ReminderHost />
      <GarminMatch />
      <ToastHost />
      <Tooltips />
    </div>
  )
}

/**
 * One view with its own toolbar. Hidden, it keeps its page and its state but runs nothing, and
 * it keeps the content it last had, so another view's address never reaches it.
 */
function ViewFrame({
  view,
  active,
  setTitle,
  lead,
  children,
}: {
  view: View
  active: boolean
  setTitle: (title: string | null) => void
  lead: ReactNode
  children: ReactNode
}) {
  const [time, setTime] = useState<HTMLElement | null>(null)
  const [filters, setFilters] = useState<HTMLElement | null>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  const [sub, setSub] = useState<HTMLElement | null>(null)
  const slots = useMemo(
    () => ({ time, filters, actions, sub, setTitle }),
    [time, filters, actions, sub, setTitle],
  )
  const kept = useRef({ lead, children })
  if (active) kept.current = { lead, children }
  return (
    <Activity mode={active ? 'visible' : 'hidden'}>
      <main className={`content view-${view}`}>
        <div className="page-bar">
          {kept.current.lead}
          <div className="pb-slot pb-time" ref={setTime} />
          <div className="pb-slot pb-filters" ref={setFilters} />
          <span className="spacer" />
          <div className="pb-slot pb-actions" ref={setActions} />
        </div>
        <div className="page-sub" ref={setSub} />
        <PageSlotsContext.Provider value={slots}>
          <div className="view">{kept.current.children}</div>
        </PageSlotsContext.Provider>
      </main>
    </Activity>
  )
}

/** The Block mark: the app icon's three blocks, in the rail's top cell. */
function BlockMark() {
  return (
    <svg width="24" height="24" viewBox="96 96 320 320" aria-hidden>
      <rect x="96" y="96" width="140" height="320" rx="24" fill="#c4e9e4" />
      <rect x="276" y="96" width="140" height="190" rx="24" fill="#d8caff" />
      <rect x="276" y="316" width="140" height="100" rx="24" fill="#fdf4b3" />
    </svg>
  )
}

/** The location of a list as the header title: space / folder / list, the last one 600. */
function Crumbs({
  selected,
  onSelect,
  lastOnly,
}: {
  selected: string
  onSelect: (id: string) => void
  /** Phones: only the list's own name. */
  lastOnly?: boolean
}) {
  const containers = useContainers()
  const all = containerPath(containers, selected)
    .map((id) => containers.find((c) => c.id === id))
    .filter((c) => !!c)
  const path = lastOnly ? all.slice(-1) : all
  return (
    <nav className={`loc-crumbs${lastOnly ? ' last-only' : ''}`} aria-label="Location">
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
            {c.parent_id === null ? (
              <SpaceAvatar space={c} size={18} />
            ) : c.source_kind === 'folder' ? (
              <Folder size={14} className="muted" />
            ) : (
              <ListChecks size={14} style={{ color: all[0]?.color ?? undefined }} />
            )}
            <span>{c.name}</span>
          </button>
        </span>
      ))}
    </nav>
  )
}

/** Phone navigation: five places with the logo, which opens Home, in the middle. */
function BottomNav({
  view,
  onView,
  onFolders,
  home,
}: {
  view: View
  onView: (v: View) => void
  onFolders: () => void
  home: { label: string; on: boolean; go: () => void }
}) {
  // A home that has its own place in the bar is lit there, never twice.
  const homeOn = home.on && !['list', 'calendar', 'timer', 'sports'].includes(view)
  const item = (v: View, label: string, Icon: Page['Icon'], go = () => onView(v)) => (
    <button
      className={`bn-btn${view === v ? ' on' : ''}`}
      aria-current={view === v ? 'page' : undefined}
      onClick={go}
    >
      <Icon size={20} />
      <span>{label}</span>
    </button>
  )
  return (
    <nav className="bottom-nav" aria-label="Apps">
      {item('list', 'Folders', FolderTree, onFolders)}
      {item('calendar', 'Calendar', CalendarDays)}
      <button
        className={`bn-btn bn-logo${homeOn ? ' on' : ''}`}
        aria-label={home.label}
        aria-current={homeOn ? 'page' : undefined}
        onClick={home.go}
      >
        <BlockMark />
      </button>
      <TimerBarItem on={view === 'timer'} onClick={() => onView('timer')} />
      {item('sports', 'Sports', Barbell)}
    </nav>
  )
}

/** The phone header's menu: every place, in the rail's order. */
function HeaderMenu({
  view,
  overviewAway,
  onView,
  onFolders,
  onRoutines,
  onSettings,
}: {
  view: View
  /** Overview is open and is not Home, so no bottom bar item is lit for it. */
  overviewAway: boolean
  onView: (v: View) => void
  onFolders: () => void
  onRoutines: () => void
  onSettings: () => void
}) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const place = (v: View, label: string, Icon: Page['Icon'], go = () => onView(v)) => ({
    label,
    icon: <Icon size={16} />,
    check: view === v,
    onClick: go,
  })
  const places = useNav().map(({ view: v, label, Icon }) =>
    place(v, label, Icon, v === 'list' ? onFolders : undefined),
  )
  return (
    <>
      <button
        ref={btn}
        className={`loc-btn${['budget', 'reports', 'library', 'desk'].includes(view) || overviewAway ? ' on' : ''}`}
        aria-label="Menu"
        title="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Menu size={20} />
        <DeskMark />
      </button>
      {open && (
        <ActionMenu
          label="Menu"
          anchor={btn}
          onClose={() => setOpen(false)}
          items={[
            ...places,
            { label: 'Routines', icon: <Repeat size={16} />, onClick: onRoutines },
            { ...place('settings', 'Settings', Gear, onSettings), sep: true },
          ]}
        />
      )}
    </>
  )
}

/**
 * The 56px app header right of the rail (design-r8 B): the view title left, search 480×36
 * centred on the window, the timer button right. Phones: the menu, the search field between,
 * Settings and the account; the bottom nav names the view.
 */
function AppHeader({
  mobile,
  place,
  title,
  view,
  overviewAway,
  onView,
  onFolders,
  onRoutines,
  onSettings,
  onSwitch,
  onOpen,
}: {
  mobile: boolean
  /** The page shown; another one brings the phone's header back. */
  place: string
  title: ReactNode
  view: View
  overviewAway: boolean
  onView: (v: View) => void
  onFolders: () => void
  onRoutines: () => void
  onSettings: (at?: SettingsSection) => void
  onSwitch: () => void
  onOpen: (id: string) => void
}) {
  const hint = isTouchDevice((q) => window.matchMedia(q))
    ? null
    : /Mac|iPhone|iPad/.test(navigator.platform)
      ? '⌘ K'
      : 'Ctrl K'
  const away = useHeadAway(mobile, place)
  return (
    <header className={`app-head${away ? ' away' : ''}`}>
      <div className="ah-side ah-left">
        {mobile ? (
          <HeaderMenu
            view={view}
            overviewAway={overviewAway}
            onView={onView}
            onFolders={onFolders}
            onRoutines={onRoutines}
            onSettings={() => onSettings()}
          />
        ) : (
          <div className="ah-title">{title}</div>
        )}
      </div>
      <button className="ah-search" aria-label="Search" onClick={openPalette}>
        <Search size={mobile ? 18 : 14} />
        <span className="ah-label">Search</span>
        {hint && <kbd>{hint}</kbd>}
      </button>
      <div className="ah-side ah-right">
        <SyncIndicator onClick={() => onSettings('sync')} />
        {mobile ? (
          <>
            <button
              className="loc-btn"
              aria-label="Settings"
              title="Settings"
              onClick={() => onSettings()}
            >
              <Gear size={18} />
            </button>
            <AccountButton
              className="loc-btn"
              onProfile={() => onSettings('account')}
              onSwitch={onSwitch}
            />
          </>
        ) : (
          <>
            <TimerControl onOpen={onOpen} />
            {isOwner && <ClickUpSync />}
          </>
        )}
      </div>
    </header>
  )
}
