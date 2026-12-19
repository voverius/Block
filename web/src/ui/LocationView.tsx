import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { useContainers, useItems, usePersisted } from '../app'
import { locationKey } from '../lib/persist'
import { rowsForPath } from '../lib/status'
import { containerKind, containerPath, descendantIds, liveContainerIds } from '../lib/tree'
import type { Item } from '../lib/types'
import { parseView, pickView, viewsOf, type ParsedView } from '../lib/views'
import { BoardView } from './BoardView'
import { ListView } from './ListView'
import { ViewTabs } from './ViewTabs'

/** What a list or board view shows: the tasks of its location and the location's statuses. */
export interface ViewProps {
  view: ParsedView
  rows: Item[]
  byId: Map<string, Item>
  /** Container names by id, for the task location shown on rows and cards. */
  names: Map<string, string>
  selected: string | null
  /** The container when it is a list (tasks can be added), else null. */
  listId: string | null
  statusRows: ReturnType<typeof rowsForPath>
  onOpen: (id: string) => void
}

/** Settings of a location without imported views: a status list like ClickUp's default. */
const fallback = (selected: string | null): ParsedView =>
  parseView({
    id: `default.${selected ?? 'all'}`,
    name: 'List',
    type: 'list',
    position: 0,
    settings: {
      grouping: { field: 'status', dir: -1, collapsed: [] },
      settings: { show_subtasks: 2, show_closed_subtasks: true },
    },
  })

/** A location opens its imported views: tabs only when there are several, last one kept. */
export function LocationView({
  selected,
  onOpen,
}: {
  selected: string | null
  onOpen: (id: string) => void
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
  const current = pickView(list, remembered)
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
  const props: ViewProps = { view, rows, byId, names, selected, listId, statusRows, onOpen }

  return (
    <div className="location-view">
      {list.length > 1 && current && (
        <ViewTabs views={list} current={current.id} onPick={remember} />
      )}
      {view.type === 'board' ? (
        <BoardView key={view.id} {...props} />
      ) : (
        <ListView key={view.id} {...props} />
      )}
    </div>
  )
}
