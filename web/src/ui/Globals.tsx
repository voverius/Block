import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useContainers, useItems, usePersisted, useStatusColors } from '../app'
import { useSettings } from '../data/settings'
import { dateText } from '../lib/settings'
import { spaceOf } from '../lib/tree'
import {
  calendarBus,
  keyInfo,
  layerOpen,
  resolveShortcut,
  SHORTCUT_HELP,
  type Action,
} from '../lib/shortcuts'
import { rankMatches } from '../lib/match'
import { recentHits, searchAll, type Hit, type RecentRef } from '../lib/panel'
import { Search, StatusIcon, X } from './icons'
import { useLayer } from './controls'
import { LocationIcon, SpaceAvatar } from './Sidebar'
import { isTouch } from '../lib/touch'
import { undoStack } from '../lib/undo'
import { useEscape } from './ContextMenu'
import { QuickCreate } from './QuickCreate'
import { useDesk } from '../data/useDesk'
import { showToast, toaster } from './controls/toastStore'

interface Props {
  view: string
  onView: (
    v: 'home' | 'calendar' | 'list' | 'reports' | 'budget' | 'library' | 'desk' | 'settings',
  ) => void
  selected: string | null
  onSelect: (id: string) => void
  onOpen: (itemId: string) => void
  onToggleExplorer: () => void
  onNotice: (msg: string) => void
}

/** Opens the command palette from anywhere (the top bar search pill). */
export const openPalette = () => window.dispatchEvent(new Event('block:palette'))

/** Undoes the last action, saying so only where the action itself had a toast. */
async function undo(id?: number) {
  const e = await (id === undefined ? undoStack.undo() : undoStack.undoEntry(id))
  if (e?.loud) showToast({ text: `Undid: ${e.label}` })
  else if (!e && id === undefined) toaster.dismiss()
}

