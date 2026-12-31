import { useTable } from '../lib/sharedLive'
import {
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { makeActions } from '../data/actions'
import { store } from '../data/store'
import {
  useContainers,
  useEntries,
  useIsMobile,
  useItems,
  useKnownContainers,
  useNow,
  usePersisted,
} from '../app'
import { hasSpaces } from '../lib/tree'
import { addDays, dayStart, periodLabel, pickedDay, type Picked } from '../lib/calendar'
import { formatDuration } from '../lib/format'
import { useSettings } from '../data/settings'
import { clockText, type Settings } from '../lib/settings'
import {
  activeSpaces,
  ALL,
  blocksOn,
  deadlineOf,
  dueDay,
  lateText,
  makeScope,
  nowState,
  overdueAndToday,
  recurringIds,
  untilText,
  weekBySpace,
  type Block,
  type NowState,
  type Scope,
} from '../lib/home'
import { runningEntries } from '../lib/timer'
import type { Item } from '../lib/types'
import { useGhosts } from '../lib/useGhosts'
import { askSeriesFocus } from '../lib/seriesFocus'
import { blockColors, blockHue, statusColor } from '../lib/colors'
import { Button, IconButton, TimeNav, dayOfMs, msOfDay } from './controls'
import { CalendarView } from './CalendarView'
import { PageHeader } from './PageHeader'
import { RoutinesCard } from './RoutinesCard'
import { openTrackTime } from './TimerFab'
import { CalendarClock, Check, Clock } from './icons'

const actions = makeActions(store)

interface Props {
  onOpen: (id: string) => void
  onNotice: (msg: string) => void
  /** Leads a person without spaces to Folders, naming the first one. */
  onNewSpace: () => void
}

const tint = (c: string): CSSProperties => {
  const b = blockColors(c)
  return {
    '--sc': c,
    '--sc-bg': `color-mix(in srgb, ${c} 16%, transparent)`,
    '--bf': b.fill,
    '--bt': b.text,
    '--h': blockHue(c),
  } as CSSProperties
}

const Dot = ({ color }: { color: string }) => (
  <span className="hm-dot" style={{ background: color }} aria-hidden />
)

function Section({
  title,
  right,
  children,
  className = '',
}: {
  title: string
  right?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`hm-card ${className}`} aria-label={title}>
      <header className="hm-head">
        <h2>{title}</h2>
        {right}
      </header>
      {children}
    </section>
  )
}

/**
 * Overview: the timeline beside what runs now, what is late, routines and the week's tracking.
 * Phones have only the cards with something in them, for today and every space: the Calendar
 * and Reports are a tap away.
 */
