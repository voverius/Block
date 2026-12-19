import { useEffect, useMemo, useRef, useState } from 'react'
import { useContainers, useItems } from '../app'
import { calendarBus, keyInfo, resolveShortcut, SHORTCUT_HELP, type Action } from '../lib/shortcuts'
import { searchAll } from '../lib/panel'
import { isTouch } from '../lib/touch'
import { undoStack } from '../lib/undo'
import { useEscape } from './ContextMenu'
import { QuickCreate } from './QuickCreate'

interface Props {
  view: string
  onView: (v: 'home' | 'calendar' | 'list' | 'reports' | 'settings') => void
  selected: string | null
  onSelect: (id: string | null) => void
  onOpen: (itemId: string) => void
  onToggleSidebar: () => void
  onNotice: (msg: string) => void
}

/** Opens the command palette from anywhere (the top bar search pill). */
export const openPalette = () => window.dispatchEvent(new Event('block:palette'))

/** Global key handling, command palette, shortcut help, quick create and the undo toast. */
export function Globals(p: Props) {
  const [palette, setPalette] = useState(false)
  const [help, setHelp] = useState(false)
  const [create, setCreate] = useState(false)
  const [toast, setToast] = useState<{ text: string; undo: boolean } | null>(null)
  const pr = useRef(p)
  pr.current = p

  useEffect(() => {
    const pal = () => setPalette(true)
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
        if (e) setToast({ text: e.label, undo: true })
      }),
    [],
  )
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(t)
  }, [toast])

  useEffect(() => {
    const run = async (a: Action) => {
      const cur = pr.current
      const calendar = cur.view === 'calendar'
      switch (a) {
        case 'palette':
          setPalette((v) => !v)
          break
        case 'help':
          setHelp((v) => !v)
          break
        case 'create-task':
          setCreate(true)
          break
        case 'undo': {
          const label = await undoStack.undo()
          setToast(label ? { text: `Undid: ${label}`, undo: false } : null)
          break
        }
        case 'toggle-sidebar':
          cur.onToggleSidebar()
          break
        case 'clear-scope':
          cur.onSelect(null)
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
      if (!chord && document.querySelector('.overlay, .cm')) return
      e.preventDefault()
      void run(a)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      {palette && <Palette {...p} onClose={() => setPalette(false)} onHelp={() => setHelp(true)} />}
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
      {toast && (
        <div className="toast" role="status">
          {toast.text}
          {toast.undo && (
            <button
              className="link toast-undo"
              onClick={() => {
                void undoStack
                  .undo()
                  .then((l) => setToast(l ? { text: `Undid: ${l}`, undo: false } : null))
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </>
  )
}

interface Cmd {
  label: string
  hint?: string
  run: () => void
}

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
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  useEscape(onClose)

  const cmds = useMemo<Cmd[]>(
    () => [
      { label: 'Go to Home', run: () => onView('home') },
      { label: 'Go to Calendar', hint: 'C', run: () => onView('calendar') },
      { label: 'Go to List', hint: 'L', run: () => onView('list') },
      { label: 'Go to Reports', run: () => onView('reports') },
      { label: 'Go to Settings', run: () => onView('settings') },
      {
        label: 'Calendar: Day',
        hint: 'D',
        run: () => {
          onView('calendar')
          calendarBus.emit('cal-day')
        },
      },
      {
        label: 'Calendar: 4 Days',
        hint: '4',
        run: () => {
          onView('calendar')
          calendarBus.emit('cal-4days')
        },
      },
      {
        label: 'Calendar: Week',
        hint: 'W',
        run: () => {
          onView('calendar')
          calendarBus.emit('cal-week')
        },
      },
      {
        label: 'Calendar: Month',
        hint: 'M',
        run: () => {
          onView('calendar')
          calendarBus.emit('cal-month')
        },
      },
      { label: 'Keyboard shortcuts', hint: '?', run: onHelp },
    ],
    [onView, onHelp],
  )

  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const cm = words.length
      ? cmds.filter((c) => words.every((w) => c.label.toLowerCase().includes(w)))
      : []
    const hits = searchAll(q, items, containers).map<Cmd & { kind: string }>((h) => ({
      kind: h.kind,
      label: h.label,
      hint: h.hint,
      run: () => (h.kind === 'item' ? onOpen(h.id) : onSelect(h.id)),
    }))
    const all: (Cmd & { kind?: string })[] = [...hits.slice(0, 20), ...cm]
    return words.length ? all : cmds.map((c) => ({ ...c, kind: 'command' }))
  }, [q, items, containers, cmds, onOpen, onSelect])

  const go = (r: Cmd | undefined) => {
    if (r) {
      onClose()
      r.run()
    }
  }
  return (
    <div className="overlay top" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal palette" role="dialog" aria-label="Search">
        <input
          autoFocus
          placeholder="Search tasks, spaces, folders, lists and commands"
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
        <ul role="listbox">
          {rows.map((r, i) => (
            <li key={`${r.kind}${r.label}${i}`}>
              <button
                role="option"
                aria-selected={i === sel}
                className={`pal-row${i === sel ? ' on' : ''}`}
                onMouseEnter={() => setSel(i)}
                onClick={() => go(r)}
              >
                <span className="pal-kind">{r.kind ?? 'command'}</span>
                <span className="pal-label">{r.label}</span>
                {r.hint && (r.kind === 'item' || r.kind === 'container' || !isTouch()) && (
                  <span className="muted small pal-hint">{r.hint}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        {q.trim() && !rows.length && <p className="muted pad">No results</p>}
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
