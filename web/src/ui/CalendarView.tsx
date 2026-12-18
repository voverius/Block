import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import FullCalendar from '@fullcalendar/react'
import timeGridPlugin from '@fullcalendar/timegrid'
import dayGridPlugin from '@fullcalendar/daygrid'
import interactionPlugin from '@fullcalendar/interaction'
import type { DatesSetArg, EventContentArg } from '@fullcalendar/core'
import { useContainers, useEntries, useIsMobile, useItems, useNow } from '../app'
import { store } from '../data/store'
import { blockColors, statusColor } from '../lib/colors'
import { runningEntries } from '../lib/timer'
import { archivedIds, spaceOf } from '../lib/tree'
import type { Status } from '../lib/types'
import { isClosed } from '../lib/status'
import { Unscheduled } from './Unscheduled'

interface Props {
  selected: string | null
  onOpen: (itemId: string) => void
  onNotice: (msg: string) => void
  onCreated: (containerId: string) => void
}

interface Ext {
  itemId: string
  status: Status
  small: boolean
  sub: boolean
  running: boolean
  range: string
}

const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`

export function CalendarView({ selected, onOpen, onNotice, onCreated }: Props) {
  const mobile = useIsMobile()
  const ref = useRef<FullCalendar>(null)
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const [showDone, setShowDone] = useState(true)
  const [title, setTitle] = useState('')
  const [view, setView] = useState<'timeGridWeek' | 'timeGridDay'>(mobile ? 'timeGridDay' : 'timeGridWeek')
  const now = useNow(60_000)
  const runningItems = useMemo(
    () => new Set(runningEntries(entries).map((e) => e.item_id)), [entries],
  )

  const events = useMemo(() => {
    const hidden = archivedIds(containers)
    return items
      .filter((i) => i.deleted_at === null && !i.archived && i.start_at !== null &&
        i.due_at !== null && i.due_at > i.start_at && !hidden.has(i.container_id) &&
        (showDone || !isClosed(i.status)))
      .map((i) => {
        const space = spaceOf(containers, i.container_id)
        const col = blockColors(space?.color ?? null)
        const start = new Date(i.start_at!)
        const end = new Date(i.due_at!)
        const ext: Ext = {
          itemId: i.id, status: i.status, small: i.due_at! - i.start_at! < 30 * 60_000,
          sub: i.parent_item_id !== null, running: runningItems.has(i.id),
          range: `${hm(start)}-${hm(end)}`,
        }
        return {
          id: i.id, title: i.name, start, end, backgroundColor: col.fill, borderColor: col.fill,
          textColor: col.text, classNames: i.due_at! < now ? ['is-past'] : [],
          extendedProps: ext,
        }
      })
  }, [items, containers, showDone, now, runningItems])

  const api = () => ref.current?.getApi()
  const changeView = (v: 'timeGridWeek' | 'timeGridDay') => { setView(v); api()?.changeView(v) }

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

  useEffect(() => { api()?.scrollToTime('07:30:00') }, [])

  const createBlock = async (start: Date, end: Date) => {
    const live = containers.filter((c) => c.deleted_at === null && !c.archived)
    const target = (selected && live.find((c) => c.id === selected)?.id) ??
      (live.find((c) => c.parent_id !== null) ?? live[0])?.id
    if (!target) { onNotice('Create a space and a list in the sidebar first.'); return }
    const item = await store.createItem({
      container_id: target, name: 'New block', start_at: start.getTime(), due_at: end.getTime(),
    })
    onCreated(target)
    onOpen(item.id)
  }

  const content = (arg: EventContentArg) => {
    const x = arg.event.extendedProps as Ext
    return (
      <div className={`blk${x.small ? ' small' : ''}`}>
        <span className="stripe" style={{ background: statusColor(x.status) }} />
        <div className="blk-body">
          <div className="blk-title">{x.sub && <span aria-hidden>↳ </span>}{arg.event.title}</div>
          <div className="blk-time"><span aria-hidden>◷ </span>{x.range}</div>
        </div>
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

  return (
    <div className="cal-wrap">
      <div className="cal-main" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="cal-toolbar">
          <button className="btn" onClick={() => api()?.today()}>Today</button>
          <select aria-label="View" value={view} onChange={(e) =>
            changeView(e.target.value as 'timeGridWeek' | 'timeGridDay')}>
            <option value="timeGridWeek">Week</option>
            <option value="timeGridDay">Day</option>
          </select>
          <button className="btn icon" aria-label="Previous" onClick={() => api()?.prev()}>‹</button>
          <button className="btn icon" aria-label="Next" onClick={() => api()?.next()}>›</button>
          <span className="cal-title">{title}</span>
          <label className="muted check">
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
            Show completed
          </label>
        </div>
        <div className="cal-body">
          <FullCalendar
            ref={ref}
            plugins={[timeGridPlugin, dayGridPlugin, interactionPlugin]}
            initialView={view}
            headerToolbar={false}
            height="100%"
            allDaySlot={false}
            firstDay={1}
            nowIndicator
            weekNumbers
            weekNumberCalculation="ISO"
            weekNumberContent={(a) => `WN ${a.num}`}
            slotDuration="00:30:00"
            slotLabelInterval="01:00"
            slotLabelContent={(a) => `${a.date.getHours()}:00`}
            scrollTime="07:30:00"
            scrollTimeReset={false}
            slotEventOverlap={false}
            eventMinHeight={13}
            eventShortHeight={30}
            selectable
            selectMirror
            editable
            droppable
            dayHeaderContent={(a) => (
              <div className="dh">
                <span className="dow">{a.date.toLocaleDateString('en-GB', { weekday: 'short' })}</span>
                <span className="dnum">
                  {a.date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                </span>
              </div>
            )}
            events={events}
            eventContent={content}
            datesSet={(a: DatesSetArg) => setTitle(a.view.title)}
            select={(s) => { api()?.unselect(); void createBlock(s.start, s.end) }}
            eventClick={(c) => onOpen(c.event.id)}
            eventDrop={(c) => void reschedule(c.event.id, c.event.start, c.event.end)}
            eventResize={(c) => void reschedule(c.event.id, c.event.start, c.event.end)}
            drop={(d) => {
              const id = d.draggedEl.dataset.itemId
              if (id) void schedule(id, d.date)
            }}
          />
        </div>
      </div>
      <Unscheduled selected={selected} onOpen={onOpen} />
    </div>
  )
}

async function reschedule(id: string, start: Date | null, end: Date | null) {
  if (!start || !end) return
  await store.update('items', id, { start_at: start.getTime(), due_at: end.getTime() })
}

async function schedule(id: string, at: Date) {
  const item = await store.db.items.get(id)
  if (!item) return
  const len = item.time_estimate_ms && item.time_estimate_ms >= 15 * 60_000
    ? item.time_estimate_ms : 3_600_000
  await store.update('items', id, { start_at: at.getTime(), due_at: at.getTime() + len })
}
