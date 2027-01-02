import enGb from '@fullcalendar/core/locales/en-gb'
import { LONG_DAYS, SHORT_DAYS } from '../lib/dayFormat'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type TouchEvent,
} from 'react'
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
import {
  useContainers,
  useEntries,
  useIsMobile,
  useItems,
  useNow,
  usePersisted,
  useStatusColors,
} from '../app'
import { store } from '../data/store'
import { readStored } from '../lib/persist'
import { makeActions } from '../data/actions'
import {
  addDays,
  applyChange,
  blockLayout,
  blockTimes,
  dayKind,
  periodLabel,
  dayStart,
  dayTurned,
  DAY_VIEW,
  defaultCalendarView,
  fmtRange,
  fitHourPx,
  fmtTime,
  foldOf,
  foldTarget,
  itemSpan,
  markerEnd,
  markerTimes,
  parseZoom,
  reopenDate,
  slotRange,
  zoomPercent,
  shortDay,
  stepZoom,
  weekNumber,
  zoomLevel,
  zoomLevels,
  type BlockMode,
  type CalZoom,
  type Shown,
} from '../lib/calendar'
import { foldPill } from '../lib/foldPill'
import { blockHue, blockState, type BlockLook } from '../lib/colors'
import { statusLabel, statusPillColor } from '../lib/status'
import { holidayNote, holidayOn, type Holiday } from '../lib/holidays'
import type { Holidays } from '../lib/settings'
import { businessHours, minutesToClock, type ColorBy } from '../lib/settings'
import { saveSettings, useSettings } from '../data/settings'
import { calendarBus, type Action } from '../lib/shortcuts'
import { runningEntries } from '../lib/timer'
import { allDayLists, archivedIds, liveContainerIds, spaceOf } from '../lib/tree'
import { isTouchDevice } from '../lib/touch'
import { wall, wallToMs, zoneAddDays, zoneDayKey, zoneDayStart, zoneOffset } from '../lib/zone'
import { useRoute } from '../lib/useRoute'
import type { Item, Status } from '../lib/types'
import { useItemMenu } from './ItemMenu'
import { QuickCreate, type Range } from './QuickCreate'
import { useGhosts } from '../lib/useGhosts'
import type { Ghost } from '../data/tracking'
import { PageHeader } from './PageHeader'
import { BlockFace } from './BlockFace'
import { StatusStripe, useStatusMenu } from './StatusStripe'
import {
  Button,
  IconButton,
  Menu,
  Popover,
  Select,
  Sheet,
  TimeNav,
  ZoomBar,
  type MenuItem,
} from './controls'
import { CalendarDays, ChevronDown, Ellipsis, SlidersHorizontal } from './icons'

interface Props {
  onOpen: (itemId: string) => void
  onNotice: (msg: string) => void
  /**
   * The same calendar inside the Overview: one day, which the host's own TimeNav moves, narrowed
   * to what the host shows.
   */
  embed?: {
    day: number
    /** The host follows today: `day` is not a picked one and moves at midnight. */
    live: boolean
    onDay: (day: number) => void
    keeps: (containerId: string) => boolean
  }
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
  /** The block's hue `--h` (design A); CSS derives every state's colours from it. */
  hue: string
  look: BlockLook
  /** The exact status colour of the 6px stripe. */
  stripe: string
  /** A read-only preview of a recurring task's coming occurrence (clickup-behaviour 12). */
  ghost?: Ghost
  /** A single timed date drawn as a marker at its time (see `itemSpan`). */
  point?: 'start' | 'due'
  /** Synced from ClickUp. */
  synced?: boolean
  /** A bundled public holiday drawn as a chip in the All day band; never a task. */
  holiday?: Holiday
  /** Sort key: holidays come first in the All day band. */
  hol?: number
}

/** A stable object: a new `views` option on every render makes FullCalendar rebuild its views. */
const FC_VIEWS = {
  timeGridFourDay: { type: 'timeGrid', duration: { days: 4 } },
  timeGrid: { dayMaxEventRows: 3, dayMaxEvents: false },
}

/** Blocks of a column whose right side lies under a pill in the view band (px from view top). */
function underPill(
  col: HTMLElement,
  c: DOMRect,
  [from, to]: [number, number],
  viewTop: number,
  /** How far the pill reaches in from the column's right edge (px). */
  reach: number,
): HTMLElement[] {
  const grid = col.closest('.fc-timegrid-body')?.querySelector('.fc-timegrid-slots')
  const g = grid?.getBoundingClientRect()
  if (!g) return []
  const out: HTMLElement[] = []
  for (const h of col.querySelectorAll<HTMLElement>('.fc-timegrid-event-harness')) {
    const r = h.getBoundingClientRect()
    const top = r.top - g.top - viewTop
    const bottom = r.bottom - g.top - viewTop
    const el = h.querySelector<HTMLElement>('.blk')
    if (el && bottom > from && top < to && r.right > c.right - reach) out.push(el)
  }
  return out
}

/** The height of a fold pill (px), 44 on a phone; styles.css `.cal-fold` matches. */
const foldPillPx = () => (window.matchMedia('(max-width: 767px)').matches ? 44 : 32)
/** The narrowest a fold pill is drawn (px). */
const FOLD_PILL_MIN_W = 152

