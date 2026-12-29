import { dateHasClock } from '../lib/calendar'
import { useState, type ReactNode } from 'react'
import {
  formatDateRange,
  hasTime,
  monthGrid,
  monthName,
  orderDates,
  quickPicks,
  startOfDay,
  withDay,
  withTime,
} from '../lib/dates'
import { useSettings } from '../data/settings'
import { dayWords } from '../lib/dayFormat'
import { wall } from '../lib/zone'
import { parseClock, quickHint } from '../lib/picker'
import { clockText, type TimeFormat } from '../lib/settings'
import { Popover } from './Popover'
import { ChevronDown, ChevronRight, ChevronUp, Plus, Repeat } from './icons'
import { Button, DateField, showToast } from './controls'
import { dayOfMs, msOfDay } from './controls/dateText'
import { weekdaysLabel } from '../lib/recurrenceInfer'
import { primaryDate, summaryDate, timeOfDay, type RecurrenceRule } from '../lib/recurrence'
import { tracking } from '../data/tracking'
import { useSeriesSuggestions } from './SeriesSuggestion'
import {
  RecurForm,
  RecurOverview,
  newRule,
  previews,
  skipWithUndo,
  stopWithUndo,
  summaryOf,
  useRecurState,
} from './RecurrenceEditor'

export interface Dates {
  start_at: number | null
  due_at: number | null
  /** Whether each date has a clock time (see `dateHasClock`); written with every change. */
  start_has_time?: 0 | 1 | null
  due_has_time?: 0 | 1 | null
  clickup_id?: string | null
}

interface Props {
  value: Dates
  onChange: (patch: Partial<Dates>) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  now: number
  /** Which date the picker starts on; the start date when empty, else the due date. */
  initial?: Which
  /** Close after a day or quick pick (not after a change of time). */
  closeOnPick?: boolean
  /** Overrides of the Settings clock and first weekday. */
  timeFormat?: TimeFormat
  weekStart?: 0 | 1
  /** Button content instead of the date range, e.g. the due date of a subtask row. */
  label?: ReactNode
  /** Accessible name of the button; "Dates" by default. */
  buttonLabel?: string
}

type Which = 'start_at' | 'due_at'
/** A time-of-day field in the clock chosen in Settings: type "07:00" or "7:15 pm", Enter or leave. */
function TimeField({
  label,
  value,
  format,
  onChange,
  timed,
}: {
  label: string
  value: number | null
  format: TimeFormat
  onChange: (minutes: number) => void
  /** The date has a clock time (0:00 included); by default any time but midnight. */
  timed?: boolean
}) {
  const shown = value === null || !(timed ?? hasTime(value)) ? '' : clockText(value, format)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const min = draft === null ? null : parseClock(draft)
    if (min !== null && min < 1440) onChange(min)
    setDraft(null)
  }
  return (
    <input
      aria-label={label}
      className={`time-in${draft !== null && draft !== '' && parseClock(draft) === null ? ' invalid' : ''}`}
      inputMode="text"
      placeholder={format === '24h' ? '--:--' : '--:-- am'}
      value={draft ?? shown}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.stopPropagation()
          commit()
        } else if (e.key === 'Escape' && draft !== null) {
          e.stopPropagation()
          setDraft(null)
        }
      }}
    />
  )
}

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const WEEK_SUN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

/** What the picker body needs; the trigger button is the caller's. */
interface BodyProps {
  value: Dates
  onChange: (patch: Partial<Dates>) => void
  now: number
  initial?: Which
  /** Called after a day or quick pick when the picker closes on picks. */
  onPicked?: () => void
  /** Closes the whole picker (the Recur panel's Save). */
  onClose?: () => void
  open?: boolean
  timeFormat?: TimeFormat
  weekStart?: 0 | 1
  /**
   * The task whose recurrence the picker shows (the task modal): `Set Recurring`, the summary
   * sentence, hatched coming dates and the Recur task panel.
   */
  recurItemId?: string
}