export function Home({ onOpen, onNotice, onNewSpace }: Props) {
  const cfg = useSettings()
  const phone = useIsMobile()
  const containers = useContainers()
  const known = useKnownContainers()
  const blank = !!known && !hasSpaces(known)
  const items = useItems()
  const entries = useEntries()
  const recurrences = useTable('recurrences')
  const [filter, setFilter] = usePersisted<string>('block.home.space', ALL)
  const running = runningEntries(entries).length > 0
  const tick = useNow(30_000)
  const sec = useNow(1000, running)
  const now = running ? sec : tick
  const today = dayStart(tick)
  // The day the timeline shows (design-r8 C3): moved by the TimeNav, null while it is today, so
  // it follows midnight. Now, Overdue, Due today and Tracked this week stay on the real today.
  const [pick, setPick] = useState<Picked | null>(null)
  const picked = pickedDay(pick, today)
  const day = picked ?? today
  // Read from the clock: `today` is as old as the last tick, a day old after a night away.
  const goDay = (d: number) => {
    const on = dayStart(Date.now())
    setPick(dayStart(d) === on ? null : { day: dayStart(d), on })
  }
  // A day to come shows recurring previews like the calendar.
  const ghosts = useGhosts(Math.min(today, day), addDays(Math.max(today, day), 2))
  const root = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState<number | null>(null)
  // The timeline card is as tall as the page area less its padding; the page scrolls beyond.
  useLayoutEffect(() => {
    const host = root.current?.parentElement
    if (!host) return
    const measure = () => setAvail(host.clientHeight - 48)
    const ro = new ResizeObserver(measure)
    ro.observe(host)
    measure()
    return () => ro.disconnect()
  }, [])

  const data = useMemo(
    () => ({ containers, items, entries, recurrences }),
    [containers, items, entries, recurrences],
  )
  const everywhere = useMemo(() => makeScope(containers, ALL), [containers])
  const active = useMemo(
    () => activeSpaces(data, ghosts, everywhere, today, tick),
    [data, ghosts, everywhere, today, tick],
  )
  // A lone space needs no filter.
  const showChips = active.length > 1
  const scope = useMemo(
    () => makeScope(containers, showChips && !phone ? filter : ALL),
    [containers, filter, showChips, phone],
  )
  // The Now card always speaks of today; the timeline follows the day the TimeNav shows.
  const todayBlocks = useMemo(
    () => blocksOn(data, ghosts, scope, today, now),
    [data, ghosts, scope, today, now],
  )
  const embed = {
    day,
    live: picked === null,
    onDay: goDay,
    keeps: scope.keeps,
  }
  const recurring = useMemo(() => recurringIds(items, recurrences), [items, recurrences])
  const due = useMemo(
    () => overdueAndToday(items, scope, tick, recurring),
    [items, scope, tick, recurring],
  )
  const week = weekBySpace(data, scope, now, cfg.weekStart)
  const state = nowState(todayBlocks, now)

  const openBlock = async (b: Block) => {
    if (b.itemId) return onOpen(b.itemId)
    if (b.ghost) {
      askSeriesFocus(b.ghost.headId, { ...b.ghost, at: b.start })
      onOpen(b.ghost.headId)
    }
  }

  const chips = showChips && (
    <div className="hm-chips" role="group" aria-label="Space filter">
      {[{ id: ALL, name: 'All', color: '' }, ...scope.spaces].map((s) => {
        const on = (scope.space ?? ALL) === s.id
        return (
          <button
            key={s.id}
            className={`hm-chip${on ? ' on' : ''}`}
            style={s.color ? tint(s.color) : undefined}
            aria-pressed={on}
            onClick={() => setFilter(s.id)}
          >
            {s.color && <Dot color={s.color} />}
            {s.name}
          </button>
        )
      })}
    </div>
  )

  return (
    <div
      className="home"
      ref={root}
      style={avail === null ? undefined : ({ '--hm-h': `${avail}px` } as CSSProperties)}
    >
      {!phone && (
        <PageHeader
          time={
            <TimeNav
              label={periodLabel('timeGridDay', day, addDays(day, 1), tick)}
              shortLabel={periodLabel('timeGridDay', day, addDays(day, 1), tick, true)}
              isCurrent={day === today}
              onPrev={() => goDay(addDays(day, -1))}
              onNext={() => goDay(addDays(day, 1))}
              onToday={() => setPick(null)}
              prevLabel="Previous day"
              nextLabel="Next day"
              day={dayOfMs(day)}
              onPickDay={(d) => goDay(msOfDay(d) ?? today)}
            />
          }
          filters={chips || undefined}
        />
      )}
      <div className="hm-grid">
        {!phone && (
          <div className="hm-col hm-left">
            <section className="hm-card hm-today" aria-label="Timeline">
              <CalendarView onOpen={onOpen} onNotice={onNotice} embed={embed} />
            </section>
          </div>
        )}
        <div className="hm-col hm-right">
          {blank && (
            <section className="hm-card lv-empty" aria-label="Get started">
              <p>Your tasks start with a space</p>
              <Button variant="primary" onClick={onNewSpace}>
                New space
              </Button>
            </section>
          )}
          {(!phone || state.block || running) && (
            <NowCard
              items={items}
              now={now}
              state={state}
              onOpen={openBlock}
              settings={cfg}
              compact={phone}
            />
          )}
          {(!phone || due.overdue.length + due.today.length > 0) && (
            <DueSection
              due={due}
              scope={scope}
              now={tick}
              onOpen={onOpen}
              settings={cfg}
              compact={phone}
            />
          )}
          {phone &&
            known &&
            !blank &&
            !state.block &&
            !running &&
            due.overdue.length + due.today.length === 0 && (
              <p className="hm-clear">Nothing planned or due today</p>
            )}
          <RoutinesCard onOpenTask={onOpen} />
          {!phone && (
            <Section
              title="Tracked this week"
              right={<span className="hm-total">{formatDuration(week.totalMs)}</span>}
            >
              <ul className="hm-list">
                {week.rows.map((r) => (
                  <li key={r.id ?? 'none'} className="hm-wrow">
                    <Dot color={r.color} />
                    <span className="hm-name">{r.name}</span>
                    <span className="hm-wbar" aria-hidden>
                      <i
                        style={{
                          width: `${pct(r.ms, Math.max(...week.rows.map((x) => x.ms)))}%`,
                          background: r.color,
                        }}
                      />
                    </span>
                    <span className="hm-count">{formatDuration(r.ms)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      </div>
    </div>
  )
}

const range = (b: Block, fmt: Settings['timeFormat']) =>
  b.point
    ? `${b.point === 'due' ? 'Due' : 'Starts'} ${clockText(b.start, fmt)}`
    : `${clockText(b.start, fmt)}–${clockText(b.end, fmt)}`

const pct = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0)

function NowCard({
  items,
  now,
  state,
  onOpen,
  settings,
  compact,
}: {
  settings: Settings
  /** Phones: no title line, and nothing said about an empty rest of the day. */
  compact: boolean
  items: Item[]
  now: number
  state: NowState
  onOpen: (b: Block) => void
}) {
  const entries = useEntries()
  const run = runningEntries(entries)[0]
  const tracked = run?.item_id ? items.find((i) => i.id === run.item_id) : undefined
  const fmt = settings.timeFormat
  const b = state.block
  const title = state.kind === 'next' ? 'Up next' : 'Now'
  const min = Math.floor((now - (run?.start_at ?? now)) / 60_000)
  return (
    <section className="hm-card hm-now" aria-label={title}>
      {!compact && (
        <header className="hm-head">
          <h2>{title}</h2>
        </header>
      )}
      <div className="hm-now-in">
        {b ? (
          <>
            <button className="hm-now-name link" onClick={() => onOpen(b)}>
              {b.name}
            </button>
            <span className="hm-sub">
              {compact && `${title} · `}
              {range(b, fmt)} ·{' '}
              {state.kind === 'now'
                ? `ends ${untilText(b.end - now)}`
                : `${b.point === 'due' ? 'due' : 'starts'} ${untilText(b.start - now)}`}
            </span>
          </>
        ) : (
          !compact && <p className="hm-empty">Nothing else scheduled today</p>
        )}
        {run && (
          <button className="hm-tracking" onClick={openTrackTime}>
            <span className="hm-tracking-dot" aria-hidden />
            <span className="hm-name">
              {b && run.item_id === b.itemId
                ? 'Tracking'
                : `Tracking ${tracked ? tracked.name : 'without a task'}`}
            </span>
            <span>· {min < 1 ? '<1m' : formatDuration(min * 60_000)}</span>
          </button>
        )}
      </div>
    </section>
  )
}

function DueSection({
  due,
  scope,
  now,
  onOpen,
  settings,
  compact,
}: {
  /** Phones: only the groups with tasks in them. */
  compact: boolean
  due: { overdue: Item[]; today: Item[] }
  scope: Scope
  now: number
  onOpen: (id: string) => void
  settings: Settings
}) {
  const fmt = settings.timeFormat
  const row = (i: Item, late: boolean) => {
    const day = dueDay(i)
    const text = late ? lateText(i, now, fmt, compact) : null
    const at = deadlineOf(i)
    // Amber is for a deadline that is close (within the hour), not for lateness.
    const soon = !late && i.due_at !== null && at !== null && at - now <= 3_600_000
    const when =
      i.due_at !== null && at === i.due_at
        ? clockText(i.due_at, fmt)
        : day !== null && !late
          ? 'Today'
          : ''
    return (
      <li key={i.id} className="hm-duerow">
        <IconButton
          label={`Complete ${i.name}`}
          icon={<Check size={16} />}
          onClick={() => void actions.setStatus(i.id, 'complete')}
        />
        <button className="hm-row" onClick={() => onOpen(i.id)}>
          <Dot color={statusColor(i.status)} />
          <span className="hm-name">{i.name}</span>
          <span className="hm-sub hm-where">{scope.where(i.container_id)}</span>
          {late && text ? (
            <span className="hm-date late">
              <Clock size={13} aria-hidden />
              {text}
            </span>
          ) : (
            <span className={`hm-date${soon ? ' soon' : ''}`}>{when}</span>
          )}
        </button>
        {late && (
          <IconButton
            label={`Move ${i.name} to today`}
            icon={<CalendarClock size={16} />}
            onClick={() => void actions.moveToToday([i.id], Date.now())}
          />
        )}
      </li>
    )
  }
  return (
    <section className="hm-card hm-due" aria-label="Overdue and due today">
      {(!compact || due.overdue.length > 0) && (
        <>
          <header className="hm-head">
            <h2>
              Overdue
              {due.overdue.length > 0 && (
                <>
                  {' · '}
                  <span className="hm-late-count">{due.overdue.length}</span>
                </>
              )}
            </h2>
          </header>
          {due.overdue.length === 0 ? (
            <p className="hm-empty">Nothing overdue</p>
          ) : (
            <ul className="hm-list">{due.overdue.map((i) => row(i, true))}</ul>
          )}
        </>
      )}
      {(!compact || due.today.length > 0) && (
        <>
          <header className="hm-head hm-head-sub">
            <h2>
              Due today
              {due.today.length > 0 && ` · ${due.today.length}`}
            </h2>
          </header>
          {due.today.length === 0 ? (
            <p className="hm-empty">Nothing else due today</p>
          ) : (
            <ul className="hm-list">{due.today.map((i) => row(i, false))}</ul>
          )}
        </>
      )}
    </section>
  )
}
