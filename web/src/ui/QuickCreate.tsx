import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useContainers, useIsMobile } from '../app'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { useSettings } from '../data/settings'
import { fmtRange, shortDay } from '../lib/calendar'
import { formatDuration } from '../lib/format'
import { blockHue } from '../lib/colors'
import { allDayLists, containerLabel, listColor } from '../lib/tree'
import { listMatches, pickableContainers } from '../lib/picker'
import { useEscape } from './ContextMenu'
import { PendingChips, usePending } from './PendingChips'
import { SlashField } from './SlashField'
import { ListPick } from './SlashPickers'
import { withKeys } from '../lib/touch'
import { uuidv7 } from '../lib/uuid'
import { ChevronDown, Clock, X } from './icons'

const actions = makeActions(store)

export interface Range {
  start: number
  end: number
  allDay: boolean
}

interface Props {
  x: number
  y: number
  range?: Range
  /** A list to start with, e.g. the sidebar selection; the calendar passes none. */
  selected: string | null
  onClose: () => void
  /** Called with the new task's id before it is saved, so a view can show it without a gap. */
  onCreating?: (itemId: string) => void
  /** Called when saving failed after onCreating. */
  onCreateFailed?: (itemId: string) => void
  onCreated?: (itemId: string, containerId: string) => void
  onNotice: (msg: string) => void
  /** The title as it is typed (the calendar shows it on its placeholder). */
  onNameChange?: (name: string) => void
  /**
   * The list the box shows: the chosen one, or the one the picker is looking at. A view
   * colours its placeholder with it; null while there is none (neutral placeholder).
   */
  onListPreview?: (listId: string | null) => void
  /**
   * Elements a press on does not close the popover, such as the calendar's placeholder: with
   * it a press anywhere else closes it (no scrim), and `onOutside` hears of that press.
   */
  keepOpenOn?: string
  onOutside?: () => void
}

/** Pickers and menus the popover opens in portals: a press in them is not outside. */
const LAYERS = '.slash-anchor, .slash-menu, .cm, .pop, .ui-menu, .ui-sheet, [role="dialog"]'

