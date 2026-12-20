import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import type React from 'react'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/timegrid'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import { createPlugin } from '@fullcalendar/core'
import { NamedTimeZoneImpl } from '@fullcalendar/core/internal'
import type {
  DatesSetArg,
  EventApi,
  EventContentArg,
  EventMountArg,
  SlotLabelContentArg,
} from '@fullcalendar/core'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { store } from '../data/store'
import { db } from '../data/db'
import { readStored } from '../lib/persist'
import { makeActions } from '../data/actions'
import {
  addDays,
  applyChange,
  blockMode,
  blockTimes,
  calendarTitle,
  dayStart,
  defaultCalendarView,
  fmtRange,
  fmtTime,
  hourHeight,
  itemSpan,
  shortDay,
  weekNumber,
  workWindow,
  type BlockMode,
} from '../lib/calendar'
import { blockColors, statusColor } from '../lib/colors'
import { STATUSES, statusLabel } from '../lib/status'
import { businessHours, minutesToClock, type ColorBy } from '../lib/settings'
import { askSeriesFocus } from '../lib/seriesFocus'
import { saveSettings, useSettings } from '../data/settings'
import { calendarBus, type Action } from '../lib/shortcuts'
import { runningEntries } from '../lib/timer'
import { archivedIds, liveContainerIds, spaceOf } from '../lib/tree'
import { isTouchDevice } from '../lib/touch'
import { isSeriesMember, liveSeries } from '../lib/recurrenceInfer'
import { wall, wallToMs, zoneOffset } from '../lib/zone'
import type { Item, Status } from '../lib/types'
import { useItemMenu } from './ItemMenu'
import { QuickCreate, type Range } from './QuickCreate'
import { useGhosts } from '../lib/useGhosts'
import { tracking, type Ghost } from '../data/tracking'
import { PageHeader } from './PageHeader'
import {
  Button,
  Dialog,
  IconButton,
  Menu,
  Popover,
  Select,
  Sheet,
  showToast,
  type MenuItem,
} from './controls'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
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
  /** What the block's drawn height has room for. */
  mode: BlockMode
  running: boolean
  /** "7:00" and "7:00–7:30"; empty for all-day blocks. */
  startText: string
  range: string
  flat: boolean
  past: boolean
  /** Fill, hover fill, text and border of the block's state (design-system 4.6). */
  fill: string
  hover: string
  text: string
  border: string
  /** A task of a repeating series: edits ask for their scope. */
  series: boolean
  ghost?: Ghost
}

type ViewName = 'timeGridDay' | 'timeGridFourDay' | 'timeGridWeek' | 'dayGridMonth'

const VIEWS: [ViewName, string, string][] = [
  ['timeGridDay', 'Day', 'D'],
  ['timeGridFourDay', '4 days', '4'],
  ['timeGridWeek', 'Week', 'W'],
  ['dayGridMonth', 'Month', 'M'],
]
const ACTION_VIEW: Partial<Record<Action, ViewName>> = {
  'cal-day': 'timeGridDay',
  'cal-4days': 'timeGridFourDay',
  'cal-week': 'timeGridWeek',
  'cal-month': 'dayGridMonth',
}
const COLOR_BY = [
  { value: 'space', label: 'Space' },
  { value: 'list', label: 'List' },
  { value: 'status', label: 'Status' },
]

/** Touch hold before a block drags or a range is drawn; FullCalendar's default is 1s. */
export const TOUCH_HOLD_MS = 350
/** Smallest drawn block (design-system 4.6); its top stays at the start time. */
const MIN_BLOCK_PX = 18
/** FullCalendar leaves this gap under each block; the drawn block is still 18px. */
const EVENT_GAP_PX = 1
/** Room above the first and below the last hour line so their labels are never clipped. */
const LABEL_ROOM_PX = 12
/**
 * Room above the window's first hour: a label, or the last 18px (the smallest block) of a block
 * that ends there, such as the morning part of an overnight block, stays readable.
 */
const TOP_ROOM_PX = 18

