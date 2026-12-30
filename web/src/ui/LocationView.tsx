import { useTable } from '../lib/sharedLive'
import { useEffect, useMemo, useRef, useState } from 'react'
import { db } from '../data/db'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { useContainers, useItems, usePersisted } from '../app'
import { createOnce } from '../lib/createOnce'
import { locationKey, readStored, writeStored } from '../lib/persist'
import { rowsForPath } from '../lib/status'
import {
  containerKind,
  containerPath,
  descendantIds,
  lacksLists,
  liveContainerIds,
} from '../lib/tree'
import type { Item } from '../lib/types'
import { parseView, pickView, viewsOf, type ParsedView } from '../lib/views'
import { ListView } from './ListView'
import { YearBar, YearPrompt, isYearView, useYearView, yearViewId } from './YearBar'
import { ViewTabs } from './ViewTabs'
import { PageHeader } from './PageHeader'
import { AddLine } from './AddLine'
import { Button } from './controls'
import { defaultRaw, localViewKey } from './viewSettings'

const actions = makeActions(store)
// Outside the component: the flight outlives a page switch made while it is in the air.
const creations = createOnce<unknown>((id, settings) => store.update('views', id, { settings }))

/** What a list view shows: the tasks of its location and the location's statuses. */
export interface ViewProps {
  view: ParsedView
  rows: Item[]
  byId: Map<string, Item>
  /** Container names by id, for the task location shown on rows and cards. */
  names: Map<string, string>
  selected: string | null
  /** The container when it is a list (tasks can be added), else null. */
  listId: string | null
  /** The location, its ancestors and descendants: where its custom fields can live. */
  scope: string[]
  statusRows: ReturnType<typeof rowsForPath>
  onOpen: (id: string) => void
  /** Adds a list view to the location (offered in the view options when no tabs show). */
  onAddView?: () => void
  /**
   * Saves a default view (a location without saved views) as a real, synced view with these
   * settings; absent where the location cannot hold views.
   */
  onMaterialize?: (settings: unknown) => Promise<void>
}

/** Settings the By year view starts from: no filters, no groups, newest session first. */
const yearSeed = (cols: unknown) => ({
  grouping: { field: 'none', dir: 1, collapsed: [] },
  sorting: [{ field: 'dueDate', dir: -1 }],
  filters: { show_closed: true },
  settings: { show_subtasks: 2, show_closed_subtasks: true },
  ...(Array.isArray(cols) && cols.length ? { columns: cols } : {}),
})

/** Settings of a location without imported views: a status list like ClickUp's default. */
const fallback = (selected: string | null): ParsedView =>
  parseView({
    id: `default.${selected ?? 'all'}`,
    name: 'List',
    type: 'list',
    position: 0,
    settings: {
      grouping: { field: 'status', dir: 1, collapsed: [] },
      settings: { show_subtasks: 2, show_closed_subtasks: true },
    },
  })

