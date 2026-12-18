import { useEffect, useMemo, useRef } from 'react'
import { Draggable } from '@fullcalendar/interaction'
import { useContainers, useItems, useNow, usePersisted } from '../app'
import { descendantIds } from '../lib/tree'
import { isClosed } from '../lib/status'

interface Props {
  selected: string | null
  onOpen: (itemId: string) => void
}

export function Unscheduled({ selected, onOpen }: Props) {
  const containers = useContainers()
  const items = useItems()
  const now = useNow(60_000)
  const [open, setOpen] = usePersisted('block.unscheduledOpen', false)
  const listRef = useRef<HTMLUListElement>(null)

  const { open: openItems, overdue } = useMemo(() => {
    const scope = selected ? descendantIds(containers, selected).add(selected) : null
    const live = items.filter((i) => i.deleted_at === null && !i.archived &&
      !isClosed(i.status) && (!scope || scope.has(i.container_id)))
    return {
      open: live.filter((i) => i.start_at === null && i.due_at === null)
        .sort((a, b) => a.position - b.position),
      overdue: live.filter((i) => i.due_at !== null && i.due_at < now).length,
    }
  }, [items, containers, selected, now])

  useEffect(() => {
    if (!open || !listRef.current) return
    const d = new Draggable(listRef.current, {
      itemSelector: '.unsched-item', eventData: () => ({ create: false }),
    })
    return () => d.destroy()
  }, [open])

  return (
    <aside className={`unsched${open ? ' open' : ''}`} aria-label="Unscheduled">
      <button className="unsched-tab" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="vtext">
          <b>{openItems.length}</b> Unscheduled · <b className={overdue ? 'red' : ''}>{overdue}</b>{' '}
          Overdue
        </span>
      </button>
      {open && (
        <div className="unsched-panel">
          <p className="muted small">Drag onto the calendar to schedule (1h default).</p>
          <ul ref={listRef}>
            {openItems.map((i) => (
              <li key={i.id} className="unsched-item" data-item-id={i.id}>
                <button className="link" onClick={() => onOpen(i.id)}>{i.name}</button>
              </li>
            ))}
          </ul>
          {!openItems.length && <p className="muted">Nothing unscheduled.</p>}
        </div>
      )}
    </aside>
  )
}
