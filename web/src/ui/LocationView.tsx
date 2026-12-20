import { useEffect, useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { useContainers, useItems, usePersisted } from '../app'
import { locationKey, readStored } from '../lib/persist'
import { rowsForPath } from '../lib/status'
import { containerKind, containerPath, descendantIds, liveContainerIds } from '../lib/tree'
import type { Item } from '../lib/types'
import { parseView, pickView, viewsOf, type ParsedView } from '../lib/views'
import { ListView } from './ListView'
import { ViewTabs } from './ViewTabs'
import { defaultRaw, localViewKey } from './viewSettings'

const actions = makeActions(store)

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
  viewId = null,
  onViewChange,
}: {
  selected: string | null
  onOpen: (id: string) => void
  /** The view named by the address, if any; it wins over the remembered one. */
  viewId?: string | null
  onViewChange?: (id: string, replace: boolean) => void
}) {
  const containers = useContainers()
  const items = useItems()
  const views = useLiveQuery(() => db.views.toArray(), [], [])
  const statuses = useLiveQuery(() => db.statuses.toArray(), [], [])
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
  const current = pickView(list, viewId ?? remembered)
  const currentId = current?.id
  useEffect(() => {
    // The chosen tab always has an address of its own.
    if (currentId && !viewId) onViewChange?.(currentId, true)
  }, [currentId, viewId, onViewChange])
  const view = useMemo(
    () => (current ? parseView(current) : fallback(selected)),
    [current, selected],
  )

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
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const names = useMemo(() => new Map(containers.map((c) => [c.id, c.name])), [containers])
  const statusRows = useMemo(
    () => (selected ? rowsForPath(statuses, containerPath(containers, selected)) : []),
    [statuses, containers, selected],
  )
  const listId = kind === 'list' && container ? container.id : null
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
    if (!id.startsWith('default.')) return (await db.views.get(id))?.settings ?? {}
    return readStored(localViewKey(id), defaultRaw(view))
  }
  /**
   * Saves the default list as a real view (synced, so phone and desktop agree), with `settings`
   * or the device's; returns its id.
   */
  const materialize = async (settings?: unknown): Promise<string | null> => {
    if (current || !kind) return current?.id ?? null
    const v = await actions.createView({
      kind,
      locationId: selected,
      name: 'List',
      type: 'list',
      settings: settings ?? (await settingsOf(view.id)),
      position: 0,
    })
    remember(v.id)
    return v.id
  }
  const tabs = current ? list : [{ id: view.id, name: 'List', type: 'list' }]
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
    rows,
    byId,
    names,
    selected,
    listId,
    scope: scopeIds,
    statusRows,
    onOpen,
    onAddView: kind && tabs.length < 2 ? () => void addView() : undefined,
    onMaterialize: kind
      ? async (settings) => {
          await materialize(settings)
        }
      : undefined,
  }
  // Tabs show only when there is a choice of views (screens §4).
  const tabBar = kind && tabs.length > 1 && (
    <ViewTabs
      views={tabs}
      current={current?.id ?? view.id}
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
      {tabBar}
      <ListView key={view.id} {...props} />
    </div>
  )
}
