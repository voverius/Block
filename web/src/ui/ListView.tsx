import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { GripVertical } from 'lucide-react'
import { useContainers, useEntries, useNow, usePersisted, useStatusColors } from '../app'
import { store } from '../data/store'
import { formatDuration, formatMoney } from '../lib/format'
import { useSettings } from '../data/settings'
import { dateText, type DateFormat } from '../lib/settings'
import {
  dropDownSelection,
  emojiGlyph,
  encodeDropDown,
  labelOptions,
  ratingMax,
  toBool,
  toNumber,
} from '../lib/fields'
import { isComplete, kindOf } from '../lib/listFilter'
import {
  dropStatus,
  endPosition,
  inlineSubtaskBase,
  inlineSubtaskPosition,
  planDrop,
  zoneAt,
  type DropTarget,
  type Zone,
} from '../lib/listDnd'
import { toggleIn } from '../lib/persist'
import { isClosed, mapStatus, statusPillColor } from '../lib/status'
import { runningEntries } from '../lib/timer'
import { containerKind } from '../lib/tree'
import type { FieldDef, Item } from '../lib/types'
import { undoStack } from '../lib/undo'
import {
  moveColumn,
  placeColumn,
  setColumn,
  setFilters,
  setGrouping,
  setOptions,
  setShowClosed,
  setSorting,
} from '../lib/viewEdit'
import {
  breakdown,
  buildGroups,
  calcLabel,
  calculate,
  groupChoices,
  isCollapsed,
  isRolled,
  locationStatuses,
  sortChoices,
  statusNameOf,
  type Col,
  type Group,
  type RowNode,
} from '../lib/views'
import { useItemMenu } from './ItemMenu'
import { PendingChips, usePending } from './PendingChips'
import { SlashField, inSlash, type SlashConfig } from './SlashField'
import { ListPick, ParentPick } from './SlashPickers'
import { DatePicker } from './DatePicker'
import { DragGhost, usePointerDrag } from './pointerDrag'
import {
  Anchored,
  BulkBar,
  CellEditor,
  ColumnMenu,
  CustomizePopover,
  FilterBuilder,
  FilterChips,
  GroupByPopover,
  SortPopover,
  StatusMenu,
  TimePopover,
  type ViewOptions,
} from './ListControls'
import { useViewSettings } from './viewSettings'
import { makeActions } from '../data/actions'
import { Popover } from './Popover'
import type { ViewProps } from './LocationView'
import {
  Calendar,
  ArrowDown,
  ArrowUp,
  Caret,
  CircleCheck,
  Columns3,
  Ellipsis,
  Filter,
  ArrowUpDown,
  GitMerge,
  Layers,
  ListChecks,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  SquareCheck,
  StatusIcon,
  SubtaskIcon,
  X,
} from './icons'

/** The Name column takes the room the other columns leave, but never less than this. */
const NAME_MIN = 200
/** The Name width when the columns overflow anyway and the table scrolls. */
const NAME_ROOMY = 340

/** The width of `text` in the page font at `font` (weight and size), for fitting columns. */
let measure: CanvasRenderingContext2D | null = null
function textWidth(text: string, font: string): number {
  measure ??= document.createElement('canvas').getContext('2d')
  if (!measure) return text.length * 7.5
  measure.font = `${font} ${getComputedStyle(document.body).fontFamily}`
  return measure.measureText(text).width
}
const INDENT = 22
/** Left padding of a top-level row: the drag grip and the select box sit in this gutter. */
const BASE = 32

/** Columns whose values are numbers: right-aligned, like their footers. */
const isNumeric = (c: Col) =>
  c.kind === 'duration' ||
  c.kind === 'number' ||
  ['number', 'currency', 'formula'].includes(c.def?.type ?? '')

const currencyOf = (def: FieldDef | undefined) => {
  const t = (def?.config as { currency_type?: unknown } | null)?.currency_type
  return typeof t === 'string' ? t : 'EUR'
}