/** Global key handling, command palette, shortcut help, quick create and the undo toast. */
export function Globals(p: Props) {
  const [palette, setPalette] = useState(false)
  const [help, setHelp] = useState(false)
  const [create, setCreate] = useState(false)
  const pr = useRef(p)
  pr.current = p
  // What had focus when search opened (its header field): it gets focus back on close.
  const trigger = useRef<HTMLElement | null>(null)
  const openSearch = (toggle: boolean) => {
    trigger.current = document.activeElement as HTMLElement | null
    setPalette((v) => (toggle ? !v : true))
  }
  const closeSearch = () => {
    setPalette(false)
    const back = trigger.current
    // After the sheet is gone: unless focus went somewhere on purpose (a task, a dialog).
    setTimeout(() => {
      const now = document.activeElement
      if ((!now || now === document.body) && back?.isConnected) back.focus({ preventScroll: true })
    })
  }
  const openRef = useRef(openSearch)
  openRef.current = openSearch

  useEffect(() => {
    const pal = () => openRef.current(false)
    const add = () => setCreate(true)
    window.addEventListener('block:palette', pal)
    window.addEventListener('block:create-task', add)
    return () => {
      window.removeEventListener('block:palette', pal)
      window.removeEventListener('block:create-task', add)
    }
  }, [])
  useEffect(
    () =>
      undoStack.subscribe((e) => {
        if (e?.loud)
          showToast({
            text: e.label,
            action: { label: 'Undo', keys: 'Ctrl Z', run: () => undo(e.id) },
          })
      }),
    [],
  )

  useEffect(() => {
    const run = async (a: Action) => {
      const cur = pr.current
      // The Overview holds the same calendar.
      const calendar = cur.view === 'calendar' || cur.view === 'home'
      switch (a) {
        case 'palette':
          openRef.current(true)
          break
        case 'help':
          setHelp((v) => !v)
          break
        case 'create-task':
          setCreate(true)
          break
        case 'undo': {
          await undo()
          break
        }
        case 'toggle-explorer':
          cur.onToggleExplorer()
          break
        case 'go-calendar':
          cur.onView('calendar')
          break
        case 'go-list':
          cur.onView('list')
          break
        default:
          if (calendar) calendarBus.emit(a)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return
      const a = resolveShortcut(keyInfo(e))
      if (!a) return
      const chord = e.ctrlKey || e.metaKey
      // Single keys never act behind an open sheet, dialog, popover or menu; chords (Ctrl K) do.
      if (!chord && layerOpen(document)) return
      e.preventDefault()
      void run(a)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      {palette && <Palette {...p} onClose={closeSearch} onHelp={() => setHelp(true)} />}
      {help && <Help onClose={() => setHelp(false)} />}
      {create && (
        <QuickCreate
          x={window.innerWidth / 2 - 150}
          y={120}
          selected={p.selected}
          onNotice={p.onNotice}
          onClose={() => setCreate(false)}
        />
      )}
    </>
  )
}

interface Cmd {
  label: string
  hint?: string
  run: () => void
}

interface Row {
  section: 'Recent' | 'Tasks' | 'Locations' | 'Commands'
  label: string
  run: () => void
  /** A task's or location's result; commands have none. */
  hit?: Hit
  hint?: string
}

const sameRef = (a: RecentRef, b: RecentRef) => a.kind === b.kind && a.id === b.id

/**
 * Search palette (screens §10): Tasks (status icon, name, breadcrumb, date) and Locations
 * (avatar or icon, path), at most 8 each, word-prefix matched; Recent without a query. Arrows
 * move, Enter opens, Escape (and Back on phones) closes.
 */
function Palette({
  onClose,
  onHelp,
  onView,
  onSelect,
  onOpen,
}: Props & {
  onClose: () => void
  onHelp: () => void
}) {
  const items = useItems()
  const containers = useContainers()
  const statusColors = useStatusColors()
  const cfg = useSettings()
  const { on: hasDesk } = useDesk()
  const [recent, setRecent] = usePersisted<RecentRef[]>('block.recent', [])
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const box = useRef<HTMLDivElement>(null)
  useLayer({ ref: box, onEscape: onClose, onBack: onClose })

  const cmds = useMemo<Cmd[]>(
    () => [
      { label: 'Go to Calendar', hint: 'C', run: () => onView('calendar') },
      { label: 'Go to Overview', run: () => onView('home') },
      { label: 'Go to Folders', hint: 'L', run: () => onView('list') },
      { label: 'Go to Budget', run: () => onView('budget') },
      { label: 'Go to Reports', run: () => onView('reports') },
      { label: 'Go to Library', run: () => onView('library') },
      ...(hasDesk ? [{ label: 'Go to Desk', run: () => onView('desk') }] : []),
      { label: 'Go to Settings', run: () => onView('settings') },
      { label: 'Keyboard shortcuts', hint: '?', run: onHelp },
    ],
    [onView, onHelp, hasDesk],
  )

  const rows = useMemo<Row[]>(() => {
    const open = (h: Hit) => () => {
      const ref: RecentRef = { kind: h.kind, id: h.id }
      setRecent([ref, ...recent.filter((r) => !sameRef(r, ref))].slice(0, 12))
      if (h.kind === 'item') onOpen(h.id)
      else onSelect(h.id)
    }
    const row = (section: Row['section']) => (h: Hit) => ({
      section,
      label: h.label,
      hit: h,
      run: open(h),
    })
    if (!q.trim()) {
      // What was opened here first, then the tasks changed last.
      const changed = [...items]
        .sort((a, b) => b.updated_at - a.updated_at)
        .slice(0, 40)
        .map((i): RecentRef => ({ kind: 'item', id: i.id }))
        .filter((r) => !recent.some((x) => sameRef(x, r)))
      return recentHits([...recent, ...changed], items, containers)
        .slice(0, 8)
        .map(row('Recent'))
    }
    const hits = searchAll(q, items, containers, 60)
    return [
      ...hits
        .filter((h) => h.group === 'Tasks')
        .slice(0, 8)
        .map(row('Tasks')),
      ...hits
        .filter((h) => h.group !== 'Tasks')
        .slice(0, 8)
        .map(row('Locations')),
      ...rankMatches(q, cmds, (c) => c.label).map((c) => ({
        section: 'Commands' as const,
        label: c.label,
        hint: c.hint,
        run: c.run,
      })),
    ]
  }, [q, items, containers, cmds, recent, setRecent, onOpen, onSelect])

  const selRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    selRef.current?.scrollIntoView({ block: 'nearest' })
  }, [sel, rows])

  const byItem = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const byC = useMemo(() => new Map(containers.map((c) => [c.id, c])), [containers])
  const lead = (h: Hit | undefined) => {
    if (!h) return <Search size={14} />
    if (h.kind === 'item') {
      const i = byItem.get(h.id)
      return i ? <StatusIcon status={i.status} color={statusColors.colorOf(i)} size={14} /> : null
    }
    const c = byC.get(h.id)
    if (!c) return null
    if (h.group === 'Spaces') return <SpaceAvatar space={c} size={16} />
    const space = byC.get(spaceOf(containers, c.id)?.id ?? '')
    return (
      <LocationIcon
        c={c}
        kind={h.group === 'Folders' ? 'folder' : 'list'}
        color={h.group === 'Lists' ? (c.color ?? space?.color) : c.color}
      />
    )
  }
  const dateOf = (h: Hit | undefined) => {
    if (h?.kind !== 'item') return ''
    if (h.detail) return h.detail
    const i = byItem.get(h.id)
    const at = i?.due_at ?? i?.start_at ?? null
    return at === null ? '' : dateText(at, cfg.dateFormat)
  }

  const go = (r: Row | undefined) => {
    if (r) {
      onClose()
      r.run()
    }
  }
  return (
    <div className="overlay top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal palette" role="dialog" aria-label="Search" ref={box}>
        <div className="pal-top">
          <input
            autoFocus
            placeholder="Search tasks and locations"
            value={q}
            aria-label="Search"
            onChange={(e) => {
              setQ(e.target.value)
              setSel(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setSel(Math.min(sel + 1, rows.length - 1))
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault()
                setSel(Math.max(sel - 1, 0))
              }
              if (e.key === 'Enter') go(rows[sel])
            }}
          />
          <button
            type="button"
            className="pal-close"
            aria-label="Close search"
            title="Close search"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
        <ul role="listbox" aria-label="Results">
          {rows.map((r, i) => (
            <Fragment key={`${r.section}${r.hit?.id ?? r.label}${i}`}>
              {r.section !== rows[i - 1]?.section && (
                <li role="presentation" className="pal-head">
                  {r.section}
                </li>
              )}
              <li>
                <button
                  role="option"
                  ref={i === sel ? selRef : undefined}
                  aria-selected={i === sel}
                  tabIndex={-1}
                  className={`pal-row${i === sel ? ' on' : ''}`}
                  onMouseMove={() => i !== sel && setSel(i)}
                  onClick={() => go(r)}
                >
                  <span className="pal-ico" aria-hidden>
                    {lead(r.hit)}
                  </span>
                  <span className="pal-label">{r.label}</span>
                  {/* Path and date sit in fixed columns, so paths line up on every row. */}
                  {r.hit && <span className="pal-hint">{r.hit.hint.split(' / ').join(' › ')}</span>}
                  {r.hit && <span className="pal-detail">{dateOf(r.hit)}</span>}
                  {!r.hit && r.hint && !isTouch() && (
                    <span className="pal-hint pal-key">{r.hint}</span>
                  )}
                </button>
              </li>
            </Fragment>
          ))}
        </ul>
        {q.trim() && !rows.length && <p className="pal-empty">No matches for “{q.trim()}”</p>}
      </div>
    </div>
  )
}

function Help({ onClose }: { onClose: () => void }) {
  useEscape(onClose)
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal help" role="dialog" aria-label="Keyboard shortcuts">
        <h2>Keyboard shortcuts</h2>
        <dl>
          {SHORTCUT_HELP.map(([k, d]) => (
            <div key={k} className="help-row">
              <dt>
                <kbd>{k}</kbd>
              </dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
        <p className="muted small">Shortcuts are off while typing in a field.</p>
      </div>
    </div>
  )
}
