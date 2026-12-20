import { useContext, useEffect, useRef, useState } from 'react'
import { useSettings } from '../../data/settings'
import { monthGrid, monthName, startOfDay } from '../../lib/dates'
import { dayText } from '../../lib/settings'
import { isTouch } from '../../lib/touch'
import { CalendarDays, ChevronLeft, ChevronRight, X } from '../icons'
import { datePattern, dayOfMs, moveDay, msOfDay, parseDateInput } from './dateText'
import { Field } from './Field'
import { NestContext } from './nest'
import { Popover } from './Popover'

export interface DateInputProps {
  label: string
  /** Keeps the label for screen readers only. */
  hideLabel?: boolean
  /** The day as YYYY-MM-DD; null or '' when empty. */
  value: string | null
  onChange: (day: string | null) => void
  /** Optional fields show a clear button while they hold a value. */
  optional?: boolean
  /** An error from the caller (e.g. "before the start"); typing errors are shown by the field. */
  error?: string | null
  disabled?: boolean
  className?: string
  /** "Now" for words like today and the picker's Today; the clock by default. */
  now?: number
}

/**
 * The app's one date field (design-system 11): text in the Settings date format with a
 * calendar button inside its right edge. Typing takes the Settings format, ISO and words such as
 * today, tomorrow, yesterday, fri or 25 dec; an unreadable entry keeps the previous value and
 * shows an error line. ↓ or the button opens the calendar (a bottom sheet on phones).
 */
export function DateInput({
  label,
  hideLabel,
  value,
  onChange,
  optional = false,
  error,
  disabled,
  className,
  now,
}: DateInputProps) {
  const cfg = useSettings()
  const wrap = useRef<HTMLSpanElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const [open, setOpen] = useState(false)
  const day = value || null
  const shown = day ? dayText(day, cfg.dateFormat) : ''
  const pattern = datePattern(cfg.dateFormat)
  const clock = () => now ?? Date.now()
  // Inside a popover or sheet the calendar replaces its content (design-system 12).
  const nest = useContext(NestContext)
  const pick = (d: string) => {
    setOpen(false)
    setDraft(null)
    setBad(false)
    if (d !== day) onChange(d)
  }
  const pickRef = useRef(pick)
  useEffect(() => {
    pickRef.current = pick
  })
  // Day-stable, so the nested panel is not rebuilt on every render.
  const panelNow = open ? (now ?? startOfDay(Date.now())) : 0
  useEffect(() => {
    if (!nest || !open) return
    nest({
      title: label,
      onBack: () => {
        setOpen(false)
        // The field is hidden until the content returns.
        setTimeout(() => field.current?.focus())
      },
      node: (
        <DatePanel
          value={day}
          now={panelNow}
          weekStart={cfg.weekStart}
          onPick={(d) => {
            pickRef.current(d)
            setTimeout(() => field.current?.focus())
          }}
        />
      ),
    })
    return () => nest(null)
  }, [nest, open, day, label, panelNow, cfg.weekStart])

  const commit = () => {
    if (draft === null) return
    const text = draft.trim()
    setDraft(null)
    if (!text) {
      setBad(false)
      if (optional && day) onChange(null)
      return
    }
    const parsed = parseDateInput(text, cfg.dateFormat, clock())
    setBad(parsed === null)
    if (parsed && parsed !== day) onChange(parsed)
  }

  return (
    <Field
      label={label}
      hideLabel={hideLabel}
      error={error ?? (bad ? `Use ${pattern}, or a word like today or tomorrow` : null)}
      className={className}
    >
      {({ id, errorId }) => (
        <span ref={wrap} className="ui-date-input">
          <input
            ref={field}
            id={id}
            className={`ui-input${bad || error ? ' invalid' : ''}`}
            placeholder={pattern}
            autoComplete="off"
            aria-describedby={errorId}
            aria-invalid={bad || !!error || undefined}
            data-keeps-escape={draft !== null ? '' : undefined}
            disabled={disabled}
            value={draft ?? shown}
            onChange={(e) => {
              setDraft(e.target.value)
              setBad(false)
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (draft === null) return
                e.preventDefault()
                commit()
              } else if (e.key === 'Escape' && draft !== null) {
                e.preventDefault()
                setDraft(null)
                setBad(false)
              } else if (e.key === 'ArrowDown' && (e.altKey || draft === null)) {
                e.preventDefault()
                setOpen(true)
              }
            }}
          />
          {optional && day && !disabled && (
            <button
              type="button"
              className="ui-date-clear"
              aria-label={`Clear ${label.toLowerCase()}`}
              title="Clear"
              onClick={() => {
                setDraft(null)
                setBad(false)
                onChange(null)
              }}
            >
              <X size={12} />
            </button>
          )}
          <button
            type="button"
            className="ui-date-btn"
            aria-label={`Choose ${label.toLowerCase()}`}
            aria-haspopup="dialog"
            aria-expanded={open}
            disabled={disabled}
            onClick={() => setOpen(!open)}
          >
            <CalendarDays size={16} />
          </button>
          {open && !nest && (
            <Popover
              anchor={wrap}
              label={`Choose ${label.toLowerCase()}`}
              title={label}
              onClose={() => setOpen(false)}
            >
              <DatePanel value={day} now={clock()} weekStart={cfg.weekStart} onPick={pick} />
            </Popover>
          )}
        </span>
      )}
    </Field>
  )
}

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']
const WEEK_SUN = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']

