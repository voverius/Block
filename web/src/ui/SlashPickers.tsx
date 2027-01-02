import { useTable } from '../lib/sharedLive'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useContainers, useIsMobile, usePersisted, useStatusColors } from '../app'
import { matchRanges, rankMatches } from '../lib/match'
import {
  listMatches,
  locationRows,
  parentRows,
  pickableContainers,
  pushRecent,
  recentLists,
  taskHint,
  wrapIndex,
} from '../lib/picker'
import { isClosed, STATUSES } from '../lib/status'
import { parentCandidates } from '../lib/subtasks'
import { containerLabel, containerPath, unpickableIds } from '../lib/tree'
import type { Container, Status } from '../lib/types'
import { readStored, writeStored } from '../lib/persist'
import { Popover, type Anchor } from './controls'
import { SpaceAvatar } from './Sidebar'
import { Check, ChevronRight, Folder, ListChecks, StatusIcon, X } from './icons'

/** `text` with the parts the query matches (word prefixes) highlighted. */
export function Hl({ text, q }: { text: string; q: string }) {
  const ranges = matchRanges(q, text)
  if (ranges.length === 0) return <>{text}</>
  const out = []
  let at = 0
  for (const [s, e] of ranges) {
    if (s > at) out.push(text.slice(at, s))
    out.push(
      <mark key={s} className="hl">
        {text.slice(s, e)}
      </mark>,
    )
    at = e
  }
  out.push(text.slice(at))
  return <>{out}</>
}

/** Search box of a picker; arrows and Enter drive the list below it. */
function Search({
  value,
  onChange,
  onKey,
  label,
  placeholder = 'Search…',
}: {
  value: string
  onChange: (v: string) => void
  onKey: (e: KeyboardEvent<HTMLInputElement>) => void
  label: string
  placeholder?: string
}) {
  return (
    <div className="pk-search">
      <input
        autoFocus
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKey}
      />
      {value && (
        <button
          type="button"
          className="pk-clear"
          aria-label="Clear search"
          onClick={() => onChange('')}
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
}

/** Keyboard selection over `count` options: arrows move, Enter picks the active or default. */
function useActive(count: number, pick: (i: number) => void, fallback: () => void) {
  const [active, setActive] = useState(-1)
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const d = e.key === 'ArrowDown' ? 1 : -1
      setActive(count === 0 ? -1 : (active + d + count) % count)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (active >= 0 && active < count) pick(active)
      else fallback()
    }
  }
  return { active: active < count ? active : -1, setActive, onKey }
}

const RECENTS = 'block.move.recents'

/** A list the user worked in (a task opened there): it heads the move picker's Recents. */
export function noteRecentList(id: string): void {
  const cur = readStored<string[]>(RECENTS, [])
  if (cur[0] !== id) writeStored(RECENTS, pushRecent(cur, id))
}

/**
 * Where a task can move. With text typed: one flat list of the matching lists (best name match,
 * then recent use, then path), the first preselected, arrows wrapping, Enter picking. Without:
 * up to three Recent lists, then Browse with every space collapsed. The current list is checked.
 */
