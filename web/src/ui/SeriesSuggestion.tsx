import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useItems, usePersisted } from '../app'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import {
  editedRule,
  existingSeries,
  suggestionFor,
  suggestionText,
  suggestSeries,
  weekdaysLabel,
  type SeriesSuggestion,
} from '../lib/recurrenceInfer'
import { useSettings } from '../data/settings'
import { formatDuration } from '../lib/format'
import { parseDuration, parseTimeOfDay } from '../lib/duration'
import { clockText, minutesToClock, weekOrder } from '../lib/settings'
import { afterCompletionText, describeRule, type RecurrenceRule } from '../lib/recurrence'
import { unpickableIds } from '../lib/tree'
import { takeSeriesFocus } from '../lib/seriesFocus'
import { Repeat, X } from './icons'

/**
 * Series the app has noticed in the tasks (the ClickUp API hides repeat rules, so "Gym" arrives
 * as separate tasks). Suggestions the user dismissed stay away.
 */
export function useSeriesSuggestions() {
  const items = useItems()
  const containers = useContainers()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const [dismissed, setDismissed] = usePersisted<string[]>('block.series.dismissed', [])
  const all = useMemo(
    () => suggestSeries(items, recurrences, Date.now(), unpickableIds(containers)),
    [items, recurrences, containers],
  )
  const list = useMemo(() => all.filter((s) => !dismissed.includes(s.key)), [all, dismissed])
  return {
    list,
    all,
    dismiss: (s: SeriesSuggestion) => setDismissed([...dismissed, s.key]),
    /** Creates the local rule on the latest occurrence, so the next ones appear as ghosts. */
    accept: (s: SeriesSuggestion) => tracking.setRecurrence(s.headId, s.rule),
  }
}

const DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/**
 * The small editor behind "Set up" (and "Edit days"): day toggles, start time and length,
 * prefilled with what was inferred; nothing is created until Confirm.
 */
export function SeriesEditor({
  name,
  rule,
  weekdays,
  timeMin,
  durationMin,
  onConfirm,
  onCancel,
}: {
  name: string
  rule: RecurrenceRule
  weekdays: number[]
  timeMin: number
  durationMin: number
  onConfirm: (rule: RecurrenceRule) => void
  onCancel: () => void
}) {
  const { weekStart } = useSettings()
  const [days, setDays] = useState(weekdays)
  const [trigger, setTrigger] = useState(rule.trigger)
  // Days apply to daily and weekly series; a monthly one keeps its own day of the month.
  const byDays = rule.unit === 'day' || rule.unit === 'week'
  const [time, setTime] = useState(minutesToClock(timeMin))
  const [length, setLength] = useState(formatDuration(durationMin * 60_000))
  const start = parseTimeOfDay(time)
  const ms = parseDuration(length)
  const mins = ms === null ? null : Math.round(ms / 60_000)
  const ok = (!byDays || days.length > 0) && start !== null && mins !== null && mins > 0
  const toggle = (d: number) =>
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))
  return (
    <form
      className="series-edit"
      aria-label={`Repeat ${name}`}
      onSubmit={(e) => {
        e.preventDefault()
        if (ok) onConfirm(editedRule(rule, byDays ? days : null, start, mins, trigger))
      }}
    >
      {byDays && (
        <div className="se-days" role="group" aria-label="Days">
          {weekOrder(weekStart).map((d) => (
            <button
              key={d}
              type="button"
              className={`se-day${days.includes(d) ? ' on' : ''}`}
              aria-pressed={days.includes(d)}
              onClick={() => toggle(d)}
            >
              {DAY_LABEL[d]}
            </button>
          ))}
        </div>
      )}
      <div className="se-row">
        <label>
          <span>Start</span>
          <input
            value={time}
            aria-label="Start time"
            aria-invalid={start === null}
            onChange={(e) => setTime(e.target.value)}
            onBlur={() => start !== null && setTime(minutesToClock(start))}
          />
        </label>
        <label>
          <span>Duration</span>
          <input
            value={length}
            aria-label="Duration"
            aria-invalid={mins === null || mins <= 0}
            onChange={(e) => setLength(e.target.value)}
          />
        </label>
        <label>
          <span>Recurs</span>
          <select
            value={trigger}
            aria-label="Recurs"
            onChange={(e) => setTrigger(e.target.value as RecurrenceRule['trigger'])}
          >
            <option value="schedule">On schedule</option>
            <option value="complete">After completion</option>
          </select>
        </label>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!ok}>
          Confirm
        </button>
      </div>
    </form>
  )
}

