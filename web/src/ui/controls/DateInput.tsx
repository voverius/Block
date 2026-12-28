import { useEffect, useRef, useState } from 'react'
import { useIsMobile } from '../../app'
import { useSettings } from '../../data/settings'
import { monthGrid, monthName, startOfDay } from '../../lib/dates'
import { isTouch } from '../../lib/touch'
import { CalendarDays, ChevronLeft, ChevronRight, X } from '../icons'
import {
  afterMax,
  datePattern,
  dayOfMs,
  fieldDateText,
  moveDay,
  msOfDay,
  parseDateInput,
} from './dateText'
import { Field } from './Field'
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
  /** The latest day that can be chosen (YYYY-MM-DD): later days are greyed and refused. */
  max?: string
  /** "Now" for words like today and the picker's Today; the clock by default. */
  now?: number
}

/**
 * The app's one date field (design-r8 A; `DateField`). At rest it reads `Sun, 27 Dec 2026`
 * with a calendar icon. The first click opens the calendar on top; a second click on the text
 * selects it for typing while the calendar stays open and follows the text. Enter commits,
 * Escape restores. It reads the Settings format, ISO, the rest text and words such as today,
 * fri or 25 dec; other text shows `Date not recognised` and is kept. On phones the first tap
 * opens the calendar sheet with a text field at its top.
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
  max,
  now,
}: DateInputProps) {
  const cfg = useSettings()
  const phone = useIsMobile()
  const wrap = useRef<HTMLSpanElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [bad, setBad] = useState(false)
  const [open, setOpen] = useState(false)
  // Opened with ↓: the grid takes focus for the arrow keys; by pointer the text keeps it.
  const [byKey, setByKey] = useState(false)
  const day = value || null
  const shown = day ? fieldDateText(day) : ''
  const pattern = datePattern(cfg.dateFormat)
  const clock = () => now ?? Date.now()
  // What the calendar shows while typing: the day the text reads as, else the value.
  const typed = draft === null ? null : parseDateInput(draft, clock())

  const draftAfterMax = typed !== null && afterMax(typed, max)

  const pick = (d: string) => {
    setOpen(false)
    setDraft(null)
    setBad(false)
    if (d !== day) onChange(d)
  }
  /** Enter or leaving the field: a readable text is taken, other text stays with its error. */
  const commit = (close: boolean) => {
    if (draft === null) {
      if (close) setOpen(false)
      return
    }
    const text = draft.trim()
    if (!text) {
      setDraft(null)
      setBad(false)
      if (close) setOpen(false)
      if (optional && day) onChange(null)
      return
    }
    const parsed = parseDateInput(text, clock())
    if (parsed === null || afterMax(parsed, max)) {
      // The text stays; the calendar steps aside so the message under the field shows.
      setBad(true)
      if (close) setOpen(false)
      return
    }
    setDraft(null)
    setBad(false)
    if (close) setOpen(false)
    if (parsed !== day) onChange(parsed)
  }
  const restore = () => {
    setDraft(null)
    setBad(false)
    setOpen(false)
  }
  const startTyping = () => {
    setDraft(shown)
    // The text is already the rest text: select it now, and again once the draft renders.
    field.current?.select()
    requestAnimationFrame(() => field.current?.select())
  }

  const panel = (
    <DatePanel
      value={day}
      show={typed}
      max={max}
      now={clock()}
      weekStart={cfg.weekStart}
      focusGrid={byKey}
      onPick={(d) => {
        pick(d)
        if (!phone) setTimeout(() => field.current?.focus())
      }}
    />
  )

  return (
    <Field
      label={label}
      hideLabel={hideLabel}
      error={
        error ??
        (bad ? (draftAfterMax ? `Not after ${fieldDateText(max!)}` : 'Date not recognised') : null)
      }
      className={className}
    >
      {({ id, errorId }) => (
        <span ref={wrap} className={`ui-date-input${draft === null ? ' at-rest' : ''}`}>
          <input
            ref={field}
            id={id}
            className={`ui-input${bad || error ? ' invalid' : ''}`}
            placeholder={draft === null ? 'Choose a date' : pattern}
            autoComplete="off"
            readOnly={phone}
            inputMode={phone ? 'none' : undefined}
            aria-describedby={errorId}
            aria-invalid={bad || !!error || undefined}
            aria-haspopup="dialog"
            aria-expanded={open}
            data-keeps-escape={draft !== null ? '' : undefined}
            disabled={disabled}
            value={draft ?? shown}
            // Phones open on the click: a sheet opened on the press would take its own click.
            onClick={() => {
              if (phone && !disabled && !open) setOpen(true)
            }}
            onMouseDown={(e) => {
              if (disabled || phone) return
              // First click: the calendar; second click: the text, selected for typing.
              if (!open) {
                e.preventDefault()
                field.current?.focus()
                setByKey(false)
                setOpen(true)
              } else if (draft === null && !phone) {
                e.preventDefault()
                field.current?.focus()
                startTyping()
              }
            }}
            onChange={(e) => {
              setDraft(e.target.value)
              setBad(false)
              if (!open) setOpen(true)
            }}
            onBlur={(e) => {
              // Phones type in the sheet's own field; the read-only field has nothing to commit.
              if (phone) return
              const to = e.relatedTarget as Node | null
              const pop = document.querySelector('.ui-date-pop')
              if (to && (wrap.current?.contains(to) || pop?.contains(to))) return
              commit(true)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                if (draft === null) setOpen(!open)
                else commit(true)
              } else if (e.key === 'Escape' && draft !== null) {
                e.preventDefault()
                restore()
              } else if (e.key === 'ArrowDown' && draft === null) {
                e.preventDefault()
                setByKey(true)
                setOpen(true)
              } else if (draft === null && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
                // Typing straight away replaces the rest text.
                e.currentTarget.select()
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
            tabIndex={-1}
            disabled={disabled}
            onClick={() => setOpen(!open)}
          >
            <CalendarDays size={16} />
          </button>
          {open && (
            <Popover
              anchor={wrap}
              label={`Choose ${label.toLowerCase()}`}
              title={label}
              className="ui-date-pop"
              autoFocus={false}
              onClose={() => {
                if (draft !== null) commit(true)
                else setOpen(false)
              }}
            >
              {phone && (
                <PhoneDateText
                  label={label}
                  shown={shown}
                  pattern={pattern}
                  read={(t) => parseDateInput(t, clock())}
                  onPick={pick}
                />
              )}
              {panel}
            </Popover>
          )}
        </span>
      )}
    </Field>
  )
}

/** The phone sheet's text field: type a date and press Enter (or Go). */
function PhoneDateText({
  label,
  shown,
  pattern,
  read,
  onPick,
}: {
  label: string
  shown: string
  pattern: string
  read: (text: string) => string | null
  onPick: (day: string) => void
}) {
  const [text, setText] = useState(shown)
  const [bad, setBad] = useState(false)
  return (
    <div className="ui-date-sheet-text">
      <input
        className={`ui-input${bad ? ' invalid' : ''}`}
        aria-label={`Type ${label.toLowerCase()}`}
        placeholder={pattern}
        enterKeyHint="done"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setBad(false)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          const d = read(text)
          if (d) onPick(d)
          else setBad(true)
        }}
      />
      {bad && (
        <span className="ui-field-error" role="alert">
          Date not recognised
        </span>
      )}
    </div>
  )
}

/** The shared date field of design-r8 (alias of `DateInput`). */
export const DateField = DateInput
export type DateFieldProps = DateInputProps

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
  show = null,
  focusGrid = true,
  max,
}: {
  value: string | null
  now: number
  weekStart: 0 | 1
  onPick: (day: string) => void
  /** A day to move to while it changes (the text being typed into a date field). */
  show?: string | null
  /** The chosen day takes focus when shown; off when a text field keeps it. */
  focusGrid?: boolean
  /** The latest day that can be picked (YYYY-MM-DD); later days are greyed. */
  max?: string
}) {
  const today = startOfDay(now)
  const chosen = value ? msOfDay(value) : null
  const [focus, setFocus] = useState(chosen ?? today)
  const shownMs = show ? msOfDay(show) : null
  useEffect(() => {
    if (shownMs !== null) setFocus(shownMs)
  }, [shownMs])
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
    if (isTouch() || !focusGrid) return
    const t = setTimeout(focusCell)
    return () => clearTimeout(t)
  }, [focusGrid])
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
            afterMax(dayOfMs(d), max) ? 'later' : '',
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
              disabled={afterMax(dayOfMs(d), max)}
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
