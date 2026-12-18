import { useEffect, useMemo, useRef, useState } from 'react'
import { Draggable } from '@fullcalendar/interaction'
import { useContainers, useIsMobile, useItems, useNow, usePersisted, useStatusColors } from '../app'
import { store } from '../data/store'
import { isClosed } from '../lib/calendar'
import { partitionTasks, sortTasks, type SortKey } from '../lib/panel'
import { descendantIds } from '../lib/tree'
import type { Item, Status } from '../lib/types'
import { useItemMenu } from './ItemMenu'
import { matchesFilters, NO_FILTERS, type ViewFilters } from '../lib/filters'
import { ContextMenu } from './ContextMenu'
import {
  ArrowDown,
  ArrowUp,
  Menu,
  PanelRightClose,
  PriorityFlag,
  Search,
  StatusIcon,
  SubtaskIcon,
  X,
} from './icons'

interface Props {
  selected: string | null
  onOpen: (itemId: string) => void
  filters?: ViewFilters
}

type Tab = 'unscheduled' | 'overdue'
const PAGE = 150
const SORTS: [SortKey, string][] = [
  ['status', 'Status'],
  ['priority', 'Priority'],
  ['name', 'Task name'],
  ['created', 'Date created'],
]

const fmtDue = (ms: number | null) =>
  ms === null ? '' : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