/** Title box for a new task (design-r8 C10-15). No list is chosen until the user picks one. */
export function QuickCreate({
  x,
  y,
  range,
  selected,
  onClose,
  onCreating,
  onCreateFailed,
  onCreated,
  onNotice,
  onNameChange,
  onListPreview,
  keepOpenOn,
  onOutside,
}: Props) {
  const containers = useContainers()
  const phone = useIsMobile()
  const h24 = useSettings().timeFormat === '24h'
  const form = useRef<HTMLFormElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const outside = useRef(onOutside)
  outside.current = onOutside
  // The shared picker rules: no archived or hidden locations, nor anything below one.
  const live = useMemo(() => pickableContainers(containers), [containers])
  const [chosen, setTarget] = useState(() => selected ?? '')
  // An all-day task goes to a list whose tasks may be all day.
  const only = useMemo(() => (range?.allDay ? allDayLists(live) : undefined), [live, range?.allDay])
  const target = live.some((c) => c.id === chosen) && (!only || only.has(chosen)) ? chosen : ''
  /** The list the picker is looking at, before it is picked. */
  const [peek, setPeek] = useState<string | null>(null)
  /** Create was pressed with no list: picking one creates the task. */
  const [askList, setAskList] = useState(false)
  const [name, setName] = useState('')
  const { pending, apply, set: setPending } = usePending()
  const [listOpen, setListOpen] = useState(false)
  const listBtn = useRef<HTMLButtonElement>(null)
  useEscape(onClose)
  const left = Math.max(8, Math.min(x, window.innerWidth - 368))
  const tall = form.current?.offsetHeight ?? 200
  const top = Math.max(8, Math.min(y, window.innerHeight - 8 - tall))
  useEffect(() => {
    if (!keepOpenOn) return
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null
      if (!t || form.current?.contains(t) || t.closest(`${keepOpenOn}, ${LAYERS}`)) return
      outside.current?.()
      close.current()
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [keepOpenOn])
  const shown = peek ?? (target || null)
  const preview = useRef(onListPreview)
  preview.current = onListPreview
  useEffect(() => preview.current?.(shown), [shown])
  const list = live.find((c) => c.id === shown)
  const hue = list ? blockHue(listColor(live, list.id)) : undefined
  const listPath = list?.parent_id ? containerLabel(live, list.parent_id) : ''

  const submit = async (listId = target) => {
    if (!listMatches(live, '', []).length) {
      onNotice('Create a list in Folders first.')
      return
    }
    if (!listId) {
      // Typed text stays: the picker opens, and the list picked there creates the task.
      setAskList(true)
      setListOpen(true)
      return
    }
    const title = name.trim() || 'New task'
    const base = range ? { start_at: range.start, due_at: range.end } : undefined
    const taskId = uuidv7()
    onCreating?.(taskId)
    onClose()
    let item
    try {
      item = await actions.createTaskWith(listId, title, pending, base, true, taskId)
    } catch {
      onCreateFailed?.(taskId)
      onNotice('Could not create the task.')
      return
    }
    onCreated?.(item.id, item.container_id)
  }

  return (
    <>
      {!keepOpenOn && <div className="qc-scrim" onMouseDown={onClose} />}
      <form
        ref={form}
        className={`cm pop qc${phone ? ' qc-sheet' : ''}${hue ? ' has-list' : ''}`}
        style={
          {
            ...(phone ? {} : { left, top }),
            ...(hue ? { '--qc-hue': hue } : {}),
          } as CSSProperties
        }
        aria-label="New task"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {phone && (
          <div className="qc-grab" aria-hidden>
            <span className="ui-sheet-handle" />
          </div>
        )}
        <div className="qc-head">
          <SlashField
            autoFocus
            className="qc-title"
            placeholder="What are you doing?"
            aria-label="Task name"
            value={name}
            onValueChange={(v) => {
              setName(v)
              onNameChange?.(v)
            }}
            submitOnCtrlEnter
            slash={{
              ids: [
                ...(only ? [] : (['move'] as const)),
                'status',
                'due',
                'start',
                'today',
                'closed',
              ],
              dates: {
                start_at: pending.start_at ?? range?.start ?? null,
                due_at: pending.due_at ?? range?.end ?? null,
              },
              onApply: (a) => (a.kind === 'move' ? setTarget(a.containerId) : apply(a)),
            }}
          />
          <button type="button" className="qc-x" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <PendingChips pending={pending} onChange={setPending} />
        {range && (
          <div className="qc-when">
            <Clock size={16} aria-hidden />
            <span className="qc-day">{shortDay(range.start)}</span>
            <span className="qc-sub">
              {range.allDay ? 'All day' : fmtRange(range.start, range.end, h24)}
            </span>
            {!range.allDay && (
              <span className="qc-dur" aria-label="Length">
                {formatDuration(range.end - range.start)}
              </span>
            )}
          </div>
        )}
        <div className="qc-bottom">
          <div className="qc-pick">
            <button
              ref={listBtn}
              type="button"
              className={`qc-field qc-listbtn${list ? '' : ' empty'}`}
              aria-haspopup="listbox"
              aria-expanded={listOpen}
              onClick={() => setListOpen(!listOpen)}
            >
              <span
                className={`qc-dot${list ? '' : ' none'}`}
                style={list ? { background: hue } : undefined}
                aria-hidden
              />
              <span className="qc-list-name">{list ? list.name : 'Choose list'}</span>
              {listPath && <span className="qc-sub qc-path">{listPath}</span>}
              <ChevronDown size={14} className="qc-chev" aria-hidden />
            </button>
            {listOpen && (
              <ListPick
                label="Choose list"
                only={only}
                anchor={listBtn}
                placement="under"
                current={target || undefined}
                onHighlight={setPeek}
                onClose={() => {
                  // Escape or a press away: the previous list (or none) comes back.
                  setListOpen(false)
                  setPeek(null)
                  setAskList(false)
                }}
                onPick={(id) => {
                  setTarget(id)
                  setListOpen(false)
                  setPeek(null)
                  if (askList) {
                    setAskList(false)
                    void submit(id)
                    return
                  }
                  // the picker hands focus back to its trigger: the title is where typing goes on
                  requestAnimationFrame(() =>
                    form.current?.querySelector<HTMLElement>('.qc-title')?.focus(),
                  )
                }}
              />
            )}
          </div>
          <button
            type="submit"
            className="btn primary qc-create"
            title={withKeys('Create task', 'Ctrl+Enter')}
          >
            Create
          </button>
        </div>
      </form>
    </>
  )
}
