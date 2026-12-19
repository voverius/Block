import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import type React from 'react'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/timegrid'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import type { DatesSetArg, EventContentArg, EventMountArg } from '@fullcalendar/core'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { store } from '../data/store'
import { readStored } from '../lib/persist'
import { makeActions } from '../data/actions'
import {
  applyChange,
  blockMode,
  calendarTitle,
  dayStart,
  defaultCalendarView,
  fmtRange,
  fmtTime,
  itemSpan,
  weekNumber,
  scrollTimeFor,
  type BlockMode,
} from '../lib/calendar'
import { blockColors, mix, statusColor } from '../lib/colors'
import { STATUSES, statusLabel } from '../lib/status'
import { businessHours, type Settings, type TimeFormat } from '../lib/settings'
import { inLayer, swallowNextClick } from '../lib/dismiss'
import { askSeriesFocus } from '../lib/seriesFocus'
import { saveSettings, useSettings } from '../data/settings'
import { SeriesNotice } from './SeriesSuggestion'
import { calendarBus, type Action } from '../lib/shortcuts'
import { runningEntries } from '../lib/timer'
import { archivedIds, liveContainerIds, spaceOf } from '../lib/tree'
import type { Status } from '../lib/types'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useItemMenu } from './ItemMenu'
import { QuickCreate, type Range } from './QuickCreate'
import { useGhosts } from '../lib/useGhosts'
import type { Ghost } from '../data/tracking'
import { occupiedSlots, slotKey } from '../lib/recurrence'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  Plus,
  Repeat,
  SlidersHorizontal,
} from './icons'

interface Props {
  onOpen: (itemId: string) => void
  onNotice: (msg: string) => void
}

interface Ext {
  itemId: string
  status: Status
  /** What the block's height has room for. */
  mode: BlockMode
  /** Too short for anything but the title (a quarter hour): the time moves to the tooltip. */
  micro: boolean
  running: boolean
  /** "7:00" and "7:00-7:30"; empty for all-day blocks. */
  startText: string
  range: string
  flat: boolean
  ghost?: Ghost
}

type ViewName = 'timeGridDay' | 'timeGridFourDay' | 'timeGridWeek' | 'dayGridMonth'
type ColorBy = 'space' | 'list' | 'status'

/** Calendar-only choices. Week start, weekends, week numbers, time format and fading past tasks
 *  live in the synced app settings. */
interface Opts {
  colorBy: ColorBy
  hourLines: boolean
  showGhosts: boolean
}

const DEFAULTS: Opts = { colorBy: 'space', hourLines: true, showGhosts: true }