/** A fold pill: how many blocks of a day column lie above or below the visible grid. */
interface Fold {
  key: string
  side: 'above' | 'below'
  /** Right edge and top of the pill in the calendar body (px). */
  x: number
  y: number
  label: string
  /** The nearest hidden block's hue, and a dot hue per distinct colour when they differ. */
  hue: string
  dots: string[]
  /** The widest the pill may be: its column less 12px. */
  cap: number
  /** The hidden blocks' titles and times, one per line. */
  tip: string
  /** Scroll distance that brings the nearest hidden block 28px inside the edge. */
  by: number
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
const EVENT_GAP_PX = 2
/** The quick-create popover's width and about its height (B.8). */
const QC_WIDTH = 360
const QC_HEIGHT = 142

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
/** The event id of the placeholder of a task being created. */
const PENDING_ID = 'pending'
/** Drawn height of a stretch of time at `hourPx` (FullCalendar's gap below, 18px at least). */
const drawnPx = (a: number, b: number, hourPx: number) =>
  Math.max(MIN_BLOCK_PX, ((b - a) / 3_600_000) * hourPx - EVENT_GAP_PX)
const mins = (s: { start: number; end: number }) => (s.end - s.start) / 60_000
const sentence = (s: string) => s.charAt(0) + s.slice(1).toLowerCase()

/** The planner shows every block; only the Overview narrows it, to the space picked there. */
/** Puts the holiday of a day of Month in the tooltip of its number. */
function nameHoliday(day: HTMLElement, date: string, holidays: Holidays) {
  const number = day.querySelector('.fc-daygrid-day-number')
  const holiday = holidayOn(date, holidays)
  if (holiday) number?.setAttribute('title', holiday.label)
  else number?.removeAttribute('title')
}

export function CalendarView({ onOpen, onNotice, embed }: Props) {
  const mobile = useIsMobile()
  const ref = useRef<FullCalendar>(null)
  const containers = useContainers()
  const items = useItems()
  const statusColors = useStatusColors()
  const entries = useEntries()
  const cfg = useSettings()
  const h24 = cfg.timeFormat === '24h'
  const touch = useMemo(() => isTouchDevice((q) => window.matchMedia(q)), [])
  // The default view depends on the device (a day on a phone); only an explicit pick is kept,
  // per form factor, so the phone does not inherit the desktop's week.
  const [picked, pick] = usePersisted<ViewName>(
    mobile ? 'block.cal.view.phone' : 'block.cal.view.desktop',
    mobile ? defaultCalendarView(true) : readStored<ViewName>('block.cal.view', 'timeGridWeek'),
  )
  const [view, setView] = useState<ViewName>(embed ? 'timeGridDay' : picked)
  // The day last browsed, kept across reloads; empty while the window shows today.
  const [savedDay, saveDay] = usePersisted<number | null>('block.cal.day', null)
  const [startDay] = useState(savedDay)
  // Leaving the tab destroys FullCalendar; it is built again on what it last showed.
  const [shown, setShown] = useState<Shown | null>(null)
  const keeps = embed?.keeps
  /** The shown period (end exclusive) and whether it holds today: the TimeNav's state. */
  const [period, setPeriod] = useState(() => ({ start: Date.now(), end: Date.now(), here: true }))
  const [range, setRange] = useState(() => ({
    start: Date.now() - 7 * DAY,
    end: Date.now() + 14 * DAY,
  }))
  const [create, setCreate] = useState<{ x: number; y: number; range?: Range } | null>(null)
  /** The typed title of the task being created, shown live on its placeholder. */
  const [draft, setDraft] = useState('')
  /** The list the quick-create box shows (chosen or being looked at): the placeholder's colour. */
  const [listShown, setListShown] = useState<string | null>(null)
  /** A task just created: its placeholder stays until it exists, then it fades in (B.10). */
  const [fresh, setFresh] = useState<{ id: string; range: Range; name: string } | null>(null)
  const openTask = useRoute().taskId
  const [menu, setMenu] = useState<'view' | 'custom' | null>(null)
  const statusMenu = useStatusMenu()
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

  const allDay = useMemo(() => allDayLists(containers), [containers])
  /** The block in hand is over the All day row, where its list's tasks may not go. */
  const refused = useRef(false)
  const mayDrop = (at: { start: Date; end: Date; allDay: boolean }, e: EventApi | null) => {
    const item = byIdRef.current.get((e?.extendedProps as Partial<Ext> | undefined)?.itemId ?? '')
    const long = at.allDay || addDays(at.start.getTime(), 1) <= at.end.getTime()
    refused.current = !!item && long && !allDay.has(item.container_id)
    return !refused.current
  }
  const dropped = () => {
    setDragging(false)
    if (refused.current) onNotice('Only tasks in Tasks or Recurring can be all day')
    refused.current = false
  }

  // One uniform hour height. Fit (B.1): the standard day fills the grid exactly; under 20px
  // an hour the grid scrolls and opens at the window. The other levels are percentages of it,
  // or the whole day. The Overview keeps its own level.
  const win = DAY_VIEW
  const [storedZoom, storeZoom] = usePersisted<CalZoom>(
    embed ? 'block.home.zoom' : 'block.cal.zoom',
    'fit',
  )
  const chosen = parseZoom(storedZoom)
  /** The hour heights that put the standard day, or all 24 hours, in the grid. */
  const [gridPx, setGridPx] = useState({ fit: 56, day: 24 })
  const levels = zoomLevels(gridPx.fit, gridPx.day)
  const { zoom, px: hourPx } = zoomLevel(chosen, levels)
  const zoomPct = zoomPercent(hourPx, gridPx.fit)
  const canZoomOut = levels[0]!.zoom !== zoom
  const canZoomIn = levels.at(-1)!.zoom !== zoom
  /** The grid's vertical centre as a fraction of its height, kept in place across a zoom. */
  const zoomAnchor = useRef<number | null>(null)
  const step = useRef<(dir: 1 | -1 | 'fit') => void>(() => {})
  const bodyRef = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  const scrollTime = `${minutesToClock(win.from)}:00`

  const ghosts = useGhosts(range.start - DAY, range.end + DAY)
  const events = useMemo(() => {
    const lo = range.start - DAY
    const hi = range.end + DAY
    const px = (a: number, b: number) => drawnPx(a, b, hourPx)
    const stripeOf = (s: Status, item?: Item) =>
      item ? statusColors.colorOf(item) : statusPillColor(s)
    const base = (containerId: string, status: Status, item?: Item) => {
      const col = colors.get(containerId)
      if (!col) return null
      const by: ColorBy = cfg.colorBy
      if (by === 'status') return stripeOf(status, item)
      return by === 'list' ? (col.own ?? col.space) : col.space
    }
    const out = []
    for (const i of items) {
      if (i.deleted_at !== null || i.archived || !colors.has(i.container_id)) continue
      if (keeps && !keeps(i.container_id)) continue
      const span = itemSpan(i)
      if (span?.allDay && !allDay.has(i.container_id)) continue
      // A marker has no length: its own moment decides, not an exclusive end.
      if (!span || (span.point ? span.start < lo : span.end <= lo) || span.start >= hi) continue
      const timed = !span.allDay
      const end = span.point ? markerEnd(span.start) : span.end
      const running = runningItems.has(i.id)
      const look = blockState({
        pending: false,
        ghost: false,
        status: i.status,
        running,
        now: timed && span.start <= now && now < span.end,
        past: cfg.fadePast && span.end < now,
      })
      const ext: Ext = {
        itemId: i.id,
        status: i.status,
        mode: timed ? blockLayout(px(span.start, end), mins(span)) : 'tiny',
        running,
        flat: !timed,
        hue: blockHue(base(i.container_id, i.status, i)),
        stripe: statusColors.colorOf(i),
        look,
        startText: timed ? fmtTime(span.start, h24) : '',
        range: !timed
          ? ''
          : span.point
            ? markerTimes(span.start, span.point, h24).full
            : fmtRange(span.start, span.end, h24),
        ...(span.point ? { point: span.point } : {}),
        ...(i.clickup_id ? { synced: true } : {}),
      }
      out.push({
        id: i.id,
        title: i.name,
        start: new Date(span.start),
        end: new Date(end),
        allDay: span.allDay,
        classNames: ['blk-ev', ...(fresh?.id === i.id ? ['is-fresh'] : [])],
        extendedProps: ext,
      })
    }
    const today = dayStart(now)
    for (const g of cfg.showRecurring ? ghosts : []) {
      const head = byId.get(g.headId)
      const span = itemSpan(g)
      if (!head || !span || span.end < today || !colors.has(head.container_id)) continue
      if (keeps && !keeps(head.container_id)) continue
      const { start, allDay: flat } = span
      if (flat && !allDay.has(head.container_id)) continue
      const end = span.point ? markerEnd(start) : span.end
      const ext: Ext = {
        itemId: head.id,
        status: 'todo',
        mode: flat ? 'tiny' : blockLayout(px(start, end), mins(span)),
        running: false,
        flat,
        hue: blockHue(base(head.container_id, 'todo')),
        stripe: '#6E6E6E',
        look: blockState({
          pending: false,
          ghost: true,
          status: 'todo',
          running: false,
          now: false,
          past: cfg.fadePast && end < now,
        }),
        startText: flat ? '' : fmtTime(start, h24),
        range: flat
          ? ''
          : span.point
            ? markerTimes(start, span.point, h24).full
            : fmtRange(start, end, h24),
        ghost: g,
        ...(span.point ? { point: span.point } : {}),
      }
      out.push({
        id: `ghost:${g.key}`,
        title: g.name,
        start: new Date(start),
        end: new Date(end),
        allDay: flat,
        classNames: ['blk-ev', 'is-ghost'],
        // A preview cannot be dragged or resized; clicking it opens the real task.
        editable: false,
        extendedProps: ext,
      })
    }
    // Public holidays are chips in the All day band of Day and Week; they are never tasks.
    if (view.startsWith('timeGrid')) {
      for (let d = zoneDayStart(range.start, cfg.timeZone); d < range.end;) {
        const hol = holidayOn(zoneDayKey(d, cfg.timeZone), cfg.holidays)
        const next = zoneAddDays(d, 1, cfg.timeZone)
        if (hol) {
          out.push({
            id: `hol:${hol.date}`,
            title: hol.label,
            start: new Date(d),
            end: new Date(next),
            allDay: true,
            classNames: ['hol-ev'],
            editable: false,
            extendedProps: { holiday: hol, hol: 1 } as Partial<Ext>,
          })
        }
        d = next
      }
    }
    // The task being created (B.10): a grey placeholder from the drawn range until it exists.
    const held = create?.range ?? (fresh && !byId.has(fresh.id) ? fresh.range : null)
    if (held) {
      out.push({
        id: PENDING_ID,
        title: (create ? draft : fresh?.name)?.trim() || 'New task',
        start: new Date(held.start),
        end: new Date(held.end),
        allDay: held.allDay,
        classNames: ['blk-ev', 'is-pending'],
        // No list yet: a neutral placeholder. With one: a normal block of its colour (C12).
        extendedProps: (listShown
          ? {
              look: 'future',
              hue: blockHue(base(listShown, 'todo')),
              stripe: statusPillColor('todo'),
            }
          : {}) as Partial<Ext>,
      })
    }
    return out
  }, [
    ghosts,
    items,
    statusColors,
    byId,
    colors,
    allDay,
    range,
    cfg,
    h24,
    now,
    runningItems,
    hourPx,
    create,
    draft,
    fresh,
    view,
    listShown,
    keeps,
  ])
  // Day and Week always show the All day band, with or without all-day items.
  const hasAllDay = true
  const kindOf = (at: number) =>
    dayKind(wall(at, cfg.timeZone).wd, !!holidayOn(zoneDayKey(at, cfg.timeZone), cfg.holidays))
  // Month's cells are named as they are made; the choice of holidays may come or change later.
  useEffect(() => {
    const days = bodyRef.current?.querySelectorAll<HTMLElement>('.fc-daygrid-day[data-date]') ?? []
    for (const day of days) nameHoliday(day, day.dataset.date!, cfg.holidays)
  }, [cfg.holidays])
  const [holidayAt, setHolidayAt] = useState<{ h: Holiday; x: number; y: number } | null>(null)
  const uncovered = view.startsWith('timeGrid')
    ? holidayNote(
        zoneDayKey(range.start, cfg.timeZone),
        zoneDayKey(range.end - 1, cfg.timeZone),
        cfg.holidays,
      )
    : null

  const api = () => ref.current?.getApi()
  const changeView = (v: ViewName, owner = true) => {
    api()?.changeView(v)
    setView(v)
    if (owner) pick(v)
  }
  /**
   * `Today`: the current range. Fit returns to the window's top unless now is outside it; the
   * other levels scroll the now-line into view.
   */
  const goToday = () => {
    api()?.today()
    const w = wall(Date.now())
    const nowMin = w.h * 60 + w.min
    if (zoom === 'fit' && nowMin >= win.from && nowMin <= win.to) {
      requestAnimationFrame(() => scrollToMin(win.from))
      return
    }
    requestAnimationFrame(() => scrollToMin(Math.max(0, nowMin - 60)))
  }
  // A window crossing the phone breakpoint takes that form factor's view.
  const lastMobile = useRef(mobile)
  useEffect(() => {
    if (lastMobile.current === mobile) return
    lastMobile.current = mobile
    if (embed) return
    changeView(picked, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobile])

  const embedDay = embed?.day
  const embedLive = embed?.live
  // Nothing moves under a drag, a create form or an open popover: afterwards.
  const busy =
    dragging || !!(create || menu || chooser || holidayAt || itemMenu.node || statusMenu.node)
  // The DOM knows the rest: a range being drawn, and layers other components own.
  const inHand = () =>
    busy || !!document.querySelector('.fc-event-mirror, .fc-highlight, [data-layer], .pop')
  useEffect(() => {
    const cal = api()
    if (!cal || embedDay === undefined || (embedLive && inHand())) return
    // A live day is asked from the clock: the host's may be from before the tab was left.
    const day = embedLive ? dayStart(Date.now()) : embedDay
    if (dayStart(cal.getDate().getTime()) === day) return
    // After React's commit: FullCalendar renders synchronously, which React rejects inside one.
    queueMicrotask(() => cal.gotoDate(day))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [embedDay, embedLive, busy, now])
  // A new day: a period that held the old today moves on, one picked elsewhere stays. The
  // minute tick notices; a phone app coming back does not wait for it.
  useEffect(() => {
    const roll = () => {
      const cal = api()
      const at = Date.now()
      if (embed || !cal || !shown || shown.today === dayStart(at) || inHand()) return
      const { currentStart, currentEnd } = cal.view
      const here = dayTurned(shown, at) || (+currentStart <= at && at < +currentEnd)
      setShown({ ...shown, here, today: dayStart(at) })
      setPeriod((p) => ({ ...p, here }))
      if (shown.here) queueMicrotask(() => cal.gotoDate(at))
    }
    roll()
    document.addEventListener('visibilitychange', roll)
    return () => document.removeEventListener('visibilitychange', roll)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now, busy, shown])
  const today = useRef(goToday)
  today.current = goToday
  useEffect(
    () =>
      calendarBus.on((a) => {
        const v = ACTION_VIEW[a]
        if (v) {
          if (!embed) changeView(v)
        } else if (a === 'cal-next') api()?.next()
        else if (a === 'cal-prev') api()?.prev()
        else if (a === 'cal-today') today.current()
        else if (a === 'cal-zoom-in') step.current(1)
        else if (a === 'cal-zoom-out') step.current(-1)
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

  // FullCalendar only re-measures on window resize: follow the container and the grid's
  // scroller (an all-day row shrinks it), and size the Fit hour from the scroller's height.
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    const measure = () => {
      api()?.updateSize()
      const days =
        view === 'timeGridDay' ? 1 : view === 'timeGridFourDay' ? 4 : cfg.showWeekends ? 7 : 5
      setNarrow((el.clientWidth - 64) / days < 84)
      const scroller = gridEls()?.scroller
      if (!scroller?.clientHeight) return
      // While the phone's header is away the grid is taller; Fit keeps its hours, so the
      // page under the finger never changes size.
      const head = document.querySelector('.app-head')
      if (head && head.getBoundingClientRect().top < 0) return
      const h = scroller.clientHeight
      const fit = fitHourPx(h, win.from, win.to)
      const day = h / 24
      setGridPx((cur) =>
        Math.abs(cur.fit - fit) < 0.01 && Math.abs(cur.day - day) < 0.01 ? cur : { fit, day },
      )
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const scroller = gridEls()?.scroller
    if (scroller) ro.observe(scroller)
    measure()
    return () => ro.disconnect()
  }, [view, cfg.showWeekends, win.from, win.to, mobile, hasAllDay])
  /** The minute of day at the grid's top; it outlives the grid when the tab is left. */
  const topMin = useRef<number | null>(null)
  const placedFor = useRef<{ zoom: CalZoom; from: number } | null>(null)
  // A new zoom level or standard day opens at the window's top (a zoom step keeps the time at
  // the grid's vertical centre). Anything else (the grid built again or resized) keeps the time.
  useEffect(() => {
    api()?.updateSize()
    const frac = zoomAnchor.current
    zoomAnchor.current = null
    const was = placedFor.current
    placedFor.current = { zoom: chosen, from: win.from }
    const grid = gridEls()
    if (frac !== null && grid) {
      pin.current = null
      const centre = grid.scroller.getBoundingClientRect().top + grid.scroller.clientHeight / 2
      const rect = grid.slots.getBoundingClientRect()
      grid.scroller.scrollTop += rect.top + frac * rect.height - centre
      topMin.current = minuteAtTop(grid)
      fitTop.current = null
      markFit()
      return
    }
    const same = was?.zoom === chosen && was.from === win.from
    scrollToMin((same ? topMin.current : null) ?? (zoom === 'day' ? 0 : win.from))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen, hourPx, win.from])
  function gridEls() {
    const slots = bodyRef.current?.querySelector<HTMLElement>('.fc-timegrid-slots')
    const scroller = slots?.closest<HTMLElement>('.fc-scroller')
    return slots && scroller ? { slots, scroller } : null
  }
  function minuteAtTop({ slots, scroller }: { slots: HTMLElement; scroller: HTMLElement }) {
    const g = slots.getBoundingClientRect()
    return ((scroller.getBoundingClientRect().top - g.top) / g.height) * 1440
  }
  /** Puts minute `min` of the day at the grid's top edge, exactly (Fit's gaps stay equal). */
  function scrollToMin(min: number) {
    const grid = gridEls()
    if (!grid) return
    const sc = grid.scroller.getBoundingClientRect()
    // The drawn line itself where there is one: row heights round to the layout unit.
    const lane = grid.slots.querySelector(
      `td.fc-timegrid-slot-lane[data-time="${minutesToClock(min)}:00"]`,
    )
    const y = lane
      ? lane.getBoundingClientRect().top - sc.top
      : grid.slots.getBoundingClientRect().top - sc.top + (min / 60) * hourPx
    // In Fit what the rounding leaves over is split between the top and bottom gaps.
    const spare =
      zoom === 'fit' && min === win.from
        ? (grid.scroller.clientHeight - ((win.to - win.from) / 60) * hourPx) / 2
        : 0
    grid.scroller.scrollTop = Math.round(grid.scroller.scrollTop + y - Math.max(0, spare))
    pin.current = min
    topMin.current = min
    fitTop.current = zoom === 'fit' && min === win.from ? grid.scroller.scrollTop : null
    markFit()
  }
  /**
   * The minute last placed at the grid's top, held until the user scrolls: FullCalendar
   * restores its old scroll position after it rebuilds the grid (an all-day row comes or
   * goes), which would undo Fit's equal gaps.
   */
  const pin = useRef<number | null>(null)
  /** The scroll position of Fit's window top: only there the edge labels hang off their lines. */
  const fitTop = useRef<number | null>(null)
  function markFit() {
    const sc = gridEls()?.scroller
    const at = !!sc && fitTop.current !== null && Math.abs(sc.scrollTop - fitTop.current) <= 1
    bodyRef.current?.classList.toggle('at-fit', at)
  }
  /** Remembers where the user scrolled to. */
  function scrolled() {
    markFit()
    const grid = gridEls()
    if (!grid?.scroller.clientHeight) return
    const atFit = bodyRef.current?.classList.contains('at-fit')
    topMin.current = atFit ? win.from : minuteAtTop(grid)
  }
  const mark = useRef(scrolled)
  mark.current = scrolled
  const place = useRef(scrollToMin)
  place.current = scrollToMin
  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    const release = () => (pin.current = null)
    const onScroll = (e: Event) => {
      const at = pin.current
      if (at !== null && (e.target as Element).matches?.('.fc-scroller')) place.current(at)
      else mark.current()
    }
    const input = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    for (const t of input) body.addEventListener(t, release, { passive: true })
    body.addEventListener('scroll', onScroll, true)
    return () => {
      for (const t of input) body.removeEventListener(t, release)
      body.removeEventListener('scroll', onScroll, true)
    }
  }, [])
  step.current = (dir) => {
    if (view === 'dayGridMonth') return
    const next = dir === 'fit' ? 'fit' : stepZoom(zoom, dir, levels)
    // Choosing Fit always returns to the window's top, also when already in Fit.
    if (next === 'fit' && zoom === 'fit') {
      scrollToMin(win.from)
      return
    }
    if (next === zoom) return
    const grid = gridEls()
    if (grid && next !== 'fit') {
      const centre = grid.scroller.getBoundingClientRect().top + grid.scroller.clientHeight / 2
      const rect = grid.slots.getBoundingClientRect()
      zoomAnchor.current = (centre - rect.top) / rect.height
    }
    storeZoom(next)
  }

  // The quick-create popover sits 8px right of the day column, top aligned with the
  // placeholder, else left of it; it never covers the placeholder (B.8). A phone uses a sheet,
  // with the placeholder scrolled into view above it.
  const [qcAt, setQcAt] = useState<{ left: number; top: number } | null>(null)
  const held = create?.range
  const createKey = held ? `${held.start}:${held.end}:${held.allDay}` : ''
  useLayoutEffect(() => {
    if (!createKey) {
      setQcAt(null)
      return
    }
    const id = requestAnimationFrame(() => {
      const ev = bodyRef.current?.querySelector<HTMLElement>('.fc-event.is-pending')
      if (!ev) return
      const r = ev.getBoundingClientRect()
      if (mobile) {
        const sheet = document.querySelector<HTMLElement>('.qc')?.getBoundingClientRect()
        const scroller = ev.closest<HTMLElement>('.fc-scroller')
        if (sheet && scroller && r.bottom > sheet.top - 8) {
          scroller.scrollTop += Math.min(r.bottom - sheet.top + 8, r.top - 8)
        }
        return
      }
      const col =
        ev.closest<HTMLElement>('.fc-timegrid-col, .fc-daygrid-day')?.getBoundingClientRect() ?? r
      const W = window.innerWidth
      const fits = (l: number) => l >= 8 && l + QC_WIDTH <= W - 8
      const left = [col.right + 8, col.left - 8 - QC_WIDTH, r.right + 8, r.left - 8 - QC_WIDTH]
        .filter(fits)
        .at(0)
      if (left !== undefined) setQcAt({ left, top: r.top })
      else {
        // A day wide column: below the placeholder, or above it when there is no room.
        const below = r.bottom + 8 + QC_HEIGHT <= window.innerHeight
        setQcAt({ left: W - 8 - QC_WIDTH, top: below ? r.bottom + 8 : r.top - 8 - QC_HEIGHT })
      }
    })
    return () => cancelAnimationFrame(id)
  }, [createKey, mobile, hourPx])
  // A created task fades in from its placeholder; the mark goes once it has played.
  useEffect(() => {
    if (!fresh) return
    const t = setTimeout(() => setFresh(null), byId.has(fresh.id) ? 400 : 5000)
    return () => clearTimeout(t)
  }, [fresh, byId])

  // Fold pills (B.1): per day column, the blocks above or below the visible grid.
  const [folds, setFolds] = useState<Fold[]>([])
  const foldsKey = useRef('')
  const updateFolds = useCallback(() => {
    const body = bodyRef.current
    const slots = body?.querySelector<HTMLElement>('.fc-timegrid-slots')
    const scroller = slots?.closest<HTMLElement>('.fc-scroller')
    const out: Fold[] = []
    const hit = new Set<HTMLElement>()
    if (body && slots && scroller) {
      const b = body.getBoundingClientRect()
      const sc = scroller.getBoundingClientRect()
      const g = slots.getBoundingClientRect()
      const viewTop = sc.top - g.top
      const h = scroller.clientHeight
      const FOLD_PILL_PX = foldPillPx()
      for (const col of body.querySelectorAll<HTMLElement>('.fc-timegrid-col[data-date]')) {
        const c = col.getBoundingClientRect()
        const blocks = [...col.querySelectorAll<HTMLElement>('.fc-timegrid-event-harness')]
          .filter((el) => !el.querySelector('.fc-event-mirror, .is-pending'))
          .map((el) => {
            const r = el.getBoundingClientRect()
            const blk = el.querySelector<HTMLElement>('.blk')
            const tip = blk?.getAttribute('data-tip') ?? ''
            const hue = blk?.style.getPropertyValue('--h').trim() ?? ''
            const stripe = blk?.getAttribute('data-stripe') ?? ''
            const past = blk?.hasAttribute('data-past') ?? false
            return { top: r.top - g.top, bottom: r.bottom - g.top, tip, hue, stripe, past }
          })
        const f = foldOf(blocks, viewTop, viewTop + h)
        for (const side of ['above', 'below'] as const) {
          const list = f[side]
          if (!list.length) continue
          // The pill's band is fixed at the edge; a block under it gives way (vertical test only,
          // so the padding it gets can never switch the class off again).
          const band: [number, number] =
            side === 'above' ? [6, 6 + FOLD_PILL_PX] : [h - 6 - FOLD_PILL_PX, h - 6]
          // Nearest block first: the one the pill scrolls to.
          const nearest = [...list].sort((a, b) =>
            side === 'above' ? b.top - a.top : a.top - b.top,
          )
          const pill = foldPill(side, nearest, c.width - 12)
          // At least 152px wide, at most the column less 12px (styles.css `.cal-fold`).
          const reach = Math.min(
            Math.max(FOLD_PILL_MIN_W, Math.ceil(pill.text.length * 7.4 + 44)),
            c.width - 12,
          )
          const under = underPill(col, c, band, viewTop, reach)
          for (const el of under) {
            hit.add(el)
            el.style.setProperty('--under', `${reach}px`)
          }
          out.push({
            key: `${col.dataset.date}-${side}`,
            side,
            x: Math.round(c.right - b.left - 6),
            y: Math.round(
              side === 'above' ? sc.top - b.top + 6 : sc.top - b.top + h - 6 - FOLD_PILL_PX,
            ),
            label: pill.text,
            hue: pill.hue,
            dots: pill.dots,
            cap: Math.max(0, Math.floor(c.width - 12)),
            tip: list.map((l) => l.tip).join('\n'),
            by: foldTarget(list, side, h) - viewTop,
          })
        }
      }
    }
    for (const el of body?.querySelectorAll<HTMLElement>('.blk.under-pill') ?? [])
      if (!hit.has(el)) el.classList.remove('under-pill')
    for (const el of hit) el.classList.add('under-pill')
    const key = JSON.stringify(out)
    if (key === foldsKey.current) return
    foldsKey.current = key
    setFolds(out)
  }, [])
  useEffect(() => {
    const scroller = gridEls()?.scroller
    let frame = 0
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(updateFolds)
    }
    later()
    scroller?.addEventListener('scroll', later, { passive: true })
    window.addEventListener('resize', later)
    return () => {
      cancelAnimationFrame(frame)
      scroller?.removeEventListener('scroll', later)
      window.removeEventListener('resize', later)
    }
  })
  /** Scrolls the grid by `by` pixels in 200ms (a jump under reduced motion). */
  const glide = (by: number) => {
    const scroller = gridEls()?.scroller
    if (!scroller) return
    pin.current = null
    const from = scroller.scrollTop
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      scroller.scrollTop = from + by
      return
    }
    const t0 = performance.now()
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / 200)
      scroller.scrollTop = from + by * (1 - (1 - k) ** 3)
      if (k < 1) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }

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