/**
 * FullCalendar draws in the Settings time zone (design-system 5) through this small plugin: the
 * wall clock comes from Intl, so no time zone library is needed.
 */
class SettingsZone extends NamedTimeZoneImpl {
  offsetForArray(a: number[]): number {
    const [y, m, d, h, min, s, ms] = [...a, 0, 0, 0, 0, 0, 0, 0] as number[]
    const t = wallToMs(y!, m!, d!, h, min, s, ms, this.timeZoneName)
    return zoneOffset(t, this.timeZoneName) / 60_000
  }
  timestampToArray(ms: number): number[] {
    const w = wall(ms, this.timeZoneName)
    return [w.y, w.m, w.d, w.h, w.min, w.s, w.ms]
  }
}
const zonePlugin = createPlugin({ name: 'block-zone', namedTimeZonedImpl: SettingsZone })

const actions = makeActions(store)
const DAY = 86_400_000
const sentence = (s: string) => s.charAt(0) + s.slice(1).toLowerCase()

/** The planner always shows every block: it is never narrowed to a space, folder or list. */
export function CalendarView({ onOpen, onNotice }: Props) {
  const mobile = useIsMobile()
  const ref = useRef<FullCalendar>(null)
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const cfg = useSettings()
  const h24 = cfg.timeFormat === '24h'
  const touch = useMemo(() => isTouchDevice((q) => window.matchMedia(q)), [])
  // The default view depends on the device (a day on a phone); only an explicit pick is kept,
  // per form factor, so the phone does not inherit the desktop's week.
  const [picked, pick] = usePersisted<ViewName>(
    mobile ? 'block.cal.view.phone' : 'block.cal.view.desktop',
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
  const [menu, setMenu] = useState<'view' | 'custom' | null>(null)
  const [statusMenu, setStatusMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [ghostMenu, setGhostMenu] = useState<{ g: Ghost; x: number; y: number } | null>(null)
  const [scope, setScope] = useState<{
    name: string
    /** The proposed new time, e.g. `Tue 22 Dec 8:00–8:15`. */
    to: string
    pick: (s: 'one' | 'future') => void
    cancel: () => void
  } | null>(null)
  const [chooser, setChooser] = useState<{ title: string; events: EventApi[] } | null>(null)
  const [dragging, setDragging] = useState(false)
  const viewBtn = useRef<HTMLButtonElement>(null)
  const customBtn = useRef<HTMLButtonElement>(null)
  const now = useNow(60_000)
  const itemMenu = useItemMenu()
  const runningItems = useMemo(
    () => new Set(runningEntries(entries).map((e) => e.item_id)),
    [entries],
  )
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items])
  const byIdRef = useRef(byId)
  byIdRef.current = byId
  const live = useMemo(() => liveSeries(recurrences), [recurrences])
  const inSeries = useCallback(
    (i: Pick<Item, 'id' | 'start_at' | 'due_at'>) => live.some((r) => isSeriesMember(r, i)),
    [live],
  )

  const colors = useMemo(() => {
    const alive = liveContainerIds(containers)
    const hidden = archivedIds(containers)
    const m = new Map<string, { space: string | null; own: string | null }>()
    for (const c of containers) {
      if (!alive.has(c.id) || hidden.has(c.id)) continue
      m.set(c.id, { space: spaceOf(containers, c.id)?.color ?? null, own: c.color })
    }
    return m
  }, [containers])

  // One uniform hour height: the working window ± 1h fills the grid at 40–64px an hour
  // (48px minimum on phones), else the minimum and the window scrolls (screens §1).
  const win = workWindow(cfg.workStart, cfg.workEnd)
  const [hourPx, setHourPx] = useState(56)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  // The window's top label sits on its line: keep a label's height of room above it.
  const scrollMin = Math.max(0, win.from - Math.ceil((TOP_ROOM_PX / hourPx) * 60))
  const scrollTime = `${minutesToClock(scrollMin)}:00`

  const ghosts = useGhosts(range.start - DAY, range.end + DAY)
  const events = useMemo(() => {
    const lo = range.start - DAY
    const hi = range.end + DAY
    const px = (a: number, b: number) => Math.max(MIN_BLOCK_PX, ((b - a) / 3_600_000) * hourPx)
    const base = (containerId: string, status: Status) => {
      const col = colors.get(containerId)
      if (!col) return null
      const by: ColorBy = cfg.colorBy
      if (by === 'status') return statusColor(status)
      return by === 'list' ? (col.own ?? col.space) : col.space
    }
    const out = []
    for (const i of items) {
      if (i.deleted_at !== null || i.archived || !colors.has(i.container_id)) continue
      const span = itemSpan(i)
      if (!span || span.end <= lo || span.start >= hi) continue
      const c = blockColors(base(i.container_id, i.status))
      const timed = !span.allDay
      const past = cfg.fadePast && span.end < now
      const st = past ? c.past : c
      const ext: Ext = {
        itemId: i.id,
        status: i.status,
        mode: timed ? blockMode(px(span.start, span.end)) : 'tiny',
        running: runningItems.has(i.id),
        flat: !timed,
        past,
        fill: st.fill,
        hover: st.hover,
        text: st.text,
        border: st.border,
        series: inSeries(i),
        startText: timed ? fmtTime(span.start, h24) : '',
        range: timed ? fmtRange(span.start, span.end, h24) : '',
      }
      out.push({
        id: i.id,
        title: i.name,
        start: new Date(span.start),
        end: new Date(span.end),
        allDay: span.allDay,
        backgroundColor: st.fill,
        borderColor: st.border,
        textColor: st.text,
        classNames: [
          'blk-ev',
          ...(past ? ['is-past'] : []),
          ...(i.status === 'cancelled' ? ['is-cancelled'] : []),
        ],
        extendedProps: ext,
      })
    }
    const today = dayStart(now)
    for (const g of cfg.showRecurring ? ghosts : []) {
      const head = byId.get(g.headId)
      const span = itemSpan({ start_at: g.start_at, due_at: g.due_at })
      if (!head || !span || span.end < today || !colors.has(head.container_id)) continue
      const { start, end, allDay } = span
      const c = blockColors(base(head.container_id, 'todo'))
      const ext: Ext = {
        itemId: head.id,
        status: 'todo',
        mode: allDay ? 'tiny' : blockMode(px(start, end)),
        running: false,
        flat: allDay,
        past: false,
        fill: c.fill,
        hover: c.hover,
        text: c.text,
        border: c.ghostBorder,
        series: true,
        startText: allDay ? '' : fmtTime(start, h24),
        range: allDay ? '' : fmtRange(start, end, h24),
        ghost: g,
      }
      out.push({
        id: `ghost:${g.key}`,
        title: g.name,
        start: new Date(start),
        end: new Date(end),
        allDay,
        backgroundColor: c.fill,
        borderColor: c.ghostBorder,
        textColor: c.text,
        classNames: ['blk-ev', 'is-ghost'],
        extendedProps: ext,
      })
    }
    return out
  }, [ghosts, items, byId, colors, range, cfg, h24, now, runningItems, hourPx, inSeries])
  // Only all-day items inside the shown range count (the events reach a day beyond it).
  const hasAllDay = events.some(
    (e) => e.allDay && e.start.getTime() < range.end && e.end.getTime() > range.start,
  )

  const api = () => ref.current?.getApi()
  const changeView = (v: ViewName, owner = true) => {
    setView(v)
    if (owner) pick(v)
    api()?.changeView(v)
  }
  /** `Today`: the current range, scrolled so the now-line is in view (never on open). */
  const goToday = () => {
    api()?.today()
    const w = wall(Date.now())
    const at = Math.max(0, w.h * 60 + w.min - 60)
    requestAnimationFrame(() => api()?.scrollToTime(`${minutesToClock(at)}:00`))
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
        else if (a === 'cal-today') goToday()
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  const swipe = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0]
    swipe.current = t ? { x: t.clientX, y: t.clientY } : null
  }
  const onTouchEnd = (e: TouchEvent) => {
    const t = e.changedTouches[0]
    const s = swipe.current
    swipe.current = null
    if (!t || !s || !mobile || dragging) return
    const dx = t.clientX - s.x
    if (Math.abs(dx) > 70 && Math.abs(t.clientY - s.y) < 40) {
      if (dx < 0) api()?.next()
      else api()?.prev()
    }
  }

  // FullCalendar only re-measures on window resize: follow the container instead, and size the
  // hour from the grid's visible height.
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const measure = () => {
      api()?.updateSize()
      const days =
        view === 'timeGridDay' ? 1 : view === 'timeGridFourDay' ? 4 : cfg.showWeekends ? 7 : 5
      setNarrow((el.clientWidth - 64) / days < 84)
      const grid = el.querySelector<HTMLElement>('.fc-timegrid-body')
      const scroller = grid?.closest<HTMLElement>('.fc-scroller')
      if (!scroller) return
      const room = scroller.clientHeight - TOP_ROOM_PX - LABEL_ROOM_PX
      const next = hourHeight(room, win.to - win.from, mobile ? 48 : 40, 64)
      setHourPx((cur) => (cur === next ? cur : next))
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    return () => ro.disconnect()
  }, [view, cfg.showWeekends, win.from, win.to, mobile, hasAllDay])
  // A new hour height or working window brings the window back to the top.
  useEffect(() => {
    api()?.updateSize()
    api()?.scrollToTime(scrollTime)
  }, [hourPx, scrollTime])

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

  /** Asks `This occurrence` / `This and future occurrences` for a series edit. */
  const askScope = (
    name: string,
    to: string,
    revert: () => void,
    run: (s: 'one' | 'future') => void,
  ) =>
    setScope({
      name,
      to,
      pick: (s) => {
        setScope(null)
        run(s)
      },
      cancel: () => {
        setScope(null)
        revert()
      },
    })

  const moved = (c: { event: EventApi; revert: () => void }, label: string) => {
    const x = c.event.extendedProps as Ext
    const start = c.event.start?.getTime() ?? null
    const end = c.event.end?.getTime() ?? null
    if (start === null) return
    const to = c.event.allDay
      ? shortDay(start)
      : `${shortDay(start)} ${fmtRange(start, end ?? start, h24)}`
    if (x.ghost) {
      const g = x.ghost
      askScope(c.event.title, to, c.revert, (s) => {
        void tracking.editOccurrence({ ghost: g }, { start_at: start, due_at: end }, s)
      })
      return
    }
    const item = byIdRef.current.get(x.itemId)
    const old = item && itemSpan(item)
    if (!item || !old) return
    const dates = applyChange(item, { start, end, allDay: c.event.allDay }, old)
    if (!x.series) {
      void actions.setDates(item.id, dates, label)
      return
    }
    askScope(item.name, to, c.revert, (s) => {
      if (s === 'one') void actions.setDates(item.id, dates, label)
      else void tracking.editOccurrence({ itemId: item.id }, dates, 'future')
    })
  }

  const openCreate = (x: number, y: number, r?: Range) => setCreate({ x, y, range: r })

  const openItemMenu = (x: Ext, px: number, py: number) => {
    if (x.ghost) {
      setGhostMenu({ g: x.ghost, x: px, y: py })
      return
    }
    const item = byIdRef.current.get(x.itemId)
    if (!item) return
    const done = item.status === 'complete'
    const extra: MenuItem[] = [
      {
        label: done ? 'Reopen' : 'Complete',
        icon: <Check size={14} />,
        onClick: () => void actions.setStatus(item.id, done ? 'todo' : 'complete'),
      },
    ]
    if (x.series)
      extra.push({
        label: 'Skip this occurrence',
        icon: <Repeat size={14} />,
        onClick: () => void skip({ itemId: item.id }, item.name, item.start_at ?? 0),
      })
    itemMenu.open(item, px, py, extra)
  }
  const openItemMenuRef = useRef(openItemMenu)
  openItemMenuRef.current = openItemMenu
  // FullCalendar paints layers over a block, so the context menu is bound to the element.
  const mountEvent = (arg: EventMountArg) => {
    arg.el.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      openItemMenuRef.current(arg.event.extendedProps as Ext, e.clientX, e.clientY)
    })
  }

  /** `Tue 22 Dec 7:00–7:15`: the occurrence a ghost stands for. */
  const ghostLabel = (g: Ghost) =>
    g.start_at === null
      ? shortDay(g.at)
      : `${shortDay(g.start_at)} ${fmtRange(g.start_at, g.due_at ?? g.start_at, h24)}`

  /** Skips one occurrence with an Undo toast. */
  const skip = async (target: { ghost: Ghost } | { itemId: string }, name: string, at: number) => {
    const undo = await tracking.skipOccurrence(target)
    showToast({
      text: `Skipped ${name} on ${shortDay(at)}`,
      action: undo ? { label: 'Undo', run: undo } : undefined,
    })
  }

  /** Drawn height of a stretch of time on this scale (never under the minimum). */
  const segPx = (a: number, b: number) => Math.max(MIN_BLOCK_PX, ((b - a) / 3_600_000) * hourPx)

  /** Phone: the blocks drawn in the same place as `ev` (short blocks reach 18px). */
  const cluster = (ev: EventApi): EventApi[] => {
    const all = api()?.getEvents() ?? []
    const reach = (e: EventApi) => {
      const s = e.start!.getTime()
      const end = e.end?.getTime() ?? s
      return [s, Math.max(end, s + (MIN_BLOCK_PX / hourPx) * 3_600_000)] as const
    }
    const [s0, e0] = reach(ev)
    const day = dayStart(s0)
    return all
      .filter((e) => !e.allDay && e.start && dayStart(e.start.getTime()) === day)
      .filter((e) => {
        const [s, end] = reach(e)
        return s < e0 && end > s0
      })
      .sort((a, b) => a.start!.getTime() - b.start!.getTime())
  }

  const content = (arg: EventContentArg) => {
    const x = arg.event.extendedProps as Ext
    // The preview of a range being drawn: accent fill, light text (≥4.5:1).
    if (!x.itemId) {
      const s0 = arg.event.start?.getTime() ?? 0
      const e0 = arg.event.end?.getTime() ?? s0
      return (
        <div className="blk sel">
          <div className="blk-body one">
            <span className="blk-time">{fmtRange(s0, e0, h24)}</span>
          </div>
        </div>
      )
    }
    const label = `Status: ${sentence(statusLabel(x.status))}`
    const roomy = x.mode !== 'tiny'
    const more = roomy && !touch && (
      <button
        type="button"
        className="blk-more"
        aria-label={`Actions for ${arg.event.title}`}
        title="Actions"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          openItemMenu(x, r.left, r.bottom + 2)
        }}
      >
        <Ellipsis size={14} />
      </button>
    )
    const stripeColor = { '--stripe': statusColor(x.status) } as React.CSSProperties
    // The stripe is the status button on desktop; touch has no precision targets (DS 17).
    const stripe =
      x.ghost || touch || x.flat ? (
        <span className="stripe" style={stripeColor} aria-hidden />
      ) : (
        <button
          type="button"
          className="stripe"
          style={stripeColor}
          aria-label={label}
          title={label}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            const r = e.currentTarget.closest('.fc-event')!.getBoundingClientRect()
            setStatusMenu({ id: x.itemId, x: r.right + 4, y: r.top })
          }}
        />
      )
    const style = {
      '--blk-fill': x.fill,
      '--blk-hover': x.hover,
      '--blk-text': x.text,
      '--blk-line': x.border,
    } as React.CSSProperties
    // Times come from the event being drawn, so a drag preview reads its new time live.
    const start = arg.event.start?.getTime() ?? 0
    const end = arg.event.end?.getTime() ?? start
    const t = x.flat ? null : blockTimes(start, end, arg.isStart, h24)
    // A day's part of a block that crosses midnight is sized by that part.
    const segStart = arg.isStart ? start : dayStart(end)
    const segEnd = arg.isEnd ? end : addDays(dayStart(start), 1)
    // The morning part of an overnight block that ends by the window's top shows its label in
    // the part that is in view: one line at its bottom edge.
    const endsAtTop = !arg.isStart && wall(segEnd).h * 60 + wall(segEnd).min <= win.from + 30
    const mode = x.flat ? 'tiny' : endsAtTop ? 'one' : blockMode(segPx(segStart, segEnd))
    const tall = mode !== 'tiny'
    const done = x.status === 'complete'
    const name = (
      <span className="blk-name">
        {done && <Check size={11} className="blk-done" aria-label="Complete" />}
        {arg.event.title}
      </span>
    )
    const glyph = x.ghost && tall && <Repeat size={10} className="blk-rep" aria-hidden />
    const time = t && (
      <>
        {glyph}
        <span className="t-start">{t.start}</span>
        <span className="t-end">{t.end}</span>
      </>
    )
    return (
      <div
        className={`blk mode-${mode}${x.flat ? ' flat' : ''}${x.running ? ' running' : ''}${
          h24 ? '' : ' h12'
        }${done ? ' done' : ''}${endsAtTop ? ' cont-end' : ''}`}
        style={style}
        title={dragging ? undefined : [arg.event.title, t?.full].filter(Boolean).join(', ')}
        aria-label={[arg.event.title, t?.full, sentence(statusLabel(x.status))]
          .filter(Boolean)
          .join(', ')}
      >
        {stripe}
        {mode === 'two' ? (
          <div className="blk-body">
            <span className="blk-title">{name}</span>
            {time && <span className="blk-time">{time}</span>}
          </div>
        ) : (
          <div className="blk-body one">
            {name}
            {time &&
              (mode === 'one' ? (
                <span className="blk-time">
                  <span className="blk-sep" aria-hidden>
                    ·
                  </span>
                  {time}
                </span>
              ) : (
                <span className="blk-time end">
                  <span className="t-start">{t.start}</span>
                </span>
              ))}
          </div>
        )}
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
  const slotLabel = (a: SlotLabelContentArg) => {
    const ms = a.date.getTime()
    return h24 ? `${wall(ms).h}:00` : fmtTime(ms, false).replace(':00', '')
  }
  // The working window's boundaries: a line across the days and an emphasised gutter time.
  const edge = (ms: number) => {
    const min = Math.round(ms / 60_000)
    return min === cfg.workStart || min === cfg.workEnd
  }

  const toolbar = (
    <div className={mobile ? 'cal-bar' : 'cal-head'}>
      <Button variant="secondary" onClick={goToday}>
        Today
      </Button>
      <Button
        ref={viewBtn}
        variant="ghost"
        className="cal-view-btn"
        aria-haspopup="menu"
        aria-expanded={menu === 'view'}
        onClick={() => setMenu(menu === 'view' ? null : 'view')}
      >
        {viewLabel}
        <ChevronDown size={14} aria-hidden />
      </Button>
      <IconButton label="Previous" icon={<ChevronLeft size={16} />} onClick={() => api()?.prev()} />
      <IconButton label="Next" icon={<ChevronRight size={16} />} onClick={() => api()?.next()} />
      <span className="cal-range">
        {mobile && view === 'timeGridDay' ? shortDay(range.start + DAY / 2) : title}
      </span>
      {
        <IconButton
          ref={customBtn}
          className="cal-custom"
          label="Customize"
          aria-haspopup="dialog"
          aria-expanded={menu === 'custom'}
          icon={<SlidersHorizontal size={16} />}
          onClick={() => setMenu(menu === 'custom' ? null : 'custom')}
        />
      }
    </div>
  )

  /** A ghost opens a small menu that names the occurrence: open it, the series, or skip it. */
  function open(x: Pick<Ext, 'ghost' | 'itemId'>, at?: { x: number; y: number }) {
    if (x.ghost) {
      setGhostMenu({ g: x.ghost, x: at?.x ?? window.innerWidth / 2, y: at?.y ?? 200 })
    } else onOpen(x.itemId)
  }

  function openSeries(g: Ghost) {
    askSeriesFocus(g.headId, g)
    onOpen(g.headId)
  }

  return (
    <div className={`cal-wrap${dragging ? ' dragging-block' : ''}`}>
      {mobile ? toolbar : <PageHeader>{toolbar}</PageHeader>}
      {menu === 'view' && (
        <Menu label="View" anchor={viewBtn} items={viewItems} onClose={() => setMenu(null)} />
      )}
      {menu === 'custom' && <Customize anchor={customBtn} onClose={() => setMenu(null)} />}
      <div
        className="cal-main"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        style={{ '--cal-hour': `${hourPx}px` } as React.CSSProperties}
      >
        <div
          className="cal-body"
          ref={bodyRef}
          onMouseMove={touch ? undefined : hoverSlot}
          onMouseLeave={() => {
            if (hoverRef.current) hoverRef.current.style.display = 'none'
          }}
        >
          <FullCalendar
            ref={ref}
            plugins={[timeGridPlugin, dayGridPlugin, interactionPlugin, zonePlugin]}
            timeZone={cfg.timeZone}
            initialView={view}
            initialDate={startDay ?? undefined}
            views={{ timeGridFourDay: { type: 'timeGrid', duration: { days: 4 } } }}
            headerToolbar={false}
            height="100%"
            allDaySlot={hasAllDay}
            allDayContent="All day"
            firstDay={cfg.weekStart}
            weekends={cfg.showWeekends}
            businessHours={businessHours(cfg)}
            nowIndicator
            weekNumbers={cfg.showWeekNumbers && !(mobile && view === 'dayGridMonth')}
            weekNumberCalculation={weekNumber}
            weekNumberContent={(a) => <span className="wn">WN {a.num}</span>}
            navLinks={false}
            dayHeaders={view !== 'timeGridDay' || !mobile}
            dayMaxEvents
            eventDisplay="block"
            slotDuration="00:30:00"
            snapDuration="00:15:00"
            slotLabelInterval="01:00"
            slotLabelContent={slotLabel}
            slotLabelClassNames={(a) => (edge(a.time?.milliseconds ?? -1) ? ['wk-edge'] : [])}
            slotLaneClassNames={(a) => (edge(a.time?.milliseconds ?? -1) ? ['wk-edge'] : [])}
            scrollTime={scrollTime}
            slotEventOverlap={false}
            eventMinHeight={MIN_BLOCK_PX + EVENT_GAP_PX}
            eventShortHeight={28}
            selectable
            longPressDelay={TOUCH_HOLD_MS}
            selectLongPressDelay={TOUCH_HOLD_MS}
            eventLongPressDelay={TOUCH_HOLD_MS}
            selectMirror
            selectMinDistance={4}
            editable
            eventResizableFromStart={!touch}
            dayHeaderContent={(a) => {
              if (a.view.type === 'dayGridMonth') return a.text
              const w = wall(a.date.getTime())
              const weekend = w.wd === 0 || w.wd === 6
              const dow = a.date.toLocaleDateString('en-GB', {
                weekday: narrow ? 'short' : 'long',
                timeZone: cfg.timeZone,
              })
              return (
                <div className={`dh${a.isToday ? ' today' : ''}${weekend ? ' weekend' : ''}`}>
                  <span className="dow">{dow}</span>
                  <span className="dnum">
                    {narrow ? w.d : shortDay(a.date.getTime()).replace(/^\w+ /, '')}
                  </span>
                </div>
              )
            }}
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
              if (hit?.closest('button.stripe, .blk-more')) return
              const x = c.event.extendedProps as Ext
              if (mobile && !c.event.allDay && c.event.start && c.event.end) {
                const near = cluster(c.event)
                const ms = c.event.end.getTime() - c.event.start.getTime()
                if (near.length > 1 || (ms / 3_600_000) * hourPx <= 44) {
                  const s = Math.min(...near.map((e) => e.start!.getTime()))
                  const e = Math.max(...near.map((e) => e.end?.getTime() ?? 0))
                  setChooser({ title: fmtRange(s, e, h24), events: near })
                  return
                }
              }
              open(x, { x: c.jsEvent.clientX, y: c.jsEvent.clientY })
            }}
            eventDrop={(c) => moved(c, 'Moved task')}
            eventResize={(c) => moved(c, 'Resized task')}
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
        <Menu
          label="Status"
          anchor={{ x: statusMenu.x, y: statusMenu.y }}
          items={STATUSES.map((st) => ({
            label: sentence(st.label),
            dot: st.color,
            check: byId.get(statusMenu.id)?.status === st.key,
            onClick: () => void actions.setStatus(statusMenu.id, st.key),
          }))}
          onClose={() => setStatusMenu(null)}
        />
      )}
      {ghostMenu && (
        <Menu
          label={`${ghostMenu.g.name}, ${ghostLabel(ghostMenu.g)}`}
          anchor={{ x: ghostMenu.x, y: ghostMenu.y }}
          header={
            <div className="cal-ghost-head">
              <strong>{ghostMenu.g.name}</strong>
              <span>{ghostLabel(ghostMenu.g)}</span>
              <span className="cal-ghost-sub">Upcoming occurrence of a repeating task</span>
            </div>
          }
          items={[
            {
              label: 'Open this occurrence',
              onClick: () => void tracking.materialise(ghostMenu.g).then((i) => i && onOpen(i.id)),
            },
            { label: 'Open series', onClick: () => openSeries(ghostMenu.g) },
            {
              label: 'Skip this occurrence',
              onClick: () =>
                void skip({ ghost: ghostMenu.g }, ghostMenu.g.name, ghostMenu.g.start_at ?? 0),
            },
          ]}
          onClose={() => setGhostMenu(null)}
        />
      )}
      {scope && (
        <Dialog title={`Change “${scope.name}”`} size="confirm" onClose={scope.cancel}>
          <p className="cal-scope-text">
            Move to <strong>{scope.to}</strong>. This task repeats: which occurrences change?
          </p>
          <div className="cal-scope">
            <Button variant="secondary" onClick={() => scope.pick('one')}>
              This occurrence
            </Button>
            <Button variant="secondary" onClick={() => scope.pick('future')}>
              This and future occurrences
            </Button>
          </div>
        </Dialog>
      )}
      {chooser && (
        <Sheet
          label={`Tasks ${chooser.title}`}
          title={chooser.title}
          onClose={() => setChooser(null)}
        >
          <ul className="cal-chooser">
            {chooser.events.map((e) => {
              const x = e.extendedProps as Ext
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setChooser(null)
                      open(x)
                    }}
                  >
                    <span
                      className="cc-dot"
                      style={{ background: statusColor(x.status) }}
                      aria-hidden
                    />
                    <span className="cc-name">{e.title}</span>
                    <span className="cc-time">{x.range}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </Sheet>
      )}
      {itemMenu.node}
    </div>
  )
}

