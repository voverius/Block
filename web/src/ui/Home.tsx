import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { makeActions } from '../data/actions'
import { store } from '../data/store'
import { tracking } from '../data/tracking'
import { useContainers, useEntries, useItems, useNow, usePersisted } from '../app'
import { addDays, dayStart } from '../lib/calendar'
import { formatClock, formatDuration, formatTimeOfDay, isoDate } from '../lib/format'
import {
  ALL,
  blocksOn,
  daySummary,
  makeScope,
  nextBlock,
  nextDays,
  overdueAndToday,
  routines,
  weekBySpace,
  type Block,
  type Scope,
} from '../lib/home'
import { runningEntries } from '../lib/timer'
import type { Item } from '../lib/types'
import { useGhosts } from '../lib/useGhosts'
import { TaskSelect } from './EntryForm'
import { openTrackTime } from './TimerFab'
import { CalendarClock, Caret, Check, Repeat, Square, Timer } from './icons'

const actions = makeActions(store)
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

interface Props {
  onOpen: (id: string) => void
  onCalendar: (day: number) => void
}

const tint = (c: string): CSSProperties =>
  ({ '--sc': c, '--sc-bg': `color-mix(in srgb, ${c} 16%, transparent)` }) as CSSProperties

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

/** The cockpit: what runs now, today's plan, what is late, routines, the week and what is next. */
export function Home({ onOpen, onCalendar }: Props) {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const [filter, setFilter] = usePersisted<string>('block.home.space', ALL)
  const running = runningEntries(entries).length > 0
  const tick = useNow(30_000)
  const sec = useNow(1000, running)
  const now = running ? sec : tick
  const today = dayStart(tick)
  const ghosts = useGhosts(today, addDays(today, 7))

  const scope = useMemo(() => makeScope(containers, filter), [containers, filter])
  const data = useMemo(
    () => ({ containers, items, entries, recurrences }),
    [containers, items, entries, recurrences],
  )
  const blocks = useMemo(
    () => blocksOn(data, ghosts, scope, today, now),
    [data, ghosts, scope, today, now],
  )
  const summary = daySummary(data, blocks, scope, today, now)
  const due = useMemo(() => overdueAndToday(items, scope, tick), [items, scope, tick])
  const routine = useMemo(() => routines(data, scope, tick), [data, scope, tick])
  const week = weekBySpace(data, scope, now)
  const days = useMemo(() => nextDays(data, ghosts, scope, tick), [data, ghosts, scope, tick])
  const next = nextBlock(blocks, now)

  const openBlock = async (b: Block) => {
    if (b.itemId) return onOpen(b.itemId)
    const made = b.ghost ? await tracking.materialise({ ...b.ghost, at: b.start }) : undefined
    if (made) onOpen(made.id)
  }

  return (
    <div className="home">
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
      <div className="hm-grid">
        <NowCard
          items={items}
          scope={scope}
          now={now}
          next={next}
          onOpen={onOpen}
          onOpenBlock={openBlock}
        />
        <div className="hm-col">
          <Section title="Today" className="hm-today">
            <Timeline blocks={blocks} scope={scope} now={now} onOpen={openBlock} />
            <div className="hm-sum">
              <div className="hm-sum-text">
                <b>{formatDuration(summary.plannedMs)}</b> planned ·{' '}
                <b>{formatDuration(summary.trackedMs)}</b> tracked
              </div>
              <div
                className="hm-bar"
                role="progressbar"
                aria-label="Tracked of planned"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct(summary.trackedMs, summary.plannedMs))}
              >
                <div style={{ width: `${pct(summary.trackedMs, summary.plannedMs)}%` }} />
              </div>
            </div>
          </Section>
        </div>
        <div className="hm-col">
          <DueSection due={due} scope={scope} now={tick} onOpen={onOpen} />
          <Section title="Routines">
            {routine.length === 0 && <p className="hm-empty">No recurring tasks this week.</p>}
            <ul className="hm-list">
              {routine.map((r) => (
                <li key={r.seriesId}>
                  <button className="hm-row" onClick={() => onOpen(r.itemId)}>
                    <Repeat size={14} style={{ color: scope.color(r.containerId) }} />
                    <span className="hm-main">
                      <span className="hm-name">{r.name}</span>
                      <span className="hm-sub">{scope.where(r.containerId)}</span>
                    </span>
                    <span className="hm-pips" aria-hidden>
                      {Array.from({ length: Math.min(r.total, 7) }, (_, i) => (
                        <i key={i} className={i < r.done ? 'on' : ''} />
                      ))}
                    </span>
                    <span className="hm-count">
                      {r.done}/{r.total}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
          <Section
            title="This week"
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
        </div>
        <Section title="Next 7 days" className="hm-wide">
          <div className="hm-days">
            {days.map((d, i) => (
              <button
                key={d.day}
                className={`hm-day${i === 0 ? ' today' : ''}`}
                onClick={() => onCalendar(d.day)}
                aria-label={`${isoDate(d.day)}: ${d.blocks} blocks, ${d.due} due. Open calendar`}
              >
                <span className="hm-dow">{i === 0 ? 'Today' : DAYS[new Date(d.day).getDay()]}</span>
                <span className="hm-dnum">{new Date(d.day).getDate()}</span>
                <span className={d.blocks ? 'hm-n' : 'hm-n zero'}>{d.blocks} blocks</span>
                <span className={d.due ? 'hm-n' : 'hm-n zero'}>{d.due} due</span>
              </button>
            ))}
          </div>
        </Section>
      </div>
    </div>
  )
}

const pct = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0)

