import { Activity, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { closedPage, formatRoute, homeTarget, router } from './lib/route'
import { activeItem, barGroups, itemOfHome } from './lib/nav'
import { destOf, mayOpen, PAGES, viewOf, type Dest, type View } from './lib/pages'
import { useLiveQuery } from 'dexie-react-hooks'
import { cachedSettings, useSettings } from './data/settings'
import { db } from './data/db'
import { useRoute } from './lib/useRoute'
import { focusSection } from './lib/settings'
import { useContainers, useDataState, useIsMobile, usePersisted } from './app'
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
import { DeskTitle } from './ui/desk/DeskTitle'
import { desk } from './data/desk'
import { keepNotices } from './lib/deskNotices'
import { useDesk } from './data/useDesk'
import { BottomBar } from './ui/nav/BottomBar'
import { Customize } from './ui/nav/Customize'
import { Rail } from './ui/nav/Rail'
import { useNav, type NavView } from './ui/nav/useNav'
import { DataGate } from './ui/DataGate'
import { Settings } from './ui/Settings'
import { AccountButton } from './ui/AccountButton'
import { SwitchPerson } from './ui/Chooser'
import { isTouchDevice } from './lib/touch'
import { Sidebar, SpaceAvatar } from './ui/Sidebar'
import { TaskPanel } from './ui/TaskPanel'
import { Tooltips } from './ui/Tooltip'
import { ClickUpSync, openTrackTime, SyncIndicator, TimerControl, TimerTitle } from './ui/TimerFab'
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
import { Folder, ListChecks, Menu, Search, Settings as Gear, SlidersHorizontal } from './ui/icons'

/** What the header calls a page, where that is not its name in the navigation. */
const TITLES: Partial<Record<View, string | null>> = { timer: 'Track time', list: null }
const titleOf = (view: View) =>
  view in TITLES ? TITLES[view] : PAGES.find((p) => p.view === view)!.label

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

export function App() {
  const mobile = useIsMobile()
  const { groups } = useNav(mobile)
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
    const keys = groups.flatMap((g) => g.entries.map((e) => e.key))
    const next = dataReady
      ? PAGES.find((p) => !p.place && keys.includes(p.dest) && !built.has(p.view))
      : undefined
    if (!next) return
    const id = window.setTimeout(() => setBuilt((b) => new Set([...b, next.view])), 400)
    return () => window.clearTimeout(id)
  }, [built, dataReady, groups])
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
  /** Any item of the navigation: a page, a part of the Library or a pinned location. */
  const goItem = (key: string) => {
    if (key.startsWith('loc:')) select(key.slice(4))
    else if (key === 'folders') toggleExplorer()
    else if (key === 'routines') setRoutines(true)
    else if (key === 'library/tv') router.go({ dest: 'library', libraryAt: 'tv' })
    else router.go({ dest: key.split('/')[0] as Dest })
  }
  const path = useMemo(
    () => (route.locationId ? containerPath(containers, route.locationId) : []),
    [containers, route.locationId],
  )
  const active = activeItem(
    groups.flatMap((g) => g.entries.map((e) => e.key)),
    route,
    path,
  )
  // Where each group was left, so that going back to it goes back there.
  const [left, setLeft] = usePersisted<Record<string, string>>('block.nav.left', {})
  const group = groups.find((g) => g.entries.some((e) => e.key === active))
  useEffect(() => {
    if (group && active && left[group.id] !== active) setLeft({ ...left, [group.id]: active })
  }, [group, active, left, setLeft])
  const goGroup = (g: NavView) => {
    const pages = g.entries.filter((e) => e.key !== 'routines')
    const to = (g !== group && pages.find((e) => e.key === left[g.id])) || pages[0] || g.entries[0]!
    if (to.key !== active) goItem(to.key)
  }
  const bar = useMemo(() => {
    const homeItem = itemOfHome(home)
    const shown = groups.map((g) => ({
      ...g,
      name: '',
      icon: '',
      items: g.entries.map((e) => e.key),
    }))
    const ids = barGroups(shown, homeItem).map((g) => g.id)
    return groups.filter((g) => ids.includes(g.id))
  }, [groups, home])
  const [arranging, setArranging] = useState(false)
  useEffect(() => {
    const on = () => setArranging(true)
    window.addEventListener('block:customize-nav', on)
    return () => window.removeEventListener('block:customize-nav', on)
  }, [])
  const showPanel = !mobile && view === 'list' && explorerOpen && !arranging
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
      menu={{
        groups,
        active,
        // Lit for a page that neither the bar nor the logo is lit for.
        away: view !== 'settings' && !atHome && !(group && bar.includes(group)),
        markDesk: !bar.some((g) => g.entries.some((e) => e.key === 'desk')),
        onGo: goItem,
        onCustomize: () => setArranging(true),
      }}
      settingsOpen={view === 'settings'}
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
  const body = (
    <div className="shell">
      {arranging && !mobile && <Customize mobile={false} onClose={() => setArranging(false)} />}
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
            <DataGate full={v === 'budget'}>{page(v)}</DataGate>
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
          <Rail groups={groups} active={active} onGo={goItem} onGroup={goGroup} />
          <button
            className={`rail-btn${arranging ? ' on' : ''}`}
            aria-label="Customize"
            title="Customize"
            aria-pressed={arranging}
            onClick={() => setArranging(!arranging)}
          >
            <SlidersHorizontal size={18} />
          </button>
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
        {header}
        {body}
        {mobile && (
          <BottomBar
            groups={bar}
            active={active}
            onGo={goItem}
            onGroup={goGroup}
            home={{ label: homeLabel, on: atHome, go: goHome }}
            mark={<BlockMark />}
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
      {mobile && <TimerTitle />}
      {arranging && mobile && <Customize mobile onClose={() => setArranging(false)} />}
      {routines && <RoutineDialogs onClose={() => setRoutines(false)} onOpenTask={setOpenId} />}
      {switching && <SwitchPerson onClose={() => setSwitching(false)} />}
      <ReminderHost />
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

interface NavMenu {
  groups: NavView[]
  active: string | null
  /** The page shown has no place in the bar. */
  away: boolean
  /** The Desk has no place in the bar, so its mark is here. */
  markDesk: boolean
  onGo: (key: string) => void
  onCustomize: () => void
}

/** The phone header's menu: every place in the order of the groups, with a line between them. */
function HeaderMenu({
  groups,
  active,
  away,
  markDesk,
  onGo,
  onCustomize,
  settingsOpen,
  onSettings,
}: NavMenu & { settingsOpen: boolean; onSettings: () => void }) {
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const places = groups.flatMap((g, i) =>
    g.entries.map((e, n) => ({
      label: e.label,
      icon: e.icon(16),
      // Routines open over the page, so they are never the current one.
      ...(e.key === 'routines' ? {} : { check: active === e.key }),
      sep: n === 0 && i > 0 && (g.entries.length > 1 || groups[i - 1]!.entries.length > 1),
      onClick: () => onGo(e.key),
    })),
  )
  return (
    <>
      <button
        ref={btn}
        className={`loc-btn${away ? ' on' : ''}`}
        aria-label="Menu"
        title="Menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Menu size={20} />
        {markDesk && mayOpen('desk') && <DeskMark />}
      </button>
      {open && (
        <ActionMenu
          label="Menu"
          anchor={btn}
          onClose={() => setOpen(false)}
          items={[
            ...places,
            {
              label: 'Customize',
              icon: <SlidersHorizontal size={16} />,
              onClick: onCustomize,
              sep: true,
            },
            {
              label: 'Settings',
              icon: <Gear size={16} />,
              check: settingsOpen,
              onClick: onSettings,
            },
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
  menu,
  settingsOpen,
  onSettings,
  onSwitch,
  onOpen,
}: {
  mobile: boolean
  /** The page shown; another one brings the phone's header back. */
  place: string
  title: ReactNode
  menu: NavMenu
  settingsOpen: boolean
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
          <HeaderMenu {...menu} settingsOpen={settingsOpen} onSettings={() => onSettings()} />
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