export function DatePicker({
  value,
  onChange,
  open,
  onOpenChange,
  now,
  initial,
  closeOnPick,
  timeFormat,
  weekStart,
  label,
  buttonLabel = 'Dates',
}: Props) {
  const cfg = useSettings()
  const range = formatDateRange(value.start_at, value.due_at, now, timeFormat ?? cfg.timeFormat)
  const summary = range ? (
    <span className="date-sum" title={range}>
      {range}
    </span>
  ) : (
    <span className="date-sum empty">
      <Plus size={13} /> Add dates
    </span>
  )
  return (
    <span className="date-picker">
      <button
        type="button"
        className="prop-btn date-btn"
        aria-label={buttonLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        {label ?? summary}
      </button>
      {open && (
        <Popover label="Choose dates" className="date-pop" onClose={() => onOpenChange(false)}>
          <DatesBody
            value={value}
            onChange={onChange}
            now={now}
            initial={initial}
            open={open}
            timeFormat={timeFormat}
            weekStart={weekStart}
            onPicked={closeOnPick ? () => onOpenChange(false) : undefined}
            onClose={() => onOpenChange(false)}
          />
        </Popover>
      )}
    </span>
  )
}

/**
 * ClickUp's date picker (clickup-ref 1e): Start and Due fields, quick dates, a month calendar.
 * For a task (`recurItemId`) it also holds the recurrence: `Set Recurring` (or the rule's
 * summary sentence), the coming dates hatched in the calendar, and the Recur task panel in
 * place of the quick dates.
 */
export function DatesBody({
  value,
  onChange: onChangeRaw,
  now,
  initial,
  onPicked,
  onClose,
  timeFormat: timeFormatProp,
  weekStart: weekStartProp,
  recurItemId,
}: BodyProps) {
  const cfg = useSettings()
  // Every change keeps Start before Due like ClickUp: a later start clears the due date.
  const onChange = (patch: Partial<Dates>) => onChangeRaw(orderDates(value, patch))
  const timeFormat = timeFormatProp ?? cfg.timeFormat
  const weekStart = weekStartProp ?? cfg.weekStart
  const [which, setWhich] = useState<Which>(
    initial ?? (value.start_at === null ? 'start_at' : 'due_at'),
  )
  const [cursor, setCursor] = useState(() => {
    const { y, m } = wall(value.start_at ?? value.due_at ?? now)
    return { y, m }
  })
  const recur = useRecurPart(recurItemId, now, timeFormat, onClose)
  const cur = value[which]

  /** Each change says whether its date has a time: a typed or picked time does, a day does not. */
  const flagOf = (w: Which) => (w === 'start_at' ? 'start_has_time' : 'due_has_time')
  const set = (ms: number | null, pick = false, timed?: boolean) => {
    // A day for an empty date has no time; a day for a set date keeps its clock and flag.
    const flag = timed ? 1 : value[which] === null || ms === null ? 0 : undefined
    onChange({ [which]: ms, ...(flag === undefined ? {} : { [flagOf(which)]: flag }) })
    if (ms !== null && which === 'start_at' && value.due_at === null) setWhich('due_at')
    if (pick) onPicked?.()
  }
  const move = (delta: number) => {
    const d = new Date(cursor.y, cursor.m + delta, 1)
    setCursor({ y: d.getFullYear(), m: d.getMonth() })
  }
  const days = new Set([value.start_at, value.due_at].filter((x) => x !== null).map(startOfDay))
  const hatched = new Set(recur.previewDays)
  const today = startOfDay(now)
  const lo = value.start_at !== null ? startOfDay(value.start_at) : null
  const hi = value.due_at !== null ? startOfDay(value.due_at) : null

  // One labelled row per date: the day (opens its month), the time, clear. Each value shows once.
  const row = (w: Which, label: string) => (
    <div className={`date-row${which === w ? ' on' : ''}`}>
      <span className="date-row-label">{label}</span>
      <DateField
        label={`${label} date`}
        hideLabel
        optional
        className="date-in-field"
        value={value[w] === null ? null : dayOfMs(value[w]!)}
        onChange={(day) => {
          const at = day === null ? null : msOfDay(day)
          if (at === null) {
            onChange({ [w]: null, [flagOf(w)]: 0 })
            return
          }
          const flag = value[w] === null ? 0 : undefined
          onChange({
            [w]: withDay(value[w], at),
            ...(flag === undefined ? {} : { [flagOf(w)]: flag }),
          })
          const shown = wall(at)
          setCursor({ y: shown.y, m: shown.m })
          setWhich(w === 'start_at' && value.due_at === null ? 'due_at' : w)
        }}
        now={now}
      />
      <TimeField
        label={`${label} time`}
        value={value[w]}
        format={timeFormat}
        timed={dateHasClock(value, w === 'start_at' ? 'start' : 'due')}
        onChange={(min) => {
          setWhich(w)
          onChange({ [w]: withTime(value[w] ?? today, min), [flagOf(w)]: 1 })
        }}
      />
    </div>
  )
  return (
    <div className={`date-panel${recur.panel ? ' recurring' : ''}`}>
      <div className="date-rows">
        {row('start_at', 'Start')}
        {row('due_at', 'Due')}
      </div>
      <div className="date-body">
        {recur.panel ?? (
          <div className="quick-col">
            <ul className="quick" aria-label="Quick picks">
              {quickPicks(now).map((p) => (
                <li key={p.key}>
                  <button
                    type="button"
                    className="pop-row"
                    onClick={() =>
                      set(p.key === 'later' ? p.at : withDay(cur, p.at), true, p.key === 'later')
                    }
                  >
                    {p.label}
                    <span className="spacer" />
                    <span className="muted">{quickHint(p, timeFormat)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {recur.entry}
          </div>
        )}
        <div className="cal" role="grid" aria-label="Calendar">
          <div className="cal-nav">
            <strong>
              {monthName(cursor.m)} {cursor.y}
            </strong>
            <span className="spacer" />
            <button
              type="button"
              className="link small"
              onClick={() => {
                const { y, m } = wall(now)
                setCursor({ y, m })
              }}
            >
              Today
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Previous month"
              onClick={() => move(-1)}
            >
              <ChevronUp size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Next month"
              onClick={() => move(1)}
            >
              <ChevronDown size={14} />
            </button>
          </div>
          <div className="cal-grid">
            {(weekStart === 0 ? WEEK_SUN : WEEK).map((w) => (
              <span key={w} className="cal-dow">
                {w}
              </span>
            ))}
            {monthGrid(cursor.y, cursor.m, weekStart).map((d) => {
              const day = wall(d)
              const inMonth = day.m === cursor.m
              const repeat = hatched.has(d) && !days.has(d)
              const cls = [
                'cal-day',
                inMonth ? '' : 'out',
                days.has(d) ? 'sel' : '',
                repeat ? 'repeat' : '',
                d === today ? 'today' : '',
                lo !== null && hi !== null && d > lo && d < hi ? 'between' : '',
              ].join(' ')
              return (
                <button
                  key={d}
                  type="button"
                  className={cls}
                  aria-pressed={days.has(d)}
                  aria-label={`${dayWords(day, { year: true })}${repeat ? ', repeats' : ''}`}
                  onClick={() => set(withDay(cur, d), true)}
                >
                  {day.d}
                </button>
              )
            })}
          </div>
        </div>
      </div>
      {recur.foot}
    </div>
  )
}

/**
 * The recurrence part of the picker for one task: the entry row or summary under the quick
 * dates, the Recur task panel, its footer, and the days to hatch. Nothing without a task.
 */
function useRecurPart(
  itemId: string | undefined,
  now: number,
  timeFormat: TimeFormat,
  onClose: (() => void) | undefined,
) {
  const state = useRecurState(itemId ?? '')
  const { list, accept, dismiss } = useSeriesSuggestions()
  const [draft, setDraft] = useState<RecurrenceRule | null>(null)
  const [overview, setOverview] = useState(false)
  const none = { panel: null, entry: null, foot: null, previewDays: [] as number[] }
  if (!itemId || !state.item) return none
  const { item, row, rule } = state
  const editing = draft ?? (overview ? rule : null)
  const shown = editing ?? rule
  const dates = shown ? previews(shown, item, row, now, draft !== null, overview ? 10 : 12) : []
  const previewDays = dates.map(startOfDay)
  const anchor = draft ? (primaryDate(item) ?? now) : row?.anchor_at
  const sentence = shown ? summaryOf(shown, item, dates[0], anchor, timeFormat) : ''
  const guess = rule ? undefined : list.find((s) => s.itemIds.includes(item.id))
  const save = async () => {
    if (!draft) return
    const before = row
    await tracking.setRecurrence(item.id, draft)
    setDraft(null)
    onClose?.()
    showToast({
      text: sentence.replace(/\.$/, ''),
      action: {
        label: 'Undo',
        run: () =>
          void (before ? tracking.restoreRecurrence(before) : tracking.clearRecurrence(item.id)),
      },
    })
  }
  const skip = () => void skipWithUndo(item.id)
  const stop = () => {
    setDraft(null)
    setOverview(false)
    void stopWithUndo(item.id)
  }
  const sync = () => {
    setDraft(null)
    void tracking.syncToDue(item.id)
  }
  const entry = rule ? null : guess ? (
    <div className="rec-suggest" role="group" aria-label="Suggested repeat">
      <span>
        <Repeat size={14} className="muted" /> Repeat {weekdaysLabel(guess.weekdays)} at{' '}
        {timeOfDay(guess.timeMin, timeFormat)}?
      </span>
      <span className="rec-suggest-actions">
        <Button variant="primary" onClick={() => void accept(guess)}>
          Apply
        </Button>
        <Button onClick={() => setDraft({ ...guess.rule, key: guess.key, members: guess.itemIds })}>
          Edit
        </Button>
        <Button variant="ghost" onClick={() => dismiss(guess)}>
          Dismiss
        </Button>
      </span>
    </div>
  ) : (
    <button
      type="button"
      className="pop-row rec-entry"
      onClick={() => setDraft(newRule(item, now))}
    >
      <Repeat size={14} className="muted" />
      Set Recurring
      <span className="spacer" />
      <ChevronRight size={14} className="muted" />
    </button>
  )
  if (!editing) {
    return {
      panel: null,
      entry,
      foot: rule ? (
        <button
          type="button"
          className="rec-summary"
          aria-label={`${sentence} Edit recurrence`}
          onClick={() => setDraft(rule)}
        >
          <Repeat size={14} /> {sentence}
        </button>
      ) : null,
      previewDays,
    }
  }
  const panel = overview ? (
    <RecurOverview dates={dates} item={item} onBack={() => setOverview(false)} />
  ) : (
    <RecurForm
      rule={editing}
      onRule={setDraft}
      item={item}
      now={now}
      saved={!!rule}
      onOverview={() => setOverview(true)}
      onSkip={skip}
      onStop={stop}
      onSync={sync}
    />
  )
  const foot = (
    <div className="rec-foot">
      <p className="rec-summary-text" aria-live="polite">
        {sentence}
      </p>
      <div className="rec-actions">
        {rule && (
          <>
            <Button variant="ghost" onClick={stop}>
              Stop recurring
            </Button>
            {dates[0] !== undefined && (
              <Button variant="ghost" onClick={skip}>
                Skip {summaryDate(dates[0]).replace(/, \d{4}$/, '')}
              </Button>
            )}
          </>
        )}
        <span className="spacer" />
        <Button
          onClick={() => {
            setDraft(null)
            setOverview(false)
          }}
        >
          Cancel
        </Button>
        <Button variant="primary" disabled={!draft} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  )
  return { panel, entry: null, foot, previewDays }
}