/** Customize (sliders): the calendar's view options, synced; formats live in Settings. */
function Customize({
  anchor,
  onClose,
}: {
  anchor: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const cfg = useSettings()
  const toggle = (
    k: 'showWeekends' | 'showWeekNumbers' | 'fadePast' | 'showRecurring',
    label: string,
  ) => (
    <label className="cz-row">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={cfg[k]}
        onChange={(e) => void saveSettings({ [k]: e.target.checked })}
      />
    </label>
  )
  return (
    <Popover label="Customize" anchor={anchor} onClose={onClose} className="cal-customize">
      <div className="cz">
        {toggle('showWeekends', 'Show weekends')}
        {toggle('showWeekNumbers', 'Show week numbers')}
        {toggle('fadePast', 'Fade past tasks')}
        {toggle('showRecurring', 'Show future recurring tasks')}
        <div className="cz-select">
          <Select
            label="Colour by"
            value={cfg.colorBy}
            options={COLOR_BY}
            onChange={(v) => void saveSettings({ colorBy: v as ColorBy })}
          />
        </div>
        <button
          type="button"
          className="cz-link"
          onClick={() => {
            onClose()
            window.dispatchEvent(new CustomEvent('block:go-settings', { detail: 'calendar' }))
          }}
        >
          Calendar settings
        </button>
      </div>
    </Popover>
  )
}