/** A number as a cell shows it: money without cents, other numbers with grouping. */
function formatNumber(n: number, def: FieldDef | undefined): string {
  if (def?.type === 'currency') return formatMoney(Math.round(n * 100), currencyOf(def))
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** A custom field value in a table cell, ClickUp style. */
function FieldCell({
  def,
  value,
  dateFormat,
}: {
  def: FieldDef
  value: unknown
  dateFormat: DateFormat
}) {
  if (value === null || value === undefined || value === '') return <span className="empty">–</span>
  switch (def.type) {
    case 'labels': {
      const sel = new Set(Array.isArray(value) ? value.map(String) : [])
      const opts = labelOptions(def).filter((o) => sel.has(o.id))
      return (
        <span className="cell-chips">
          {opts.map((o) => (
            <span
              key={o.id}
              className="chip label"
              style={o.color ? { background: o.color } : undefined}
            >
              {o.label}
            </span>
          ))}
        </span>
      )
    }
    case 'drop_down': {
      const o = dropDownSelection(def, value)
      return o ? (
        <span className="chip label wide" style={o.color ? { background: o.color } : undefined}>
          {o.name}
        </span>
      ) : (
        <span className="empty">–</span>
      )
    }
    case 'checkbox':
      return <input type="checkbox" checked={toBool(value)} readOnly aria-label={def.name} />
    case 'rating':
    case 'emoji': {
      const n = toNumber(value) ?? 0
      return (
        <span className="cell-rating">{emojiGlyph(def).repeat(Math.min(n, ratingMax(def)))}</span>
      )
    }
    case 'number':
    case 'currency':
    case 'formula': {
      const n = toNumber(value)
      return <span className="num">{n === null ? String(value) : formatNumber(n, def)}</span>
    }
    case 'date': {
      const n = toNumber(value)
      return <span>{n === null ? '–' : dateText(n, dateFormat)}</span>
    }
    default:
      return (
        <span className="cell-text">
          {typeof value === 'string' ? value : JSON.stringify(value)}
        </span>
      )
  }
}

const actions = makeActions(store)

type Over = { id: string; zone: Zone; group: string } | { group: string } | null

/** The pseudo group a task is added to when no group shows (an empty or filtered list). */
const ADD_KEY = '__add'

export function ListView({
  view,
  rows,
  byId,
  names,
  selected,
  listId,
  scope,
  statusRows,
  onOpen,
}: ViewProps) {
  const statusColors = useStatusColors()
  const cfg = useSettings()
  const entries = useEntries()
  const itemMenu = useItemMenu()
  const containers = useContainers()
  const id = view.id

  const running = runningEntries(entries)
  const now = useNow(1000, running.length > 0)
  const { raw, save, saved, effective, data, columns, chooser, fields } = useViewSettings(
    view,
    rows,
    entries,
    now,
    scope,
  )

  // Display state kept on this device: collapsed groups and expanded subtask trees.
  const [touched, setTouched] = usePersisted<Record<string, boolean>>(`block.vg.${id}`, {})
  const [expandAll, setExpandAll] = usePersisted(`block.ve.${id}`, view.showSubtasks !== 1)
  const [toggledTrees, setToggledTrees] = usePersisted<string[]>(`block.vt.${id}`, [])
  const [sortOpen, setSortOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [custOpen, setCustOpen] = useState(false)
  // The open column menu, portalled to the page so it floats above sticky cells and the timer.
  const [colMenu, setColMenu] = useState<{ field: string; rect: DOMRect } | null>(null)
  const menuClosed = useRef({ field: '', at: 0 })
  const [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [colsOpen, setColsOpen] = useState(false)
  const [colQuery, setColQuery] = useState('')
  const [adding, setAdding] = useState<string | null>(null)
  const [name, setName] = useState('')
  const { pending, apply, clear, set: setPending } = usePending()
  // Where a task added in a space or folder goes: the list picked last here, else the first one.
  const [addList, setAddList] = usePersisted<string | null>(`block.addlist.${selected}`, null)
  const [addListOpen, setAddListOpen] = useState(false)
  // The row that was tapped last: on phones only it shows its "..." button.
  const [active, setActive] = useState<string | null>(null)
  // Inline subtask entry under a parent; new subtasks go last, in the order typed.
  const [sub, setSub] = useState<{ parent: string; base: number; n: number } | null>(null)
  const [subName, setSubName] = useState('')
  // An open cell editor: status picker, date picker, field editor or time entry.
  const [edit, setEditState] = useState<{ id: string; field: string; rect: DOMRect } | null>(null)
  const editClosed = useRef({ key: '', at: 0 })
  // Selected rows for bulk actions, and the last one clicked for shift ranges.
  const [picked, setPicked] = useState<string[]>([])
  const lastPick = useRef<string | null>(null)
  const [over, setOverState] = useState<Over>(null)
  const overRef = useRef<Over>(null)
  const setOver = (o: Over) => {
    if (JSON.stringify(o) === JSON.stringify(overRef.current)) return
    overRef.current = o
    setOverState(o)
  }
  const rootRef = useRef<HTMLDivElement>(null)
  // The width the table has: when its columns cannot fit anyway, Name keeps a roomy width.
  const [room, setRoom] = useState(0)
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setRoom(el.clientWidth))
    ro.observe(el)
    setRoom(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const [reparent, setReparent] = useState<{ id: string; x: number; y: number } | null>(null)
  // A header being dragged to another place, and a column being resized (live width).
  const [colDrag, setColDrag] = useState<{ field: string; before: string | null } | null>(null)
  const [resize, setResize] = useState<{ field: string; width: number } | null>(null)
  useEffect(() => {
    if (!picked.length) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.pop, .cm')) setPicked([])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picked.length])

  const runningIds = new Set(running.map((e) => e.item_id))
  const showClosed = saved.filters.showClosed
  const separate = saved.showSubtasks === 3

  const filters = effective.filters.fields
  const activeFilters = filters.filter((f) => isComplete(f, kindOf(f.field, data))).length

  const groups = useMemo(
    () =>
      buildGroups(rows, {
        view: effective,
        data,
        statusRows,
        showClosed,
        search,
        filtersOn: true,
        now: Math.floor(now / 60_000) * 60_000,
        weekStart: cfg.weekStart,
      }),
    [rows, effective, data, statusRows, showClosed, search, now, cfg.weekStart],
  )

  const sortFields = sortChoices(chooser)
  const sortDir = (f: string) => effective.sorting.find((x) => x.field === f)?.dir ?? 0
  const sorted = effective.sorting.length > 0
  /** A header sort replaces the field's rule in place, or leads; 0 removes it. */
  const sortBy = (f: string, dir: number) => {
    const rest = effective.sorting.filter((x) => x.field !== f)
    const at = effective.sorting.findIndex((x) => x.field === f)
    const next = !dir
      ? rest
      : at < 0
        ? [{ field: f, dir }, ...rest]
        : effective.sorting.map((x) => (x.field === f ? { field: f, dir } : x))
    save(setSorting(raw, next))
  }
  const labelOf = (f: string) => sortFields.find((x) => x.field === f)?.label ?? f

  /** Colour and glyph of a ClickUp status name inside this location. */
  const statusInfo = (n: string | null, fallback: Item | null) => {
    const key = (n ?? '').trim().toLowerCase()
    const r = statusRows.find((x) => x.name.trim().toLowerCase() === key)
    const s = r ? mapStatus(r.name, r.type) : (fallback?.status ?? dropStatus(n ?? '', []).status)
    const color =
      r?.color ?? (fallback ? statusColors.colorOf(fallback) : statusColors.paletteOf(selected)[s])
    return { status: s, color: color || statusPillColor(s) }
  }
  const isClosedName = (n: string): boolean => isClosed(statusInfo(n, null).status)
  const nameOf = (i: Item) => statusNameOf(i, statusRows)

  const grouped = effective.grouping.field !== 'none'
  const byStatus = effective.grouping.field === 'status'
  const treeOpen = (i: string) => toggledTrees.includes(i) !== expandAll
  const toggleTree = (i: string) => setToggledTrees(toggleIn(toggledTrees, i))
  const openTree = (i: string) => {
    if (!treeOpen(i)) toggleTree(i)
  }
  const toggleGroup = (g: Group) => setTouched({ ...touched, [g.key]: !isCollapsed(g, touched) })
  const cols = columns.length + 2
  const groupOptions = groupChoices(chooser)
  const groupLabel =
    groupOptions.find((g) => g.field === effective.grouping.field)?.label ??
    effective.grouping.field.replace(/([A-Z])/g, ' $1')

  // The list new tasks go to: this list, or in a space or folder the one picked for adding.
  const scopeLists = useMemo(() => {
    const inScope = new Set(scope)
    const parents = new Set(containers.map((c) => c.parent_id))
    return containers.filter(
      (c) =>
        c.deleted_at === null &&
        !c.archived &&
        inScope.has(c.id) &&
        c.parent_id !== null &&
        containerKind(c, parents.has(c.id)) === 'list',
    )
  }, [containers, scope])
  const target =
    listId ??
    (addList && scopeLists.some((c) => c.id === addList) ? addList : (scopeLists[0]?.id ?? null))
  const startAdd = (g: Group | null) => {
    if (g) setTouched({ ...touched, [g.key]: false })
    setAdding(g?.key ?? ADD_KEY)
    setName('')
    clear()
  }
  const addable = (g: Group) => !byStatus || !g.statusName || !isClosedName(g.statusName)
  const firstAddable = groups.find(addable)

  const startSub = (parent: Item) => {
    setSub({ parent: parent.id, base: inlineSubtaskBase(rows, parent.id, store.now()), n: 0 })
    setSubName('')
    openTree(parent.id)
  }
  const submitSub = () => {
    const n = subName.trim()
    const parent = sub ? byId.get(sub.parent) : undefined
    if (!n || !sub || !parent) return
    const position = inlineSubtaskPosition(sub.base, sub.n)
    setSub({ ...sub, n: sub.n + 1 })
    setSubName('')
    void store
      .createItem({ container_id: parent.container_id, name: n, parent_item_id: parent.id })
      .then(async (it) => {
        if (position !== it.position) await store.update('items', it.id, { position })
        undoStack.push(`Created subtask “${it.name}”`, async () => {
          await store.remove('items', it.id)
        })
      })
  }

  /** A task dropped into another drop down group takes that option (Empty clears it). */
  const setGroupField = async (itemId: string, key: string) => {
    const f = effective.grouping.field
    const def = f.startsWith('cf:') ? data.defs.get(f.slice(3)) : undefined
    if (def?.type !== 'drop_down') return
    const now = dropDownSelection(def, data.values.get(`${itemId}|${def.id}`))?.id ?? ''
    if (now === key) return
    await actions.setField(itemId, def.id, key ? encodeDropDown(def, key) : null)
  }

  /** Applies a drop or a picked parent; one undo entry restores the task. */
  const move = async (itemId: string, target: DropTarget, groupStatus: string | null) => {
    const plan = planDrop(rows, itemId, target, {
      groupStatus: byStatus ? groupStatus : null,
      statusOf: nameOf,
    })
    if (!plan) return
    const to = plan.status ? dropStatus(plan.status, statusRows) : null
    await actions.dropTask(itemId, plan.patch, to)
    if (plan.patch.parent_item_id) openTree(plan.patch.parent_item_id)
  }
  // Pointer drag and drop: rows carry data-dnd-row, group rows data-dnd-group.
  const groupStatusOf = (key: string | undefined) =>
    groups.find((g) => g.key === key)?.statusName ?? null
  const { drag: dragging, source } = usePointerDrag({
    onMove: (_id, x, y) => {
      const el = document.elementFromPoint(x, y)
      if (!el || !rootRef.current?.contains(el)) return setOver(null)
      const tr = el.closest<HTMLElement>('[data-dnd-row]')
      if (tr) {
        const r = tr.getBoundingClientRect()
        const zone = zoneAt(y - r.top, r.height)
        return setOver({ id: tr.dataset.dndRow!, zone, group: tr.dataset.dndGroup! })
      }
      const g = el.closest<HTMLElement>('[data-dnd-group]')
      setOver(g ? { group: g.dataset.dndGroup! } : null)
    },
    onDrop: (id) => {
      const o = overRef.current
      setOver(null)
      if (!o) return
      const target: DropTarget =
        'id' in o
          ? { kind: 'row', id: o.id, zone: o.zone }
          : { kind: 'end', container: listId ?? byId.get(id)?.container_id ?? '' }
      void move(id, target, groupStatusOf(o.group))
      void setGroupField(id, o.group)
    },
    onCancel: () => setOver(null),
  })
  const drag = dragging?.id ?? null

  /** The location's statuses for the status picker, in sequence. */
  const statusChoices = locationStatuses(statusRows).map((r) => {
    const st = mapStatus(r.name, r.type)
    return {
      name: r.name,
      color: r.color ?? statusColors.paletteOf(selected)[st] ?? statusPillColor(st),
      status: st,
      closed: isClosed(st),
    }
  })
  const setStatusOf = (ids: string[], statusName: string) =>
    void actions.setNamedStatus(ids, dropStatus(statusName, statusRows))
  const editing = (i: Item, field: string) => edit?.id === i.id && edit.field === field
  /** Opens a cell editor at the pressed control; a press that just closed it stays closed. */
  const setEdit = (e: { currentTarget: Element }, id: string, field: string) => {
    const c = editClosed.current
    if (c.key === `${id}|${field}` && Date.now() - c.at < 400) return
    setEditState({ id, field, rect: e.currentTarget.getBoundingClientRect() })
  }
  const closeEdit = () => {
    if (edit) editClosed.current = { key: `${edit.id}|${edit.field}`, at: Date.now() }
    setEditState(null)
  }
  const anchor = (children: ReactNode, className?: string) =>
    edit && (
      <Anchored rect={edit.rect} className={className}>
        {children}
      </Anchored>
    )

  const dateCell = (c: Col, i: Item): ReactNode => {
    const ms =
      c.field === 'startDate'
        ? i.start_at
        : c.field === 'dueDate'
          ? i.due_at
          : c.field === 'dateCreated'
            ? i.created_at
            : c.field === 'dateUpdated'
              ? i.updated_at
              : c.field === 'dateClosed'
                ? i.closed_at
                : i.done_at
    const shown =
      ms === null ? <Calendar size={14} className="lv-ghost" /> : dateText(ms, cfg.dateFormat)
    if (c.field !== 'startDate' && c.field !== 'dueDate') return shown
    const which = c.field === 'startDate' ? 'start_at' : 'due_at'
    const overdue = which === 'due_at' && ms !== null && ms < now && !isClosed(i.status)
    return (
      <span className="lv-datecell">
        <button
          className={`lv-cellbtn${overdue ? ' overdue' : ''}`}
          aria-label={`${c.label} of ${i.name}`}
          onClick={(e) => setEdit(e, i.id, c.field)}
        >
          {shown}
        </button>
        {editing(i, c.field) &&
          anchor(
            <DatePicker
              value={{ start_at: i.start_at, due_at: i.due_at }}
              onChange={(patch) =>
                void actions.setDates(
                  i.id,
                  { start_at: i.start_at, due_at: i.due_at, ...patch },
                  'Changed dates',
                )
              }
              open
              onOpenChange={(o) => !o && closeEdit()}
              now={now}
              initial={which}
              closeOnPick
            />,
            'lv-datecell-pop',
          )}
      </span>
    )
  }

  const cell = (c: Col, i: Item): ReactNode => {
    switch (c.kind) {
      case 'date':
        return dateCell(c, i)
      case 'duration': {
        const on = runningIds.has(i.id)
        const { own, total: t } = breakdown(i, c.field, data)
        const split =
          t !== own ? `Own ${formatDuration(own)} · Subtasks ${formatDuration(t - own)}` : ''
        return (
          <span className={`lv-track${on ? ' on' : ''}`}>
            <button
              className="lv-play"
              aria-label={on ? 'Stop timer' : `Start timer on ${i.name}`}
              title={on ? 'Stop timer' : 'Start timer'}
              onClick={() => void (on ? store.stopTimer() : store.startTimer(i.id))}
            >
              {on ? <Square size={8} fill="currentColor" /> : <Play size={8} fill="currentColor" />}
            </button>
            <span className="lv-anchor">
              <button
                className={`lv-tracktext${t ? '' : ' lv-ghost-t'}`}
                aria-label={`Time tracked on ${i.name}`}
                title={split || undefined}
                onClick={(e) => setEdit(e, i.id, c.field)}
              >
                {t ? formatDuration(t) : 'Add time'}
              </button>
              {editing(i, c.field) &&
                anchor(
                  <TimePopover
                    total={formatDuration(t)}
                    split={split}
                    onAdd={(ms) => void actions.addTime(i.id, ms)}
                    onClose={closeEdit}
                  />,
                )}
            </span>
          </span>
        )
      }
      case 'status': {
        const n = nameOf(i)
        const info = statusInfo(n, i)
        return (
          <span className="lv-anchor">
            <button
              className="lv-badge lv-cellbtn"
              style={{ background: info.color }}
              aria-label={`Status of ${i.name}: ${n}`}
              onClick={(e) => setEdit(e, i.id, 'status')}
            >
              {n}
            </button>
            {editing(i, 'status') &&
              anchor(
                <StatusMenu
                  rows={statusChoices}
                  current={n}
                  onPick={(x) => setStatusOf([i.id], x)}
                  onClose={closeEdit}
                />,
              )}
          </span>
        )
      }
      default: {
        if (!c.def) return null
        const def = c.def
        if (isRolled(c.field, data)) {
          const { own, total: t } = breakdown(i, c.field, data)
          const f = (n: number) => formatNumber(n, def)
          return (
            <span
              className="num"
              title={
                t !== own ? `Own ${f(own)} · Subtasks ${f(t - own)} · Total ${f(t)}` : undefined
              }
            >
              {f(t)}
            </span>
          )
        }
        const value = data.values.get(`${i.id}|${def.id}`)
        if (def.type === 'checkbox') {
          return (
            <input
              type="checkbox"
              className="lv-cbox"
              checked={toBool(value)}
              aria-label={`${def.name} of ${i.name}`}
              onChange={(e) => void actions.setField(i.id, def.id, e.target.checked)}
            />
          )
        }
        const shown = <FieldCell def={def} value={value} dateFormat={cfg.dateFormat} />
        if (def.type === 'formula') return shown
        return (
          <span className="lv-anchor lv-fieldcell">
            <button
              className="lv-cellbtn"
              aria-label={`${def.name} of ${i.name}`}
              onClick={(e) => setEdit(e, i.id, c.field)}
            >
              {shown}
            </button>
            {editing(i, c.field) &&
              anchor(
                <CellEditor
                  def={def}
                  value={value}
                  onChange={(v) => void actions.setField(i.id, def.id, v)}
                  onClose={closeEdit}
                />,
              )}
          </span>
        )
      }
    }
  }

  const rowMenu = (i: Item, x: number, y: number) =>
    itemMenu.open(i, x, y, [
      {
        label: 'Add subtask',
        icon: <Plus size={14} />,
        onClick: () => startSub(i),
      },
      {
        label: 'Change parent…',
        icon: <GitMerge size={14} />,
        onClick: () => setReparent({ id: i.id, x, y }),
      },
      {
        label: picked.includes(i.id) ? 'Deselect' : 'Select',
        icon: <SquareCheck size={14} />,
        onClick: () => setPicked(toggleIn(picked, i.id)),
      },
    ])

  /** Rows in the order shown, for shift-click ranges. */
  const visibleIds = (): string[] => {
    const out: string[] = []
    const walk = (n: RowNode) => {
      out.push(n.item.id)
      if (treeOpen(n.item.id)) n.children.forEach(walk)
    }
    for (const g of groups) if (!isCollapsed(g, touched)) g.roots.forEach(walk)
    return out
  }
  const pick = (i: Item, shift: boolean) => {
    const from = lastPick.current
    lastPick.current = i.id
    if (shift && from && from !== i.id) {
      const ids = visibleIds()
      const a = ids.indexOf(from)
      const b = ids.indexOf(i.id)
      if (a >= 0 && b >= 0) {
        const range = ids.slice(Math.min(a, b), Math.max(a, b) + 1)
        return setPicked([...new Set([...picked, ...range])])
      }
    }
    setPicked(toggleIn(picked, i.id))
  }

  const subRow = (parent: Item, depth: number): ReactNode => (
    <tr className="lv-row lv-subadd" key={`sub-${parent.id}`}>
      <td className="lv-name" style={{ paddingLeft: BASE + depth * INDENT }}>
        <form
          className="lv-name-in"
          onSubmit={(e) => {
            e.preventDefault()
            submitSub()
          }}
        >
          <span className="lv-caret-pad" />
          <StatusIcon status="todo" size={14} />
          <input
            autoFocus
            aria-label={`Subtask name for ${parent.name}`}
            placeholder="Subtask name"
            value={subName}
            onChange={(e) => setSubName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setSub(null)
              }
            }}
            onBlur={() => {
              if (!subName.trim()) setSub(null)
            }}
          />
          <button className="btn save" type="submit" onMouseDown={(e) => e.preventDefault()}>
            Save
          </button>
        </form>
      </td>
      <td colSpan={columns.length + 1} />
    </tr>
  )

  const row = (n: RowNode, depth: number, g: Group): ReactNode[] => {
    const i = n.item
    const open = treeOpen(i.id)
    const status = nameOf(i)
    const info = statusInfo(status, i)
    const parent = i.parent_item_id ? byId.get(i.parent_item_id) : undefined
    const showParent = parent && depth === 0 && (separate || effective.showParentNames)
    const where = effective.showTaskLocations ? names.get(i.container_id) : null
    const mark = over && 'id' in over && over.id === i.id ? ` drop-${over.zone}` : ''
    const indent = BASE + depth * INDENT
    const isPicked = picked.includes(i.id)
    return [
      <tr
        key={i.id}
        className={
          `lv-row${active === i.id ? ' act' : ''}${drag === i.id ? ' dragging' : ''}${mark}` +
          `${isPicked ? ' picked' : ''}`
        }
        style={{ '--ind': `${indent}px`, '--depth': depth } as CSSProperties}
        data-dnd-row={i.id}
        data-dnd-group={g.key}
        {...source(i.id, i.name)}
        onClick={(e) => {
          setActive(i.id)
          // While rows are selected, a tap on the row (not on a control) toggles it.
          const t = e.target as HTMLElement
          if (picked.length && !t.closest('button, input, a, .pop')) pick(i, e.shiftKey)
        }}
        onContextMenu={(e) => {
          // Right click with a mouse; on touch screens a long press drags the row instead.
          e.preventDefault()
          setActive(i.id)
          rowMenu(i, e.clientX, e.clientY)
        }}
      >
        <td className="lv-name" style={{ paddingLeft: indent }}>
          <span
            className="lv-grip"
            role="button"
            aria-label={`Drag ${i.name}`}
            title={
              sorted
                ? 'Drag the row to another group or onto a task; clear the sort to reorder'
                : 'Drag the row to reorder; drop onto a task to make it a subtask'
            }
          >
            <GripVertical size={14} />
          </span>
          <input
            type="checkbox"
            className="lv-pick"
            aria-label={`Select ${i.name}`}
            checked={isPicked}
            onChange={() => undefined}
            onClick={(e) => {
              e.stopPropagation()
              pick(i, e.shiftKey)
            }}
          />
          <span className="lv-name-in">
            {n.children.length > 0 ? (
              <button
                className="lv-caret"
                aria-label={open ? 'Collapse subtasks' : 'Expand subtasks'}
                aria-expanded={open}
                onClick={() => toggleTree(i.id)}
              >
                <Caret open={open} size={9} />
              </button>
            ) : (
              <span className="lv-caret-pad" />
            )}
            <span className="lv-anchor">
              <button
                className="lv-status"
                title={status}
                aria-label={`Status of ${i.name}: ${status}`}
                aria-expanded={editing(i, 'status-icon')}
                onClick={(e) => setEdit(e, i.id, 'status-icon')}
              >
                <StatusIcon status={info.status} color={info.color} size={14} />
              </button>
              {editing(i, 'status-icon') &&
                anchor(
                  <StatusMenu
                    rows={statusChoices}
                    current={status}
                    onPick={(x) => setStatusOf([i.id], x)}
                    onClose={closeEdit}
                  />,
                )}
            </span>
            <button className={`lv-title${depth === 0 ? ' top' : ''}`} onClick={() => onOpen(i.id)}>
              {i.name}
            </button>
            {showParent && (
              <span className="lv-parent" title={`Subtask of ${parent.name}`}>
                <SubtaskIcon size={11} />
                {parent.name}
              </span>
            )}
            {where && <span className="lv-where">{where}</span>}
            {n.count > 0 && (
              <span className="lv-subcount" title={`${n.count} subtasks`}>
                <SubtaskIcon size={11} />
                {n.count}
              </span>
            )}
            <button
              className="lv-hov"
              aria-label={`Add subtask to ${i.name}`}
              title="Add subtask"
              onClick={() => startSub(i)}
            >
              <Plus size={14} />
            </button>
            <button
              className="lv-more"
              aria-label={`Actions for ${i.name}`}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                rowMenu(i, r.left, r.bottom)
              }}
            >
              <Ellipsis size={16} />
            </button>
          </span>
        </td>
        {columns.map((c) => (
          <td key={c.field} className={`lv-cell lv-${c.kind}${isNumeric(c) ? ' num' : ''}`}>
            {cell(c, i)}
          </td>
        ))}
        <td className="lv-fill" />
      </tr>,
      ...(open ? n.children.flatMap((c) => row(c, depth + 1, g)) : []),
      // The inline subtask row sits after the subtasks, where the new one will appear.
      ...(sub?.parent === i.id ? [subRow(i, depth + 1)] : []),
    ]
  }

  const calcText = (c: Col, v: number, op: string): string => {
    if (op.startsWith('count')) return v.toLocaleString('en-US')
    if (c.kind === 'duration') return formatDuration(v, true)
    if (c.kind === 'date' || c.def?.type === 'date') {
      return op === 'range' ? `${Math.round(v / 86_400_000)} days` : dateText(v, cfg.dateFormat)
    }
    return formatNumber(v, c.def)
  }

  const calcRow = (g: Group): ReactNode => (
    <tr className="lv-calcrow" key={`calc-${g.key}`} data-dnd-group={g.key}>
      <td className="lv-name" />
      {columns.map((c) => {
        const v = c.calc
          ? calculate(
              c.calc,
              c,
              g.roots.map((r) => r.item),
              data,
            )
          : null
        const label = c.calc ? calcLabel(c.calc, c.kind) : ''
        return (
          <td key={c.field} className={`lv-cell lv-calccell${isNumeric(c) ? ' num' : ''}`}>
            {c.calc && v !== null && (
              <span className="lv-calc" title={`${label} ${calcText(c, v, c.calc)}`}>
                <span className="lv-calc-l">{label}</span>
                <span className="lv-calc-v">{calcText(c, v, c.calc)}</span>
              </span>
            )}
          </td>
        )
      })}
      <td className="lv-fill" />
    </tr>
  )

  const submit = (g: Group | null) => {
    const n = name.trim()
    const where = pending.containerId ?? target
    if (!n || !where) return
    const into = byStatus && g?.statusName ? dropStatus(g.statusName, statusRows) : null
    const status = pending.status ?? into?.status
    const field = g && effective.grouping.field.startsWith('cf:') ? g.key : ''
    void actions
      .createTaskWith(where, n, { ...pending, status, containerId: where }, undefined, true)
      .then(async (it) => {
        if (into?.source_status && !pending.status) {
          await store.update('items', it.id, { source_status: into.source_status })
        }
        // ClickUp appends a new task at the bottom of its group.
        const end = endPosition(rows, where, it.position)
        if (end !== it.position) await store.update('items', it.id, { position: end })
        if (field) await setGroupField(it.id, field)
      })
    setName('')
    clear()
  }

  const hasPending = Object.values(pending).some((v) => v !== undefined)
  const addSlash: SlashConfig = {
    ids: ['move', 'status', 'due', 'start', 'today', 'closed'],
    dates: { start_at: pending.start_at ?? null, due_at: pending.due_at ?? null },
    onApply: apply,
  }
  const listName = (cid: string) => containers.find((c) => c.id === cid)?.name ?? ''

  const addRow = (g: Group | null): ReactNode => {
    const key = g?.key ?? ADD_KEY
    const info = statusInfo(g?.statusName ?? statusChoices[0]?.name ?? null, null)
    const into = pending.containerId ?? target
    return (
      <tr className="lv-addrow" key={`add-${key}`} data-dnd-group={g?.key}>
        <td className="lv-name" colSpan={adding === key ? cols : 1}>
          {adding === key ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                submit(g)
              }}
            >
              <StatusIcon status={info.status} color={info.color} size={14} />
              <SlashField
                autoFocus
                aria-label="Task name"
                placeholder="Task Name"
                value={name}
                onValueChange={setName}
                submitOnCtrlEnter
                slash={addSlash}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation()
                    setAdding(null)
                    clear()
                  }
                }}
                onBlur={(e) => {
                  const inside = (e.relatedTarget as Element | null)?.closest?.('.lv-addrow, .pop')
                  if (!name.trim() && !hasPending && !inSlash(e.relatedTarget) && !inside) {
                    setAdding(null)
                  }
                }}
              />
              <PendingChips pending={pending} onChange={setPending} skip="containerId" />
              {!listId && into && (
                <span className="lv-anchor">
                  <button
                    type="button"
                    className="lv-chip lv-inlist"
                    aria-label={`List: ${listName(into)}`}
                    title="Choose the list"
                    onClick={() => setAddListOpen(!addListOpen)}
                  >
                    <ListChecks size={12} /> {listName(into)}
                  </button>
                  {addListOpen && (
                    <ListPick
                      label="Add to list"
                      current={into}
                      onClose={() => setAddListOpen(false)}
                      onPick={(cid) => {
                        setAddListOpen(false)
                        setAddList(cid)
                        setPending({ ...pending, containerId: undefined })
                      }}
                    />
                  )}
                </span>
              )}
              <button className="btn save" type="submit">
                Save
              </button>
            </form>
          ) : (
            <button className="lv-add" onClick={() => startAdd(g)}>
              <Plus size={14} /> Add Task
            </button>
          )}
        </td>
        {adding !== key && <td colSpan={cols - 1} />}
      </tr>
    )
  }

  const renderHeader = (g: Group): ReactNode => {
    const folded = isCollapsed(g, touched)
    const info = byStatus ? statusInfo(g.statusName, null) : null
    const bg = info ? (info.status === 'todo' ? '#2e2e2e' : info.color) : (g.color ?? '#2e2e2e')
    const dropTarget = over && !('id' in over) && over.group === g.key
    const ids = g.roots.map((r) => r.item.id)
    const all = ids.length > 0 && ids.every((x) => picked.includes(x))
    return (
      <tr className={`lv-group${dropTarget ? ' drop' : ''}`} data-dnd-group={g.key}>
        <td colSpan={cols}>
          <span className="lv-group-in">
            <button
              className="lv-caret"
              aria-expanded={!folded}
              aria-label={folded ? `Expand ${g.label}` : `Collapse ${g.label}`}
              onClick={() => toggleGroup(g)}
            >
              <Caret open={!folded} size={9} />
            </button>
            <span className="lv-badge" style={{ background: bg }}>
              {info && <StatusIcon status={info.status} color={info.color} size={12} />}
              {g.label}
            </span>
            <span className="lv-gcount">{g.roots.length}</span>
            {ids.length > 0 && (
              <input
                type="checkbox"
                className="lv-gpick"
                aria-label={`Select all in ${g.label}`}
                checked={all}
                onChange={() =>
                  setPicked(
                    all
                      ? picked.filter((x) => !ids.includes(x))
                      : [...new Set([...picked, ...ids])],
                  )
                }
              />
            )}
            {target && addable(g) && (
              <button
                className="lv-gadd"
                aria-label={`Add task to ${g.label}`}
                onClick={() => startAdd(g)}
              >
                <Plus size={14} />
              </button>
            )}
          </span>
        </td>
      </tr>
    )
  }

  const width = (w: number): CSSProperties => ({ width: w })
  // A column is at least wide enough for its header and its footer calculations in full.
  const fit = (c: Col, compact = false): number => {
    if (resize?.field === c.field) return resize.width
    if (c.fixed) return c.width
    const floor = compact ? Math.min(c.width, 96) : c.width
    // Header: 10px padding each side, the label and room for the sort arrow.
    const head = 20 + textWidth(c.label, '500 12px') + 20
    if (!c.calc) return Math.ceil(Math.max(floor, head))
    const label = textWidth(calcLabel(c.calc, c.kind), '11px')
    const value = Math.max(
      0,
      ...groups.map((g) => {
        const v = calculate(
          c.calc!,
          c,
          g.roots.map((r) => r.item),
          data,
        )
        return v === null ? 0 : textWidth(calcText(c, v, c.calc!), '13px')
      }),
    )
    return Math.ceil(Math.max(floor, head, 20 + label + 4 + value + 4))
  }
  const sum = (m: Map<string, number>) => [...m.values()].reduce((a, w) => a + w, 0)
  const roomy = new Map(columns.map((c) => [c.field, fit(c)]))
  const tight = new Map(columns.map((c) => [c.field, fit(c, true)]))
  // Columns shrink toward their content before the table has to scroll.
  const widths =
    room >= 768 && sum(roomy) + NAME_MIN > room && sum(tight) + NAME_MIN <= room ? tight : roomy
  const others = sum(widths)
  // Phones size Name in CSS; elsewhere it fills the room, or stays roomy when the table scrolls.
  const total = (room < 768 || others + NAME_MIN <= room ? NAME_MIN : NAME_ROOMY) + others
  const narrowed = !!search || filters.length > 0
  const clearFilters = () => {
    setSearch('')
    setSearching(false)
    if (!filters.length) return
    const was = raw
    save(setFilters(raw, []))
    undoStack.push('Cleared filters', async () => save(was))
  }
  const menuCol = colMenu ? columns.find((c) => c.field === colMenu.field) : undefined
  const anyCalc = columns.some((c) => c.calc)

  /** Drags a column edge: the width follows the pointer and is saved on release. */
  const startResize = (e: PointerEvent, c: Col) => {
    e.preventDefault()
    e.stopPropagation()
    const x0 = e.clientX
    const w0 = widths.get(c.field) ?? c.width
    const head = Math.ceil(20 + textWidth(c.label, '500 12px') + 20)
    let w = w0
    const onMove = (ev: globalThis.PointerEvent) => {
      w = Math.max(Math.min(head, 60), Math.round(w0 + ev.clientX - x0))
      setResize({ field: c.field, width: w })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setResize(null)
      if (w !== w0) save(setColumn(raw, effective.columns, c.field, { width: w, fixed: true }))
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  /**
   * Drags a column header with the mouse: past a few pixels the column follows to the header
   * under the pointer and lands before it (after the last one at the right end).
   */
  const startColDrag = (e: PointerEvent, c: Col) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return
    const x0 = e.clientX
    let on = false
    let before: string | null | undefined
    const onMove = (ev: globalThis.PointerEvent) => {
      if (!on && Math.abs(ev.clientX - x0) < 6) return
      on = true
      const th = document
        .elementFromPoint(ev.clientX, ev.clientY)
        ?.closest<HTMLElement>('th[data-col]')
      if (!th) return
      const r = th.getBoundingClientRect()
      const cols = [...th.parentElement!.querySelectorAll<HTMLElement>('th[data-col]')]
      const next = cols[cols.indexOf(th) + 1]?.dataset.col
      const f = th.dataset.col ?? ''
      before = ev.clientX > r.left + r.width / 2 ? (next ?? null) || null : f || null
      setColDrag({ field: c.field, before })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setColDrag(null)
      if (!on || before === undefined || before === c.field) return
      // The click that ends the drag must not open the column menu.
      menuClosed.current = { field: c.field, at: Date.now() }
      save(placeColumn(raw, effective.columns, c.field, before))
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const header = (c: Col | null) => {
    const field = c?.field ?? 'name'
    const label = c?.label ?? 'Name'
    const d = sortDir(field)
    return (
      <span className="lv-anchor lv-th-in">
        <button
          className={`lv-th${d ? ' sorted' : ''}`}
          aria-label={`${label} column options`}
          aria-expanded={colMenu?.field === field}
          onPointerDown={(e) => c && startColDrag(e, c)}
          onClick={(e) => {
            // A click on the open column's header closes its menu (outside mousedown) only.
            const m = menuClosed.current
            if (m.field === field && Date.now() - m.at < 400) return
            setColMenu({ field, rect: e.currentTarget.getBoundingClientRect() })
          }}
        >
          <span className="lv-th-l">{label}</span>
          <span className={`lv-th-sort${d ? ' on' : ''}`} aria-hidden>
            {d === 1 ? (
              <ArrowUp size={12} />
            ) : d === -1 ? (
              <ArrowDown size={12} />
            ) : (
              <ArrowUpDown size={12} />
            )}
          </span>
        </button>
        {c && (
          <span
            className="lv-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize ${label}`}
            onPointerDown={(e) => startResize(e, c)}
          />
        )}
        {colMenu?.field === field &&
          createPortal(
            <span
              className="lv-pick-anchor"
              style={{
                left: colMenu.rect.left,
                top: colMenu.rect.top,
                width: colMenu.rect.width,
                height: colMenu.rect.height,
              }}
            >
              <ColumnMenu
                col={c && menuCol ? menuCol : null}
                label={label}
                sortDir={d}
                onSort={(dir) => sortBy(field, dir)}
                onCalc={(op) => save(setColumn(raw, effective.columns, field, { calc: op }))}
                onHide={() => save(setColumn(raw, effective.columns, field, { hidden: true }))}
                onMove={(to) => save(moveColumn(raw, effective.columns, field, to))}
                onRename={
                  field.startsWith('cf:') && data.defs.has(field.slice(3))
                    ? (name) => void actions.renameField(field.slice(3), name)
                    : undefined
                }
                onClose={() => {
                  menuClosed.current = { field, at: Date.now() }
                  setColMenu(null)
                }}
              />
            </span>,
            document.body,
          )}
      </span>
    )
  }

  const shownCols = chooser.filter(
    (c) => !colQuery.trim() || c.label.toLowerCase().includes(colQuery.trim().toLowerCase()),
  )
  const options: ViewOptions = {
    showSubtasks: saved.showSubtasks === 3 ? 3 : expandAll ? 2 : 1,
    showClosedSubtasks: effective.showClosedSubtasks,
    showEmptyStatuses: effective.showEmptyStatuses,
    showTaskLocations: effective.showTaskLocations,
    showParentNames: effective.showParentNames,
  }
  const customize = (patch: Record<string, unknown>) => {
    if (patch.show_subtasks === 1 || patch.show_subtasks === 2) {
      setExpandAll(patch.show_subtasks === 2)
      setToggledTrees([])
    }
    save(setOptions(raw, patch))
  }
  const pickedItems = picked.map((x) => byId.get(x)).filter((x): x is Item => !!x)
  const showAddFallback = !!target && (!groups.length || !firstAddable)

  return (
    <div
      className={`list-view${drag ? ' dragging' : ''}${picked.length ? ' picking' : ''}`}
      ref={rootRef}
    >
      <div className="lv-toolbar">
        <span className="lv-anchor">
          <button
            className={`lv-chip${grouped ? ' on' : ''}`}
            aria-expanded={groupOpen}
            title="Group by"
            onClick={() => setGroupOpen(!groupOpen)}
          >
            <Layers size={13} /> {grouped ? groupLabel : 'Group'}
            {grouped && (effective.grouping.dir === -1 ? <ArrowDown size={12} /> : null)}
          </button>
          {groupOpen && (
            <GroupByPopover
              field={effective.grouping.field}
              dir={effective.grouping.dir}
              options={groupOptions}
              onChange={(f, dir) => save(setGrouping(raw, f, dir))}
              onClose={() => setGroupOpen(false)}
            />
          )}
        </span>
        {!separate && (
          <button
            className={`lv-chip${expandAll ? ' on' : ''}`}
            aria-pressed={expandAll}
            onClick={() => customize({ show_subtasks: expandAll ? 1 : 2 })}
          >
            <SubtaskIcon size={13} /> {expandAll ? 'Expanded' : 'Collapsed'}
          </button>
        )}
        <span className="lv-anchor">
          <button
            className={`lv-chip${activeFilters ? ' on' : ''}`}
            aria-expanded={filterOpen}
            aria-label={activeFilters ? `Filters, ${activeFilters} active` : 'Filters'}
            onClick={() => setFilterOpen(!filterOpen)}
          >
            <Filter size={13} /> Filter
            {activeFilters > 0 && <span className="lv-count">{activeFilters}</span>}
          </button>
          {filterOpen && (
            <FilterBuilder
              filters={filters}
              fields={fields}
              statusRows={locationStatuses(statusRows)}
              onChange={(f) => save(setFilters(raw, f))}
              onClose={() => setFilterOpen(false)}
            />
          )}
        </span>
        <span className="lv-anchor">
          <button
            className={`lv-chip${sorted ? ' on' : ''}`}
            aria-expanded={sortOpen}
            aria-label="Sort"
            onClick={() => setSortOpen(!sortOpen)}
          >
            <ArrowUpDown size={13} />
            {sorted ? labelOf(effective.sorting[0]!.field) : 'Sort'}
            {sorted &&
              (effective.sorting[0]!.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
            {effective.sorting.length > 1 && (
              <span className="lv-count">{effective.sorting.length}</span>
            )}
          </button>
          {sortOpen && (
            <SortPopover
              sorting={effective.sorting}
              options={sortFields}
              onChange={(next) => save(setSorting(raw, next))}
              onClose={() => setSortOpen(false)}
            />
          )}
        </span>
        <span className="spacer" />
        {searching ? (
          <span className="lv-search">
            <Search size={14} />
            <input
              autoFocus
              aria-label="Search tasks"
              placeholder="Search tasks"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearch('')
                  setSearching(false)
                }
              }}
            />
            <button
              className="tbtn icon"
              aria-label="Clear search"
              onClick={() => {
                setSearch('')
                setSearching(false)
              }}
            >
              <X size={14} />
            </button>
          </span>
        ) : (
          <button
            className="tbtn icon"
            aria-label="Search tasks"
            title="Search tasks"
            onClick={() => setSearching(true)}
          >
            <Search size={16} />
          </button>
        )}
        <span className="lv-anchor">
          <button
            className={`tbtn icon${colsOpen ? ' on' : ''}`}
            aria-label="Columns"
            title="Columns"
            aria-expanded={colsOpen}
            onClick={() => setColsOpen(!colsOpen)}
          >
            <Columns3 size={16} />
          </button>
          {colsOpen && (
            <Popover
              label="Columns"
              className="lv-colpop"
              onClose={() => {
                setColsOpen(false)
                setColQuery('')
              }}
            >
              <div className="lv-pop-head">Fields</div>
              <input
                className="lv-fval lv-colq"
                aria-label="Search fields"
                placeholder="Search fields"
                value={colQuery}
                onChange={(e) => setColQuery(e.target.value)}
              />
              {shownCols.length === 0 && <p className="muted">No fields match.</p>}
              {shownCols.map((c) => {
                const on = columns.some((x) => x.field === c.field)
                return (
                  <label key={c.field} className="lv-colrow">
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        save(setColumn(raw, effective.columns, c.field, { hidden: on }))
                      }
                    />
                    {c.label}
                  </label>
                )
              })}
            </Popover>
          )}
        </span>
        <span className="lv-anchor">
          <button
            className={`tbtn icon${custOpen ? ' on' : ''}`}
            aria-label="Customize view"
            title="Customize view"
            aria-expanded={custOpen}
            onClick={() => setCustOpen(!custOpen)}
          >
            <SlidersHorizontal size={16} />
          </button>
          {custOpen && (
            <CustomizePopover
              options={options}
              onChange={customize}
              onClose={() => setCustOpen(false)}
            />
          )}
        </span>
        <button
          className={`tbtn icon${showClosed ? ' on' : ''}`}
          aria-pressed={showClosed}
          aria-label="Show closed tasks"
          title={showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
          onClick={() => save(setShowClosed(raw, !showClosed))}
        >
          <CircleCheck size={16} />
        </button>
        {target && (
          <button className="lv-newtask" onClick={() => startAdd(firstAddable ?? null)}>
            <Plus size={14} /> <span>Task</span>
          </button>
        )}
      </div>
      <FilterChips
        filters={filters}
        fields={fields}
        onRemove={(i) =>
          save(
            setFilters(
              raw,
              filters.filter((_, n) => n !== i),
            ),
          )
        }
        onOpen={() => setFilterOpen(true)}
      />
      <div className="lv-scroll" ref={scrollRef}>
        <table className="lv" style={{ minWidth: total }}>
          <colgroup>
            <col className="lv-col-name" />
            {columns.map((c) => (
              <col key={c.field} style={width(widths.get(c.field) ?? c.width)} />
            ))}
            <col className="lv-col-fill" />
          </colgroup>
          <thead>
            <tr>
              <th className="lv-name">{header(null)}</th>
              {columns.map((c) => (
                <th
                  key={c.field}
                  className={
                    `${isNumeric(c) ? 'num' : ''}` +
                    `${colDrag && colDrag.before === c.field ? ' col-drop' : ''}`
                  }
                  data-col={c.field}
                >
                  {header(c)}
                </th>
              ))}
              <th
                data-col=""
                className={colDrag && colDrag.before === null ? 'col-drop' : undefined}
              />
            </tr>
          </thead>
          {groups.map((g) => {
            const folded = isCollapsed(g, touched)
            return (
              <tbody key={g.key}>
                {grouped && renderHeader(g)}
                {!folded && g.roots.flatMap((n) => row(n, 0, g))}
                {!folded && anyCalc && calcRow(g)}
                {!folded && target && addable(g) && addRow(g)}
              </tbody>
            )
          })}
          {showAddFallback && adding === ADD_KEY && <tbody>{addRow(null)}</tbody>}
        </table>
        {!groups.length && adding !== ADD_KEY && (
          <div className="lv-empty">
            <CircleCheck size={28} />
            <p>
              {narrowed
                ? 'No tasks match these filters.'
                : target
                  ? 'No tasks yet.'
                  : 'No open tasks here.'}
            </p>
            {target && !narrowed && (
              <button className="btn primary" onClick={() => startAdd(null)}>
                <Plus size={14} /> Add Task
              </button>
            )}
            {narrowed && (
              <button className="btn" onClick={clearFilters}>
                Clear filters
              </button>
            )}
            {!showClosed && (
              <button className="btn" onClick={() => save(setShowClosed(raw, true))}>
                Show closed tasks
              </button>
            )}
          </div>
        )}
      </div>
      {pickedItems.length > 0 && (
        <BulkBar
          items={pickedItems}
          statuses={statusChoices}
          now={now}
          onStatus={(x) => setStatusOf(picked, x)}
          onMove={(cid) => void actions.bulk(picked, { kind: 'move', containerId: cid })}
          onDates={(patch) => void actions.bulk(picked, { kind: 'dates', patch })}
          onArchive={() => {
            void actions.bulk(picked, { kind: 'archive' })
            setPicked([])
          }}
          onDelete={() => {
            void actions.bulk(picked, { kind: 'delete' })
            setPicked([])
          }}
          onClear={() => setPicked([])}
        />
      )}
      {reparent && (
        <span className="lv-pick-anchor" style={{ left: reparent.x, top: reparent.y }}>
          <ParentPick
            itemId={reparent.id}
            onPick={(parentId) => {
              const target: DropTarget = parentId
                ? { kind: 'row', id: parentId, zone: 'inside' }
                : { kind: 'end', container: byId.get(reparent.id)?.container_id ?? '' }
              setReparent(null)
              void move(reparent.id, target, null)
            }}
            onClose={() => setReparent(null)}
          />
        </span>
      )}
      {itemMenu.node}
      <DragGhost drag={dragging} />
    </div>
  )
}
