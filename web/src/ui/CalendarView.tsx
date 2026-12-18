import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/timegrid'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import type { DatesSetArg, EventContentArg, EventMountArg } from '@fullcalendar/core'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { applyChange, fmtRange, fmtTime, isClosed, itemSpan, scheduleRange, scrollTimeFor }
  from '../lib/calendar'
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
import { tracking, type Ghost } from '../data/tracking'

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
  colorBy: 'space', weekends: true, weekNumbers: true, hourLines: true, fadePast: true,
  h24: true, showClosed: true, showGhosts: true,
}

const VIEWS: [ViewName, string, string][] = [
  ['timeGridDay', 'Day', 'D'], ['timeGridFourDay', '4 Days', '4'],
  ['timeGridWeek', 'Week', 'W'], ['dayGridMonth', 'Month', 'M'],
]
const ACTION_VIEW: Partial<Record<Action, ViewName>> = {
  'cal-day': 'timeGridDay', 'cal-4days': 'timeGridFourDay', 'cal-week': 'timeGridWeek',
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
    'block.cal.view', mobile ? 'timeGridDay' : 'timeGridWeek',
  )
  const [title, setTitle] = useState('')
  const [range, setRange] = useState(() => ({ start: Date.now() - 7 * DAY, end: Date.now() + 14 * DAY }))
  const [create, setCreate] = useState<{ x: number; y: number; range?: Range } | null>(null)
  const [menu, setMenu] = useState<'view' | 'gear' | null>(null)
  const [dragging, setDragging] = useState(false)
  const now = useNow(60_000)
  const itemMenu = useItemMenu()
  const runningItems = useMemo(
    () => new Set(runningEntries(entries).map((e) => e.item_id)), [entries],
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
  const events = useMemo(() => {
    const lo = range.start - DAY
    const hi = range.end + DAY
    const out = []
    for (const i of items) {
      const col = colors.get(i.container_id)
      if (i.deleted_at !== null || i.archived || !col || (scope && !scope.has(i.container_id))) continue
      if (!o.showClosed && isClosed(i.status)) continue
      const span = itemSpan(i)
      if (!span || span.end <= lo || span.start >= hi) continue
      const base = o.colorBy === 'status' ? statusColor(i.status)
        : o.colorBy === 'list' ? (col.own ?? col.space) : col.space
      const c = blockColors(base)
      const timed = !span.allDay
      const ext: Ext = {
        itemId: i.id, status: i.status, small: timed && span.end - span.start < 30 * 60_000,
        sub: i.parent_item_id !== null, running: runningItems.has(i.id), flat: !timed,
        range: timed ? fmtRange(span.start, span.end, o.h24) : '',
      }
      out.push({
        id: i.id, title: i.name, start: new Date(span.start), end: new Date(span.end),
        allDay: span.allDay, backgroundColor: c.fill, borderColor: c.fill, textColor: c.text,
        classNames: o.fadePast && span.end < now ? ['is-past'] : [], extendedProps: ext,
      })
    }
    for (const g of o.showGhosts ? ghosts : []) {
      const head = items.find((x) => x.id === g.headId)
      const col = head && colors.get(head.container_id)
      const span = itemSpan({ start_at: g.start_at, due_at: g.due_at })
      if (!head || !col || !span || (scope && !scope.has(head.container_id))) continue
      const { start, end, allDay } = span
      const c = blockColors(o.colorBy === 'list' ? (col.own ?? col.space) : col.space)
      out.push({
        id: `ghost:${g.key}`, title: g.name, start: new Date(start), end: new Date(end), allDay,
        backgroundColor: 'transparent', borderColor: c.fill, textColor: '#e6e6e6', editable: false,
        classNames: ['is-ghost'],
        extendedProps: {
          itemId: head.id, status: 'todo' as Status, small: end - start < 30 * 60_000, sub: false,
          running: false, flat: allDay, range: '', ghost: g,
        },
      })
    }
    return out
  }, [ghosts, items, colors, scope, range, o.showClosed, o.showGhosts, o.colorBy, o.fadePast, o.h24, now,
    runningItems])

  const api = () => ref.current?.getApi()
  const changeView = (v: ViewName) => { setView(v); api()?.changeView(v) }

  useEffect(() => calendarBus.on((a) => {
    const v = ACTION_VIEW[a]
    if (v) changeView(v)
    else if (a === 'cal-next') api()?.next()
    else if (a === 'cal-prev') api()?.prev()
    else if (a === 'cal-today') api()?.today()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [])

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

  const initialScroll = useMemo(() => {
    const d = new Date()
    return scrollTimeFor(d.getHours() * 60 + d.getMinutes(), Math.max(240, window.innerHeight - 220))
  }, [])

  const changed = (id: string, ev: { start: Date | null; end: Date | null; allDay: boolean },
    label: string) => {
    const item = byIdRef.current.get(id)
    const old = item && itemSpan(item)
    if (!item || !old || !ev.start) return
    const to = applyChange(item, {
      start: ev.start.getTime(), end: ev.end ? ev.end.getTime() : null, allDay: ev.allDay,
    }, old)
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
    return (
      <div className={`blk${x.small ? ' small' : ''}${x.flat ? ' flat' : ''}`}>
        <span className="stripe" style={{ background: statusColor(x.status) }} />
        <div className="blk-body">
          <div className="blk-title">{x.sub && <span aria-hidden>↳ </span>}{arg.event.title}</div>
          {x.range && <div className="blk-time"><span aria-hidden>◷ </span>{x.range}</div>}
        </div>
        <button type="button" className="blk-more" aria-label={`Actions for ${arg.event.title}`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            const r = e.currentTarget.getBoundingClientRect()
            openItemMenu(x.itemId, r.left, r.bottom + 2)
          }}>⋯</button>
        <button type="button" className={`blk-timer${x.running ? ' on' : ''}`}
          aria-label={x.running ? 'Stop timer' : `Start timer on ${arg.event.title}`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            void (x.running ? store.stopTimer() : store.startTimer(x.itemId))
          }}>{x.running ? '■' : '▶'}</button>
      </div>
    )
  }

  const viewItems: MenuItem[] = VIEWS.map(([v, label, key]) => ({
    label, hint: key, dot: v === view ? '#56d2b6' : undefined, onClick: () => changeView(v),
  }))
  const viewLabel = VIEWS.find(([v]) => v === view)?.[1] ?? 'Week'
  const set = (p: Partial<Opts>) => setOpts({ ...o, ...p })
  const hourLabel = (h: number) => (o.h24 ? `${h}:00` : fmtTime(new Date(2000, 0, 1, h).getTime(), false)
    .replace(':00', ''))

  return (
    <div className={`cal-wrap${dragging ? ' dragging-block' : ''}${o.hourLines ? '' : ' no-lines'}`}>
      <div className="cal-main" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="cal-toolbar">
          <button className="btn" onClick={() => api()?.today()}>Today</button>
          <button className="btn" aria-haspopup="menu" aria-expanded={menu === 'view'}
            onClick={() => setMenu(menu === 'view' ? null : 'view')}>{viewLabel} ▾</button>
          <button className="btn icon" aria-label="Previous" onClick={() => api()?.prev()}>‹</button>
          <button className="btn icon" aria-label="Next" onClick={() => api()?.next()}>›</button>
          <span className="cal-title">{title}</span>
          {scopeName && (
            <button className="chip scope" title="Show all spaces" onClick={onClearScope}>
              {scopeName} ✕
            </button>
          )}
          <button className={`btn icon${o.showClosed ? ' on' : ''}`} aria-pressed={o.showClosed}
            title="Show closed tasks" aria-label="Show closed tasks"
            onClick={() => set({ showClosed: !o.showClosed })}>✓</button>
          <button className="btn icon" aria-label="Calendar settings" aria-haspopup="dialog"
            aria-expanded={menu === 'gear'} onClick={() => setMenu(menu === 'gear' ? null : 'gear')}>
            ⚙
          </button>
          <button className="btn primary" onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            openCreate(r.left - 200, r.bottom + 4)
          }}>+ Task</button>
          {menu === 'view' && (
            <ContextMenu x={90} y={96} items={viewItems} onClose={() => setMenu(null)} />
          )}
          {menu === 'gear' && <LayoutMenu o={o} set={set} onClose={() => setMenu(null)} />}
        </div>
        <div className="cal-body">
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
            weekNumberContent={(a) => `WN ${a.num}`}
            titleRangeSeparator=" - "
            navLinks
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
            dayHeaderContent={(a) => a.view.type === 'dayGridMonth' ? a.text : (
              <div className="dh">
                <span className="dow">{a.date.toLocaleDateString('en-GB', { weekday: 'long' })}</span>
                <span className="dnum">
                  {a.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                </span>
                <button type="button" className="dh-add" aria-label="Add task on this day"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    const s = new Date(a.date.getFullYear(), a.date.getMonth(), a.date.getDate())
                    openCreate(e.clientX, e.clientY + 8,
                      { start: s.getTime(), end: s.getTime() + DAY, allDay: true })
                  }}>+</button>
              </div>
            )}
            events={events}
            eventContent={content}
            eventDidMount={mountEvent}
            datesSet={(a: DatesSetArg) => {
              setTitle(a.view.title)
              setRange({ start: a.start.getTime(), end: a.end.getTime() })
              if (a.view.type !== view) setView(a.view.type as ViewName)
            }}
            select={(s) => {
              const pe = s.jsEvent
              openCreate(pe?.clientX ?? 200, pe?.clientY ?? 200,
                { start: s.start.getTime(), end: s.end.getTime(), allDay: s.allDay })
            }}
            dateClick={(c) => {
              const t = c.date.getTime()
              const r = c.allDay ? { start: t, end: t + DAY, allDay: true }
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
              if (panel && x >= panel.left && x <= panel.right && y >= panel.top && y <= panel.bottom) {
                void actions.unschedule(info.event.id)
              }
            }}
            drop={(d) => {
              const id = d.draggedEl.dataset.itemId
              const item = id ? byIdRef.current.get(id) : undefined
              if (id && item) {
                void actions.setDates(id, scheduleRange(item, d.date.getTime(), d.allDay), 'Scheduled task')
              }
            }}
          />
        </div>
      </div>
      <Unscheduled selected={selected} onOpen={onOpen} />
      {create && (
        <QuickCreate x={create.x} y={create.y} range={create.range} selected={selected}
          onNotice={onNotice}
          onClose={() => { setCreate(null); api()?.unselect() }}
          onCreated={(_id, container) => {
            if (scope && !scope.has(container)) onCreated(container)
          }} />
      )}
      {itemMenu.node}
    </div>
  )
}

function LayoutMenu({ o, set, onClose }: {
  o: Opts; set: (p: Partial<Opts>) => void; onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [at] = useState(() => {
    const r = document.querySelector('[aria-label="Calendar settings"]')?.getBoundingClientRect()
    return r ? { left: Math.max(4, r.right - 220), top: r.bottom + 4 } : { left: 4, top: 4 }
  })
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement
      if (box.current && !box.current.contains(t) && !t.closest('[aria-label="Calendar settings"]')) {
        onClose()
      }
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [onClose])
  const toggle = (k: keyof Opts, label: string) => (
    <label className="lm-row">
      <span>{label}</span>
      <input type="checkbox" checked={o[k] as boolean} onChange={(e) => set({ [k]: e.target.checked })} />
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
