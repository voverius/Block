import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { useContainers } from '../app'
import {
  PICKS,
  applyFormat,
  autoFormat,
  commandsFor,
  continueList,
  cut,
  filterCommands,
  findMention,
  findSlash,
  instant,
  mentionLink,
  type Applied,
  type SlashCommand,
  type SlashIcon,
  type SlashId,
} from '../lib/slash'
import { containerLabel } from '../lib/tree'
import { isTouch } from '../lib/touch'
import { DatePicker } from './DatePicker'
import { ListPick, StatusPick, TaskPick } from './SlashPickers'
import {
  Ban,
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CircleCheck,
  CircleDot,
  Code,
  FolderInput,
  Heading1,
  Heading2,
  Heading3,
  Hourglass,
  List,
  ListOrdered,
  Minus,
  Quote,
  SquareCheckBig,
  SubtaskIcon,
} from './icons'

export interface SlashConfig {
  ids: SlashId[]
  /** The task command's result; the host decides how it applies (now, or when saving). */
  onApply: (a: Applied) => void
  /** Dates shown in the date picker. */
  dates?: { start_at: number | null; due_at: number | null }
  /** A task that cannot be picked as a dependency or mention (the task itself). */
  excludeTask?: string
  /** The task's list, checked in the move picker. */
  containerId?: string
  /** "@@" mentions a task as a markdown link. */
  mentions?: boolean
  /** Markdown lines: list continuation on Enter and "[] " becomes a checklist line. */
  markdown?: boolean
}

const ICONS: Record<SlashIcon, ReactNode> = {
  move: <FolderInput size={16} />,
  status: <CircleDot size={16} />,
  due: <CalendarClock size={16} />,
  start: <CalendarPlus size={16} />,
  today: <CalendarCheck size={16} />,
  closed: <CircleCheck size={16} />,
  subtask: <SubtaskIcon size={16} />,
  block: <Ban size={16} />,
  waiting: <Hourglass size={16} />,
  checklist: <SquareCheckBig size={16} />,
  h1: <Heading1 size={16} />,
  h2: <Heading2 size={16} />,
  h3: <Heading3 size={16} />,
  bullets: <List size={16} />,
  numbered: <ListOrdered size={16} />,
  quote: <Quote size={16} />,
  code: <Code size={16} />,
  divider: <Minus size={16} />,
}

/** True for a focus change into the slash menu or one of its pickers. */
export const inSlash = (t: EventTarget | null): boolean =>
  t instanceof Element && !!t.closest('.slash-anchor, .slash-menu')

const MIRROR = [
  'fontFamily',
  'fontSize',
  'fontWeight',
  'fontStyle',
  'letterSpacing',
  'textTransform',
  'wordSpacing',
  'textIndent',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'boxSizing',
  'lineHeight',
  'tabSize',
] as const

/** Viewport position of the caret in an input or textarea (measured on a hidden mirror). */
function caretPoint(el: HTMLInputElement | HTMLTextAreaElement, pos: number) {
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const div = document.createElement('div')
  for (const k of MIRROR) div.style[k] = cs[k]
  const area = el instanceof HTMLTextAreaElement
  div.style.cssText +=
    `;position:fixed;visibility:hidden;top:0;left:0;width:${r.width}px;` +
    `white-space:${area ? 'pre-wrap' : 'pre'};overflow-wrap:break-word;`
  div.textContent = el.value.slice(0, pos)
  const mark = document.createElement('span')
  mark.textContent = el.value.slice(pos) || '.'
  div.append(mark)
  document.body.append(div)
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4
  const x = mark.offsetLeft
  const y = mark.offsetTop
  div.remove()
  const left = Math.min(r.right - 8, Math.max(r.left, r.left + x - el.scrollLeft))
  const top = Math.min(r.bottom, Math.max(r.top, r.top + y - el.scrollTop))
  return { left, top, bottom: top + lh }
}

