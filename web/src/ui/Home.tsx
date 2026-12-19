import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { makeActions } from '../data/actions'
import { store } from '../data/store'
import { tracking } from '../data/tracking'
import { useContainers, useEntries, useItems, useNow, usePersisted } from '../app'
import { addDays, dayStart } from '../lib/calendar'
import { formatClock, formatDuration } from '../lib/format'
import { blockMode } from '../lib/calendar'
import { useSettings } from '../data/settings'
import { clockText, type Settings } from '../lib/settings'
import {
  ALL,
  blocksOn,
  daySummary,
  daysOverdue,
  HOUR_PX,
  hourText,
  makeScope,
  nextBlock,
  overdueAndToday,
  placeBlocks,
  routines,
  shadedRanges,
  timelineScroll,
  timelineWindow,
  timeTop,
  windowHeight,
  weekBySpace,
  type Block,
  type Scope,
} from '../lib/home'
import { runningEntries } from '../lib/timer'
import type { Item } from '../lib/types'
import { useGhosts } from '../lib/useGhosts'
import { TaskSelect } from './EntryForm'
import { askSeriesFocus } from '../lib/seriesFocus'
import { blockColors } from '../lib/colors'
import { openTrackTime } from './TimerFab'
import { ArrowDown, ArrowUp, CalendarClock, Caret, Check, Repeat, Square, Timer } from './icons'

const actions = makeActions(store)

interface Props {
  onOpen: (id: string) => void
}

const tint = (c: string): CSSProperties => {
  const b = blockColors(c)
  return {
    '--sc': c,
    '--sc-bg': `color-mix(in srgb, ${c} 16%, transparent)`,
    '--bf': b.fill,
    '--bt': b.text,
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

/** The cockpit: what runs now, today's plan, what is late, routines and the week's tracking. */
export function Home({ onOpen }: Props) {
  const cfg = useSettings()
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const [filter, setFilter] = usePersisted<string>('block.home.space', ALL)
  const [full, setFull] = usePersisted('block.home.fullDay', false)
  const [jump, setJump] = useState(0)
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
  const routine = useMemo(
    () => routines(data, scope, tick, cfg.weekStart),
    [data, scope, tick, cfg.weekStart],
  )
  const week = weekBySpace(data, scope, now, cfg.weekStart)
  const next = nextBlock(blocks, now)

  const openBlock = async (b: Block) => {
    if (b.itemId) return onOpen(b.itemId)
    if (b.ghost) {
      askSeriesFocus(b.ghost.headId, { ...b.ghost, at: b.start })
      onOpen(b.ghost.headId)
    }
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
        <div className="hm-col">
          <Section
            title="Today"
            className="hm-today"
            right={
              <div className="hm-tl-bar">
                <label className="hm-full">
                  <input
                    type="checkbox"
                    checked={full}
                    onChange={(e) => setFull(e.target.checked)}
                  />
                  Full day
                </label>
                <button className="btn" onClick={() => setJump(jump + 1)}>
                  Now
                </button>
              </div>
            }
          >
            <Timeline
              full={full}
              jump={jump}
              blocks={blocks}
              scope={scope}
              now={now}
              day={today}
              onOpen={openBlock}
              settings={cfg}
            />
            <div className="hm-sum">
              <div className="hm-sum-text">
                <b>{formatDuration(summary.plannedMs)}</b> planned
                {blocks.length > 0 &&
                  ` (${blocks.length} ${blocks.length === 1 ? 'block' : 'blocks'})`}{' '}
                · <b>{formatDuration(summary.trackedMs)}</b> tracked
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
          <NowCard
            items={items}
            scope={scope}
            now={now}
            next={next}
            earlier={blocks.filter((b) => b.start <= now).length}
            onOpen={onOpen}
            onOpenBlock={openBlock}
            settings={cfg}
          />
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
        </div>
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
  earlier,
  onOpen,
  onOpenBlock,
  settings,
}: {
  settings: Settings
  items: Item[]
  scope: Scope
  now: number
  next: Block | undefined
  /** Blocks of today that have started: when nothing is next they explain the planned total. */
  earlier: number
  onOpen: (id: string) => void
  onOpenBlock: (b: Block) => void
}) {
  const entries = useEntries()
  const run = runningEntries(entries)[0]
  const item = run?.item_id ? items.find((i) => i.id === run.item_id) : undefined
  return (
    <Section title="Now" className="hm-now">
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
              <button
                className="btn primary hm-stop"
                onClick={() => void tracking.startTimer(null)}
              >
                Start
              </button>
              <button className="btn ghost hm-stop" onClick={openTrackTime}>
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
              <b>{clockText(next.start, settings.timeFormat)}</b>
              <span className="hm-name">{next.name}</span>
            </button>
          ) : (
            <span className="hm-sub">
              Nothing else planned today
              {earlier > 0 && ` (${earlier} earlier)`}
            </span>
          )}
        </div>
      </div>
    </Section>
  )
}