export function Unscheduled({ selected, onOpen, filters = NO_FILTERS }: Props) {
  const containers = useContainers()
  const items = useItems()
  const statusColors = useStatusColors()
  const now = useNow(60_000)
  const mobile = useIsMobile()
  // Open by default like ClickUp; phones keep their own state, collapsed by default.
  const [open, setOpen] = usePersisted(
    mobile ? 'block.unscheduledOpen.mobile' : 'block.unscheduledOpen.v2',
    !mobile,
  )
  const [sortMenu, setSortMenu] = useState<{ x: number; y: number } | null>(null)
  const [tab, setTab] = usePersisted<Tab>('block.unscheduledTab', 'unscheduled')
  const [sort, setSort] = usePersisted<SortKey>('block.unscheduledSort', 'status')
  const [dir, setDir] = usePersisted<'asc' | 'desc'>('block.unscheduledDir', 'asc')
  const [q, setQ] = useState<string | null>(null)
  const [shown, setShown] = useState(PAGE)
  const listRef = useRef<HTMLUListElement>(null)
  const menu = useItemMenu()

  const parts = useMemo(() => {
    const scope =
      selected && containers.some((c) => c.id === selected && c.deleted_at === null)
        ? descendantIds(containers, selected).add(selected)
        : null
    const live = new Set(containers.filter((c) => c.deleted_at === null).map((c) => c.id))
    const passes = matchesFilters(filters, containers)
    return partitionTasks(
      items.filter((i) => live.has(i.container_id) && passes(i)),
      scope,
      now,
    )
  }, [items, containers, selected, now, filters])

  const list = useMemo(() => {
    const base = sortTasks(tab === 'overdue' ? parts.overdue : parts.unscheduled, sort, dir)
    const words = (q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    return words.length
      ? base.filter((i) => words.every((w) => i.name.toLowerCase().includes(w)))
      : base
  }, [parts, tab, sort, dir, q])

  useEffect(() => setShown(PAGE), [tab, sort, dir, q, selected])

  useEffect(() => {
    if (!open || !listRef.current) return
    const d = new Draggable(listRef.current, {
      itemSelector: '.unsched-item',
      eventData: () => ({ create: false }),
    })
    return () => d.destroy()
  }, [open])

  const openTab = (t: Tab) => {
    setTab(t)
    setOpen(true)
  }
  const toggleDone = (i: Item) => {
    const to: Status = isClosed(i.status) ? 'todo' : 'complete'
    void store.setStatus(i.id, to)
  }

  const sortLabel = SORTS.find(([k]) => k === sort)?.[1] ?? 'Status'
  return (
    <aside className={`unsched${open ? ' open' : ''}`} aria-label="Tasks">
      {!open && (
        <div className="unsched-tab">
          <button className="ut-menu" aria-label="Open tasks panel" onClick={() => setOpen(true)}>
            <Menu size={14} />
          </button>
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
            <h2>Tasks</h2>
            <span className="spacer" />
            <button
              className="up-icon"
              aria-label="Search tasks"
              title="Search"
              onClick={() => setQ(q === null ? '' : null)}
            >
              <Search size={16} />
            </button>
            <button
              className="up-icon"
              aria-label="Collapse panel"
              title="Collapse"
              onClick={() => setOpen(false)}
            >
              <PanelRightClose size={16} />
            </button>
          </div>
          <div className="up-tabs" role="tablist">
            <button
              role="tab"
              aria-selected={tab === 'unscheduled'}
              className={tab === 'unscheduled' ? 'on' : ''}
              onClick={() => setTab('unscheduled')}
            >
              Unscheduled
            </button>
            <button
              role="tab"
              aria-selected={tab === 'overdue'}
              className={tab === 'overdue' ? 'on' : ''}
              onClick={() => setTab('overdue')}
            >
              Overdue
            </button>
          </div>
          {q !== null && (
            <div className="up-search">
              <Search size={14} />
              <input
                autoFocus
                aria-label="Filter tasks"
                placeholder="Search tasks..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setQ(null)
                  }
                }}
              />
              <button className="up-icon" aria-label="Close search" onClick={() => setQ(null)}>
                <X size={14} />
              </button>
            </div>
          )}
          <div className="up-sort">
            <span>Sort by</span>
            <button
              className="up-sort-by"
              aria-haspopup="menu"
              aria-expanded={sortMenu !== null}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                setSortMenu(sortMenu ? null : { x: r.left, y: r.bottom + 4 })
              }}
            >
              {sortLabel}
            </button>
            <button
              className="up-dir"
              aria-label={dir === 'asc' ? 'Ascending' : 'Descending'}
              title={dir === 'asc' ? 'Ascending' : 'Descending'}
              onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')}
            >
              {dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
            </button>
            <span className="spacer" />
            <span className="up-count">{list.length} tasks</span>
          </div>
          {sortMenu && (
            <ContextMenu
              x={sortMenu.x}
              y={sortMenu.y}
              onClose={() => setSortMenu(null)}
              items={SORTS.map(([k, l]) => ({
                label: l,
                check: k === sort,
                onClick: () => setSort(k),
              }))}
            />
          )}
          <ul ref={listRef}>
            {list.slice(0, shown).map((i) => (
              <li
                key={i.id}
                className="unsched-item"
                data-item-id={i.id}
                onContextMenu={(e) => {
                  e.preventDefault()
                  menu.open(i, e.clientX, e.clientY)
                }}
              >
                <button
                  className="up-status"
                  aria-label={isClosed(i.status) ? 'Reopen' : 'Complete'}
                  title={isClosed(i.status) ? 'Reopen' : 'Complete'}
                  onClick={() => toggleDone(i)}
                >
                  <StatusIcon status={i.status} color={statusColors.colorOf(i)} />
                </button>
                <button className="up-name" onClick={() => onOpen(i.id)}>
                  {i.parent_item_id && <SubtaskIcon size={12} className="up-sub" />}
                  <span>{i.name}</span>
                </button>
                {tab === 'overdue' && <span className="red small">{fmtDue(i.due_at)}</span>}
                <span className={`up-flag${i.priority ? ' set' : ''}`} title="Priority">
                  <PriorityFlag priority={i.priority ?? null} size={15} />
                </span>
              </li>
            ))}
            {list.length > shown && (
              <li>
                <button className="up-more" onClick={() => setShown(shown + PAGE)}>
                  Show {Math.min(PAGE, list.length - shown)} more
                </button>
              </li>
            )}
            {!list.length && (
              <li className="up-empty">
                {tab === 'overdue' ? 'Nothing overdue.' : 'Nothing unscheduled.'}
              </li>
            )}
          </ul>
        </div>
      )}
      {menu.node}
    </aside>
  )
}