/**
 * The month calendar of DateInput (design-system 11): week start per Settings, today in the
 * today colour, the chosen day filled, 32px cells (44px on phones), month arrows and Today.
 * Arrows move by day and week, Page keys by month, Home and End to the week's ends, Enter picks.
 */
export function DatePanel({
  value,
  now,
  weekStart,
  onPick,
}: {
  value: string | null
  now: number
  weekStart: 0 | 1
  onPick: (day: string) => void
}) {
  const today = startOfDay(now)
  const chosen = value ? msOfDay(value) : null
  const [focus, setFocus] = useState(chosen ?? today)
  const cursor = new Date(focus)
  const grid = monthGrid(cursor.getFullYear(), cursor.getMonth(), weekStart)
  const gridRef = useRef<HTMLDivElement>(null)
  const moved = useRef(false)
  const focusCell = () => gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  useEffect(() => {
    if (moved.current) focusCell()
  }, [focus])
  // The chosen day takes focus once the popover is shown (not on touch: no keyboard there).
  useEffect(() => {
    if (isTouch()) return
    const t = setTimeout(focusCell)
    return () => clearTimeout(t)
  }, [])
  const go = (d: number) => {
    moved.current = true
    setFocus(d)
  }
  const shiftMonth = (k: number) => {
    const last = new Date(cursor.getFullYear(), cursor.getMonth() + k + 1, 0).getDate()
    const d = new Date(cursor.getFullYear(), cursor.getMonth() + k, 1)
    setFocus(new Date(d.getFullYear(), d.getMonth(), Math.min(cursor.getDate(), last)).getTime())
  }
  return (
    <div className="ui-cal">
      <div className="ui-cal-nav">
        <span className="ui-cal-month" aria-live="polite">
          {monthName(cursor.getMonth())} {cursor.getFullYear()}
        </span>
        <button type="button" className="btn ghost ui-cal-today" onClick={() => setFocus(today)}>
          Today
        </button>
        <button
          type="button"
          className="btn ghost ui-icon-btn"
          aria-label="Previous month"
          onClick={() => shiftMonth(-1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          className="btn ghost ui-icon-btn"
          aria-label="Next month"
          onClick={() => shiftMonth(1)}
        >
          <ChevronRight size={16} />
        </button>
      </div>
      <div
        ref={gridRef}
        className="ui-cal-grid"
        role="grid"
        aria-label={`${monthName(cursor.getMonth())} ${cursor.getFullYear()}`}
        onKeyDown={(e) => {
          const next = moveDay(focus, e.key, weekStart)
          if (next === null) return
          e.preventDefault()
          go(next)
        }}
      >
        {(weekStart === 0 ? WEEK_SUN : WEEK).map((w) => (
          <span key={w} className="ui-cal-dow" aria-hidden="true">
            {w}
          </span>
        ))}
        {grid.map((d) => {
          const cls = [
            'ui-cal-day',
            new Date(d).getMonth() === cursor.getMonth() ? '' : 'out',
            d === chosen ? 'sel' : '',
            d === today ? 'today' : '',
          ]
          return (
            <button
              key={d}
              type="button"
              role="gridcell"
              className={cls.filter(Boolean).join(' ')}
              tabIndex={d === focus ? 0 : -1}
              aria-selected={d === chosen}
              aria-current={d === today ? 'date' : undefined}
              aria-label={new Date(d).toDateString()}
              onClick={() => onPick(dayOfMs(d))}
            >
              {new Date(d).getDate()}
            </button>
          )
        })}
      </div>
    </div>
  )
}
