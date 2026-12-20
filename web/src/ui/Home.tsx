import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { makeActions } from '../data/actions'
import { store } from '../data/store'
import { tracking } from '../data/tracking'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { addDays, blockMode, dayStart, hourHeight, workWindow } from '../lib/calendar'
import { formatClock, formatDuration } from '../lib/format'
import { useSettings } from '../data/settings'
import { clockText, dateText, type Settings } from '../lib/settings'
import {
  activeSpaces,
  ALL,
  blocksOn,
  daySummary,
  dueDay,
  gutterLabels,
  makeScope,
  nextBlock,
  overdueAndToday,
  pastFamily,
  placeBlocks,
  routines,
  shadedRanges,
  timeTop,
  todayTitle,
  trackedShare,
  trackedSpans,
  type TrackedSpan,
  untilText,
  weekBySpace,
  type Block,
  type Scope,
} from '../lib/home'
import { runningEntries } from '../lib/timer'
import type { Item } from '../lib/types'
import { useGhosts } from '../lib/useGhosts'
import { wall } from '../lib/zone'
import { askSeriesFocus } from '../lib/seriesFocus'
import { blockColors, statusColor } from '../lib/colors'
import { Button, IconButton, Select, timeText } from './controls'
import { PageHeader } from './PageHeader'
import { CalendarClock, Check, Play, Repeat, Square } from './icons'

const actions = makeActions(store)
/** Room above the first and below the last hour line so their labels are never clipped. */
const LABEL_ROOM_PX = 12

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