export function ListPick({
  onPick,
  onClose,
  current,
  label = 'Move task',
  anchor,
  onBack,
  onHighlight,
  placement,
  only,
}: {
  onPick: (id: string) => void
  onClose: () => void
  /** Offers these lists alone, in one flat list. */
  only?: ReadonlySet<string>
  /** The list the user moves to (arrows or pointer), before picking it; not the first row. */
  onHighlight?: (id: string | null) => void
  /** The trigger: the picker opens beside it (a sheet on phones); in place without one. */
  anchor?: Anchor
  /** Phones: a back arrow to the menu the picker was opened from. */
  onBack?: () => void
  /** The task's list: checked. */
  current?: string
  label?: string
  /** `under`: the picker opens 4px under the anchor control, at least as wide. */
  placement?: 'below' | 'under'
}) {
  const containers = useContainers()
  const [q, setQ] = useState('')
  const [recents, setRecents] = usePersisted<string[]>(RECENTS, [])
  // Phones start with no row selected: a touch has no hover to explain a highlighted row.
  const phone = useIsMobile()
  const [active, setActive] = useState(phone ? -1 : 0)
  // Spaces and folders the user opened in Browse; all start collapsed.
  const [opened, setOpened] = useState<Set<string>>(new Set())
  const live = useMemo(() => pickableContainers(containers), [containers])
  const searching = q.trim() !== '' || !!only
  const found = useMemo(() => {
    const all = searching ? listMatches(live, q, recents) : []
    return only ? all.filter((m) => only.has(m.container.id)) : all
  }, [live, q, recents, searching, only])
  const rows = useMemo(() => locationRows(containers, '', opened), [containers, opened])
  const recent = useMemo(() => recentLists(live, recents, 3), [live, recents])
  const options = searching
    ? found.map((m) => m.container.id)
    : [...recent.map((c) => c.id), ...rows.filter((r) => r.target).map((r) => r.container.id)]
  const pick = (id: string) => {
    setRecents(pushRecent(recents, id))
    onPick(id)
  }
  const at = Math.min(active, options.length - 1)
  const [moved, setMoved] = useState(false)
  const look = useRef(onHighlight)
  look.current = onHighlight
  const lit = moved && at >= 0 ? (options[at] ?? null) : null
  useEffect(() => {
    if (moved) look.current?.(lit)
  }, [moved, lit])
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setMoved(true)
      const up = e.key === 'ArrowUp'
      setActive(at < 0 && up ? options.length - 1 : wrapIndex(at, up ? -1 : 1, options.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (at >= 0) pick(options[at]!)
    }
  }
  const toggle = (id: string) => {
    const next = new Set(opened)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpened(next)
  }
  const where = (id: string) =>
    containerPath(live, id)
      .slice(0, -1)
      .map((p) => live.find((c) => c.id === p)?.name)
      .join(' / ')
  const spaceColor = (id: string) =>
    live.find((c) => c.id === containerPath(live, id)[0])?.color ?? null
  let n = -1
  const option = (c: Container, depth: number, color: string | null, hint?: string) => {
    n += 1
    const i = n
    return (
      <button
        key={`${hint === undefined ? 't' : 'r'}${c.id}`}
        type="button"
        role="option"
        aria-selected={at === i}
        className={`pk-row${at === i ? ' on' : ''}${c.id === current ? ' cur' : ''}`}
        style={{ paddingLeft: 8 + depth * 18 }}
        onMouseEnter={() => {
          setMoved(true)
          setActive(i)
        }}
        onClick={() => pick(c.id)}
      >
        <ListChecks size={15} className="pk-ico" style={{ color: color ?? undefined }} />
        <span className="pk-name">
          <Hl text={c.name} q={q} />
        </span>
        {hint && <span className="pk-hint">{hint}</span>}
        {c.id === current && <span className="sr-only">Current list</span>}
      </button>
    )
  }
  return (
    <Popover
      label={label}
      className="pk-pop"
      onClose={onClose}
      anchor={anchor}
      onBack={onBack}
      phone="sheet"
      placement={placement}
    >
      <Search
        label="Search lists"
        value={q}
        onChange={(v) => {
          setQ(v)
          setActive(0)
        }}
        onKey={onKey}
      />
      <div role="listbox" aria-label="Lists" className="pk-scroll">
        {searching ? (
          <>
            {found.map((m) =>
              option(m.container, 0, m.container.color ?? spaceColor(m.container.id), m.path),
            )}
            {found.length === 0 && <p className="pk-empty">No lists match.</p>}
          </>
        ) : (
          <>
            {recent.length > 0 && <div className="pk-title">Recent</div>}
            {recent.map((c) => option(c, 0, c.color ?? spaceColor(c.id), where(c.id)))}
            {rows.length > 0 && <div className="pk-title">Browse</div>}
            {rows.map((r) =>
              r.target ? (
                option(r.container, r.depth, r.color)
              ) : (
                <button
                  key={r.container.id}
                  type="button"
                  className="pk-row pk-branch"
                  aria-expanded={r.open}
                  style={{ paddingLeft: 8 + r.depth * 18 }}
                  onMouseEnter={() => setActive(-1)}
                  onClick={() => toggle(r.container.id)}
                >
                  {r.kind === 'space' ? (
                    <SpaceAvatar space={r.container} size={18} />
                  ) : (
                    <Folder size={15} className="pk-ico" />
                  )}
                  <span className="pk-name">{r.container.name}</span>
                  {r.hasKids && (
                    <ChevronRight size={14} className={`pk-caret${r.open ? ' open' : ''}`} />
                  )}
                </button>
              ),
            )}
            {rows.length === 0 && recent.length === 0 && <p className="pk-empty">No lists.</p>}
          </>
        )}
      </div>
    </Popover>
  )
}