function NowCard({
  items,
  scope,
  now,
  next,
  onOpen,
  onOpenBlock,
}: {
  items: Item[]
  scope: Scope
  now: number
  next: Block | undefined
  onOpen: (id: string) => void
  onOpenBlock: (b: Block) => void
}) {
  const entries = useEntries()
  const run = runningEntries(entries)[0]
  const item = run?.item_id ? items.find((i) => i.id === run.item_id) : undefined
  return (
    <Section title="Now" className="hm-now hm-wide">
      <div className="hm-now-in">
        <div className="hm-now-main">
          {run ? (
            <>
              <div className="hm-clock" aria-live="off">
                {formatClock(now - run.start_at)}
              </div>
              <div className="hm-now-task">
                {item ? (
                  <button className="hm-name link" onClick={() => onOpen(item.id)}>
                    <Dot color={scope.color(item.container_id)} />
                    {item.name}
                  </button>
                ) : (
                  <span className="hm-name">Timer without a task</span>
                )}
                {item && <span className="hm-sub">{scope.where(item.container_id)}</span>}
              </div>
              <button className="btn danger hm-stop" onClick={() => void tracking.stopTimer()}>
                <Square size={12} fill="currentColor" /> Stop
              </button>
            </>
          ) : (
            <div className="hm-start">
              <Timer size={18} className="muted" />
              <TaskSelect value={null} onChange={(id) => void tracking.startTimer(id)} />
              <button className="btn hm-stop" onClick={() => void tracking.startTimer(null)}>
                Start
              </button>
              <button className="btn hm-stop" onClick={openTrackTime}>
                Track time
              </button>
            </div>
          )}
        </div>
        <div className="hm-next">
          <span className="hm-label">Next</span>
          {next ? (
            <button
              className="hm-nextbtn"
              style={tint(scope.color(next.containerId))}
              onClick={() => onOpenBlock(next)}
            >
              <b>{formatTimeOfDay(next.start)}</b>
              <span className="hm-name">{next.name}</span>
            </button>
          ) : (
            <span className="hm-sub">Nothing else planned today</span>
          )}
        </div>
      </div>
    </Section>
  )
}

function Timeline({
  blocks,
  scope,
  now,
  onOpen,
}: {
  blocks: Block[]
  scope: Scope
  now: number
  onOpen: (b: Block) => void
}) {
  if (blocks.length === 0) return <p className="hm-empty">No timed blocks today.</p>
  const at = blocks.findIndex((b) => b.start > now)
  const marker = (
    <li key="now" className="hm-nowline" aria-label="Current time">
      <span>{formatTimeOfDay(now)}</span>
    </li>
  )
  const rows = blocks.map((b) => (
    <li key={b.key}>
      <button
        className={`hm-block${b.closed ? ' closed' : ''}${b.start <= now && b.end > now ? ' live' : ''}`}
        style={tint(scope.color(b.containerId))}
        onClick={() => onOpen(b)}
      >
        <span className="hm-time">
          {formatTimeOfDay(b.start)}–{formatTimeOfDay(b.end)}
        </span>
        <span className="hm-main">
          <span className="hm-name">{b.name}</span>
          <span className="hm-sub">
            {scope.where(b.containerId)} · {formatDuration(b.end - b.start)} planned ·{' '}
            {formatDuration(b.trackedMs)} tracked
          </span>
        </span>
      </button>
    </li>
  ))
  const out = at < 0 ? [...rows, marker] : [...rows.slice(0, at), marker, ...rows.slice(at)]
  return <ul className="hm-timeline">{out}</ul>
}

function DueSection({
  due,
  scope,
  now,
  onOpen,
}: {
  due: { overdue: Item[]; today: Item[] }
  scope: Scope
  now: number
  onOpen: (id: string) => void
}) {
  const [collapsed, setCollapsed] = usePersisted('block.home.dueCollapsed', false)
  const total = due.overdue.length + due.today.length
  const row = (i: Item, late: boolean) => (
    <li key={i.id} className="hm-duerow">
      <button
        className="hm-act"
        aria-label={`Complete ${i.name}`}
        title="Complete"
        onClick={() => void store.setStatus(i.id, 'complete')}
      >
        <Check size={16} />
      </button>
      <button className="hm-row" onClick={() => onOpen(i.id)}>
        <Dot color={scope.color(i.container_id)} />
        <span className="hm-main">
          <span className="hm-name">{i.name}</span>
          <span className="hm-sub">
            {scope.where(i.container_id)} · {i.due_at !== null ? isoDate(i.due_at) : ''}
          </span>
        </span>
      </button>
      {late && (
        <button
          className="hm-act"
          aria-label={`Move ${i.name} to today`}
          title="Move to today"
          onClick={() => void actions.moveToToday([i.id], Date.now())}
        >
          <CalendarClock size={16} />
        </button>
      )}
    </li>
  )
  return (
    <section className="hm-card" aria-label="Overdue and due today">
      <header className="hm-head">
        <button
          className="hm-fold"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Caret open={!collapsed} size={10} />
          <h2>Overdue and due today</h2>
          <span className={`hm-badge${due.overdue.length ? ' red' : ''}`}>{total}</span>
        </button>
        {!collapsed && due.overdue.length > 0 && (
          <button
            className="btn hm-bulk"
            onClick={() =>
              void actions.moveToToday(
                due.overdue.map((i) => i.id),
                now,
              )
            }
          >
            Reschedule all to today
          </button>
        )}
      </header>
      {!collapsed && (
        <>
          {total === 0 && <p className="hm-empty">Nothing overdue or due today.</p>}
          {due.overdue.length > 0 && <h3 className="hm-sh red">Overdue</h3>}
          <ul className="hm-list">{due.overdue.map((i) => row(i, true))}</ul>
          {due.today.length > 0 && <h3 className="hm-sh">Due today</h3>}
          <ul className="hm-list">{due.today.map((i) => row(i, false))}</ul>
        </>
      )}
    </section>
  )
}