const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16)
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`
}

/** The box a block gets: a minute is a pixel, less the gap and the 1px border. */
const blockHeight = (start: number, end: number) => Math.max(16, (end - start) / 60_000) - 3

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

/** Touch hold before a block drags or a range is drawn; FullCalendar's default is 1s. */
export const TOUCH_HOLD_MS = 350

const actions = makeActions(store)
const DAY = 86_400_000

/** The planner always shows every block: it is never narrowed to a space, folder or list. */
export function CalendarView({ onOpen, onNotice }: Props) {
  const mobile = useIsMobile()
  const ref = useRef<FullCalendar>(null)
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const [opts, setOpts] = usePersisted<Opts>('block.cal.opts', DEFAULTS)
  const o = { ...DEFAULTS, ...opts }
  const cfg = useSettings()
  const h24 = cfg.timeFormat === '24h'
  // The default view depends on the device (a day on a phone); only an explicit pick is kept,
  // per form factor, so the phone does not inherit the desktop's week.
  const [picked, pick] = usePersisted<ViewName>(
    mobile ? 'block.cal.view.phone' : 'block.cal.view.desktop',
    // The desktop keeps the choice made before the views were told apart.
    mobile ? defaultCalendarView(true) : readStored<ViewName>('block.cal.view', 'timeGridWeek'),
  )
  const [view, setView] = useState<ViewName>(picked)
  // The day last browsed, kept across reloads; empty while the window shows today.
  const [savedDay, saveDay] = usePersisted<number | null>('block.cal.day', null)
  const [startDay] = useState(savedDay)
  const [title, setTitle] = useState('')
  const [range, setRange] = useState(() => ({
    start: Date.now() - 7 * DAY,
    end: Date.now() + 14 * DAY,
  }))
  const [create, setCreate] = useState<{ x: number; y: number; range?: Range } | null>(null)
  const [menu, setMenu] = useState<'view' | 'gear' | null>(null)
  const [statusMenu, setStatusMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [menuAt, setMenuAt] = useState({ x: 0, y: 0 })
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

  const ghosts = useGhosts(range.start - DAY, range.end + DAY)
  const events = useMemo(() => {
    const lo = range.start - DAY
    const hi = range.end + DAY
    const out = []
    for (const i of items) {
      const col = colors.get(i.container_id)
      if (i.deleted_at !== null || i.archived || !col) continue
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
        mode: timed ? blockMode(blockHeight(span.start, span.end)) : 'tiny',
        micro: timed && blockHeight(span.start, span.end) < 20,
        running: runningItems.has(i.id),
        flat: !timed,
        startText: timed ? fmtTime(span.start, h24) : '',
        range: timed ? fmtRange(span.start, span.end, h24) : '',
      }
      out.push({
        id: i.id,
        title: i.name,
        start: new Date(span.start),
        end: new Date(span.end),
        allDay: span.allDay,
        backgroundColor: c.fill,
        borderColor: 'rgba(0, 0, 0, .32)',
        textColor: c.text,
        classNames: cfg.fadePast && span.end < now ? ['is-past'] : [],
        extendedProps: ext,
      })
    }
    // Future occurrences only, and none where a task of that name already sits at that time
    // (a series imported from ClickUp keeps its own future tasks).
    const today = dayStart(now)
    const taken = occupiedSlots(items)
    for (const g of o.showGhosts ? ghosts : []) {
      const head = items.find((x) => x.id === g.headId)
      const col = head && colors.get(head.container_id)
      const span = itemSpan({ start_at: g.start_at, due_at: g.due_at })
      if (
        !head ||
        !col ||
        !span ||
        span.end < today ||
        taken.has(slotKey(head.container_id, g.name, g.start_at))
      ) {
        continue
      }
      const { start, end, allDay } = span
      const c = blockColors(o.colorBy === 'list' ? (col.own ?? col.space) : col.space)
      out.push({
        id: `ghost:${g.key}`,
        title: g.name,
        start: new Date(start),
        end: new Date(end),
        allDay,
        backgroundColor: alpha(c.fill, 0.22),
        borderColor: alpha(c.fill, 0.85),
        textColor: mix(c.fill, '#ffffff', 0.35),
        editable: false,
        classNames: ['is-ghost'],
        extendedProps: {
          itemId: head.id,
          status: 'todo' as Status,
          mode: 'tiny' as BlockMode,
          micro: !allDay && blockHeight(start, end) < 20,
          running: false,
          flat: allDay,
          startText: allDay ? '' : fmtTime(start, h24),
          range: allDay ? '' : fmtRange(start, end, h24),
          ghost: g,
        },
      })
    }
    return out
  }, [ghosts, items, colors, range, o.showGhosts, o.colorBy, cfg.fadePast, h24, now, runningItems])

  const api = () => ref.current?.getApi()
  const changeView = (v: ViewName, owner = true) => {
    setView(v)
    if (owner) pick(v)
    api()?.changeView(v)
  }
  // A window crossing the phone breakpoint takes that form factor's view.
  const lastMobile = useRef(mobile)
  useEffect(() => {
    if (lastMobile.current === mobile) return
    lastMobile.current = mobile
    changeView(picked, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobile])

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
      const days =
        view === 'timeGridDay' ? 1 : view === 'timeGridFourDay' ? 4 : cfg.showWeekends ? 7 : 5
      setNarrow((el.clientWidth - 70) / days < 84)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [view, cfg.showWeekends])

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
    // 60px an hour: the grid shows about as many minutes as it has pixels, under the toolbars.
    const visible = Math.max(240, window.innerHeight - (mobile ? 280 : 230))
    return scrollTimeFor(d.getHours() * 60 + d.getMinutes(), cfg.workStart, cfg.workEnd, visible)
    // The scroll is only the first position: later changes of the hours do not move the grid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    const label = `Status: ${statusLabel(x.status)}`
    const color = { background: statusColor(x.status) }
    // The stripe is the status button; on touch a 44px wide zone at the block's edge opens it.
    const stripe = x.ghost ? (
      <span className="stripe" style={color} />
    ) : (
      <button
        type="button"
        className="stripe"
        style={color}
        aria-label={label}
        title={label}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          setStatusMenu({ id: x.itemId, x: r.right + 4, y: r.top })
        }}
      />
    )
    const time = x.mode === 'two' ? x.range : x.mode === 'one' ? x.range : x.startText
    return (
      <div
        className={`blk mode-${x.mode}${x.micro ? ' micro' : ''}${x.flat ? ' flat' : ''}`}
        title={x.range ? `${arg.event.title}, ${x.range}` : undefined}
      >
        {stripe}
        <div className="blk-body">
          <span className="blk-title">
            {x.ghost && <Repeat size={11} className="blk-rep" aria-label="Repeats" />}
            <span className="blk-name">{arg.event.title}</span>
          </span>
          {time && <span className="blk-time">{time}</span>}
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
    h24 ? `${h}:00` : fmtTime(new Date(2000, 0, 1, h).getTime(), false).replace(':00', '')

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
          <span className="tb-sep" aria-hidden />
          <button
            className="tbtn icon boxed"
            aria-label="Calendar options"
            aria-haspopup="dialog"
            title="Calendar options"
            aria-expanded={menu === 'gear'}
            onClick={() => setMenu(menu === 'gear' ? null : 'gear')}
          >
            <SlidersHorizontal size={14} />
          </button>
          {menu === 'view' && (
            <ContextMenu
              x={menuAt.x}
              y={menuAt.y}
              items={viewItems}
              onClose={() => setMenu(null)}
            />
          )}
          {menu === 'gear' && (
            <LayoutMenu o={o} set={set} cfg={cfg} onClose={() => setMenu(null)} />
          )}
        </div>
        <SeriesNotice />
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
            initialDate={startDay ?? undefined}
            views={{ timeGridFourDay: { type: 'timeGrid', duration: { days: 4 } } }}
            headerToolbar={false}
            height="100%"
            allDaySlot
            allDayContent="All day"
            firstDay={cfg.weekStart}
            weekends={cfg.showWeekends}
            businessHours={businessHours(cfg)}
            nowIndicator
            weekNumbers={cfg.showWeekNumbers && !(mobile && view === 'dayGridMonth')}
            weekNumberCalculation={weekNumber}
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
            slotDuration="00:30:00"
            snapDuration="00:15:00"
            slotLabelInterval="01:00"
            slotLabelContent={(a) => hourLabel(a.date.getHours())}
            scrollTime={initialScroll}
            scrollTimeReset={false}
            slotEventOverlap={false}
            eventMinHeight={16}
            eventShortHeight={30}
            selectable
            longPressDelay={TOUCH_HOLD_MS}
            selectLongPressDelay={TOUCH_HOLD_MS}
            eventLongPressDelay={TOUCH_HOLD_MS}
            selectMirror
            selectMinDistance={4}
            editable
            eventResizableFromStart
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
              const today = Date.now()
              const here =
                a.view.currentStart.getTime() <= today && today < a.view.currentEnd.getTime()
              const day = here ? null : a.view.currentStart.getTime()
              if (day !== savedDay) saveDay(day)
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
              // The status stripe and the actions button handle their own clicks.
              const hit = c.jsEvent.target as HTMLElement | null
              if (hit?.closest('.stripe, .blk-more')) return
              const g = (c.event.extendedProps as Ext).ghost
              if (g) {
                askSeriesFocus(g.headId, g)
                onOpen(g.headId)
              } else onOpen(c.event.id)
            }}
            eventDrop={(c) => changed(c.event.id, c.event, 'Moved task')}
            eventResize={(c) => changed(c.event.id, c.event, 'Resized task')}
            eventDragStart={() => setDragging(true)}
            eventDragStop={() => setDragging(false)}
          />
        </div>
      </div>
      {create && (
        <QuickCreate
          x={create.x}
          y={create.y}
          range={create.range}
          selected={null}
          onNotice={onNotice}
          onClose={() => {
            setCreate(null)
            api()?.unselect()
          }}
        />
      )}
      {statusMenu && (
        <ContextMenu
          x={statusMenu.x}
          y={statusMenu.y}
          items={STATUSES.map((st) => ({
            label: st.label,
            dot: st.color,
            check: byId.get(statusMenu.id)?.status === st.key,
            onClick: () => void actions.setStatus(statusMenu.id, st.key),
          }))}
          onClose={() => setStatusMenu(null)}
        />
      )}
      {itemMenu.node}
    </div>
  )
}

function LayoutMenu({
  o,
  set,
  cfg,
  onClose,
}: {
  o: Opts
  set: (p: Partial<Opts>) => void
  cfg: Settings
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [at] = useState(() => {
    const r = document.querySelector('[aria-label="Calendar options"]')?.getBoundingClientRect()
    return r ? { left: Math.max(4, r.right - 250), top: r.bottom + 4 } : { left: 4, top: 4 }
  })
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (
        box.current &&
        !box.current.contains(t) &&
        !t.closest('[aria-label="Calendar options"]')
      ) {
        swallowNextClick(window, inLayer)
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
  // These live in the synced Settings, so the options here and the Settings page agree.
  const synced = (k: 'showWeekends' | 'showWeekNumbers' | 'fadePast', label: string) => (
    <label className="lm-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={cfg[k]}
        onChange={(e) => void saveSettings({ [k]: e.target.checked })}
      />
    </label>
  )
  return (
    <div ref={box} className="cm lm" role="dialog" aria-label="Calendar options" style={at}>
      <label className="lm-row">
        <span>Color tasks by</span>
        <select value={o.colorBy} onChange={(e) => set({ colorBy: e.target.value as ColorBy })}>
          <option value="space">Space</option>
          <option value="list">List</option>
          <option value="status">Task status</option>
        </select>
      </label>
      <label className="lm-row">
        <span>Time format</span>
        <select
          value={cfg.timeFormat}
          onChange={(e) => void saveSettings({ timeFormat: e.target.value as TimeFormat })}
        >
          <option value="24h">24 hour</option>
          <option value="12h">12 hour</option>
        </select>
      </label>
      {synced('showWeekends', 'Show weekends')}
      {synced('showWeekNumbers', 'Show week numbers')}
      {toggle('hourLines', 'Show hour grid lines')}
      {synced('fadePast', 'Fade tasks in the past')}
      {toggle('showGhosts', 'Show future recurring')}
      <button
        className="lm-more"
        onClick={() => {
          onClose()
          window.dispatchEvent(new CustomEvent('block:go-settings', { detail: 'calendar' }))
        }}
      >
        More in Settings
      </button>
    </div>
  )
}
