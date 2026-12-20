import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useItems, usePersisted } from '../app'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import {
  editedRule,
  existingSeries,
  patternText,
  suggestionFor,
  suggestSeries,
  type SeriesSuggestion,
} from '../lib/recurrenceInfer'
import { useSettings } from '../data/settings'
import { formatDuration } from '../lib/format'
import { parseDuration } from '../lib/duration'
import { weekOrder, type TimeFormat } from '../lib/settings'
import { afterCompletionText, describeRule, type RecurrenceRule } from '../lib/recurrence'
import { unpickableIds } from '../lib/tree'
import { takeSeriesFocus } from '../lib/seriesFocus'
import { wall } from '../lib/zone'
import { Button, Select, TimeInput, showToast } from './controls'
import { shortDay } from '../lib/calendar'

/**
 * Patterns Block noticed in the tasks (the ClickUp API hides repeat rules, so "Gym" arrives as
 * separate tasks). Confident ones are applied on their own (lib/useReminders); the rest are
 * offered in the task's Repeat row. Suggestions the owner dismissed stay away.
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
    /** Creates the rule on the latest occurrence, linked to the tasks that formed it. */
    accept: (s: SeriesSuggestion) =>
      tracking.setRecurrence(s.headId, { ...s.rule, key: s.key, members: s.itemIds }),
  }
}

const DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const RECURS = [
  { value: 'schedule', label: 'On schedule' },
  { value: 'complete', label: 'After completion' },
]

/**
 * The small series editor: day toggles, start time and length, prefilled with what was inferred;
 * nothing changes until Save.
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
  const [start, setStart] = useState<number | null>(timeMin)
  const [length, setLength] = useState(formatDuration(durationMin * 60_000))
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
      <div className="se-grid">
        <TimeInput label="Start" value={start} onChange={setStart} />
        <label className="se-length">
          <span>Duration</span>
          <input
            className="ui-input"
            value={length}
            aria-invalid={mins === null || mins <= 0}
            onChange={(e) => setLength(e.target.value)}
          />
        </label>
        <Select
          label="Recurs"
          value={trigger}
          options={RECURS}
          onChange={(v) => setTrigger(v as RecurrenceRule['trigger'])}
        />
      </div>
      <div className="se-actions">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={!ok}>
          Save
        </Button>
      </div>
    </form>
  )
}

/** "Mon–Sat 7:00–7:15" or "Daily 7:00–7:15" for a weekly or daily rule, else a sentence. */
export function seriesText(rule: RecurrenceRule, lengthMin: number, format: TimeFormat): string {
  const text = ruleText(rule, lengthMin, format)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function ruleText(rule: RecurrenceRule, lengthMin: number, format: TimeFormat): string {
  if (rule.trigger === 'complete') return afterCompletionText(rule)
  if (rule.unit === 'day' && rule.every === 1)
    return patternText([0, 1, 2, 3, 4, 5, 6], rule.timeMin, lengthMin || null, format)
  if (rule.unit === 'week' && rule.every === 1 && rule.weekdays.length > 0)
    return patternText(rule.weekdays, rule.timeMin, lengthMin || null, format)
  return describeRule(rule).replace(/^Repeats /, '')
}

/**
 * The task modal's Repeat content (screens §1): what the series does and the place to change
 * it, skip this occurrence or stop it; for a weaker pattern, `Looks like … · Set up`.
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
  const have = existingSeries(items, recurrences, itemId)
  const s = have ? undefined : suggestionFor(all, itemId)
  const shown = !!(s || have)
  useEffect(() => {
    if (focus && shown) box.current?.scrollIntoView({ block: 'start' })
  }, [focus, shown])
  if (!have && !s) return null
  const me = items.find((i) => i.id === itemId)
  const head = have ? items.find((i) => i.id === have.headId) : undefined
  // The length occurrences get: the rule's, else the head task's own.
  const lengthMin =
    have?.rule.durationMin ||
    (head?.start_at != null && head.due_at != null
      ? Math.max(1, Math.round((head.due_at - head.start_at) / 60_000))
      : 0)
  const text = have
    ? `${seriesText(have.rule, lengthMin, timeFormat)}${have.rule.inferred ? ' · inferred' : ''}`
    : `Looks like ${patternText(s!.weekdays, s!.timeMin, s!.durationMin, timeFormat)}`
  const startMin = (ms: number | null | undefined) =>
    ms == null ? 420 : wall(ms).h * 60 + wall(ms).min
  const cur = have
    ? {
        name: head?.name ?? '',
        rule: have.rule,
        weekdays: have.rule.unit === 'day' ? [0, 1, 2, 3, 4, 5, 6] : have.rule.weekdays,
        timeMin: have.rule.timeMin ?? startMin(head?.start_at),
        durationMin: lengthMin || 60,
      }
    : s!
  // Skipping makes sense for an occurrence still to come (today included).
  const upcoming = !!me && (me.start_at ?? me.due_at ?? 0) >= Date.now() - 86_400_000
  return (
    <section className="tp-series" aria-label="Repeat" ref={box}>
      <p className="sc-text">{text}</p>
      {focus?.ghost && (
        <p className="sc-sub">
          Series, opened from the occurrence on {shortDay(focus.ghost.start_at ?? focus.ghost.at)}
        </p>
      )}
      {open ? (
        <SeriesEditor
          name={cur.name}
          rule={cur.rule}
          weekdays={cur.weekdays}
          timeMin={cur.timeMin}
          durationMin={cur.durationMin}
          onCancel={() => setOpen(false)}
          onConfirm={(rule) => {
            void (have ? tracking.setRecurrence(have.headId, rule) : accept({ ...s!, rule }))
            setOpen(false)
          }}
        />
      ) : (
        <div className="sc-actions">
          <Button variant={have ? 'secondary' : 'primary'} onClick={() => setOpen(true)}>
            {have ? 'Edit' : 'Set up'}
          </Button>
          {focus?.ghost && (
            <Button
              variant="secondary"
              onClick={() => {
                void tracking.materialise(focus.ghost!).then((i) => i && onOpen(i.id))
              }}
            >
              Open this occurrence
            </Button>
          )}
          {have && (focus?.ghost || upcoming) && (
            <Button
              variant="ghost"
              onClick={() => {
                const at = focus?.ghost?.start_at ?? me?.start_at ?? me?.due_at ?? Date.now()
                const name = focus?.ghost?.name ?? me?.name ?? ''
                void tracking
                  .skipOccurrence(focus?.ghost ? { ghost: focus.ghost } : { itemId })
                  .then((undo) =>
                    showToast({
                      text: `Skipped ${name} on ${shortDay(at)}`,
                      action: undo ? { label: 'Undo', run: undo } : undefined,
                    }),
                  )
              }}
            >
              Skip this occurrence
            </Button>
          )}
          {have && (
            <Button variant="ghost" onClick={() => void tracking.dismissSeries(have.seriesId)}>
              Stop repeating
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
