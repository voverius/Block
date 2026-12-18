import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import type React from 'react'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/timegrid'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import type { DatesSetArg, EventContentArg, EventMountArg } from '@fullcalendar/core'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import {
  applyChange,
  calendarTitle,
  fmtRange,
  fmtTime,
  isClosed,
  itemSpan,
  scheduleRange,
  scrollTimeFor,
} from '../lib/calendar'
import { blockColors, statusColor } from '../lib/colors'
import { calendarBus, type Action } from '../lib/shortcuts'
import { runningEntries } from '../lib/timer'
import { archivedIds, descendantIds, liveContainerIds, spaceOf } from '../lib/tree'
import type { Status } from '../lib/types'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useItemMenu } from './ItemMenu'
import { QuickCreate, type Range } from './QuickCreate'
import { Unscheduled } from './Unscheduled'
import { useGhosts } from '../lib/useGhosts'
import { filterCount, matchesFilters, NO_FILTERS, type ViewFilters } from '../lib/filters'
import { FilterMenu } from './FilterMenu'
import { tracking, type Ghost } from '../data/tracking'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Ellipsis,
  Plus,
  PriorityFlag,
  Settings,
  SubtaskIcon,
  CircleCheck,
  Filter,
  X,
} from './icons'

interface Props {
  selected: string | null
  onOpen: (itemId: string) => void
  onNotice: (msg: string) => void
  onCreated: (containerId: string) => void
  onClearScope?: () => void
}

interface Ext {
  itemId: string
  status: Status
  small: boolean
  sub: boolean
  running: boolean
  range: string
  flat: boolean
  priority: number | null
  ghost?: Ghost
}

type ViewName = 'timeGridDay' | 'timeGridFourDay' | 'timeGridWeek' | 'dayGridMonth'
type ColorBy = 'space' | 'list' | 'status'

interface Opts {
  colorBy: ColorBy
  weekends: boolean
  weekNumbers: boolean
  hourLines: boolean
  fadePast: boolean
  h24: boolean
  showClosed: boolean
  showGhosts: boolean
}

const DEFAULTS: Opts = {
  colorBy: 'space',
  weekends: true,
  weekNumbers: true,
  hourLines: true,
  fadePast: true,
  h24: true,
  showClosed: true,
  showGhosts: true,
}

const VIEWS: [ViewName, string, string][] = [
  ['timeGridDay', 'Day', 'D'],
  ['timeGridFourDay', '4 Days', '4'],
  ['timeGridWeek', 'Week', 'W'],
  ['dayGridMonth', 'Month', 'M'],
]
const ACTION_VIEW: Partial<Record<Action, ViewName>> = {
  'cal-day': 'timeGridDay',
  'cal-4days': 'timeGridFourDay',
  'cal-week': 'timeGridWeek',
  'cal-month': 'dayGridMonth',
}

const actions = makeActions(store)
const DAY = 86_400_000