export function StatusPick({
  onPick,
  onClose,
}: {
  onPick: (s: Status) => void
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const rows = rankMatches(q, STATUSES, (s) => s.label)
  const nav = useActive(
    rows.length,
    (i) => onPick(rows[i]!.key),
    () => rows[0] && onPick(rows[0].key),
  )
  return (
    <Popover label="Choose status" className="pk-pop" onClose={onClose} phone="popover">
      <Search label="Search statuses" value={q} onChange={setQ} onKey={nav.onKey} />
      <div role="listbox" aria-label="Statuses" className="pk-scroll">
        {rows.map((s, i) => (
          <button
            key={s.key}
            type="button"
            role="option"
            aria-selected={nav.active === i}
            className={`pk-row${nav.active === i ? ' on' : ''}`}
            onMouseEnter={() => nav.setActive(i)}
            onClick={() => onPick(s.key)}
          >
            <StatusIcon status={s.key} color={s.color} size={14} />
            <span className="pk-name">
              <Hl text={s.label} q={q} />
            </span>
          </button>
        ))}
        {rows.length === 0 && <p className="pk-empty">No statuses match.</p>}
      </div>
    </Popover>
  )
}

/** Live tasks outside archived, hidden and deleted locations. */
function useTasks() {
  const containers = useContainers()
  const items = useTable('items')
  return useMemo(() => {
    const out = unpickableIds(containers)
    const known = new Set(containers.map((c) => c.id))
    return items.filter(
      (i) =>
        i.deleted_at === null &&
        !i.archived &&
        known.has(i.container_id) &&
        !out.has(i.container_id),
    )
  }, [containers, items])
}

/** Task search for a dependency. */
export function TaskPick({
  exclude,
  onPick,
  onClose,
}: {
  exclude?: string
  onPick: (id: string) => void
  onClose: () => void
}) {
  const containers = useContainers()
  const statusColors = useStatusColors()
  const tasks = useTasks()
  const [q, setQ] = useState('')
  const rows = useMemo(
    () =>
      rankMatches(
        q,
        tasks.filter((i) => i.id !== exclude).sort((a, b) => b.updated_at - a.updated_at),
        (i) => i.name,
      ).slice(0, 30),
    [tasks, q, exclude],
  )
  const nav = useActive(
    rows.length,
    (i) => onPick(rows[i]!.id),
    () => rows[0] && onPick(rows[0].id),
  )
  return (
    <Popover label="Choose task" className="pk-pop" onClose={onClose} phone="popover">
      <Search label="Search tasks" value={q} onChange={setQ} onKey={nav.onKey} />
      <div role="listbox" aria-label="Tasks" className="pk-scroll">
        {rows.map((i, n) => (
          <button
            key={i.id}
            type="button"
            role="option"
            aria-selected={nav.active === n}
            className={`pk-row${nav.active === n ? ' on' : ''}`}
            onMouseEnter={() => nav.setActive(n)}
            onClick={() => onPick(i.id)}
          >
            <StatusIcon status={i.status} color={statusColors.colorOf(i)} size={13} />
            <span className="pk-name">
              <Hl text={i.name} q={q} />
            </span>
            <span className="pk-hint">{containerLabel(containers, i.container_id)}</span>
          </button>
        ))}
        {rows.length === 0 && <p className="pk-empty">No tasks match.</p>}
      </div>
    </Popover>
  )
}

const PARENT_RECENTS = 'block.parent.recents'

/**
 * "Change parent": the tasks of the same list this task can become a subtask of (never itself
 * or one of its subtasks), Recents first, closed tasks behind "Show closed", each row with its
 * date and status so tasks of the same name can be told apart, and "Remove parent".
 */
export function ParentPick({
  itemId,
  onPick,
  onClose,
  anchor,
  onBack,
}: {
  itemId: string
  /** Phones: a back arrow to the menu the picker was opened from. */
  onBack?: () => void
  /** The trigger: the picker opens beside it (a sheet on phones); in place without one. */
  anchor?: Anchor
  /** The new parent; null removes the parent. */
  onPick: (parentId: string | null) => void
  onClose: () => void
}) {
  const statusColors = useStatusColors()
  const tasks = useTasks()
  const [q, setQ] = useState('')
  const [showClosed, setShowClosed] = useState(false)
  const [recents, setRecents] = usePersisted<string[]>(PARENT_RECENTS, [])
  const me = tasks.find((i) => i.id === itemId)
  const current = me?.parent_item_id ?? null
  const now = useMemo(() => Date.now(), [])
  const { recent, rows, hiddenClosed } = useMemo(() => {
    // Top-level tasks first, then subtasks, each in list order.
    const ok = parentCandidates(tasks, itemId).sort(
      (a, b) =>
        Number(a.parent_item_id !== null) - Number(b.parent_item_id !== null) ||
        a.position - b.position,
    )
    const r = parentRows(ok, {
      q,
      current,
      recents,
      showClosed,
      isClosed: (s) => isClosed(s as Status),
    })
    return { ...r, rows: r.rows.slice(0, 50) }
  }, [tasks, itemId, current, q, recents, showClosed])
  const all = [...recent, ...rows]
  const off = current ? 1 : 0
  const pick = (id: string | null) => {
    if (id) setRecents(pushRecent(recents, id))
    onPick(id)
  }
  const nav = useActive(
    all.length + off,
    (i) => pick(i < off ? null : all[i - off]!.id),
    () => all[0] && pick(all[0].id),
  )
  const row = (i: (typeof all)[number], at: number) => {
    const under = i.parent_item_id ? tasks.find((t) => t.id === i.parent_item_id)?.name : undefined
    return (
      <button
        key={`${at < off + recent.length && at >= off ? 'r' : 't'}${i.id}`}
        type="button"
        role="option"
        aria-selected={nav.active === at}
        className={`pk-row pk-task${nav.active === at ? ' on' : ''}${
          i.id === current ? ' cur' : ''
        }`}
        onMouseEnter={() => nav.setActive(at)}
        onClick={() => pick(i.id)}
      >
        <StatusIcon status={i.status} color={statusColors.colorOf(i)} size={13} />
        <span className="pk-stack">
          <span className="pk-name">
            <Hl text={i.name} q={q} />
          </span>
          <span className="pk-sub">{taskHint(i, under, now)}</span>
        </span>
        {i.id === current && <span className="sr-only">Current parent</span>}
      </button>
    )
  }
  return (
    <Popover
      label="Change parent"
      className="pk-pop"
      onClose={onClose}
      anchor={anchor}
      onBack={onBack}
      phone="sheet"
    >
      <Search
        label="Search tasks in this list"
        placeholder="Search tasks in this list…"
        value={q}
        onChange={setQ}
        onKey={nav.onKey}
      />
      <div role="listbox" aria-label="Parent tasks" className="pk-scroll">
        {current && (
          <button
            type="button"
            role="option"
            aria-selected={nav.active === 0}
            className={`pk-row${nav.active === 0 ? ' on' : ''}`}
            onMouseEnter={() => nav.setActive(0)}
            onClick={() => pick(null)}
          >
            <X size={14} className="pk-ico" />
            <span className="pk-name">Remove parent</span>
          </button>
        )}
        {recent.length > 0 && <div className="pk-title">Recent</div>}
        {recent.map((i, n) => row(i, n + off))}
        {recent.length > 0 && rows.length > 0 && <div className="pk-title">Tasks in this list</div>}
        {rows.map((i, n) => row(i, n + off + recent.length))}
        {all.length === 0 && <p className="pk-empty">No tasks match.</p>}
      </div>
      {(hiddenClosed > 0 || showClosed) && (
        <button
          type="button"
          className="pk-toggle"
          aria-pressed={showClosed}
          onClick={() => setShowClosed(!showClosed)}
        >
          <span className="pk-check">{showClosed && <Check size={12} />}</span>
          Show closed{!showClosed && hiddenClosed > 0 ? ` (${hiddenClosed})` : ''}
        </button>
      )}
    </Popover>
  )
}
