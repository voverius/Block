import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { tracking } from '../data/tracking'
import { useContainers, useEntries, useItems, useNow } from '../app'
import { formatClock, formatDuration } from '../lib/format'
import { editText, parseEditDuration, quickRange, recentTasks } from '../lib/quickTime'
import {
  editRange,
  historyDays,
  listName,
  pathOf,
  searchTasks,
  visibleDays,
  type TaskHit,
} from '../lib/timerHistory'
import { entryDayLabel, runningEntries, timerColor, trackedOnDay } from '../lib/timer'
import { zoneDayKey } from '../lib/zone'
import type { TimeEntry } from '../lib/types'
import { Button, DateField, IconButton } from './controls'
import { Maximize2, Pencil, Play, Search, Square, X } from './icons'

const RECENT = 5

/** The row's colour is its list or space, as on the calendar, never the status. */
const rowStyle = (color: string | null) =>
  (color ? { '--row': color } : undefined) as CSSProperties | undefined

/** The list beside a task name; left out when both are the same word (Gym in Gym). */
const Where = ({ name, list }: { name: string; list: string }) =>
  list && list !== name ? <span className="tm-where">{list}</span> : null

/**
 * The timer popover (desktop) and Track time page (phone). One job: choose a task (search or
 * recent), type a time, pick a date, Save. Nothing moves while doing it: the task list keeps its
 * height and the chosen task stays in it, highlighted. History below repeats a task into the form
 * on click; its pencil edits that entry. Clock times are never shown.
 */