export function CalendarView({ selected, onOpen, onNotice, onCreated, onClearScope }: Props) {
  const mobile = useIsMobile()
  const ref = useRef<FullCalendar>(null)
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const [opts, setOpts] = usePersisted<Opts>('block.cal.opts', DEFAULTS)
  const o = { ...DEFAULTS, ...opts }
  const [view, setView] = usePersisted<ViewName>(
    'block.cal.view',
    mobile ? 'timeGridDay' : 'timeGridWeek',
  )
  const [title, setTitle] = useState('')
  const [range, setRange] = useState(() => ({
    start: Date.now() - 7 * DAY,
    end: Date.now() + 14 * DAY,
  }))
  const [create, setCreate] = useState<{ x: number; y: number; range?: Range } | null>(null)
  const [menu, setMenu] = useState<'view' | 'gear' | null>(null)
  const [menuAt, setMenuAt] = useState({ x: 0, y: 0 })
  const [filters, setFilters] = usePersisted<ViewFilters>('block.cal.filters', NO_FILTERS)
  const [filterAt, setFilterAt] = useState<DOMRect | null>(null)
  const nFilters = filterCount(filters)
  const [dragging, setDragging] = useState(false)
  const now = useNow(60_000)
  const itemMenu = useItemMenu()
  const runningItems = useMemo(
    () => new Set(runningEntries(entries).map((e) => e.item_id)),
    [entries],
  )
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const byIdRef = useRef(byId)
  byIdRef.current = byId

  const colors = useMemo(() => {
    const live = liveContainerIds(containers)
    const hidden = archivedIds(containers)
    const m = new Map<string, { space: string | null; own: string | null }>()
    for (const c of containers) {
      if (!live.has(c.id) || hidden.has(c.id)) continue
      m.set(c.id, { space: spaceOf(containers, c.id)?.color ?? null, own: c.color })
    }
    return m
  }, [containers])

  const scope = useMemo(() => {
    const sel = selected ? containers.find((c) => c.id === selected && c.deleted_at === null) : null
    return sel ? descendantIds(containers, sel.id).add(sel.id) : null
  }, [containers, selected])
  const scopeName = containers.find((c) => c.id === selected)?.name

  const ghosts = useGhosts(range.start - DAY, range.end + DAY)
  const passes = useMemo(() => matchesFilters(filters, containers), [filters, containers])
  const events = useMemo(() => {
    const lo = range.start - DAY
    const hi = range.end + DAY
    const out = []
    for (const i of items) {
      const col = colors.get(i.container_id)
      if (i.deleted_at !== null || i.archived || !col || (scope && !scope.has(i.container_id)))
        continue
      if (!o.showClosed && isClosed(i.status)) continue
      if (!passes(i)) continue
      const span = itemSpan(i)
      if (!span || span.end <= lo || span.start >= hi) continue
      const base =
        o.colorBy === 'status'
          ? statusColor(i.status)
          : o.colorBy === 'list'
            ? (col.own ?? col.space)
            : col.space
      const c = blockColors(base)
      const timed = !span.allDay
      const ext: Ext = {
        itemId: i.id,
        status: i.status,
        small: timed && span.end - span.start < 30 * 60_000,
        sub: i.parent_item_id !== null,
        running: runningItems.has(i.id),
        flat: !timed,
        range: timed ? fmtRange(span.start, span.end, o.h24) : '',
        priority: i.priority ?? null,
      }
      out.push({
        id: i.id,
        title: i.name,
        start: new Date(span.start),
        end: new Date(span.end),
        allDay: span.allDay,
        backgroundColor: c.fill,
        borderColor: '#3db88b',
        textColor: c.text,
        classNames: o.fadePast && span.end < now ? ['is-past'] : [],
        extendedProps: ext,
      })
    }
    for (const g of o.showGhosts ? ghosts : []) {
      const head = items.find((x) => x.id === g.headId)
      const col = head && colors.get(head.container_id)
      const span = itemSpan({ start_at: g.start_at, due_at: g.due_at })
      if (!head || !col || !span || (scope && !scope.has(head.container_id)) || !passes(head))
        continue
      const { start, end, allDay } = span
      const c = blockColors(o.colorBy === 'list' ? (col.own ?? col.space) : col.space)
      out.push({
        id: `ghost:${g.key}`,
        title: g.name,
        start: new Date(start),
        end: new Date(end),
        allDay,
        backgroundColor: c.fill,
        borderColor: c.fill,
        textColor: c.text,
        editable: false,
        classNames: ['is-ghost'],
        extendedProps: {
          itemId: head.id,
          status: 'todo' as Status,
          small: end - start < 30 * 60_000,
          sub: head.parent_item_id !== null,
          running: false,
          flat: allDay,
          range: allDay ? '' : fmtRange(start, end, o.h24),
          priority: null,
          ghost: g,
        },
      })
    }
    return out
  }, [
    ghosts,
    items,
    colors,
    scope,
    range,
    o.showClosed,
    o.showGhosts,
    o.colorBy,
    o.fadePast,
    o.h24,
    now,
    runningItems,
    passes,
  ])

  const api = () => ref.current?.getApi()
  const changeView = (v: ViewName) => {
    setView(v)
    api()?.changeView(v)
  }

  useEffect(
    () =>
      calendarBus.on((a) => {
        const v = ACTION_VIEW[a]
        if (v) changeView(v)
        else if (a === 'cal-next') api()?.next()
        else if (a === 'cal-prev') api()?.prev()
        else if (a === 'cal-today') api()?.today()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const touch = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0]
    touch.current = t ? { x: t.clientX, y: t.clientY } : null
  }
  const onTouchEnd = (e: TouchEvent) => {
    const t = e.changedTouches[0]
    const s = touch.current
    touch.current = null
    if (!t || !s || !mobile) return
    const dx = t.clientX - s.x
    if (Math.abs(dx) > 70 && Math.abs(t.clientY - s.y) < 40) {
      if (dx < 0) api()?.next()
      else api()?.prev()
    }
  }

  // FullCalendar only re-measures on window resize: follow the container instead, so the grid
  // fills the space when the side panels open or close.
  const bodyRef = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      api()?.updateSize()
      const days = view === 'timeGridDay' ? 1 : view === 'timeGridFourDay' ? 4 : o.weekends ? 7 : 5
      setNarrow((el.clientWidth - 70) / days < 84)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [view, o.weekends])

  // ClickUp lights the empty half hour under the pointer to invite a click.
  const hoverRef = useRef<HTMLDivElement | null>(null)
  const hoverSlot = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement
    const cols = [
      ...(bodyRef.current?.querySelectorAll<HTMLElement>('.fc-timegrid-col[data-date]') ?? []),
    ]
    const col = t.closest('.fc-event, .fc-timegrid-axis, .fc-col-header, .fc-daygrid')
      ? null
      : cols.find((c) => {
          const r = c.getBoundingClientRect()
          return (
            e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom
          )
        })
    let h = hoverRef.current
    if (!col) {
      if (h) h.style.display = 'none'
      return
    }
    const frame = col.querySelector<HTMLElement>('.fc-timegrid-col-frame')
    if (!frame) return
    if (!h || h.parentElement !== frame) {
      h?.remove()
      h = document.createElement('div')
      h.className = 'slot-hover'
      frame.prepend(h)
      hoverRef.current = h
    }
    const r = frame.getBoundingClientRect()
    const half = r.height / 48
    const top = Math.floor((e.clientY - r.top) / half) * half
    h.style.display = 'block'
    h.style.top = `${top + 1}px`
    h.style.height = `${half - 1}px`
  }

  const initialScroll = useMemo(() => {
    const d = new Date()
    return scrollTimeFor(
      d.getHours() * 60 + d.getMinutes(),
      Math.max(240, window.innerHeight - 220),
    )
  }, [])

  const changed = (
    id: string,
    ev: { start: Date | null; end: Date | null; allDay: boolean },
    label: string,
  ) => {
    const item = byIdRef.current.get(id)
    const old = item && itemSpan(item)
    if (!item || !old || !ev.start) return
    const to = applyChange(
      item,
      {
        start: ev.start.getTime(),
        end: ev.end ? ev.end.getTime() : null,
        allDay: ev.allDay,
      },
      old,
    )
    void actions.setDates(id, to, label)
  }

  const openCreate = (x: number, y: number, r?: Range) => setCreate({ x, y, range: r })

  const openItemMenu = (id: string, x: number, y: number) => {
    const item = byIdRef.current.get(id)
    if (item) itemMenu.open(item, x, y)
  }
  const openItemMenuRef = useRef(openItemMenu)
  openItemMenuRef.current = openItemMenu
  // FullCalendar paints ::before/::after layers over a block, so the pointer never reaches
  // the inner content: the context menu is bound to the block element itself.
  const mountEvent = (arg: EventMountArg) => {
    arg.el.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      openItemMenuRef.current((arg.event.extendedProps as Ext).itemId, e.clientX, e.clientY)
    })
  }

  const content = (arg: EventContentArg) => {
    const x = arg.event.extendedProps as Ext
    const more = (
      <button
        type="button"
        className="blk-more"
        aria-label={`Actions for ${arg.event.title}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          openItemMenu(x.itemId, r.left, r.bottom + 2)
        }}
      >
        <Ellipsis size={14} />
      </button>
    )
    const title = (
      <span className="blk-title">
        {x.sub && <SubtaskIcon size={12} className="blk-sub" />}
        <span className="blk-name">{arg.event.title}</span>
      </span>
    )
    const time = x.range && (
      <span className="blk-time">
        <Clock size={9} strokeWidth={2.4} />
        {x.range}
      </span>
    )
    return (
      <div className={`blk${x.small ? ' small' : ''}${x.flat ? ' flat' : ''}`}>
        <span className="stripe" style={{ background: statusColor(x.status) }} />
        <div className="blk-body">
          {title}
          {time}
          {!x.small && x.priority !== null && (
            <span className="blk-flag">
              <PriorityFlag priority={x.priority} size={12} />
            </span>
          )}
        </div>
        {x.running && <span className="blk-live" aria-label="Timer running" />}
        {more}
      </div>
    )
  }

  const viewItems: MenuItem[] = VIEWS.map(([v, label, key]) => ({
    label,
    hint: key,
    check: v === view,
    onClick: () => changeView(v),
  }))
  const viewLabel = VIEWS.find(([v]) => v === view)?.[1] ?? 'Week'
  const set = (p: Partial<Opts>) => setOpts({ ...o, ...p })
  const hourLabel = (h: number) =>
    o.h24 ? `${h}:00` : fmtTime(new Date(2000, 0, 1, h).getTime(), false).replace(':00', '')

  return (
    <div
      className={`cal-wrap${dragging ? ' dragging-block' : ''}${o.hourLines ? '' : ' no-lines'}`}
    >
      <div className="cal-main" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="cal-toolbar">
          <button className="tbtn" onClick={() => api()?.today()}>
            Today
          </button>
          <button
            className="tbtn"
            aria-haspopup="menu"
            aria-expanded={menu === 'view'}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenuAt({ x: r.left, y: r.bottom + 4 })
              setMenu(menu === 'view' ? null : 'view')
            }}
          >
            {viewLabel}
            <ChevronDown size={14} />
          </button>
          <button className="tbtn icon" aria-label="Previous" onClick={() => api()?.prev()}>
            <ChevronLeft size={16} />
          </button>
          <button className="tbtn icon" aria-label="Next" onClick={() => api()?.next()}>
            <ChevronRight size={16} />
          </button>
          <span className="cal-title">{title}</span>
          {scopeName && (
            <button className="filter-chip" title="Show all spaces" onClick={onClearScope}>
              {scopeName}
              <X size={12} />
            </button>
          )}
          <button
            className={nFilters ? 'filter-chip' : 'tbtn'}
            aria-haspopup="dialog"
            aria-expanded={filterAt !== null}
            onClick={(e) => setFilterAt(filterAt ? null : e.currentTarget.getBoundingClientRect())}
          >
            <Filter size={14} />
            {nFilters ? `${nFilters} Filter${nFilters > 1 ? 's' : ''}` : 'Filter'}
          </button>
          {filterAt && (
            <FilterMenu
              value={filters}
              onChange={setFilters}
              anchor={filterAt}
              onClose={() => setFilterAt(null)}
            />
          )}
          <button
            className={`tbtn icon${o.showClosed ? ' on' : ''}`}
            aria-pressed={o.showClosed}
            title={o.showClosed ? 'Hide closed tasks' : 'Show closed tasks'}
            aria-label="Show closed tasks"
            onClick={() => set({ showClosed: !o.showClosed })}
          >
            <CircleCheck size={16} />
          </button>
          <span className="tb-sep" aria-hidden />
          <button
            className="tbtn icon boxed"
            aria-label="Calendar settings"
            aria-haspopup="dialog"
            title="Customize your view"
            aria-expanded={menu === 'gear'}
            onClick={() => setMenu(menu === 'gear' ? null : 'gear')}
          >
            <Settings size={14} />
          </button>
          <span className="split-task">
            <button
              className="st-main"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                openCreate(r.left - 200, r.bottom + 4)
              }}
            >
              <Plus size={14} />
              <span>Task</span>
            </button>
            <button
              className="st-more"
              aria-label="Create from…"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect()
                openCreate(r.left - 230, r.bottom + 4)
              }}
            >
              <ChevronDown size={14} />
            </button>
          </span>
          {menu === 'view' && (
            <ContextMenu
              x={menuAt.x}
              y={menuAt.y}
              items={viewItems}
              onClose={() => setMenu(null)}
            />
          )}
          {menu === 'gear' && <LayoutMenu o={o} set={set} onClose={() => setMenu(null)} />}
        </div>
        <div
          className="cal-body"
          ref={bodyRef}
          onMouseMove={hoverSlot}
          onMouseLeave={() => {
            if (hoverRef.current) hoverRef.current.style.display = 'none'
          }}
        >
          <FullCalendar
            ref={ref}
            plugins={[timeGridPlugin, dayGridPlugin, interactionPlugin]}
            initialView={view}
            views={{ timeGridFourDay: { type: 'timeGrid', duration: { days: 4 } } }}
            headerToolbar={false}
            height="100%"
            allDaySlot
            allDayContent="All day"
            firstDay={1}
            weekends={o.weekends}
            nowIndicator
            weekNumbers={o.weekNumbers}
            weekNumberCalculation="ISO"
            weekNumberContent={(a) => (
              <span className="wn">
                <small>WN</small>
                {a.num}
              </span>
            )}
            titleRangeSeparator=" - "
            navLinks={false}
            dayHeaders={view !== 'timeGridDay'}
            dayMaxEvents
            eventDisplay="block"
            slotDuration="00:15:00"
            snapDuration="00:15:00"
            slotLabelInterval="01:00"
            slotLabelContent={(a) => hourLabel(a.date.getHours())}
            scrollTime={initialScroll}
            scrollTimeReset={false}
            slotEventOverlap={false}
            eventMinHeight={15}
            eventShortHeight={30}
            selectable
            selectMirror
            selectMinDistance={4}
            editable
            eventResizableFromStart
            droppable
            dayHeaderContent={(a) =>
              a.view.type === 'dayGridMonth' ? (
                a.text
              ) : (
                <div className="dh">
                  <span className="dow">
                    {a.date.toLocaleDateString('en-GB', { weekday: narrow ? 'short' : 'long' })}
                  </span>
                  <span className="dnum">
                    {narrow
                      ? a.date.getDate()
                      : a.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                  </span>
                  <button
                    type="button"
                    className="dh-add"
                    aria-label="Add task on this day"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      const s = new Date(a.date.getFullYear(), a.date.getMonth(), a.date.getDate())
                      openCreate(e.clientX, e.clientY + 8, {
                        start: s.getTime(),
                        end: s.getTime() + DAY,
                        allDay: true,
                      })
                    }}
                  >
                    <Plus size={16} strokeWidth={2.2} />
                  </button>
                </div>
              )
            }
            events={events}
            eventContent={content}
            eventDidMount={mountEvent}
            datesSet={(a: DatesSetArg) => {
              setTitle(calendarTitle(a.view.type, a.start.getTime(), a.end.getTime()))
              setRange({ start: a.start.getTime(), end: a.end.getTime() })
              if (a.view.type !== view) setView(a.view.type as ViewName)
            }}
            select={(s) => {
              const pe = s.jsEvent
              openCreate(pe?.clientX ?? 200, pe?.clientY ?? 200, {
                start: s.start.getTime(),
                end: s.end.getTime(),
                allDay: s.allDay,
              })
            }}
            dateClick={(c) => {
              const t = c.date.getTime()
              const r = c.allDay
                ? { start: t, end: t + DAY, allDay: true }
                : { start: t, end: t + 3_600_000, allDay: false }
              openCreate(c.jsEvent.clientX, c.jsEvent.clientY, r)
            }}
            eventClick={(c) => {
              const g = (c.event.extendedProps as Ext).ghost
              if (g) void tracking.materialise(g).then((i) => i && onOpen(i.id))
              else onOpen(c.event.id)
            }}
            eventDrop={(c) => changed(c.event.id, c.event, 'Moved task')}
            eventResize={(c) => changed(c.event.id, c.event, 'Resized task')}
            eventDragStart={() => setDragging(true)}
            eventDragStop={(info) => {
              setDragging(false)
              const panel = document.querySelector('.unsched')?.getBoundingClientRect()
              const { clientX: x, clientY: y } = info.jsEvent
              if (
                panel &&
                x >= panel.left &&
                x <= panel.right &&
                y >= panel.top &&
                y <= panel.bottom
              ) {
                void actions.unschedule(info.event.id)
              }
            }}
            drop={(d) => {
              const id = d.draggedEl.dataset.itemId
              const item = id ? byIdRef.current.get(id) : undefined
              if (id && item) {
                void actions.setDates(
                  id,
                  scheduleRange(item, d.date.getTime(), d.allDay),
                  'Scheduled task',
                )
              }
            }}
          />
        </div>
      </div>
      <Unscheduled selected={selected} onOpen={onOpen} filters={filters} />
      {create && (
        <QuickCreate
          x={create.x}
          y={create.y}
          range={create.range}
          selected={selected}
          onNotice={onNotice}
          onClose={() => {
            setCreate(null)
            api()?.unselect()
          }}
          onCreated={(_id, container) => {
            if (scope && !scope.has(container)) onCreated(container)
          }}
        />
      )}
      {itemMenu.node}
    </div>
  )
}

function LayoutMenu({
  o,
  set,
  onClose,
}: {
  o: Opts
  set: (p: Partial<Opts>) => void
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [at] = useState(() => {
    const r = document.querySelector('[aria-label="Calendar settings"]')?.getBoundingClientRect()
    return r ? { left: Math.max(4, r.right - 220), top: r.bottom + 4 } : { left: 4, top: 4 }
  })
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (
        box.current &&
        !box.current.contains(t) &&
        !t.closest('[aria-label="Calendar settings"]')
      ) {
        onClose()
      }
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [onClose])
  const toggle = (k: keyof Opts, label: string) => (
    <label className="lm-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={o[k] as boolean}
        onChange={(e) => set({ [k]: e.target.checked })}
      />
    </label>
  )
  return (
    <div ref={box} className="cm lm" role="dialog" aria-label="Layout options" style={at}>
      <label className="lm-row">
        <span>Color tasks by</span>
        <select value={o.colorBy} onChange={(e) => set({ colorBy: e.target.value as ColorBy })}>
          <option value="space">Space</option>
          <option value="list">List</option>
          <option value="status">Task status</option>
        </select>
      </label>
      {toggle('h24', '24 hour time')}
      {toggle('weekends', 'Show weekends')}
      {toggle('weekNumbers', 'Show week numbers')}
      {toggle('hourLines', 'Show hour grid lines')}
      {toggle('fadePast', 'Fade tasks in the past')}
      {toggle('showClosed', 'Show closed tasks')}
      {toggle('showGhosts', 'Show future recurring')}
    </div>
  )
}