  const moved = (c: { event: EventApi; revert: () => void }, label: string) => {
    const x = c.event.extendedProps as Ext
    const start = c.event.start?.getTime() ?? null
    const end = c.event.end?.getTime() ?? null
    if (start === null) return
    if (x.ghost) return c.revert()
    const item = byIdRef.current.get(x.itemId)
    const old = item && itemSpan(item)
    if (!item || !old) return
    // A recurring task is one task: moving it moves the task (and so its previews).
    void actions.setDates(
      item.id,
      applyChange(item, { start, end, allDay: c.event.allDay }, old),
      label,
    )
  }

  const openCreate = (x: number, y: number, r?: Range) => {
    setDraft('')
    setListShown(null)
    setCreate({ x, y, range: r })
  }
  /** When the last popover was closed by a click outside it (that click opens nothing). */
  const closedAt = useRef(0)
  /** When a range was last drawn by dragging (or by a long press). */
  const drawnAt = useRef(0)
  /** The placeholder moved or resized while the popover is open: the popover's time follows. */
  const reshape = (c: { event: EventApi }) => {
    const start = c.event.start?.getTime()
    if (start === undefined) return
    const end = c.event.end?.getTime() ?? start + (c.event.allDay ? DAY : 3_600_000)
    setCreate((cur) => cur && { ...cur, range: { start, end, allDay: c.event.allDay } })
  }