/** A dismissible notice with the first suggestion, for the calendar. */
export function SeriesNotice() {
  const { list, dismiss } = useSeriesSuggestions()
  const { timeFormat } = useSettings()
  const [editing, setEditing] = useState<string | null>(null)
  const s = list[0]
  if (!s) return null
  return (
    <div className="series-wrap">
      <div className="series-note" role="status">
        <Repeat size={14} aria-hidden />
        <span className="sn-text">{suggestionText(s, timeFormat)}</span>
        <button className="btn sn-set" onClick={() => setEditing(s.key)}>
          Set up
        </button>
        <button className="sn-x" aria-label="Dismiss suggestion" onClick={() => dismiss(s)}>
          <X size={14} />
        </button>
      </div>
      {editing === s.key && <SuggestionEditor s={s} onDone={() => setEditing(null)} />}
    </div>
  )
}

function SuggestionEditor({ s, onDone }: { s: SeriesSuggestion; onDone: () => void }) {
  const { accept } = useSeriesSuggestions()
  return (
    <SeriesEditor
      name={s.name}
      rule={s.rule}
      weekdays={s.weekdays}
      timeMin={s.timeMin}
      durationMin={s.durationMin}
      onCancel={onDone}
      onConfirm={(rule) => {
        void accept({ ...s, rule })
        onDone()
      }}
    />
  )
}

/**
 * For a task's date editor: the detected series ("Gym repeats Mon-Sat 07:00-07:15", Set up opens
 * the editor) or, once it repeats, its days with an Edit button. Nothing for other tasks.
 */