export function TrackTimePanel({
  onClose,
  onOpen,
  page,
}: {
  onClose?: () => void
  onOpen?: (id: string) => void
  /** The phone's page: nothing to close, the page scrolls, and no keyboard on arrival. */
  page?: boolean
}) {
  const entries = useEntries()
  const items = useItems()
  const containers = useContainers()
  const running = runningEntries(entries)[0]
  const now = useNow(1000)
  const [taskId, setTaskId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [text, setText] = useState('')
  const [day, setDay] = useState(() => zoneDayKey(Date.now()))
  const [editing, setEditing] = useState<TimeEntry | null>(null)
  /** The edited entry's duration as the form started: kept exactly until the text changes. */
  const [initial, setInitial] = useState<{ text: string; ms: number } | null>(null)
  const [older, setOlder] = useState(0)
  const [pending, setPending] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const busy = useRef(false)
  const uid = useId()
  const search = useRef<HTMLInputElement>(null)
  const duration = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!page) search.current?.focus()
  }, [page])

  const toTop = () => {
    const box = page ? panel.current?.closest('.view') : panel.current
    box?.scrollTo({ top: 0 })
  }

  const colorOf = (id: string) => timerColor(containers, id)
  const picked = taskId ? items.find((i) => i.id === taskId) : undefined
  const typing = query.trim() !== ''
  const recent = recentTasks(entries, items, containers, RECENT)
  // A task chosen by search or from History joins the recent ones, on top.
  const hits: TaskHit[] = typing
    ? searchTasks(query, items, containers, entries)
    : picked && !recent.some((r) => r.item.id === picked.id)
      ? [{ item: picked, path: pathOf(containers, picked.container_id) }, ...recent].slice(
          0,
          RECENT,
        )
      : recent
  // Same name in the same list: the task's day tells them apart.
  const twin = (h: TaskHit) =>
    hits.some(
      (o) => o !== h && o.item.name === h.item.name && o.item.container_id === h.item.container_id,
    )
  const dayOf = (h: TaskHit) => {
    const at = h.item.start_at ?? h.item.due_at
    return at !== null && twin(h) ? entryDayLabel(at, now) : null
  }
  const parsed = parseEditDuration(text, editing ? initial : null)
  const rangeAt = (at: number) =>
    !parsed.ok
      ? null
      : editing
        ? editRange(editing, parsed.ms, day, at)
        : quickRange(parsed.ms, day, at)
  const range = rangeAt(now)
  const hasTask = !!picked || (!!editing && editing.item_id === null)
  const error =
    range && !range.ok
      ? range.reason === 'future'
        ? 'That date is in the future'
        : 'The clocks changed at this time on that day. Pick another date'
      : !parsed.ok && (text.trim() || attempted)
        ? (parsed.error ?? 'Enter a time, such as 45m or 1h 30m')
        : attempted && !hasTask
          ? 'Choose a task first'
          : null
  const ready = hasTask && !!range?.ok

  const focusTime = () =>
    requestAnimationFrame(() => {
      toTop()
      duration.current?.focus({ preventScroll: true })
    })
  const pick = (id: string) => {
    setTaskId(id)
    setQuery('')
    setActive(0)
    setAttempted(false)
    focusTime()
  }
  const reset = () => {
    setEditing(null)
    setInitial(null)
    setText('')
    setAttempted(false)
    setDay(zoneDayKey(Date.now()))
  }
  /** A History row starts a new entry of the same task, today. */
  const repeat = (id: string) => {
    reset()
    pick(id)
  }
  const edit = (e: TimeEntry) => {
    const ms = e.duration_ms ?? Math.max(0, (e.end_at ?? now) - e.start_at)
    const shown = editText(ms, formatDuration)
    setEditing(e)
    setTaskId(e.item_id)
    setQuery('')
    setInitial({ text: shown, ms })
    setText(shown)
    setDay(zoneDayKey(e.end_at ?? now))
    setAttempted(false)
    focusTime()
  }
  const start = (id: string) => {
    void tracking.startTimer(id)
    toTop()
    onClose?.()
  }
  const open = (id: string) => {
    onClose?.()
    onOpen?.(id)
  }
  const save = async () => {
    setAttempted(true)
    const r = rangeAt(Date.now())
    if (busy.current || !hasTask || !r?.ok) return
    busy.current = true
    setPending(true)
    try {
      if (editing) {
        await tracking.editEntry(editing.id, { item_id: taskId, start: r.start, end: r.end })
        reset()
      } else if (picked) {
        await tracking.addQuickEntry({ item_id: picked.id, start: r.start, end: r.end })
        setText('')
        setAttempted(false)
        duration.current?.focus()
      }
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const { shown, more } = visibleDays(historyDays(entries, items, containers, now), older)
  // Scrolling near the end shows more days, until the end is out of sight again.
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!end.current) return
    const io = new IntersectionObserver((seen) => {
      if (seen.some((e) => e.isIntersecting)) setOlder((n) => n + 1)
    })
    io.observe(end.current)
    return () => io.disconnect()
  }, [older, more])
  const listId = `${uid}-list`
  const runItem = running ? items.find((i) => i.id === running.item_id) : undefined

  return (
    <div className={`tm${page ? ' tm-page' : ''}`} ref={panel}>
      <div className="tm-form">
        <div className="tm-top">
          <h2 className="tm-title">{editing ? 'Edit entry' : 'Track time'}</h2>
          <span className="tm-today">Today {formatDuration(trackedOnDay(entries, now))}</span>
          {onClose && <IconButton label="Close timer" icon={<X size={16} />} onClick={onClose} />}
        </div>
        {running && (
          <section
            className="tm-running"
            aria-label="Running timer"
            style={rowStyle(runItem ? colorOf(runItem.container_id) : null)}
          >
            <button
              type="button"
              className="tm-pick"
              title="Open task"
              disabled={!runItem}
              onClick={() => runItem && open(runItem.id)}
            >
              <span className="tm-dot" />
              <span className="tm-name">{runItem?.name ?? 'No task'}</span>
            </button>
            <span className="tm-clock">{formatClock(now - running.start_at)}</span>
            <Button
              icon={<Square size={12} fill="currentColor" />}
              onClick={() => void tracking.stopTimer()}
            >
              Stop
            </Button>
          </section>
        )}
        <div className="tm-search">
          <Search size={16} aria-hidden />
          <input
            ref={search}
            className="ui-input"
            aria-controls={listId}
            aria-label="Search for a task"
            placeholder="Search for a task"
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                const d = e.key === 'ArrowDown' ? 1 : -1
                setActive((a) => Math.min(Math.max(a + d, 0), Math.max(hits.length - 1, 0)))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const h = hits[active]
                if (h) pick(h.item.id)
              }
            }}
          />
        </div>
        <ul
          className="tm-list tm-tasks"
          id={listId}
          aria-label={typing ? 'Search results' : 'Recent tasks'}
        >
          {hits.length === 0 && (
            <li className="tm-empty">{typing ? 'No matching tasks' : 'No recent tasks'}</li>
          )}
          {hits.map((h, i) => {
            const { id, name, container_id } = h.item
            const on = id === taskId
            return (
              <li
                key={id}
                className={`tm-row${on ? ' on' : ''}${typing && i === active ? ' active' : ''}`}
                style={rowStyle(colorOf(container_id))}
              >
                <button
                  type="button"
                  className="tm-pick"
                  aria-pressed={on}
                  title={`${name}\n${h.path}`}
                  onClick={() => pick(id)}
                >
                  <span className="tm-dot" />
                  <span className="tm-name">{name}</span>
                  <Where name={name} list={listName(containers, container_id)} />
                  {dayOf(h) && <span className="tm-day-of">{dayOf(h)}</span>}
                </button>
                {onOpen && (
                  <IconButton
                    className="tm-quiet"
                    label={`Open ${name}`}
                    icon={<Maximize2 size={14} />}
                    onClick={() => open(id)}
                  />
                )}
                {!editing && id !== running?.item_id && (
                  <IconButton
                    className="tm-quiet"
                    label={`${running ? 'Switch timer to' : 'Start timer on'} ${name}`}
                    icon={<Play size={14} fill="currentColor" />}
                    onClick={() => start(id)}
                  />
                )}
              </li>
            )
          })}
        </ul>
        <form
          className="tm-fields"
          aria-label={editing ? 'Edit entry' : 'Add time'}
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <div className="ui-field">
            <label className="ui-field-label" htmlFor={`${uid}-dur`}>
              Time
            </label>
            <input
              id={`${uid}-dur`}
              ref={duration}
              className={`ui-input${error && !parsed.ok ? ' invalid' : ''}`}
              placeholder="1h 30m"
              autoComplete="off"
              value={text}
              aria-invalid={error && !parsed.ok ? true : undefined}
              aria-describedby={error ? `${uid}-err` : undefined}
              onChange={(e) => setText(e.target.value)}
              // "90" reads back as "1h 30m" once left, so the time saved is the time shown.
              onBlur={() => {
                if (parsed.ok && parsed.ms >= 60_000 && !(editing && text === initial?.text))
                  setText(formatDuration(parsed.ms))
              }}
            />
          </div>
          <DateField
            label="Date"
            value={day}
            now={now}
            max={zoneDayKey(now)}
            onChange={(d) => d && setDay(d)}
          />
          <Button type="submit" variant="primary" pending={pending} disabled={!ready}>
            Save
          </Button>
        </form>
        {error && (
          <p className="tm-error" id={`${uid}-err`} role="alert">
            {error}
          </p>
        )}
        {editing && (
          <div className="tm-edit">
            <Button
              variant="danger"
              onClick={() => {
                void tracking.deleteEntry(editing.id)
                reset()
              }}
            >
              Delete entry
            </Button>
            <Button onClick={reset}>Cancel</Button>
          </div>
        )}
      </div>
      <section className="tm-history" aria-label="History">
        {shown.length === 0 && <p className="tm-empty">No time tracked yet</p>}
        {shown.map((d) => (
          <div key={d.key} className="tm-day">
            <span className="tm-when">{entryDayLabel(d.dayStart, now)}</span>
            <ul className="tm-list">
              {d.rows.map((r) => (
                <li
                  key={r.entry.id}
                  className={`tm-row${editing?.id === r.entry.id ? ' on' : ''}`}
                  data-entry={r.entry.id}
                  style={rowStyle(r.color)}
                >
                  <button
                    type="button"
                    className="tm-pick"
                    title={r.path ? `${r.name}\n${r.path}` : r.name}
                    disabled={!r.entry.item_id}
                    onClick={() => r.entry.item_id && repeat(r.entry.item_id)}
                  >
                    <span className="tm-dot" />
                    <span className="tm-name">{r.name}</span>
                    <Where name={r.name} list={r.list} />
                    <span className="tm-dur">{formatDuration(r.ms)}</span>
                  </button>
                  <IconButton
                    label={r.running ? 'Running' : `Edit ${r.name}, ${formatDuration(r.ms)}`}
                    icon={<Pencil size={14} />}
                    disabled={r.running}
                    onClick={() => edit(r.entry)}
                  />
                </li>
              ))}
            </ul>
          </div>
        ))}
        {more && <div ref={end} className="tm-end" aria-hidden />}
      </section>
    </div>
  )
}