  const openItemMenu = (x: Ext, px: number, py: number) => {
    // A preview is read-only: no status or date actions on it.
    if (x.ghost) return
    const item = byIdRef.current.get(x.itemId)
    if (!item) return
    itemMenu.open(item, px, py, statusMenu.items(item.id))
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
      .filter((e) => e.id !== PENDING_ID && !e.allDay && e.start)
      .filter((e) => dayStart(e.start!.getTime()) === day)
      .filter((e) => {
        const [s, end] = reach(e)
        return s < e0 && end > s0
      })
      .sort((a, b) => a.start!.getTime() - b.start!.getTime())
  }

  const content = (arg: EventContentArg) => {
    const x = arg.event.extendedProps as Partial<Ext>
    if (x.holiday) {
      return (
        <div className="hol" title={`${x.holiday.label}, public holiday`}>
          <CalendarDays size={12} aria-hidden />
          <span className="hol-name">{x.holiday.label}</span>
        </div>
      )
    }
    // The task being created, and FullCalendar's preview of a range being drawn: grey (B.10).
    const pending = !x.itemId
    const look: BlockLook = x.look ?? 'pending'
    const flat = arg.event.allDay
    const title = pending ? draft.trim() || arg.event.title || 'New task' : arg.event.title
    // Times come from the event being drawn, so a drag preview reads its new time live.
    const start = arg.event.start?.getTime() ?? 0
    const end = arg.event.end?.getTime() ?? start
    const t = flat
      ? null
      : // Being resized, a marker reads the length it is about to get.
        x.point && end === markerEnd(start)
        ? markerTimes(start, x.point, h24)
        : blockTimes(start, end, arg.isStart, h24)
    // A day's part of a block that crosses midnight is sized by that part.
    const segStart = arg.isStart ? start : dayStart(end)
    const segEnd = arg.isEnd ? end : addDays(dayStart(start), 1)
    const mode: BlockMode = flat
      ? 'tiny'
      : blockLayout(drawnPx(segStart, segEnd, hourPx), (end - start) / 60_000)
    const status = x.status ?? 'todo'
    const more = mode !== 'tiny' && !touch && !pending && (
      <button
        type="button"
        className="blk-more"
        aria-label={`Actions for ${title}`}
        title="Actions"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          const r = e.currentTarget.getBoundingClientRect()
          openItemMenu(x as Ext, r.left, r.bottom + 4)
        }}
      >
        <Ellipsis size={14} />
      </button>
    )
    // A preview has no status of its own yet: its bar opens the task, like the rest of the block.
    const stripe = (
      <StatusStripe
        status={status}
        onOpen={pending || x.ghost ? null : (px, py) => statusMenu.open(x.itemId!, px, py)}
      />
    )
    const tip = [
      title,
      t?.full,
      status === 'cancelled' ? 'Cancelled' : '',
      x.synced && 'from ClickUp',
    ]
      .filter(Boolean)
      .join(', ')
    const selected = !pending && openTask !== null && openTask === x.itemId && !x.ghost
    return (
      <BlockFace
        look={look}
        mode={mode}
        hue={x.hue}
        stripeColor={x.stripe}
        title={title}
        status={status}
        t={t}
        ghost={!!x.ghost}
        synced={x.synced}
        flat={flat}
        selected={selected}
        tip={tip}
        showTitle={!dragging && !pending}
        ariaLabel={[title, t?.full, pending ? 'New task' : sentence(statusLabel(status))]
          .filter(Boolean)
          .join(', ')}
        stripe={stripe}
        more={more}
      />
    )
  }

  const viewItems: MenuItem[] = (embed ? [] : VIEWS).map(([v, label, key]) => ({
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
  // The working hours' boundaries: a line across the days and an emphasised gutter time.
  const edge = (ms: number) => {
    const min = Math.round(ms / 60_000)
    return min === cfg.workStart || min === cfg.workEnd
  }
  // In Fit the window's first label sits below its line and its last one above, so both show.
  const labelClass = (ms: number) => {
    const min = Math.round(ms / 60_000)
    return [
      ...(edge(ms) ? ['wk-edge'] : []),
      ...(zoom === 'fit' && min === win.from ? ['lbl-first'] : []),
      ...(zoom === 'fit' && min === win.to ? ['lbl-last'] : []),
    ]
  }

  const unit = view === 'dayGridMonth' ? 'month' : view === 'timeGridDay' ? 'day' : 'week'
  // The frame (design-r8 B): time left, view and display options right.
  const timeNav = (
    <TimeNav
      label={periodLabel(view, period.start, period.end)}
      shortLabel={periodLabel(view, period.start, period.end, Date.now(), true)}
      week={cfg.showWeekNumbers ? `WK ${weekNumber(new Date(period.start))}` : undefined}
      isCurrent={period.here}
      onPrev={() => api()?.prev()}
      onNext={() => api()?.next()}
      onToday={goToday}
      prevLabel={`Previous ${unit}`}
      nextLabel={`Next ${unit}`}
      day={zoneDayKey(period.start + (view === 'dayGridMonth' ? 15 * DAY : 0), cfg.timeZone)}
      onPickDay={(d) => api()?.gotoDate(d)}
    />
  )
  const zoomBar = !mobile && view !== 'dayGridMonth' && (
    <ZoomBar
      fit={zoom === 'fit'}
      percent={zoomPct}
      onZoomOut={() => step.current(-1)}
      onZoomIn={() => step.current(1)}
      onFit={() => step.current('fit')}
      canZoomOut={canZoomOut}
      canZoomIn={canZoomIn}
    />
  )

  const barActions = mobile ? (
    // Phones: one display button; its sheet holds the view, zoom and display options.
    <IconButton
      ref={viewBtn}
      label="Display"
      aria-haspopup="menu"
      aria-expanded={menu === 'view'}
      icon={<SlidersHorizontal size={18} />}
      onClick={() => setMenu(menu === 'view' ? null : 'view')}
    />
  ) : (
    <>
      {zoomBar}
      {!embed && (
        <Button
          ref={viewBtn}
          variant="secondary"
          className="cal-view-btn"
          aria-haspopup="menu"
          aria-expanded={menu === 'view'}
          onClick={() => setMenu(menu === 'view' ? null : 'view')}
        >
          {viewLabel}
          <ChevronDown size={14} aria-hidden />
        </Button>
      )}
      <IconButton
        ref={customBtn}
        className="cal-custom"
        label="Display options"
        aria-haspopup="dialog"
        aria-expanded={menu === 'custom'}
        icon={<SlidersHorizontal size={16} />}
        onClick={() => setMenu(menu === 'custom' ? null : 'custom')}
      />
    </>
  )
  /** A block opens its task; a preview opens the real recurring task (ClickUp). */
  function open(x: Pick<Ext, 'ghost' | 'itemId'>) {
    onOpen(x.ghost ? x.ghost.headId : x.itemId)
  }

  return (
    <div className={`cal-wrap${dragging ? ' dragging-block' : ''}`}>
      <PageHeader time={embed ? undefined : timeNav} actions={barActions} />
      {menu === 'view' && (
        <Menu
          label={mobile ? 'Display' : 'View'}
          anchor={viewBtn}
          items={
            mobile
              ? [
                  ...viewItems,
                  {
                    label: 'Display options',
                    sep: true,
                    icon: <SlidersHorizontal size={16} />,
                    onClick: () => setMenu('custom'),
                  },
                ]
              : viewItems
          }
          onClose={() => setMenu(null)}
          header={
            mobile && view !== 'dayGridMonth' ? (
              <div className="cal-zoom-row">
                <span>Zoom</span>
                <ZoomBar
                  fit={zoom === 'fit'}
                  percent={zoomPct}
                  onZoomOut={() => step.current(-1)}
                  onZoomIn={() => step.current(1)}
                  onFit={() => step.current('fit')}
                  canZoomOut={canZoomOut}
                  canZoomIn={canZoomIn}
                  large
                />
              </div>
            ) : undefined
          }
        />
      )}
      {menu === 'custom' && (
        <Customize anchor={mobile ? viewBtn : customBtn} onClose={() => setMenu(null)} />
      )}
      {uncovered && <p className="cal-note">{uncovered}</p>}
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
            initialDate={
              embed
                ? embed.live
                  ? undefined
                  : embed.day
                : shown
                  ? reopenDate(shown, Date.now())
                  : (startDay ?? undefined)
            }
            headerToolbar={false}
            height="100%"
            allDaySlot={hasAllDay}
            allDayContent="All day"
            locale={enGb}
            firstDay={cfg.weekStart}
            weekends={cfg.showWeekends}
            businessHours={businessHours(cfg)}
            nowIndicator
            weekNumbers={cfg.showWeekNumbers && !(mobile && view === 'dayGridMonth')}
            weekNumberCalculation={weekNumber}
            weekNumberContent={(a) => (
              <span className="wn" aria-label={`Week ${a.num}`}>
                <span className="wn-k">WK</span>
                <span className="wn-n">{a.num}</span>
              </span>
            )}
            navLinks={false}
            // One day needs no header: the toolbar names it.
            dayHeaders={view !== 'timeGridDay'}
            dayMaxEvents
            eventOrder="-hol,start,-duration,allDay,title"
            views={FC_VIEWS}
            eventDisplay="block"
            slotDuration="00:30:00"
            snapDuration="00:15:00"
            // A click with a slightly moving hand is a click, not a drag.
            eventDragMinDistance={8}
            slotLabelInterval="01:00"
            slotLabelContent={slotLabel}
            slotLabelClassNames={(a) => labelClass(a.time?.milliseconds ?? -1)}
            slotLaneClassNames={(a) => (edge(a.time?.milliseconds ?? -1) ? ['wk-edge'] : [])}
            scrollTime={scrollTime}
            // The calendar places the grid itself (scrollToMin): FullCalendar's own reset on a
            // new range uses its stale row positions after an hour height change.
            scrollTimeReset={false}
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
            eventResizableFromStart={false}
            // Month colours its day numbers the way the Day and Week headers do.
            dayCellClassNames={(a) => {
              const kind = kindOf(a.date.getTime())
              return kind ? [`day-${kind}`] : []
            }}
            dayCellDidMount={(a) =>
              nameHoliday(a.el, zoneDayKey(a.date.getTime(), cfg.timeZone), cfg.holidays)
            }
            dayHeaderContent={(a) => {
              if (a.view.type === 'dayGridMonth')
                return <span className={`dow ${dayKind(a.dow, false)}`}>{a.text}</span>
              const w = wall(a.date.getTime(), cfg.timeZone)
              const dow = (narrow ? SHORT_DAYS : LONG_DAYS)[w.wd]
              const hol = holidayOn(zoneDayKey(a.date.getTime(), cfg.timeZone), cfg.holidays)
              const kind = kindOf(a.date.getTime())
              return (
                <div
                  className={`dh${a.isToday ? ' today' : ''}${kind && ` ${kind}`}`}
                  aria-current={a.isToday ? 'date' : undefined}
                  title={hol?.label}
                >
                  <span className="dow">{dow}</span>
                  {/* Today: the day number in an accent outline (design-r8 C4). */}
                  <span className="dnum">
                    <span className="dday">{w.d}</span>
                    {!narrow && shortDay(a.date.getTime()).replace(/^\w+ \d+/, '')}
                  </span>
                  {a.isToday && <span className="sr-only">Today</span>}
                </div>
              )
            }}
            events={events}
            eventContent={content}
            eventDidMount={mountEvent}
            datesSet={(a: DatesSetArg) => {
              setRange({ start: a.start.getTime(), end: a.end.getTime() })
              const today = Date.now()
              const here =
                a.view.currentStart.getTime() <= today && today < a.view.currentEnd.getTime()
              setPeriod({ start: a.start.getTime(), end: a.end.getTime(), here })
              const at = a.view.currentStart.getTime()
              setShown({ date: a.view.calendar.getDate().getTime(), here, today: dayStart(today) })
              const day = here ? null : at
              if (embed) {
                if (at !== (embed.live ? dayStart(today) : embed.day)) embed.onDay(at)
              } else if (day !== savedDay) saveDay(day)
              if (a.view.type !== view) setView(a.view.type as ViewName)
            }}
            select={(s) => {
              drawnAt.current = Date.now()
              const pe = s.jsEvent
              openCreate(pe?.clientX ?? 200, pe?.clientY ?? 200, {
                start: s.start.getTime(),
                end: s.end.getTime(),
                allDay: s.allDay,
              })
              // The placeholder event takes over from FullCalendar's preview, in the same place.
              api()?.unselect()
            }}
            dateClick={(c) => {
              // The click that closed the popover does not open a new one.
              if (Date.now() - closedAt.current < 600) return
              // A drag inside one 15-minute slot is also a click: the drawn range stands.
              if (Date.now() - drawnAt.current < 100) return
              const t = c.date.getTime()
              // The slot under the pointer, as the hover highlight showed it (design-r8 C10).
              openCreate(c.jsEvent.clientX, c.jsEvent.clientY, slotRange(t, c.allDay))
            }}
            eventClick={(c) => {
              if (c.event.id === PENDING_ID) return
              const hol = (c.event.extendedProps as Partial<Ext>).holiday
              if (hol) {
                const r = (c.el as HTMLElement).getBoundingClientRect()
                setHolidayAt({ h: hol, x: r.left, y: r.bottom + 4 })
                return
              }
              // The status stripe and the actions button handle their own clicks.
              const hit = c.jsEvent.target as HTMLElement | null
              if (hit?.closest('button.stripe, .blk-more')) return
              const x = c.event.extendedProps as Ext
              if (mobile && !c.event.allDay && c.event.start && c.event.end) {
                const near = cluster(c.event)
                const ms = c.event.end.getTime() - c.event.start.getTime()
                if (near.length > 1 || (ms / 3_600_000) * hourPx <= 44) {
                  const s = Math.min(...near.map((e) => e.start!.getTime()))
                  // A marker ends where it starts (it is drawn a quarter hour long).
                  const endOf = (e: EventApi) =>
                    (e.extendedProps as Ext).point ? e.start!.getTime() : (e.end?.getTime() ?? 0)
                  const e = Math.max(...near.map(endOf))
                  setChooser({
                    title: e > s ? fmtRange(s, e, h24) : fmtTime(s, h24),
                    events: near,
                  })
                  return
                }
              }
              open(x)
            }}
            eventDrop={(c) => (c.event.id === PENDING_ID ? reshape(c) : moved(c, 'Moved task'))}
            eventResize={(c) => {
              if (c.event.id === PENDING_ID) reshape(c)
              else moved(c, 'Resized task')
            }}
            eventAllow={mayDrop}
            eventDragStart={() => setDragging(true)}
            eventDragStop={dropped}
            eventResizeStart={() => setDragging(true)}
            eventResizeStop={dropped}
          />
          {view !== 'dayGridMonth' && folds.length > 0 && (
            <div className="cal-folds">
              {folds.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  className={`cal-fold ${f.side}`}
                  style={
                    {
                      left: f.x,
                      top: f.y,
                      maxWidth: f.cap,
                      minWidth: Math.min(FOLD_PILL_MIN_W, f.cap),
                      ...(f.hue ? { '--h': f.hue } : {}),
                    } as React.CSSProperties
                  }
                  title={f.tip}
                  aria-label={`${f.label}: ${f.tip.replaceAll('\n', '; ')}`}
                  onClick={() => glide(f.by)}
                >
                  {f.dots.map((d) => (
                    <i key={d} className="cal-fold-dot" style={{ background: d }} aria-hidden />
                  ))}
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {create && (
        <QuickCreate
          x={qcAt?.left ?? create.x}
          y={qcAt?.top ?? create.y}
          range={create.range}
          selected={null}
          onNotice={onNotice}
          onNameChange={setDraft}
          onListPreview={setListShown}
          keepOpenOn=".fc-event.is-pending"
          onOutside={() => (closedAt.current = Date.now())}
          onClose={() => {
            setCreate(null)
            setDraft('')
            api()?.unselect()
          }}
          onCreating={(id) => {
            if (create.range) setFresh({ id, range: create.range, name: draft })
          }}
          onCreateFailed={() => setFresh(null)}
        />
      )}
      {holidayAt && (
        <Popover
          label="Public holiday"
          title={holidayAt.h.label}
          anchor={{ x: holidayAt.x, y: holidayAt.y }}
          onClose={() => setHolidayAt(null)}
        >
          <div className="hol-pop">
            <strong>{holidayAt.h.label}</strong>
            <span>{holidayAt.h.jurisdiction}</span>
            <a href={holidayAt.h.source} target="_blank" rel="noreferrer">
              Source
            </a>
          </div>
        </Popover>
      )}
      {statusMenu.node}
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
                    <span className="cc-dot" style={{ background: x.stripe }} aria-hidden />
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
            label="Block colour"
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