type Trig = { mode: 'cmd' | 'mention'; start: number; query: string }
type Pick = { id: SlashId; kind: 'list' | 'status' | 'date' | 'task'; left: number; top: number }
type Row = { key: string; name: string; hint?: string; icon: ReactNode; sub?: string }

const ROW_H = 32
const ROW_TOUCH = 40
const MENU_MAX = 280

/** Visible part of the screen: the visual viewport shrinks when the soft keyboard is up. */
const visible = () => {
  const v = window.visualViewport
  return {
    top: v?.offsetTop ?? 0,
    bottom: (v?.offsetTop ?? 0) + (v?.height ?? window.innerHeight),
    right: (v?.offsetLeft ?? 0) + (v?.width ?? window.innerWidth),
    left: v?.offsetLeft ?? 0,
  }
}

type FieldProps = Omit<
  ComponentProps<'input'> & ComponentProps<'textarea'>,
  'value' | 'onChange' | 'ref' | 'type'
> & { type?: string }

interface Props extends FieldProps {
  value: string
  onValueChange: (v: string) => void
  slash: SlashConfig
  multiline?: boolean
  /** Ctrl or Cmd with Enter submits the form around the field. */
  submitOnCtrlEnter?: boolean
}

/**
 * Text field with ClickUp's "/" command menu (and "@@" task mentions). The "/word" opens a
 * list at the caret; picking removes the text and runs the command, opening a picker when it
 * needs a list, status, date or task.
 */