/** A location opens its list views as tabs (the last one kept); without saved views, a List. */
export function LocationView({
  selected,
  onOpen,
  onSelect,
  viewId = null,
  onViewChange,
}: {
  selected: string | null
  onOpen: (id: string) => void
  /** Opens another location: the list just made in an empty space or folder. */
  onSelect: (id: string) => void
  /** The view named by the address, if any; it wins over the remembered one. */
  viewId?: string | null
  onViewChange?: (id: string, replace: boolean) => void
}) {
  const containers = useContainers()
  const items = useItems()
  const views = useTable('views')
  const statuses = useTable('statuses')
  const [remembered, remember] = usePersisted<string | null>(
    locationKey('block.locview', selected),
    null,
  )

  const container = containers.find((c) => c.id === selected)
  const kind = container
    ? containerKind(
        container,
        containers.some((c) => c.parent_id === container.id),
      )
    : null
  const list = useMemo(() => (kind ? viewsOf(views, kind, selected) : []), [views, kind, selected])
  const listId = kind === 'list' && container ? container.id : null

  const scope = useMemo(() => {
    const live = liveContainerIds(containers)
    if (!selected) return live
    return new Set(
      [...descendantIds(containers, selected).add(selected)].filter((id) => live.has(id)),
    )
  }, [containers, selected])
  const rows = useMemo(
    () => items.filter((i) => i.deleted_at === null && !i.archived && scope.has(i.container_id)),
    [items, scope],
  )
  const yv = useYearView(listId, container?.name ?? '', rows)
  const rawId = viewId ?? remembered
  const yearWanted =
    yv.enabled &&
    (!rawId ||
      isYearView(rawId) ||
      !(list.some((v) => v.id === rawId) || rawId.startsWith('default.')))
  const yearId = listId ? yearViewId(listId) : ''
  const current = yearWanted ? null : pickView(list, rawId)
  const currentId = yearWanted ? yearId : current?.id
  useEffect(() => {
    // The chosen tab always has an address of its own.
    if (currentId && !viewId) onViewChange?.(currentId, true)
  }, [currentId, viewId, onViewChange])
  const view = useMemo(() => {
    if (yearWanted) {
      const key = localViewKey(yearId)
      // Seeded once, from the columns of the list's first saved view; then it is the user's.
      if (readStored(key, null) === null) {
        const cols = list[0] ? parseView(list[0]).columns : []
        writeStored(key, yearSeed(cols.length ? cols : undefined))
      }
      return parseView({
        id: yearId,
        name: 'By year',
        type: 'list',
        position: -1,
        settings: yearSeed(undefined),
      })
    }
    return current ? parseView(current) : fallback(selected)
  }, [yearWanted, yearId, current, selected, list])
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const names = useMemo(() => new Map(containers.map((c) => [c.id, c.name])), [containers])
  const statusRows = useMemo(
    () => (selected ? rowsForPath(statuses, containerPath(containers, selected)) : []),
    [statuses, containers, selected],
  )
  const scopeIds = useMemo(
    () =>
      selected
        ? [...containerPath(containers, selected), ...descendantIds(containers, selected)]
        : [],
    [containers, selected],
  )
  const pick = (id: string) => {
    remember(id)
    onViewChange?.(id, false)
  }
  /** The settings a view starts from: the open one's, or the device's default list settings. */
  const settingsOf = async (id: string): Promise<unknown> => {
    if (isYearView(id)) return {}
    if (!id.startsWith('default.')) return (await db.views.get(id))?.settings ?? {}
    return readStored(localViewKey(id), defaultRaw(view))
  }
  const flight = `${kind}:${selected}`
  useEffect(() => {
    if (current) creations.done(flight)
  }, [current, flight])
  // A default view that just became a saved one is the same view: no remount, so the header
  // keeps its focus and quick edits their latest state.
  const [shown, setShown] = useState({ flight, id: view.id, key: view.id })
  if (shown.id !== view.id) {
    const born = shown.flight === flight && shown.id.startsWith('default.') && creations.has(flight)
    setShown({ flight, id: view.id, key: born ? shown.key : view.id })
  }
  /**
   * Saves the default list as a real view (synced, so phone and desktop agree), with `settings`
   * or the device's; returns its id. One view per location, however many saves ask for it.
   */
  const materialize = async (settings?: unknown): Promise<string | null> => {
    if (current || !kind) return current?.id ?? null
    const own = isYearView(view.id) ? {} : undefined
    return creations.save(flight, settings, async (first) => {
      const v = await actions.createView({
        kind,
        locationId: selected,
        name: 'List',
        type: 'list',
        settings: first ?? own ?? (await settingsOf(view.id)),
        position: 0,
      })
      remember(v.id)
      return v.id
    })
  }
  const plain = current
    ? list
    : [{ id: yearWanted ? fallback(selected).id : view.id, name: 'List', type: 'list' }]
  const tabs = yv.enabled ? [{ id: yearId, name: 'By year', type: 'list' }, ...plain] : plain
  const addView = async () => {
    if (!kind) return
    await materialize()
    const n = tabs.length
    const v = await actions.createView({
      kind,
      locationId: selected,
      name: `List ${n + 1}`,
      type: 'list',
      settings: {
        grouping: { field: 'status', dir: 1, collapsed: [] },
        settings: { show_subtasks: 2, show_closed_subtasks: true },
        // A new view starts with the dates and time tracked; Fields adds more.
        columns: ['startDate', 'dueDate', 'timeLogged'].map((field) => ({
          field,
          hidden: false,
          width: 0,
          calc: null,
        })),
      },
    })
    pick(v.id)
  }
  const props: ViewProps = {
    view,
    rows: yearWanted ? yv.shown : rows,
    byId,
    names,
    selected,
    listId,
    scope: scopeIds,
    statusRows,
    onOpen,
    onAddView: kind && !yearWanted && tabs.length < 2 ? () => void addView() : undefined,
    onMaterialize:
      kind && !yearWanted
        ? async (settings) => {
            await materialize(settings)
          }
        : undefined,
  }
  // Tabs show only when there is a choice of views (screens §4).
  const tabBar = kind && tabs.length > 1 && (
    <ViewTabs
      views={tabs}
      current={yearWanted ? yearId : (current?.id ?? plain[0]!.id)}
      onPick={pick}
      onAdd={() => void addView()}
      onRename={async (id, name) => {
        const real = id.startsWith('default.') ? await materialize() : id
        if (real) await actions.renameView(real, name)
      }}
      onDuplicate={async (id) => {
        const real = id.startsWith('default.') ? await materialize() : id
        const src = real ? await db.views.get(real) : undefined
        if (!src || !kind) return
        const v = await actions.createView({
          kind,
          locationId: selected,
          name: `${src.name} copy`,
          type: 'list',
          settings: src.settings,
        })
        pick(v.id)
      }}
      onDelete={async (id) => {
        await actions.deleteView(id)
        if (id === current?.id) {
          const next = list.find((v) => v.id !== id)
          if (next) pick(next.id)
        }
      }}
    />
  )

  return (
    <div className="location-view">
      {yv.enabled && <YearPrompt view={yv} listName={container?.name ?? ''} />}
      {/* View tabs and + View lead the page toolbar (design-r8 B). */}
      {tabBar && <PageHeader filters={tabBar} />}
      {yearWanted && <YearBar view={yv} listName={container?.name ?? ''} onOpen={onOpen} />}
      {selected && rows.length === 0 && lacksLists(containers, selected) ? (
        <NoLists key={selected} parentId={selected} onCreated={onSelect} />
      ) : (
        <ListView key={shown.key} {...props} />
      )}
    </div>
  )
}

/** A space or folder without any list: tasks live in lists, so the next step is the first one. */
function NoLists({ parentId, onCreated }: { parentId: string; onCreated: (id: string) => void }) {
  const [naming, setNaming] = useState(false)
  // A second Enter while the list is being made must not make another one.
  const busy = useRef(false)
  const create = async (name: string) => {
    if (busy.current) return
    busy.current = true
    try {
      onCreated((await actions.createChild(parentId, name, 'list')).id)
    } finally {
      busy.current = false
    }
  }
  return (
    <div className="lv-empty">
      <p>No lists yet</p>
      {naming ? (
        <AddLine
          label="List name"
          button="Create"
          autoFocus
          onAdd={create}
          onDone={() => setNaming(false)}
        />
      ) : (
        <Button variant="primary" onClick={() => setNaming(true)}>
          New list
        </Button>
      )}
    </div>
  )
}
