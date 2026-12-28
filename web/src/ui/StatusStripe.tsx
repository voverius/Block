import { useMemo, useState, type ReactNode } from 'react'
import { useContainers, useItems } from '../app'
import { makeActions } from '../data/actions'
import { store } from '../data/store'
import { useTable } from '../lib/sharedLive'
import { containerPath } from '../lib/tree'
import {
  calendarStatusChoices,
  currentRowOf,
  mapStatus,
  rowColor,
  rowsForPath,
  statusLabel,
} from '../lib/status'
import type { Status } from '../lib/types'
import { isTouchDevice } from '../lib/touch'
import { Menu, type MenuItem } from './controls'

const actions = makeActions(store)

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * The status bar at the left of a block, on the Calendar and the Overview timeline: a click opens
 * the status menu at the pointer. On touch it is only a colour, the block itself is the target.
 */
export function StatusStripe({
  status,
  onOpen,
}: {
  status: Status
  /** Null draws the bar without a menu (a block still being created). */
  onOpen: ((x: number, y: number) => void) | null
}) {
  if (!onOpen || isTouchDevice((q) => window.matchMedia(q)))
    return <span className="stripe" aria-hidden />
  const label = `Status: ${capital(statusLabel(status).toLowerCase())}`
  return (
    <button
      type="button"
      className="stripe"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.stopPropagation()}
      // Enter and Space stay with the stripe: the block's own key handler would open it.
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
      }}
      onClick={(e) => {
        e.stopPropagation()
        // At the pointer; from the keyboard (no pointer), at the stripe.
        const r = e.currentTarget.getBoundingClientRect()
        const byKey = e.detail === 0
        onOpen(byKey ? r.left : e.clientX, byKey ? r.bottom : e.clientY)
      }}
    />
  )
}

/** The status menu of a block: the task's list's own statuses, the active ones while it is open. */
export function useStatusMenu(): {
  items: (id: string) => MenuItem[]
  open: (id: string, x: number, y: number) => void
  node: ReactNode
} {
  const tasks = useItems()
  const containers = useContainers()
  const statusRows = useTable('statuses')
  const byId = useMemo(() => new Map(tasks.map((i) => [i.id, i])), [tasks])
  const [at, setAt] = useState<{ id: string; x: number; y: number } | null>(null)

  const items = (id: string): MenuItem[] => {
    const item = byId.get(id)
    if (!item) return []
    const rows = rowsForPath(
      statusRows.filter((r) => r.deleted_at === null),
      containerPath(containers, item.container_id),
    )
    const now = currentRowOf(rows, item.status, item.source_status)
    return calendarStatusChoices(rows, item.status, item.source_status).map((r) => ({
      label: capital(r.name),
      dot: rowColor(r),
      check: r === now,
      onClick: () =>
        void actions.setNamedStatus([id], {
          status: mapStatus(r.name, r.type),
          source_status: r.container_id ? r.name : null,
        }),
    }))
  }
  return {
    items,
    open: (id, x, y) => setAt({ id, x, y }),
    node: at && (
      <Menu
        label="Status"
        anchor={{ x: at.x, y: at.y }}
        items={items(at.id)}
        onClose={() => setAt(null)}
      />
    ),
  }
}