export function SlashField({
  value,
  onValueChange,
  slash,
  multiline,
  submitOnCtrlEnter,
  onBlur,
  onKeyDown,
  onKeyUp,
  onClick,
  ...rest
}: Props) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const containers = useContainers()
  const [trig, setTrig] = useState<Trig | null>(null)
  const [dismissed, setDismissed] = useState<number | null>(null)
  const [at, setAt] = useState({ left: 0, top: 0, bottom: 0 })
  const [idx, setIdx] = useState(0)
  const [pick, setPick] = useState<Pick | null>(null)
  const back = useRef(0)
  const [vv, setVv] = useState(0)
  const touch = isTouch()
  const cmds = commandsFor(slash.ids)

  const tasks = useLiveQuery(
    async () => (slash.mentions ? await db.items.toArray() : []),
    [slash.mentions],
    [],
  )

  const rows: { row: Row; run: () => void }[] = []
  if (trig?.mode === 'cmd') {
    for (const c of filterCommands(trig.query, cmds)) {
      rows.push({
        row: {
          key: c.id,
          name: c.name,
          hint: c.alias === c.name ? '' : c.alias,
          icon: ICONS[c.icon],
          sub: c.label,
        },
        run: () => runCommand(c),
      })
    }
  } else if (trig?.mode === 'mention') {
    const q = trig.query.trim().toLowerCase()
    const found = tasks
      .filter((t) => t.deleted_at === null && !t.archived && t.id !== slash.excludeTask)
      .filter((t) => t.name.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) ||
          b.updated_at - a.updated_at,
      )
      .slice(0, 8)
    for (const t of found) {
      rows.push({
        row: {
          key: t.id,
          name: t.name,
          icon: <SubtaskIcon size={16} />,
          sub: containerLabel(containers, t.container_id),
        },
        run: () => mention(t.id, t.name),
      })
    }
  }
  const open = !!trig && rows.length > 0 && !pick
  const sel = Math.min(idx, Math.max(0, rows.length - 1))

  // Applied in a layout effect, right after the new value renders (a frame callback can lag).
  const want = useRef<number | null>(null)
  const [tick, bump] = useState(0)
  const setCaret = (c: number) => {
    want.current = c
    bump((n) => n + 1)
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (want.current === null || !el) return
    el.focus()
    el.setSelectionRange(want.current, want.current)
    want.current = null
  }, [tick, value])

  const refresh = useCallback(
    (v: string, caret: number) => {
      const el = ref.current
      const s = findSlash(v, caret)
      const m = !s && slash.mentions ? findMention(v, caret) : null
      const next: Trig | null = s ? { mode: 'cmd', ...s } : m ? { mode: 'mention', ...m } : null
      if (!next || next.start === dismissed) {
        if (!next) setDismissed(null)
        setTrig(null)
        return
      }
      if (el) setAt(caretPoint(el, next.start))
      setTrig((old) => {
        if (old?.mode !== next.mode || old.query !== next.query) setIdx(0)
        return next
      })
    },
    [dismissed, slash.mentions],
  )

  const runCommand = (c: SlashCommand) => {
    const el = ref.current
    if (!trig || !el) return
    const caret = el.selectionStart ?? value.length
    if (c.group === 'format') {
      const e = applyFormat(c.id, value, trig.start, caret)
      if (e) {
        onValueChange(e.text)
        setCaret(e.caret)
      }
      setTrig(null)
      return
    }
    const e = cut(value, trig.start, caret)
    onValueChange(e.text)
    setTrig(null)
    const kind = PICKS[c.id]
    // A picker takes the focus for its search box and hands it back in finish().
    if (!kind) setCaret(e.caret)
    if (kind) {
      back.current = e.caret
      const p = caretPoint(el, trig.start)
      setPick({ id: c.id, kind, left: p.left, top: p.bottom })
      return
    }
    const done = instant(c.id, Date.now())
    if (done) slash.onApply(done)
  }

  const mention = (id: string, name: string) => {
    const el = ref.current
    if (!trig || !el) return
    const caret = el.selectionStart ?? value.length
    const link = mentionLink(id, name) + ' '
    onValueChange(value.slice(0, trig.start) + link + value.slice(caret))
    setCaret(trig.start + link.length)
    setTrig(null)
  }

  const finish = (a?: Applied) => {
    setPick(null)
    if (a) slash.onApply(a)
    setCaret(back.current)
  }

  // Keys while the menu is open, in the capture phase so Enter and Esc never reach the form,
  // the task panel or the quick-create box behind the menu.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {})
  keys.current = (e) => {
    if (!open || document.activeElement !== ref.current || e.isComposing) return
    const stop = () => {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
    if (e.key === 'ArrowDown') {
      stop()
      setIdx((sel + 1) % rows.length)
    } else if (e.key === 'ArrowUp') {
      stop()
      setIdx((sel - 1 + rows.length) % rows.length)
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      stop()
      rows[sel]?.run()
    } else if (e.key === 'Escape') {
      stop()
      setDismissed(trig?.start ?? null)
      setTrig(null)
    }
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e)
    document.addEventListener('keydown', on, true)
    return () => document.removeEventListener('keydown', on, true)
  }, [])

  // Follow the visual viewport: the soft keyboard changes where the menu fits.
  useEffect(() => {
    const v = window.visualViewport
    if (!v || !open) return
    const bump = () => {
      setVv((n) => n + 1)
      const el = ref.current
      if (el && trig) setAt(caretPoint(el, trig.start))
    }
    v.addEventListener('resize', bump)
    v.addEventListener('scroll', bump)
    return () => {
      v.removeEventListener('resize', bump)
      v.removeEventListener('scroll', bump)
    }
  }, [open, trig])

  const sync = () => {
    const el = ref.current
    if (el) refresh(el.value, el.selectionStart ?? el.value.length)
  }

  const change = (v: string, caret: number) => {
    let text = v
    let c = caret
    const f = slash.markdown ? autoFormat(v, caret) : null
    if (f) {
      text = f.text
      c = f.caret
      setCaret(c)
    }
    onValueChange(text)
    refresh(text, c)
  }

  const menuRef = useRef<HTMLDivElement>(null)
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; max: number } | null>(null)
  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null)
      return
    }
    const v = visible()
    const rowH = touch ? ROW_TOUCH : ROW_H
    const want = Math.min(MENU_MAX, rows.length * rowH + 8)
    const width = Math.min(320, v.right - v.left - 16)
    const left = Math.max(v.left + 8, Math.min(at.left, v.right - width - 8))
    const below = v.bottom - at.bottom - 8
    const above = at.top - v.top - 8
    const flip = below < want && above > below
    const max = Math.max(rowH + 8, Math.min(MENU_MAX, flip ? above : below))
    const h = Math.min(want, max)
    setMenuPos({ left, top: flip ? at.top - h - 4 : at.bottom + 4, max })
  }, [open, rows.length, at, touch, vv])

  useEffect(() => {
    menuRef.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [sel, open])

  const common = {
    ref,
    ...rest,
    value,
    autoComplete: 'off',
    'aria-autocomplete': 'list' as const,
    'aria-expanded': open,
    onChange: (e: { target: { value: string; selectionStart: number | null } }) =>
      change(e.target.value, e.target.selectionStart ?? e.target.value.length),
    onKeyUp: (e: React.KeyboardEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      onKeyUp?.(e)
      if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) sync()
    },
    onClick: (e: React.MouseEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      onClick?.(e)
      sync()
    },
    onBlur: (e: React.FocusEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      setTrig(null)
      onBlur?.(e)
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      onKeyDown?.(e)
      if (e.defaultPrevented || e.nativeEvent.isComposing) return
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && submitOnCtrlEnter) {
        e.preventDefault()
        e.currentTarget.form?.requestSubmit()
      } else if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        slash.markdown &&
        multiline
      ) {
        const el = e.currentTarget
        const r = continueList(el.value, el.selectionStart ?? 0)
        if (r && el.selectionStart === el.selectionEnd) {
          e.preventDefault()
          onValueChange(r.text)
          setCaret(r.caret)
        }
      }
    },
  }

  return (
    <>
      {multiline ? <textarea {...common} /> : <input type="text" {...common} />}
      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            className="slash-menu"
            role="listbox"
            aria-label={trig?.mode === 'mention' ? 'Tasks' : 'Commands'}
            style={{ left: menuPos.left, top: menuPos.top, maxHeight: menuPos.max }}
            onMouseDown={(e) => e.preventDefault()}
          >
            {rows.map(({ row, run }, i) => (
              <button
                key={row.key}
                type="button"
                role="option"
                aria-selected={i === sel}
                className="slash-row"
                tabIndex={-1}
                onMouseEnter={() => setIdx(i)}
                onClick={run}
              >
                {row.icon}
                <span className="slash-name">
                  {trig?.mode === 'cmd' ? `/${row.name}` : row.name}
                </span>
                {row.sub && <span className="slash-sub">{row.sub}</span>}
                {row.hint && <kbd className="slash-alias">/{row.hint}</kbd>}
              </button>
            ))}
          </div>,
          document.body,
        )}
      {pick &&
        createPortal(
          <span
            className="slash-anchor"
            style={{ left: pick.left, top: pick.top }}
            onMouseDown={(e) => {
              if (!(e.target as HTMLElement).closest('input, select, textarea')) e.preventDefault()
            }}
          >
            {pick.kind === 'list' && (
              <ListPick
                current={slash.containerId}
                onClose={() => finish()}
                onPick={(containerId) => finish({ kind: 'move', containerId })}
              />
            )}
            {pick.kind === 'status' && (
              <StatusPick
                onClose={() => finish()}
                onPick={(status) => finish({ kind: 'status', status })}
              />
            )}
            {pick.kind === 'task' && (
              <TaskPick
                exclude={slash.excludeTask}
                onClose={() => finish()}
                onPick={(taskId) =>
                  finish({
                    kind: 'dependency',
                    relation: pick.id === 'block' ? 'blocking' : 'waiting',
                    taskId,
                  })
                }
              />
            )}
            {pick.kind === 'date' && (
              <DatePicker
                open
                closeOnPick
                initial={pick.id === 'start' ? 'start_at' : 'due_at'}
                now={Date.now()}
                value={slash.dates ?? { start_at: null, due_at: null }}
                onOpenChange={(o) => !o && finish()}
                onChange={(patch) => slash.onApply({ kind: 'dates', patch })}
              />
            )}
          </span>,
          document.body,
        )}
    </>
  )
}
