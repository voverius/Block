import { useEffect, useMemo, useRef, useState } from 'react'
import { Draggable } from '@fullcalendar/interaction'
import { useContainers, useItems, useNow, usePersisted } from '../app'
import { store } from '../data/store'
import { isClosed } from '../lib/calendar'
import { statusColor } from '../lib/colors'
import { partitionTasks, sortTasks, type SortKey } from '../lib/panel'
import { descendantIds } from '../lib/tree'
import type { Item, Status } from '../lib/types'
import { useItemMenu } from './ItemMenu'

interface Props {
  selected: string | null
  onOpen: (itemId: string) => void
  onNotice: (msg: string) => void
}

type Tab = 'unscheduled' | 'overdue'
const PAGE = 150
const SORTS: [SortKey, string][] = [['status', 'Status'], ['name', 'Name'], ['created', 'Created']]

const fmtDue = (ms: number | null) =>
  ms === null ? '' : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export function Unscheduled({ selected, onOpen, onNotice }: Props) {
  const containers = useContainers()
  const items = useItems()
  const now = useNow(60_000)
  const [open, setOpen] = usePersisted('block.unscheduledOpen', false)
  const [tab, setTab] = usePersisted<Tab>('block.unscheduledTab', 'unscheduled')
  const [sort, setSort] = usePersisted<SortKey>('block.unscheduledSort', 'status')
  const [dir, setDir] = usePersisted<'asc' | 'desc'>('block.unscheduledDir', 'asc')
  const [q, setQ] = useState<string | null>(null)
  const [shown, setShown] = useState(PAGE)
  const listRef = useRef<HTMLUListElement>(null)
  const menu = useItemMenu(onNotice)

  const parts = useMemo(() => {
    const scope = selected && containers.some((c) => c.id === selected && c.deleted_at === null)
      ? descendantIds(containers, selected).add(selected) : null
    const live = new Set(containers.filter((c) => c.deleted_at === null).map((c) => c.id))
    const p = partitionTasks(items.filter((i) => live.has(i.container_id)), scope, now)
    return p
  }, [items, containers, selected, now])

  const list = useMemo(() => {
    const base = sortTasks(tab === 'overdue' ? parts.overdue : parts.unscheduled, sort, dir)
    const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    return words.length ? base.filter((i) => words.every((w) => i.name.toLowerCase().includes(w))) : base
  }, [parts, tab, sort, dir, q])

  useEffect(() => setShown(PAGE), [tab, sort, dir, q, selected])

  useEffect(() => {
    if (!open || !listRef.current) return
    const d = new Draggable(listRef.current, {
      itemSelector: '.unsched-item', eventData: () => ({ create: false }),
    })
    return () => d.destroy()
  }, [open])

  const openTab = (t: Tab) => { setTab(t); setOpen(true) }
  const toggleDone = (i: Item) => {
    const to: Status = isClosed(i.status) ? 'todo' : 'complete'
    void store.setStatus(i.id, to)
  }

  return (
    <aside className={`unsched${open ? ' open' : ''}`} aria-label="Unscheduled">
      {!open && (
        <div className="unsched-tab">
          <button className="vtext" onClick={() => openTab('unscheduled')}>
            <b>{parts.unscheduled.length}</b> Unscheduled
          </button>
          <button className="vtext" onClick={() => openTab('overdue')}>
            <b className={parts.overdue.length ? 'red' : ''}>{parts.overdue.length}</b> Overdue
          </button>
        </div>
      )}
      {open && (
        <div className="unsched-panel">
          <div className="up-head">
            <strong>Tasks</strong>
            <span className="spacer" />
            <button className="icon-btn" aria-label="Search tasks" onClick={() => setQ(q === null ? '' : null)}>
              ⌕
            </button>
            <button className="icon-btn" aria-label="Collapse panel" onClick={() => setOpen(false)}>»</button>
          </div>
          <div className="up-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'unscheduled'}
              className={tab === 'unscheduled' ? 'on' : ''} onClick={() => setTab('unscheduled')}>
              Unscheduled <b>{parts.unscheduled.length}</b>
            </button>
            <button role="tab" aria-selected={tab === 'overdue'}
              className={tab === 'overdue' ? 'on' : ''} onClick={() => setTab('overdue')}>
              Overdue <b className={parts.overdue.length ? 'red' : ''}>{parts.overdue.length}</b>
            </button>
          </div>
          <div className="up-sort">
            <label className="muted">Sort by
              <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <button className="icon-btn" aria-label={dir === 'asc' ? 'Ascending' : 'Descending'}
              onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')}>{dir === 'asc' ? '↑' : '↓'}</button>
          </div>
          {q !== null && (
            <input autoFocus className="up-search" aria-label="Filter tasks" placeholder="Search"
              value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setQ(null) } }} />
          )}
          <p className="muted small">Drag onto the calendar to schedule. Drag a block here to unschedule.</p>
          <ul ref={listRef}>
            {list.slice(0, shown).map((i) => (
              <li key={i.id} className="unsched-item" data-item-id={i.id}
                onContextMenu={(e) => { e.preventDefault(); menu.open(i, e.clientX, e.clientY) }}>
                <button className="up-status" aria-label={isClosed(i.status) ? 'Reopen' : 'Complete'}
                  style={{ borderColor: statusColor(i.status), background: isClosed(i.status)
                    ? statusColor(i.status) : 'transparent' }}
                  onClick={() => toggleDone(i)} />
                <button className="link up-name" onClick={() => onOpen(i.id)}>
                  {i.parent_item_id && <span aria-hidden>↳ </span>}{i.name}
                </button>
                {tab === 'overdue' && <span className="red small">{fmtDue(i.due_at)}</span>}
              </li>
            ))}
          </ul>
          {list.length > shown && (
            <button className="btn" onClick={() => setShown(shown + PAGE)}>
              Show more ({list.length - shown})
            </button>
          )}
          {!list.length && (
            <p className="muted">{tab === 'overdue' ? 'Nothing overdue.' : 'Nothing unscheduled.'}</p>
          )}
        </div>
      )}
      {menu.node}
    </aside>
  )
}