export function SeriesSuggestionRow({ itemId }: { itemId: string }) {
  const { all, accept } = useSeriesSuggestions()
  const { timeFormat } = useSettings()
  const items = useItems()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const [open, setOpen] = useState(false)
  const s = suggestionFor(all, itemId)
  const have = existingSeries(items, recurrences, itemId)
  if (!s && !have) return null
  const week = have?.rule.unit === 'week' || have?.rule.unit === 'day'
  const mine = have ? items.find((i) => i.id === have.headId) : undefined
  const at = (have?.rule.timeMin ?? 0) * 60_000
  const text = s
    ? suggestionText(s, timeFormat)
    : have!.rule.trigger === 'complete'
      ? afterCompletionText(have!.rule)
      : `Repeats ${
          have!.rule.unit === 'day' && have!.rule.every === 1
            ? 'daily'
            : weekdaysLabel(have!.rule.weekdays)
        } ${have!.rule.timeMin === null ? '' : clockText(new Date(2026, 0, 1).getTime() + at, timeFormat)}`
  if (!s && !week) return null
  const cur = s ?? {
    name: mine?.name ?? '',
    rule: have!.rule,
    weekdays: have!.rule.unit === 'day' ? [0, 1, 2, 3, 4, 5, 6] : have!.rule.weekdays,
    timeMin: have!.rule.timeMin ?? 420,
    durationMin: have!.rule.durationMin ?? 60,
    headId: have!.headId,
  }
  return (
    <div className="series-wrap">
      <div className="series-note inline" role="status">
        <Repeat size={14} aria-hidden />
        <span className="sn-text">{text.trim()}</span>
        <button className="btn sn-set" onClick={() => setOpen(!open)}>
          {s ? 'Set up' : 'Edit days'}
        </button>
      </div>
      {open && (
        <SeriesEditor
          name={cur.name}
          rule={cur.rule}
          weekdays={cur.weekdays}
          timeMin={cur.timeMin}
          durationMin={cur.durationMin}
          onCancel={() => setOpen(false)}
          onConfirm={(rule) => {
            void (s ? accept({ ...s, rule }) : tracking.setRecurrence(cur.headId, rule))
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}

/**
 * The task panel's Repeat section: what the series does and the one place to change it (days,
 * start, duration) or stop it. A tapped ghost lands here, scrolled into view.
 */
export function SeriesSection({
  itemId,
  onOpen,
}: {
  itemId: string
  onOpen: (id: string) => void
}) {
  const { all, accept } = useSeriesSuggestions()
  const { timeFormat } = useSettings()
  const items = useItems()
  const recurrences = useLiveQuery(() => db.recurrences.toArray(), [], [])
  const [focus] = useState(() => takeSeriesFocus(itemId))
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLElement>(null)
  const s = suggestionFor(all, itemId)
  const have = existingSeries(items, recurrences, itemId)
  const week = have?.rule.unit === 'week' || have?.rule.unit === 'day'
  const shown = !!(s || have)
  useEffect(() => {
    if (focus && shown) box.current?.scrollIntoView({ block: 'start' })
  }, [focus, shown])
  const head = have ? items.find((i) => i.id === have.headId) : undefined
  if (!s && !have) return null
  const at = (have?.rule.timeMin ?? 0) * 60_000
  // The length ghosts and new occurrences get: the rule's, else the head task's own.
  const lengthMin =
    have?.rule.durationMin ||
    (head?.start_at != null && head.due_at != null
      ? Math.max(1, Math.round((head.due_at - head.start_at) / 60_000))
      : 0)
  const text = s
    ? suggestionText(s, timeFormat)
    : have!.rule.trigger === 'complete'
      ? afterCompletionText(have!.rule)
      : `Repeats ${
          have!.rule.unit === 'day' && have!.rule.every === 1
            ? 'daily'
            : have!.rule.unit === 'week'
              ? weekdaysLabel(have!.rule.weekdays)
              : describeRule(have!.rule).replace(/^Repeats /, '')
        } ${
          have!.rule.timeMin === null || !week
            ? ''
            : `${clockText(new Date(2026, 0, 1).getTime() + at, timeFormat)}${
                lengthMin
                  ? `-${clockText(new Date(2026, 0, 1).getTime() + at + lengthMin * 60_000, timeFormat)}`
                  : ''
              }`
        }`
  const cur = s ?? {
    name: head?.name ?? '',
    rule: have!.rule,
    weekdays: have!.rule.unit === 'day' ? [0, 1, 2, 3, 4, 5, 6] : have!.rule.weekdays,
    // Without a fixed time or length the series follows its task's own.
    timeMin:
      have!.rule.timeMin ??
      (head?.start_at != null
        ? new Date(head.start_at).getHours() * 60 + new Date(head.start_at).getMinutes()
        : 420),
    durationMin: lengthMin || 60,
    headId: have!.headId,
  }
  const editable = !!s || !!have
  return (
    <section className="tp-section tp-series" aria-label="Repeat" ref={box}>
      <div className="tp-section-head">
        <h3>
          <Repeat size={14} aria-hidden /> Repeat
        </h3>
      </div>
      <div className="series-card">
        <p className="sc-text">{text.trim()}</p>
        {focus?.ghost && (
          <p className="sc-sub">
            This is a coming occurrence of the series. Edit the series here, or open just this one.
          </p>
        )}
        <div className="sc-actions">
          {editable && (
            <button className="btn primary" onClick={() => setOpen(!open)} aria-expanded={open}>
              {s ? 'Set up series' : 'Edit series'}
            </button>
          )}
          {focus?.ghost && (
            <button
              className="btn"
              onClick={() => {
                void tracking.materialise(focus.ghost!).then((i) => i && onOpen(i.id))
              }}
            >
              Open this occurrence
            </button>
          )}
          {have && (
            <button
              className="btn ghost"
              onClick={() => void tracking.clearRecurrence(have.headId)}
            >
              Stop repeating
            </button>
          )}
        </div>
        {open && (
          <SeriesEditor
            name={cur.name}
            rule={cur.rule}
            weekdays={cur.weekdays}
            timeMin={cur.timeMin}
            durationMin={cur.durationMin}
            onCancel={() => setOpen(false)}
            onConfirm={(rule) => {
              void (s ? accept({ ...s, rule }) : tracking.setRecurrence(cur.headId, rule))
              setOpen(false)
            }}
          />
        )}
      </div>
    </section>
  )
}
