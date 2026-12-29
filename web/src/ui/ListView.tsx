import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { GripVertical } from 'lucide-react'
import {
  useContainers,
  useEntries,
  useIsMobile,
  useNow,
  usePersisted,
  useStatusColors,
} from '../app'
import { store } from '../data/store'
import { formatDuration, formatMoney, formatTracked } from '../lib/format'
import { formulaFormat, numberPrecision, numberText } from '../lib/fields'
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
import { activeCount } from '../lib/listFilter'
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
import { pillColors } from './controls/contrast'
import { ColumnResizeHandle, Menu } from './controls'
import { PageHeader } from './PageHeader'
import { isPastDue } from '../lib/home'
import { isClosed, mapStatus, statusPillColor } from '../lib/status'
import { runningEntries } from '../lib/timer'
import { containerKind } from '../lib/tree'
import type { FieldDef, Item } from '../lib/types'
import { undoStack } from '../lib/undo'
import {
  moveColumn,
  orderColumns,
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
  calcUnit,
  calculate,
  groupChoices,
  headerSort,
  isCollapsed,
  isRolled,
  locationStatuses,
  NAME_MIN,
  NAME_NARROW,
  nameLimit,
  nameWidth,
  rowValue,
  savedNameWidth,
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
  calcItems,
  CellEditor,
  ColumnMenu,
  CustomizePopover,
  FieldsPanel,
  FilterBuilder,
  FilterChips,
  refOf,
  SortPanel,
  StatusMenu,
  TimePopover,
  type ViewOptions,
} from './ListControls'
import { FieldManager } from './FieldManager'
import { useViewSettings } from './viewSettings'
import { makeActions } from '../data/actions'
import type { ViewProps } from './LocationView'
import {
  ArrowDown,
  ArrowUp,
  Caret,
  ChevronDown,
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

/** How long a finger rests on a row before its actions open. */
const HOLD_MS = 450
/** Horizontal cell padding, 12px each side. */
const PAD = 24
/** The narrowest any column gets, before padding. */
const COL_FLOOR = 56

/** The width of `text` in the page font at `font` (weight and size), for fitting columns. */
let measure: CanvasRenderingContext2D | null = null
function textWidth(text: string, font: string): number {
  measure ??= document.createElement('canvas').getContext('2d')
  if (!measure) return text.length * 7.5
  measure.font = `${font} ${getComputedStyle(document.body).fontFamily}`
  return measure.measureText(text).width
}
const INDENT = 20
/** Left padding of a top-level row: the 32px drag grip and the select box sit in this gutter. */
const BASE = 52

/** Columns whose values are numbers: right-aligned, like their footers. */
const isNumeric = (c: Col) =>
  c.kind === 'duration' ||
  c.kind === 'number' ||
  ['number', 'currency', 'formula'].includes(c.def?.type ?? '')

/** Cell alignment (design-system 6): numbers right, pills, checkboxes and ratings centred. */
const alignOf = (c: Col): string =>
  isNumeric(c)
    ? ' num'
    : ['drop_down', 'labels', 'checkbox', 'rating', 'emoji'].includes(c.def?.type ?? '')
      ? ' mid'
      : ''

const currencyOf = (def: FieldDef | undefined) => {
  const t = (def?.config as { currency_type?: unknown } | null)?.currency_type
  return typeof t === 'string' ? t : 'EUR'
}

/**
 * A number as a cell shows it: money without cents, formulas in their format (Currency,
 * Duration in hours, Percent), other numbers with grouping.
 */
function formatNumber(n: number, def: FieldDef | undefined): string {
  if (def?.type === 'currency') return formatMoney(Math.round(n * 100), currencyOf(def))
  if (def?.type === 'formula') {
    const f = formulaFormat(def)
    if (f === 'currency') return formatMoney(Math.round(n * 100), currencyOf(def))
    if (f === 'duration') return formatDuration(n * 3_600_000, true)
    if (f === 'percent') return `${Math.round(n)}%`
  }
  return numberText(n, def)
}

/** The rounding a cell applies to a number, so footers add what the rows show. */
function roundingOf(c: Col): ((n: number) => number) | undefined {
  const def = c.def
  if (!def || c.kind !== 'field') return undefined
  const money =
    def.type === 'currency' || (def.type === 'formula' && formulaFormat(def) === 'currency')
  if (money || (def.type === 'formula' && formulaFormat(def) === 'percent')) return Math.round
  const p = numberPrecision(def)
  if (def.type === 'number' && p !== null) return (n: number) => Math.round(n * 10 ** p) / 10 ** p
  if (def.type === 'number' || def.type === 'formula') {
    return formulaFormat(def) === 'duration' && def.type === 'formula'
      ? undefined
      : (n: number) => Math.round(n * 100) / 100
  }
  return undefined
}

/** A dropdown or label option as a pill: centred, the column wide, text at 4.5:1. */
function OptionPill({ name, color }: { name: string; color: string | null | undefined }) {
  const c = pillColors(color ?? '#3a3a3a')
  return (
    <span className="lv-pill" style={{ background: c.fill, color: c.text }} title={name}>
      {name}
    </span>
  )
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
  if (value === null || value === undefined || value === '')
    return <span className="lv-none">–</span>
  switch (def.type) {
    case 'labels': {
      const sel = new Set(Array.isArray(value) ? value.map(String) : [])
      const opts = labelOptions(def).filter((o) => sel.has(o.id))
      if (!opts.length) return <span className="lv-none">–</span>
      return (
        <span className="lv-pills">
          {opts.map((o) => (
            <OptionPill key={o.id} name={o.label} color={o.color} />
          ))}
        </span>
      )
    }
    case 'drop_down': {
      const o = dropDownSelection(def, value)
      return o ? <OptionPill name={o.name} color={o.color} /> : <span className="lv-none">–</span>
    }
    case 'checkbox':
      return <input type="checkbox" checked={toBool(value)} readOnly aria-label={def.name} />
    case 'rating':
    case 'emoji': {
      const n = toNumber(value) ?? 0
      if (n <= 0) return <span className="lv-none">–</span>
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
      return n === null ? (
        <span className="lv-none">–</span>
      ) : (
        <span>{dateText(n, dateFormat)}</span>
      )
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
  onAddView,
  onMaterialize,
}: ViewProps) {
  const phone = useIsMobile()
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
    onMaterialize,
  )

  // Display state kept on this device: collapsed groups and expanded subtask trees.
  const [touched, setTouched] = usePersisted<Record<string, boolean>>(`block.vg.${id}`, {})
  const [expandAll, setExpandAll] = usePersisted(`block.ve.${id}`, view.showSubtasks !== 1)
  const [toggledTrees, setToggledTrees] = usePersisted<string[]>(`block.vt.${id}`, [])
  const [sortOpen, setSortOpen] = useState(false)
  const [groupOpen, setGroupOpen] = useState(false)
  const [filterOpen, setFilterOpen] = useState(false)
  const [custOpen, setCustOpen] = useState(false)
  const [managing, setManaging] = useState(false)
  const groupRef = useRef<HTMLButtonElement>(null)
  const filterRef = useRef<HTMLButtonElement>(null)
  const sortRef = useRef<HTMLButtonElement>(null)
  const fieldsRef = useRef<HTMLButtonElement>(null)
  const custRef = useRef<HTMLButtonElement>(null)
  // The open column menu and the footer cell whose Calculate menu is open.
  const [colMenu, setColMenu] = useState<{ field: string; el: HTMLElement } | null>(null)
  const [calcMenu, setCalcMenu] = useState<{ field: string; el: HTMLElement } | null>(null)
  const [search, setSearch] = useState('')
  const [searching, setSearching] = useState(false)
  const [colsOpen, setColsOpen] = useState(false)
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
  const [resize, setResize] = useState<{ field: string; width: number } | null>(null)
  // A touch hold in progress (the row shows pressed) and when the last one opened the menu.
  const [pressing, setPressing] = useState<string | null>(null)
  const hold = useRef<{ x: number; y: number; timer: number } | null>(null)
  const heldAt = useRef(0)
  const endHold = () => {
    if (hold.current) clearTimeout(hold.current.timer)
    hold.current = null
    setPressing(null)
  }
  useEffect(
    () => () => {
      if (hold.current) clearTimeout(hold.current.timer)
    },
    [],
  )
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
  const activeFilters = activeCount(filters, data)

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
  /** The header arrow marks the primary rule only. */
  const primaryDir = (f: string) =>
    effective.sorting[0]?.field === f ? effective.sorting[0].dir : 0
  const sorted = effective.sorting.length > 0
  const ariaSort = (f: string) =>
    primaryDir(f) === 1 ? 'ascending' : primaryDir(f) === -1 ? 'descending' : undefined
  /** A header sort replaces the rules with that one rule (screens §4); 0 clears the sort. */
  const sortBy = (f: string, dir: number) => save(setSorting(raw, dir ? [{ field: f, dir }] : []))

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
  const cols = columns.length + 1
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
    const shown = ms === null ? <span className="lv-none">–</span> : dateText(ms, cfg.dateFormat)
    if (c.field !== 'startDate' && c.field !== 'dueDate') return shown
    const which = c.field === 'startDate' ? 'start_at' : 'due_at'
    const overdue = which === 'due_at' && isPastDue({ due_at: ms, status: i.status }, now)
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
              {on ? (
                <Square size={12} fill="currentColor" />
              ) : (
                <Play size={12} fill="currentColor" />
              )}
            </button>
            <span className="lv-anchor">
              <button
                className={`lv-tracktext${t ? '' : ' lv-none'}`}
                aria-label={`Time tracked on ${i.name}: ${t ? formatTracked(t) : 'none'}`}
                title={split || undefined}
                onClick={(e) => setEdit(e, i.id, c.field)}
              >
                {t ? formatTracked(t) : '–'}
              </button>
              {editing(i, c.field) &&
                anchor(
                  <TimePopover
                    total={formatTracked(t)}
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
              style={{
                background: pillColors(info.color).fill,
                color: pillColors(info.color).text,
              }}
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
          // A parent's value is the formula on all its time, which can differ from adding
          // its subtasks' own rounded values; the tooltip says so.
          const ms = data.treeTracked?.get(i.id) ?? 0
          const kids = (data.kids?.get(i.id)?.length ?? 0) > 0
          return (
            <span
              className="num"
              title={
                kids
                  ? `Own ${f(own)} · Subtasks ${f(t - own)} · Total ${f(t)}. ` +
                    `Worked out on all ${formatDuration(ms)} tracked, so it can differ ` +
                    `from adding the subtask rows.`
                  : undefined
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

  /** The row before and after a task among its shown siblings (same group and parent). */
  const neighbours = (id: string): { prev?: Item; next?: Item } => {
    const find = (nodes: RowNode[]): { prev?: Item; next?: Item } | null => {
      const at = nodes.findIndex((n) => n.item.id === id)
      if (at >= 0) return { prev: nodes[at - 1]?.item, next: nodes[at + 1]?.item }
      for (const n of nodes) {
        const r = find(n.children)
        if (r) return r
      }
      return null
    }
    for (const g of groups) {
      const r = find(g.roots)
      if (r) return r
    }
    return {}
  }
  const rowMenu = (i: Item, x: number, y: number) => {
    const { prev, next } = sorted ? {} : neighbours(i.id)
    const on = runningIds.has(i.id)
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
        label: on ? 'Stop timer' : 'Start timer',
        icon: on ? <Square size={14} /> : <Play size={14} />,
        onClick: () => void (on ? store.stopTimer() : store.startTimer(i.id)),
      },
      // Manual order only: with a sort the rows follow it.
      ...(prev
        ? [
            {
              label: 'Move up',
              icon: <ArrowUp size={14} />,
              onClick: () => void move(i.id, { kind: 'row', id: prev.id, zone: 'before' }, null),
            },
          ]
        : []),
      ...(next
        ? [
            {
              label: 'Move down',
              icon: <ArrowDown size={14} />,
              onClick: () => void move(i.id, { kind: 'row', id: next.id, zone: 'after' }, null),
            },
          ]
        : []),
      {
        label: picked.includes(i.id) ? 'Deselect' : 'Select',
        icon: <SquareCheck size={14} />,
        onClick: () => setPicked(toggleIn(picked, i.id)),
      },
    ])
  }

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
      <td colSpan={columns.length} />
    </tr>
  )

  const row = (n: RowNode, depth: number, g: Group): ReactNode[] => {
    const i = n.item
    const open = treeOpen(i.id)
    const status = nameOf(i)
    const info = statusInfo(status, i)
    const parent = i.parent_item_id ? byId.get(i.parent_item_id) : undefined
    // A parent of the same name (a series) adds nothing, so its hint is left out.
    const showParent =
      parent &&
      depth === 0 &&
      (separate || effective.showParentNames) &&
      parent.name.trim().toLowerCase() !== i.name.trim().toLowerCase()
    const where = effective.showTaskLocations ? names.get(i.container_id) : null
    const mark = over && 'id' in over && over.id === i.id ? ` drop-${over.zone}` : ''
    const indent = BASE + depth * INDENT
    const isPicked = picked.includes(i.id)
    return [
      <tr
        key={i.id}
        className={
          `lv-row${active === i.id ? ' act' : ''}${drag === i.id ? ' dragging' : ''}${mark}` +
          `${isPicked ? ' picked' : ''}${pressing === i.id ? ' pressing' : ''}`
        }
        style={{ '--ind': `${indent}px`, '--depth': depth } as CSSProperties}
        data-dnd-row={i.id}
        data-dnd-group={g.key}
        {...pressSource(i)}
        onClickCapture={(e) => {
          // The release that ends a long press is not a tap on the row or its name.
          if (Date.now() - heldAt.current < 1000) {
            e.preventDefault()
            e.stopPropagation()
          }
        }}
        onClick={(e) => {
          setActive(i.id)
          // While rows are selected, a tap on the row (not on a control) toggles it.
          const t = e.target as HTMLElement
          if (picked.length && !t.closest('button, input, a, .pop')) pick(i, e.shiftKey)
        }}
        onContextMenu={(e) => {
          // Right click with a mouse; a touch hold opens the same menu through pressSource.
          e.preventDefault()
          if (Date.now() - heldAt.current < 1500) return
          setActive(i.id)
          rowMenu(i, e.clientX, e.clientY)
        }}
      >
        <td className="lv-name" style={{ paddingLeft: indent }}>
          {!sorted && (
            <span
              className="lv-grip"
              role="button"
              aria-label={`Drag ${i.name}`}
              title="Drag to reorder; drop onto a task to make it a subtask"
            >
              <GripVertical size={18} />
            </span>
          )}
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
                title={open ? 'Collapse subtasks' : 'Expand subtasks'}
                aria-expanded={open}
                onClick={() => toggleTree(i.id)}
              >
                <Caret open={open} size={9} />
                {/* Phones show the child count on the toggle itself. */}
                <span className="lv-caret-n">{n.count}</span>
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
              <span className="lv-title-text">{i.name}</span>
            </button>
            {showParent && (
              <span className="lv-parent" title={`Subtask of ${parent.name}`}>
                <SubtaskIcon size={11} /> {parent.name}
              </span>
            )}
            {where && <span className="lv-where">{where}</span>}
            {n.count > 0 && (
              <span className="lv-subcount" title={`${n.count} subtask${n.count === 1 ? '' : 's'}`}>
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
              title={`Actions for ${i.name}`}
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
          <td key={c.field} className={`lv-cell lv-${c.kind}${alignOf(c)}`}>
            {cell(c, i)}
          </td>
        ))}
      </tr>,
      ...(open ? n.children.flatMap((c) => row(c, depth + 1, g)) : []),
      // The inline subtask row sits after the subtasks, where the new one will appear.
      ...(sub?.parent === i.id ? [subRow(i, depth + 1)] : []),
    ]
  }

  const calcText = (c: Col, v: number, op: string): string => {
    const unit = calcUnit(op)
    if (unit === 'percent') return `${Math.round(v)}%`
    if (unit === 'count') return v.toLocaleString('en-US')
    if (c.kind === 'duration') return formatDuration(v, true)
    if (c.kind === 'date' || c.def?.type === 'date') {
      return op === 'range' ? `${Math.round(v / 86_400_000)} days` : dateText(v, cfg.dateFormat)
    }
    return formatNumber(v, c.def)
  }

  /** The footer text of a column in a group: label and value, or null without one. */
  const footOf = (c: Col, g: Group): { label: string; value: string } | null => {
    if (!c.calc) return null
    const v = calculate(
      c.calc,
      c,
      g.roots.map((r) => r.item),
      data,
      roundingOf(c),
    )
    return v === null ? null : { label: calcLabel(c.calc, c.kind), value: calcText(c, v, c.calc) }
  }

  // One footer per group: Add Task in the Name cell and the calculations in their columns. With
  // neither, the row stays blank until the group is hovered.
  const footRow = (g: Group): ReactNode => {
    const feet = columns.map((c) => footOf(c, g))
    const totals = feet.some(Boolean)
    const add = !!target && addable(g) && adding !== g.key
    if (!columns.length && !add) return null
    return (
      <tr
        className={`lv-foot${totals ? ' totals' : add ? '' : ' bare'}`}
        key={`foot-${g.key}`}
        data-dnd-group={g.key}
      >
        <td className="lv-name">
          <span className="lv-foot-in">
            {add && (
              <button className="lv-add" aria-label="Add Task" onClick={() => startAdd(g)}>
                <Plus size={14} />
                <span>
                  Add<span className="lv-add-word"> Task</span>
                </span>
              </button>
            )}
            {totals && <span className="lv-total">Total</span>}
          </span>
        </td>
        {columns.map((c, n) => {
          const foot = feet[n]
          return (
            <td key={c.field} className={`lv-cell lv-calccell${alignOf(c)}`}>
              {foot ? (
                <button
                  className="lv-calc"
                  title={`${foot.label} ${foot.value}`}
                  aria-label={`${c.label}: ${foot.label} ${foot.value}. Change calculation`}
                  onClick={(e) => setCalcMenu({ field: c.field, el: e.currentTarget })}
                >
                  {/* "Total" already names a sum; anything else says what it is. */}
                  {c.calc !== 'sum' && <span className="lv-calc-k">{foot.label}</span>}
                  <span className="lv-calc-v">{foot.value}</span>
                </button>
              ) : (
                !c.calc && (
                  <button
                    className="lv-calc-add"
                    aria-label={`Calculate ${c.label}`}
                    onClick={(e) => setCalcMenu({ field: c.field, el: e.currentTarget })}
                  >
                    Calculate <ChevronDown size={12} />
                  </button>
                )
              )}
            </td>
          )
        })}
      </tr>
    )
  }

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

  // The entry form is its own row, above the footer, where the task will land.
  const addForm = (g: Group | null): ReactNode => {
    const key = g?.key ?? ADD_KEY
    const info = statusInfo(g?.statusName ?? statusChoices[0]?.name ?? null, null)
    const into = pending.containerId ?? target
    return (
      <tr className="lv-addrow" key={`add-${key}`} data-dnd-group={g?.key}>
        <td className="lv-name" colSpan={cols}>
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
        </td>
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
              title={folded ? `Expand ${g.label}` : `Collapse ${g.label}`}
              onClick={() => toggleGroup(g)}
            >
              <Caret open={!folded} size={9} />
            </button>
            <span
              className="lv-badge"
              style={{ background: pillColors(bg).fill, color: pillColors(bg).text }}
            >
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
                title={`Add task to ${g.label}`}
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

  /** Text a body cell shows when it never truncates (dates, numbers, durations, money). */
  const cellText = (c: Col, i: Item): string | null => {
    if (c.kind === 'date') {
      const ms = rowValue(i, c.field, data)
      return typeof ms === 'number' ? dateText(ms, cfg.dateFormat) : null
    }
    if (c.kind === 'duration') {
      const t = breakdown(i, c.field, data).total
      return t ? formatTracked(t) : null
    }
    if (!isNumeric(c) && c.def?.type !== 'date') return null
    const v = rowValue(i, c.field, data)
    if (typeof v !== 'number') return null
    return c.def?.type === 'date' ? dateText(v, cfg.dateFormat) : formatNumber(v, c.def)
  }
  /**
   * Widths per column (design-system 7): `min`, the narrowest it may get (header, widest
   * untruncated value, footer label's first letter and value); `base`, which shows footer labels
   * in full and is the least a column opens with; `fit`, the double-click auto-fit, which also
   * fits pills and text.
   */
  const sizes = useMemo(() => {
    const out = new Map<string, { min: number; base: number; fit: number }>()
    const all: Item[] = []
    const walk = (n: RowNode) => {
      all.push(n.item)
      n.children.forEach(walk)
    }
    groups.forEach((g) => g.roots.forEach(walk))
    // Text sizes from the tokens: phones use larger body and secondary text.
    const root = getComputedStyle(document.documentElement)
    const fb = root.getPropertyValue('--fs-body').trim() || '13px'
    const f2 = root.getPropertyValue('--fs-secondary').trim() || '12px'
    // Canvas widths can trail the rendered text by a pixel; keep a little room.
    const tw = (t: string, font: string) => textWidth(t, font) + 2
    for (const c of columns) {
      // Header: the label, the 12px sort arrow with its 4px gap and, with a mouse, the menu
      // chevron beside them (on both sides' worth of room when the label is centred).
      const chevron = phone ? 0 : alignOf(c) === ' mid' ? 30 : 16
      let min = Math.max(COL_FLOOR, tw(c.label, `500 ${f2}`) + 16 + chevron)
      let extra = 0
      for (const i of all) {
        const t = cellText(c, i)
        // A duration cell also holds its 16px play button and gap.
        if (t) min = Math.max(min, tw(t, `500 ${fb}`) + (c.kind === 'duration' ? 20 : 0))
        const def = c.def
        if (!def || c.kind !== 'field' || t) continue
        const raw = data.values.get(`${i.id}|${def.id}`)
        if (def.type === 'drop_down') {
          const o = dropDownSelection(def, raw)
          // A pill: its 4px inner padding each side, in a cell padded 8px instead of 12px.
          if (o) extra = Math.max(extra, tw(o.name, `500 ${f2}`) + 8 - 8)
        } else if (def.type === 'labels') {
          const sel = new Set(Array.isArray(raw) ? raw.map(String) : [])
          const opts = labelOptions(def).filter((o) => sel.has(o.id))
          const w = opts.reduce((a, o) => a + tw(o.label, `500 ${f2}`) + 8 + 4, -4 - 8)
          extra = Math.max(extra, w)
        } else if (typeof raw === 'string') extra = Math.max(extra, tw(raw, fb))
      }
      let base = min
      for (const g of groups) {
        const f = footOf(c, g)
        if (!f) continue
        const value = tw(f.value, `700 ${fb}`)
        const sum = c.calc === 'sum'
        min = Math.max(min, value + (sum ? 0 : tw(`${f.label[0]}…`, f2) + 6))
        base = Math.max(base, value + (sum ? 0 : tw(f.label, f2) + 6))
      }
      base = Math.max(base, min)
      out.set(c.field, {
        min: Math.ceil(min + PAD),
        base: Math.ceil(base + PAD),
        fit: Math.ceil(Math.max(base, extra) + PAD),
      })
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, columns, data, cfg.dateFormat, phone])
  const minOf = (c: Col) => sizes.get(c.field)?.min ?? COL_FLOOR + PAD
  const fitOf = (c: Col) => sizes.get(c.field)?.fit ?? minOf(c)
  const widthOf = (c: Col) =>
    resize?.field === c.field
      ? resize.width
      : Math.max(c.fixed ? minOf(c) : (sizes.get(c.field)?.base ?? minOf(c)), c.width)
  const others = columns.reduce((a, c) => a + widthOf(c), 0)
  const nameOwn = resize?.field === 'name' ? resize.width : savedNameWidth(effective.columns)
  const nameW = nameWidth({ room, others, viewport: window.innerWidth, own: nameOwn })
  /** Double click on the Name edge: the longest task shown, with its hints and row buttons. */
  const fitName = (): number => {
    let fit = NAME_MIN
    rootRef.current?.querySelectorAll<HTMLElement>('.lv-row .lv-name-in').forEach((box) => {
      const parts = [...box.children] as HTMLElement[]
      const td = getComputedStyle(box.parentElement!)
      let need = parseFloat(td.paddingLeft) + parseFloat(td.paddingRight)
      need += (parseFloat(getComputedStyle(box).columnGap) || 0) * (parts.length - 1)
      for (const el of parts) {
        // Hints stop at their CSS maximum; a squeezed title still tells its full width.
        const max = parseFloat(getComputedStyle(el).maxWidth) || Infinity
        need += Math.min(Math.max(el.scrollWidth, el.offsetWidth), max)
      }
      fit = Math.max(fit, Math.ceil(need) + 2)
    })
    return Math.min(fit, nameLimit(room))
  }
  const total = nameW + others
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
  const calcCol = calcMenu ? columns.find((c) => c.field === calcMenu.field) : undefined
  const setCalc = (field: string, op: string | null) =>
    save(setColumn(raw, effective.columns, field, { calc: op }))
  const [tableH, setTableH] = useState(0)

  const resizeTo = (field: string, width: number) => {
    if (!resize) setTableH(scrollRef.current?.querySelector('table')?.offsetHeight ?? 0)
    setResize({ field, width })
  }
  const saveWidth = (field: string, width: number) =>
    save(setColumn(raw, effective.columns, field, { width, fixed: true }))

  const header = (c: Col | null) => {
    const field = c?.field ?? 'name'
    const label = c?.label ?? 'Name'
    const d = primaryDir(field)
    const atRest = c ? widthOf(c) : nameW
    return (
      <>
        <button
          className={`lv-th${d ? ' sorted' : ''}`}
          aria-label={`Sort by ${label}`}
          onClick={() => {
            setColMenu(null)
            save(setSorting(raw, headerSort(effective.sorting, field)))
          }}
        >
          <span className="lv-th-l">{label}</span>
          {d !== 0 && (
            <span className="lv-th-sort on" aria-hidden>
              {d === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
            </span>
          )}
        </button>
        <button
          className="lv-th-menu"
          aria-label={`${label} column options`}
          aria-haspopup="menu"
          aria-expanded={colMenu?.field === field}
          onClick={(e) =>
            // The menu leaves presses on its anchor alone, so the chevron closes it itself.
            setColMenu(colMenu?.field === field ? null : { field, el: e.currentTarget })
          }
        >
          <ChevronDown size={12} />
        </button>
        {(c || room >= NAME_NARROW) && (
          <ColumnResizeHandle
            label={`Resize ${label}`}
            width={atRest}
            min={c ? minOf(c) : NAME_MIN}
            max={c ? 800 : nameLimit(room)}
            lineHeight={tableH}
            onResize={(w) => resizeTo(field, w)}
            onCommit={(w) => {
              setResize(null)
              saveWidth(field, w)
            }}
            onAutoFit={() => saveWidth(field, c ? fitOf(c) : fitName())}
          />
        )}
      </>
    )
  }
  /**
   * A finger held still for HOLD_MS opens a menu; moving first (a scroll) cancels. `key` marks
   * what shows pressed meanwhile.
   */
  const touchHold = (key: string, open: (x: number, y: number, el: HTMLElement) => void) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.pointerType === 'mouse') return
      if ((e.target as Element).closest('input, textarea, [contenteditable="true"]')) return
      endHold()
      const { clientX: x, clientY: y, currentTarget: el } = e
      setPressing(key)
      hold.current = {
        x,
        y,
        timer: window.setTimeout(() => {
          hold.current = null
          setPressing(null)
          heldAt.current = Date.now()
          navigator.vibrate?.(10)
          // The finger lifts over the new sheet: the click of that release must reach nothing
          // (not what was held, not a menu entry under the finger), however long the hold.
          const stop = (ev: Event) => {
            ev.preventDefault()
            ev.stopPropagation()
          }
          const lifted = () => {
            heldAt.current = Date.now()
            window.removeEventListener('pointerup', lifted, true)
            window.removeEventListener('pointercancel', lifted, true)
            setTimeout(() => window.removeEventListener('click', stop, true), 400)
          }
          window.addEventListener('click', stop, true)
          window.addEventListener('pointerup', lifted, true)
          window.addEventListener('pointercancel', lifted, true)
          open(x, y, el)
        }, HOLD_MS),
      }
    },
    onPointerMove: (e: PointerEvent) => {
      const h = hold.current
      if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) endHold()
    },
    onPointerUp: () => endHold(),
    onPointerCancel: () => endHold(),
  })
  /** Right click or long press on a header: the column menu; a plain tap or click sorts. */
  const headerMenu = (field: string) => ({
    ...touchHold(`th:${field}`, (_x, _y, el) => setColMenu({ field, el })),
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault()
      setColMenu({ field, el: e.currentTarget })
    },
  })

  /**
   * Touch: holding a row opens its actions (the phone's only route to them). Touch never drags
   * rows (design-system 17), so a hold always means the menu. The mouse drags from the grip.
   */
  const pressSource = (i: Item) => {
    const held = touchHold(i.id, (x, y) => {
      setActive(i.id)
      rowMenu(i, x, y)
    })
    return {
      ...held,
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') return dragSource(i).onPointerDown?.(e)
        held.onPointerDown(e)
      },
    }
  }

  /** Mouse drags from the grip in manual order only; touch never drags rows (design-system 17). */
  const dragSource = (i: Item) => {
    if (sorted) return {}
    const props = source(i.id, i.name, '.lv-grip')
    return {
      onPointerDown: (e: PointerEvent) => {
        if (e.pointerType === 'mouse') props.onPointerDown(e)
      },
    }
  }
  const options: ViewOptions = {
    showSubtasks: saved.showSubtasks === 3 ? 3 : expandAll ? 2 : 1,
    showClosedSubtasks: effective.showClosedSubtasks,
    showClosed,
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

  const tools = (
    <>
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
            title="Clear search"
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
      <button
        ref={fieldsRef}
        className={`tbtn icon${colsOpen ? ' on' : ''}`}
        aria-label="Fields"
        title="Fields"
        aria-expanded={colsOpen}
        onClick={() => setColsOpen(!colsOpen)}
      >
        <Columns3 size={16} />
      </button>
      {colsOpen && (
        <FieldsPanel
          anchor={fieldsRef}
          all={chooser}
          shown={columns}
          onToggle={(f, show) => save(setColumn(raw, effective.columns, f, { hidden: !show }))}
          onOrder={(order) => save(orderColumns(raw, effective.columns, order))}
          onManage={
            listId
              ? () => {
                  setColsOpen(false)
                  setManaging(true)
                }
              : undefined
          }
          onClose={() => setColsOpen(false)}
        />
      )}
      <button
        className={`tbtn icon${showClosed ? ' on' : ''}`}
        aria-pressed={showClosed}
        aria-label={showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
        title={showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
        onClick={() => save(setShowClosed(raw, !showClosed))}
      >
        <CircleCheck size={16} />
      </button>
      <button
        ref={custRef}
        className={`tbtn icon${custOpen ? ' on' : ''}`}
        aria-label="View options"
        title="View options"
        aria-expanded={custOpen}
        onClick={() => setCustOpen(!custOpen)}
      >
        <SlidersHorizontal size={16} />
      </button>
      {custOpen && (
        <CustomizePopover
          anchor={custRef}
          options={options}
          onChange={customize}
          onAddView={onAddView}
          onClose={() => setCustOpen(false)}
        />
      )}
    </>
  )
  const newTask = target && (
    <button
      className="lv-newtask"
      aria-label="New task"
      onClick={() => startAdd(firstAddable ?? null)}
    >
      <Plus size={14} /> <span>Task</span>
    </button>
  )

  return (
    <div
      className={`list-view${drag ? ' dragging' : ''}${picked.length ? ' picking' : ''}`}
      ref={rootRef}
    >
      {/* The page frame (design-r8 B): Group, Filter and Sort on the second toolbar row; search,
          display options and + Task at the right of the toolbar (phones keep them on the row). */}
      <PageHeader
        sub={
          <div className="lv-toolbar">
            <span className={`lv-chip lv-groupchip${grouped ? ' on' : ''}`}>
              <button
                ref={groupRef}
                className="lv-chip-main"
                aria-haspopup="menu"
                aria-expanded={groupOpen}
                aria-label={`Group by: ${grouped ? groupLabel : 'None'}`}
                onClick={() => setGroupOpen(!groupOpen)}
              >
                <Layers size={13} /> {grouped ? groupLabel : 'Group'}
              </button>
              {grouped && (
                <button
                  className="lv-chip-dir"
                  aria-label={
                    effective.grouping.dir === -1
                      ? 'Groups in reverse order; show in order'
                      : 'Groups in order; reverse'
                  }
                  title="Reverse group order"
                  onClick={() =>
                    save(setGrouping(raw, effective.grouping.field, -effective.grouping.dir))
                  }
                >
                  {effective.grouping.dir === -1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
                </button>
              )}
            </span>
            {groupOpen && (
              <Menu
                anchor={groupRef}
                label="Group by"
                onClose={() => setGroupOpen(false)}
                items={groupOptions.map((o) => ({
                  label: o.label,
                  check: o.field === effective.grouping.field,
                  onClick: () =>
                    save(
                      setGrouping(
                        raw,
                        o.field,
                        o.field === effective.grouping.field ? effective.grouping.dir : 1,
                      ),
                    ),
                }))}
              />
            )}
            {!separate && (
              <button
                className={`lv-chip${expandAll ? ' on' : ''}`}
                aria-label={expandAll ? 'Subtasks expanded' : 'Subtasks collapsed'}
                aria-pressed={expandAll}
                onClick={() => customize({ show_subtasks: expandAll ? 1 : 2 })}
              >
                <SubtaskIcon size={13} />{' '}
                <span className="lv-sub-word">{expandAll ? 'Expanded' : 'Collapsed'}</span>
              </button>
            )}
            <button
              ref={filterRef}
              className={`lv-chip${activeFilters ? ' on' : ''}`}
              aria-expanded={filterOpen}
              aria-label={activeFilters ? `Filter, ${activeFilters} active` : 'Filter'}
              onClick={() => setFilterOpen(!filterOpen)}
            >
              <Filter size={13} /> Filter
              {activeFilters > 0 && <span className="lv-count">{activeFilters}</span>}
            </button>
            {filterOpen && (
              <FilterBuilder
                anchor={filterRef}
                filters={filters}
                op={effective.filters.op}
                fields={fields}
                statusRows={locationStatuses(statusRows)}
                onChange={(f, op) => save(setFilters(raw, f, op))}
                onClose={() => setFilterOpen(false)}
              />
            )}
            <button
              ref={sortRef}
              className={`lv-chip${sorted ? ' on' : ''}`}
              aria-expanded={sortOpen}
              aria-label={sorted ? `Sort, ${effective.sorting.length} rules` : 'Sort'}
              title={sorted ? 'Clear sort to reorder by hand' : undefined}
              onClick={() => setSortOpen(!sortOpen)}
            >
              <ArrowUpDown size={13} /> Sort
              {sorted && <span className="lv-count">{effective.sorting.length}</span>}
            </button>
            {sortOpen && (
              <SortPanel
                anchor={sortRef}
                sorting={effective.sorting}
                options={sortFields}
                onChange={(next) => save(setSorting(raw, next))}
                onClose={() => setSortOpen(false)}
              />
            )}
            {phone && tools}
          </div>
        }
        actions={
          <div className="lv-tools">
            {!phone && tools}
            {newTask}
          </div>
        }
      />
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
        <table
          className="lv"
          style={{ '--lv-total': `${total}px`, '--lv-name': `${nameW}px` } as CSSProperties}
        >
          <colgroup>
            <col className="lv-col-name" />
            {columns.map((c) => (
              <col key={c.field} style={{ width: widthOf(c) }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              <th className="lv-name" aria-sort={ariaSort('name')} {...headerMenu('name')}>
                {header(null)}
              </th>
              {columns.map((c) => (
                <th
                  key={c.field}
                  className={alignOf(c).trim() || undefined}
                  data-col={c.field}
                  aria-sort={ariaSort(c.field)}
                  {...headerMenu(c.field)}
                >
                  {header(c)}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => {
            const folded = isCollapsed(g, touched)
            return (
              <tbody key={g.key}>
                {grouped && renderHeader(g)}
                {!folded && g.roots.flatMap((n) => row(n, 0, g))}
                {!folded && adding === g.key && target && addable(g) && addForm(g)}
                {!folded && footRow(g)}
              </tbody>
            )
          })}
          {showAddFallback && adding === ADD_KEY && <tbody>{addForm(null)}</tbody>}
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
      {colMenu && (
        <ColumnMenu
          anchor={refOf(colMenu.el)}
          col={menuCol ?? null}
          label={menuCol?.label ?? 'Name'}
          sortDir={sortDir(colMenu.field)}
          onSort={(dir) => sortBy(colMenu.field, dir)}
          onCalc={(op) => setCalc(colMenu.field, op)}
          onHide={() => save(setColumn(raw, effective.columns, colMenu.field, { hidden: true }))}
          onMove={(to) => save(moveColumn(raw, effective.columns, colMenu.field, to))}
          onClose={() => setColMenu(null)}
        />
      )}
      {calcMenu && calcCol && (
        <Menu
          anchor={refOf(calcMenu.el)}
          label={`Calculate ${calcCol.label}`}
          items={calcItems(calcCol, (op) => setCalc(calcCol.field, op))}
          onClose={() => setCalcMenu(null)}
        />
      )}
      {managing && listId && (
        <FieldManager containerId={listId} onClose={() => setManaging(false)} />
      )}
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
