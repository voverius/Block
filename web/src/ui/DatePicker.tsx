import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import {
  dayLabel,
  describeNaturalDate,
  formatDateRange,
  hasTime,
  monthGrid,
  monthName,
  orderDates,
  parseNaturalDate,
  quickPicks,
  startOfDay,
  withDay,
  withTime,
} from '../lib/dates'
import { useSettings } from '../data/settings'
import { parseClock, quickHint } from '../lib/picker'
import { clockText, type TimeFormat } from '../lib/settings'
import { Popover } from './Popover'
import { isTouch } from '../lib/touch'
import { ChevronDown, ChevronRight, ChevronUp, Plus, Repeat, X } from './icons'

export interface Dates {
  start_at: number | null
  due_at: number | null
}

interface Props {
  value: Dates
  onChange: (patch: Partial<Dates>) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  now: number
  /**
   * "Set up repeating schedule" content (the recurrence editor); the row is hidden when absent. `done`
   * closes the whole popover once the rule is saved, removed or cancelled.
   */
  recurrence?: (done: () => void) => ReactNode
  /** Extra rows above the repeat row, e.g. a detected-series suggestion. */
  extra?: ReactNode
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
}: {
  label: string
  value: number | null
  format: TimeFormat
  onChange: (minutes: number) => void
}) {
  const shown = value === null || !hasTime(value) ? '' : clockText(value, format)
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

/**
 * The day of a Start or Due row as a text field (ClickUp): shows "Tomorrow", takes typed dates
 * such as "tomorrow 3pm", "in 3 days 5pm", "fri" or "25 dec" with the reading shown below;
 * Enter sets it, Escape restores the shown day.
 */
function DayField({
  label,
  empty,
  value,
  now,
  timeFormat,
  active,
  inputRef,
  onFocus,
  onPick,
}: {
  label: string
  empty: string
  value: number | null
  now: number
  timeFormat: TimeFormat
  active: boolean
  inputRef?: Ref<HTMLInputElement>
  onFocus: () => void
  onPick: (at: number, hasTime: boolean) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const parsed = draft === null ? null : parseNaturalDate(draft, now)
  const shown = value === null ? '' : dayLabel(value, now)
  return (
    <span className="date-in-wrap">
      <input
        ref={inputRef}
        className={`date-chip-main date-in${draft && !parsed ? ' invalid' : ''}`}
        aria-label={`${label} date`}
        data-active={active || undefined}
        placeholder={empty}
        value={draft ?? shown}
        onFocus={(e) => {
          onFocus()
          e.currentTarget.select()
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          // Focus moving to the suggestion row (a tap) keeps the typed date for its click.
          if (!e.currentTarget.parentElement?.contains(e.relatedTarget)) setDraft(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.stopPropagation()
            if (parsed) {
              setDraft(null)
              onPick(parsed.at, parsed.hasTime)
            }
          } else if (e.key === 'Escape' && draft !== null) {
            e.stopPropagation()
            setDraft(null)
          }
        }}
      />
      {draft && (
        <span className="date-suggest" role="status">
          {parsed ? (
            <button
              type="button"
              className="date-suggest-btn"
              // The field keeps focus on a press; the tap or click itself sets the date.
              onMouseDown={(e) => e.preventDefault()}
              onBlur={(e) => {
                if (!e.currentTarget.closest('.date-in-wrap')?.contains(e.relatedTarget)) {
                  setDraft(null)
                }
              }}
              onClick={() => {
                setDraft(null)
                onPick(parsed.at, parsed.hasTime)
              }}
            >
              {describeNaturalDate(parsed, now, timeFormat)}
              <kbd>Enter</kbd>
            </button>
          ) : (
            <span className="muted">Try “tomorrow 3pm”, “fri” or “25 dec”</span>
          )}
        </span>
      )}
    </span>
  )
}

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const WEEK_SUN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

export function DatePicker({
  value,
  onChange: onChangeRaw,
  open,
  onOpenChange,
  now,
  recurrence,
  extra,
  initial,
  closeOnPick,
  timeFormat: timeFormatProp,
  weekStart: weekStartProp,
  label,
  buttonLabel = 'Dates',
}: Props) {
  const cfg = useSettings()
  const dueRef = useRef<HTMLInputElement>(null)
  const startRef = useRef<HTMLInputElement>(null)
  // Every change keeps Start before Due like ClickUp: a later start clears the due date.
  const onChange = (patch: Partial<Dates>) => onChangeRaw(orderDates(value, patch))
  const timeFormat = timeFormatProp ?? cfg.timeFormat
  const weekStart = weekStartProp ?? cfg.weekStart
  const [which, setWhich] = useState<Which>(
    initial ?? (value.start_at === null ? 'start_at' : 'due_at'),
  )
  const [cursor, setCursor] = useState(() => {
    const d = new Date(value.start_at ?? value.due_at ?? now)
    return { y: d.getFullYear(), m: d.getMonth() }
  })
  const [showRecurring, setShowRecurring] = useState(false)
  // The popover focuses its first field; the date being edited (Due when Start is set) wins.
  const focusWhich = useRef(which)
  focusWhich.current = which
  useEffect(() => {
    if (!open || isTouch()) return
    const w = focusWhich.current
    const t = setTimeout(() => (w === 'due_at' ? dueRef : startRef).current?.focus())
    return () => clearTimeout(t)
  }, [open])
  const cur = value[which]

  const set = (ms: number | null, pick = false) => {
    onChange({ [which]: ms })
    if (ms !== null && which === 'start_at' && value.due_at === null) setWhich('due_at')
    if (pick && closeOnPick) onOpenChange(false)
  }
  const move = (delta: number) => {
    const d = new Date(cursor.y, cursor.m + delta, 1)
    setCursor({ y: d.getFullYear(), m: d.getMonth() })
  }
  const days = new Set([value.start_at, value.due_at].filter((x) => x !== null).map(startOfDay))
  const today = startOfDay(now)
  const lo = value.start_at !== null ? startOfDay(value.start_at) : null
  const hi = value.due_at !== null ? startOfDay(value.due_at) : null

  // One labelled row per date: the day (opens its month), the time, clear. Each value shows once.
  const row = (w: Which, label: string, empty: string) => (
    <div className={`date-row${which === w ? ' on' : ''}`}>
      <span className="date-row-label">{label}</span>
      <DayField
        label={label}
        empty={empty}
        value={value[w]}
        now={now}
        timeFormat={timeFormat}
        active={which === w}
        inputRef={w === 'due_at' ? dueRef : startRef}
        onFocus={() => setWhich(w)}
        onPick={(at, timed) => {
          onChange({ [w]: timed ? at : withDay(value[w], at) })
          setCursor({ y: new Date(at).getFullYear(), m: new Date(at).getMonth() })
          // Like ClickUp, a typed start moves on to the due date.
          if (w === 'start_at') {
            setWhich('due_at')
            dueRef.current?.focus()
          }
        }}
      />
      <TimeField
        label={`${label} time`}
        value={value[w]}
        format={timeFormat}
        onChange={(min) => {
          setWhich(w)
          onChange({ [w]: withTime(value[w] ?? today, min) })
        }}
      />
      {value[w] !== null && (
        <button
          type="button"
          className="icon-btn"
          aria-label={`Clear ${label.toLowerCase()} date`}
          onClick={() => onChange({ [w]: null })}
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
  const range = formatDateRange(value.start_at, value.due_at, now, timeFormat)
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
          <div className="date-rows">
            {row('start_at', 'Start', 'Add start')}
            {row('due_at', 'Due', 'Add due')}
          </div>
          <div className="date-body">
            <ul className="quick" aria-label="Quick picks">
              {quickPicks(now).map((p) => (
                <li key={p.key}>
                  <button
                    type="button"
                    className="pop-row"
                    onClick={() => set(p.key === 'later' ? p.at : withDay(cur, p.at), true)}
                  >
                    {p.label}
                    <span className="spacer" />
                    <span className="muted">{quickHint(p, timeFormat)}</span>
                  </button>
                </li>
              ))}
            </ul>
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
                    const d = new Date(now)
                    setCursor({ y: d.getFullYear(), m: d.getMonth() })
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
                  const inMonth = new Date(d).getMonth() === cursor.m
                  const cls = [
                    'cal-day',
                    inMonth ? '' : 'out',
                    days.has(d) ? 'sel' : '',
                    d === today ? 'today' : '',
                    lo !== null && hi !== null && d > lo && d < hi ? 'between' : '',
                  ].join(' ')
                  return (
                    <button
                      key={d}
                      type="button"
                      className={cls}
                      aria-pressed={days.has(d)}
                      aria-label={new Date(d).toDateString()}
                      onClick={() => set(withDay(cur, d), true)}
                    >
                      {new Date(d).getDate()}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
          {(extra || recurrence) && (
            <div className="date-foot">
              {extra}
              {recurrence && (
                <button
                  type="button"
                  className="pop-row"
                  aria-expanded={showRecurring}
                  onClick={() => setShowRecurring(!showRecurring)}
                >
                  <Repeat size={14} className="muted" />
                  Set up repeating schedule
                  <span className="spacer" />
                  <ChevronRight
                    size={14}
                    className={`muted date-caret${showRecurring ? ' open' : ''}`}
                  />
                </button>
              )}
            </div>
          )}
          {recurrence && showRecurring && (
            <div className="recurring-slot">
              {recurrence(() => {
                setShowRecurring(false)
                onOpenChange(false)
              })}
            </div>
          )}
        </Popover>
      )}
    </span>
  )
}