function Timeline({
  full,
  jump,
  blocks,
  scope,
  now,
  day,
  onOpen,
  settings,
}: {
  full: boolean
  jump: number
  blocks: Block[]
  scope: Scope
  now: number
  day: number
  onOpen: (b: Block) => void
  settings: Settings
}) {
  const h24 = settings.timeFormat === '24h'
  const work = { days: settings.workDays, start: settings.workStart, end: settings.workEnd }
  const w = useMemo(
    () => timelineWindow({ start: work.start, end: work.end }, blocks, day, full),
    [blocks, day, full, work.start, work.end],
  )
  const placed = useMemo(() => placeBlocks(blocks, day, w), [blocks, day, w])
  const shade = shadedRanges(w, work, day)
  const nowTop = timeTop(now, day, w)
  const scroller = useRef<HTMLDivElement>(null)
  const px = (min: number) => ((min - w.fromMin) / 60) * HOUR_PX
  const toNow = (smooth: boolean) =>
    scroller.current?.scrollTo({
      top: timelineScroll(Date.now(), day, w, work),
      behavior: smooth ? 'smooth' : 'auto',
    })
  // Open an hour before now, again when the window changes (Full day), not on every tick.
  useEffect(() => {
    toNow(false)
  }, [w.fromMin, w.toMin, day]) // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true)
  useEffect(() => {
    if (first.current) first.current = false
    else toNow(true)
  }, [jump]) // eslint-disable-line react-hooks/exhaustive-deps
  // Blocks above or below what the scroller shows get a pill, so the planned total never
  // counts something the grid hides.
  const [out, setOut] = useState({ above: 0, below: 0 })
  const measure = () => {
    const el = scroller.current
    if (!el) return
    let above = 0
    let below = 0
    for (const p of placed) {
      if (p.top + p.height <= el.scrollTop + 1) above += 1
      else if (p.top >= el.scrollTop + el.clientHeight - 1) below += 1
    }
    setOut((o) => (o.above === above && o.below === below ? o : { above, below }))
  }
  useEffect(measure)
  const peek = (dir: 'above' | 'below') => {
    const el = scroller.current
    if (!el) return
    const list = placed.filter((p) =>
      dir === 'above'
        ? p.top + p.height <= el.scrollTop + 1
        : p.top >= el.scrollTop + el.clientHeight - 1,
    )
    const p = dir === 'above' ? list.at(-1) : list[0]
    if (p) el.scrollTo({ top: Math.max(0, p.top - 24), behavior: 'smooth' })
  }
  const hours: number[] = []
  for (let m = Math.ceil(w.fromMin / 60) * 60; m < w.toMin; m += 60) hours.push(m / 60)
  const halves: number[] = []
  for (let m = Math.ceil(w.fromMin / 60) * 60 - 30; m < w.toMin; m += 60) {
    if (m > w.fromMin) halves.push(m)
  }
  return (
    <div className="hm-tl-wrap">
      {out.above > 0 && (
        <button className="hm-tl-more up" onClick={() => peek('above')}>
          <ArrowUp size={12} /> {out.above} earlier
        </button>
      )}
      {out.below > 0 && (
        <button className="hm-tl-more down" onClick={() => peek('below')}>
          <ArrowDown size={12} /> {out.below} later
        </button>
      )}
      <div className="hm-tl" ref={scroller} onScroll={measure}>
        <div className="hm-tl-in" style={{ height: windowHeight(w) }}>
          {shade.map((r) => (
            <div
              key={r.fromMin}
              className="hm-tl-off"
              style={{ top: px(r.fromMin), height: px(r.toMin) - px(r.fromMin) }}
            />
          ))}
          {hours.map((h, i) => (
            <div
              key={h}
              className={i === 0 ? 'hm-tl-hour first' : 'hm-tl-hour'}
              style={{ top: px(h * 60) }}
            >
              <span>{hourText(h, h24)}</span>
            </div>
          ))}
          {halves.map((m) => (
            <div key={m} className="hm-tl-half" style={{ top: px(m) }} />
          ))}
          {placed.map(({ block: b, top, height, col, cols }) => {
            const mode = blockMode(height - 2)
            const c = scope.color(b.containerId)
            const range = `${clockText(b.start, settings.timeFormat)}–${clockText(b.end, settings.timeFormat)}`
            return (
              <button
                key={b.key}
                className={`hm-tb mode-${mode}${b.closed ? ' closed' : ''}${b.ghost ? ' ghost' : ''}${
                  b.start <= now && b.end > now ? ' live' : ''
                }`}
                style={{
                  ...tint(c),
                  top: top + 1,
                  height: height - 2,
                  left: `calc(54px + (100% - 58px) * ${col / cols})`,
                  width: `calc((100% - 58px) / ${cols} - 2px)`,
                }}
                title={`${b.name}, ${range}, ${formatDuration(b.trackedMs)} tracked`}
                onClick={() => onOpen(b)}
              >
                <span className="hm-tb-name">
                  {b.ghost && <Repeat size={11} aria-label="Repeats" />}
                  {b.name}
                </span>
                <span className="hm-tb-time">
                  {mode === 'tiny' ? clockText(b.start, settings.timeFormat) : range}
                </span>
              </button>
            )
          })}
          {nowTop !== null && (
            <div className="hm-tl-now" style={{ top: nowTop }} aria-label="Current time" />
          )}
          {blocks.length === 0 && <p className="hm-tl-empty">Nothing planned today</p>}
        </div>
      </div>
    </div>
  )
}

const overdueLabel = (i: Item, now: number) => {
  const n = daysOverdue(i, now)
  return n === 1 ? '1 day overdue' : `${n} days overdue`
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
  const both = due.overdue.length > 0 && due.today.length > 0
  const row = (i: Item, late: boolean) => (
    <li key={i.id} className="hm-duerow">
      <button
        className="hm-act"
        aria-label={`Complete ${i.name}`}
        title="Complete"
        onClick={() => void actions.setStatus(i.id, 'complete')}
      >
        <Check size={16} />
      </button>
      <button className="hm-row" onClick={() => onOpen(i.id)}>
        <Dot color={scope.color(i.container_id)} />
        <span className="hm-main">
          <span className="hm-name">{i.name}</span>
          <span className="hm-sub">
            {late
              ? `${scope.where(i.container_id)} · ${overdueLabel(i, now)}`
              : scope.where(i.container_id)}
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
          {both && <h3 className="hm-sh red">Overdue</h3>}
          <ul className="hm-list">{due.overdue.map((i) => row(i, true))}</ul>
          {both && <h3 className="hm-sh">Today</h3>}
          <ul className="hm-list">{due.today.map((i) => row(i, false))}</ul>
        </>
      )}
    </section>
  )
}