/** Today: the timeline beside what runs now, what is late, routines and the week's tracking. */
export function Home({ onOpen }: Props) {
  const cfg = useSettings()
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const [filter, setFilter] = usePersisted<string>('block.home.space', ALL)
  const phone = useIsMobile()
  const running = runningEntries(entries).length > 0
  const tick = useNow(30_000)
  const sec = useNow(1000, running)
  const now = running ? sec : tick
  const today = dayStart(tick)
  const ghosts = useGhosts(today, addDays(today, 1))
  const root = useRef<HTMLDivElement>(null)
  const [avail, setAvail] = useState<number | null>(null)
  // The timeline card is as tall as the page area less its padding; the page scrolls beyond.
  useEffect(() => {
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
    () => makeScope(containers, showChips ? filter : ALL),
    [containers, filter, showChips],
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
      <PageHeader title={todayTitle(tick)}>{!phone && chips}</PageHeader>
      {phone && chips}
      <div className="hm-grid">
        <div className="hm-col hm-left">
          <Timeline
            blocks={blocks}
            scope={scope}
            now={now}
            day={today}
            running={runningEntries(entries)[0]?.item_id ?? null}
            onOpen={openBlock}
            settings={cfg}
            planned={summary.plannedMs}
            tracked={summary.trackedMs}
            spans={trackedSpans(entries, items, scope, today, now)}
          />
        </div>
        <div className="hm-col hm-right">
          <NowCard
            items={items}
            scope={scope}
            now={now}
            next={next}
            onOpen={onOpen}
            settings={cfg}
          />
          <DueSection due={due} scope={scope} onOpen={onOpen} settings={cfg} />
          {routine.length > 0 && (
            <Section title="Routines">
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
          )}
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

const range = (b: Block, fmt: Settings['timeFormat']) =>
  `${clockText(b.start, fmt)}–${clockText(b.end, fmt)}`

const pct = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0)

function NowCard({
  items,
  scope,
  now,
  next,
  onOpen,
  settings,
}: {
  settings: Settings
  items: Item[]
  scope: Scope
  now: number
  next: Block | undefined
  onOpen: (id: string) => void
}) {
  const entries = useEntries()
  const run = runningEntries(entries)[0]
  const item = run?.item_id ? items.find((i) => i.id === run.item_id) : undefined
  const options = useMemo(
    () =>
      items
        .filter(
          (i) =>
            i.deleted_at === null &&
            !i.archived &&
            i.status !== 'complete' &&
            i.status !== 'cancelled' &&
            scope.keeps(i.container_id),
        )
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((i) => ({
          value: i.id,
          label: i.name,
          dot: scope.color(i.container_id),
          hint: scope.where(i.container_id),
        })),
    [items, scope],
  )
  const fmt = settings.timeFormat
  return (
    <Section title="Now" className="hm-now">
      {run ? (
        <div className="hm-now-in">
          <div className="hm-now-row">
            <div className="hm-now-task">
              {item ? (
                <button className="hm-now-name link" onClick={() => onOpen(item.id)}>
                  {item.name}
                </button>
              ) : (
                <span className="hm-now-name">Timer without a task</span>
              )}
              {item && <span className="hm-sub">{scope.where(item.container_id)}</span>}
            </div>
            <div className="hm-clock" aria-live="off">
              {formatClock(now - run.start_at)}
            </div>
          </div>
          <Button
            variant="primary"
            icon={<Square size={12} fill="currentColor" />}
            onClick={() => void tracking.stopTimer()}
          >
            Stop timer
          </Button>
        </div>
      ) : (
        <div className="hm-now-in">
          {next && (
            <>
              <p className="hm-next">
                Next: <b>{next.name}</b> · {range(next, fmt)}{' '}
                <span className="hm-sub">({untilText(next.start - now)})</span>
              </p>
              {next.itemId && (
                <Button
                  variant="primary"
                  icon={<Play size={14} />}
                  onClick={() => void tracking.startTimer(next.itemId)}
                >
                  Start timer
                </Button>
              )}
            </>
          )}
          <Select
            label="Start timer on…"
            hideLabel
            placeholder="Start timer on…"
            value={null}
            options={options}
            onChange={(id) => void tracking.startTimer(id)}
          />
        </div>
      )}
    </Section>
  )
}

function Timeline({
  blocks,
  scope,
  now,
  day,
  running,
  onOpen,
  settings,
  planned,
  tracked,
  spans,
}: {
  blocks: Block[]
  scope: Scope
  now: number
  day: number
  running: string | null
  onOpen: (b: Block) => void
  settings: Settings
  planned: number
  tracked: number
  spans: TrackedSpan[]
}) {
  const fmt = settings.timeFormat
  const work = { days: settings.workDays, start: settings.workStart, end: settings.workEnd }
  const win = workWindow(work.start, work.end)
  const scroller = useRef<HTMLDivElement>(null)
  const [h, setH] = useState(0)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setH(el.clientHeight))
    ro.observe(el)
    setH(el.clientHeight)
    return () => ro.disconnect()
  }, [])
  // One uniform scale: the working window fills the card, but never less than 40px an hour;
  // a label's height of room stays above and below it so its first and last labels show whole.
  const px = hourHeight(h - 2 * LABEL_ROOM_PX, win.to - win.from)
  const placed = useMemo(() => placeBlocks(blocks, day, px), [blocks, day, px])
  const nowTop = timeTop(now, day, px)
  // Open on the top of the working window, again only when the day or that window changes.
  const opened = useRef('')
  const key = `${day}|${win.from}`
  useEffect(() => {
    if (h === 0 || opened.current === key) return
    opened.current = key
    if (scroller.current) scroller.current.scrollTop = (win.from / 60) * px - LABEL_ROOM_PX
  }, [h, key, px, win.from])
  const [nowOut, setNowOut] = useState(false)
  const measure = () => {
    const el = scroller.current
    if (!el || nowTop === null) return setNowOut(false)
    setNowOut(nowTop < el.scrollTop || nowTop > el.scrollTop + el.clientHeight)
  }
  useEffect(measure)
  const toNow = () =>
    scroller.current?.scrollTo({
      top: Math.max(0, (nowTop ?? 0) - h / 3),
      behavior: 'smooth',
    })
  const bounds = work.days.includes(wall(day).wd) ? [work.start, work.end] : []
  return (
    <section className="hm-card hm-today" aria-label="Timeline">
      <header className="hm-head">
        <h2>Timeline</h2>
        {nowOut && (
          <Button variant="ghost" className="hm-now-btn" onClick={toNow}>
            Now
          </Button>
        )}
      </header>
      <div className="hm-tl" ref={scroller} onScroll={measure}>
        <div className="hm-tl-in" style={{ height: 24 * px }}>
          {shadedRanges(work, day).map((r) => (
            <div
              key={r.fromMin}
              className="hm-tl-off"
              style={{ top: (r.fromMin / 60) * px, height: ((r.toMin - r.fromMin) / 60) * px }}
            />
          ))}
          {Array.from({ length: 24 }, (_, i) => (
            <div key={i} className="hm-tl-line" style={{ top: i * px }} />
          ))}
          {bounds.map((m) => (
            <div key={m} className="hm-tl-line strong" style={{ top: (m / 60) * px }} />
          ))}
          {gutterLabels(work, day).map((l) => (
            <span
              key={l.min}
              className={`hm-tl-label${l.strong ? ' strong' : ''}${l.min === 0 ? ' first' : ''}`}
              style={{ top: (l.min / 60) * px }}
            >
              {timeText(l.min % 1440, fmt)}
            </span>
          ))}
          {/* Tracked time runs in a lane at the right edge, beside the plan. */}
          {placed.map(({ block: b, top, height, col, cols }) => {
            const mode = blockMode(height - 2)
            const c = scope.color(b.containerId)
            const span = range(b, fmt)
            const past = !b.ghost && b.end < now
            const fam = pastFamily(blockColors(c).fill)
            const style = {
              ...tint(c),
              ...(past && {
                '--bf': `var(--block-past-${fam})`,
                '--bt': 'var(--block-past-text)',
                '--bl': `var(--block-past-line-${fam})`,
              }),
              ...(b.status && { '--st': statusColor(b.status) }),
              top: top + 1,
              height: height - 2,
              left: `calc(54px + (100% - 68px) * ${col / cols})`,
              width: `calc((100% - 68px) / ${cols} - 2px)`,
            } as CSSProperties
            return (
              <button
                key={b.key}
                className={`hm-tb mode-${mode}${b.ghost ? ' ghost' : ''}${
                  running !== null && b.itemId === running ? ' running' : ''
                }`}
                style={style}
                title={`${b.name}, ${span}, ${formatDuration(b.trackedMs)} tracked`}
                onClick={() => onOpen(b)}
              >
                <span className="hm-tb-name">
                  {b.ghost && height >= 28 && <Repeat size={11} aria-label="Repeats" />}
                  {b.name}
                </span>
                <span className="hm-tb-time">
                  {mode === 'tiny' ? clockText(b.start, fmt) : span}
                </span>
                {b.trackedMs > 0 && (
                  <span
                    className="hm-tb-bar"
                    aria-hidden
                    style={{ height: `${trackedShare(b) * 100}%` }}
                  />
                )}
              </button>
            )
          })}
          {spans.map((t) => (
            <span
              key={t.key}
              className="hm-tr"
              style={
                {
                  top: timeTop(t.start, day, px) ?? 0,
                  height: Math.max(2, ((t.end - t.start) / 3_600_000) * px),
                  '--tr': t.containerId ? scope.color(t.containerId) : 'var(--text-3)',
                } as CSSProperties
              }
              title={`${t.name} · ${clockText(t.start, fmt)}–${clockText(t.end, fmt)}`}
            />
          ))}
          {nowTop !== null && (
            <>
              <div className="hm-tl-now" style={{ top: nowTop }} aria-label="Current time" />
              <span className="hm-tl-nowtime" style={{ top: nowTop }}>
                {clockText(now, fmt)}
              </span>
            </>
          )}
          {blocks.length === 0 && (
            <p className="hm-tl-empty" style={{ top: (win.from / 60) * px + 16 }}>
              Nothing planned today
            </p>
          )}
        </div>
      </div>
      <footer className="hm-sum">
        {formatDuration(planned)} planned · {formatDuration(tracked)} tracked
      </footer>
    </section>
  )
}

function DueSection({
  due,
  scope,
  onOpen,
  settings,
}: {
  due: { overdue: Item[]; today: Item[] }
  scope: Scope
  onOpen: (id: string) => void
  settings: Settings
}) {
  const late = new Set(due.overdue.map((i) => i.id))
  const all = [...due.overdue, ...due.today]
  return (
    <Section title="Overdue and due today">
      {all.length === 0 && <p className="hm-empty">Nothing due</p>}
      <ul className="hm-list">
        {all.map((i) => {
          const day = dueDay(i)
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
                {day !== null && (
                  <span className={`hm-date${late.has(i.id) ? ' late' : ''}`}>
                    {dateText(day, settings.dateFormat)}
                  </span>
                )}
              </button>
              {late.has(i.id) && (
                <IconButton
                  label={`Move ${i.name} to today`}
                  icon={<CalendarClock size={16} />}
                  onClick={() => void actions.moveToToday([i.id], Date.now())}
                />
              )}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}
