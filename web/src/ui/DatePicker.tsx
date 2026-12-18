import { useState, type ReactNode } from 'react'
import {
  dayName,
  formatChip,
  hhmm,
  monthGrid,
  monthName,
  quickPicks,
  startOfDay,
  withDay,
  withTime,
} from '../lib/dates'
import { Popover } from './Popover'
import { ChevronDown, ChevronRight, ChevronUp, X } from './icons'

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
   * "Set Recurring" content (the recurrence editor); the row is hidden when absent. `done`
   * closes the whole popover once the rule is saved, removed or cancelled.
   */
  recurrence?: (done: () => void) => ReactNode
}

type Which = 'start_at' | 'due_at'
const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

export function DatePicker({ value, onChange, open, onOpenChange, now, recurrence }: Props) {
  const [which, setWhich] = useState<Which>(value.start_at === null ? 'start_at' : 'due_at')
  const [cursor, setCursor] = useState(() => {
    const d = new Date(value.start_at ?? value.due_at ?? now)
    return { y: d.getFullYear(), m: d.getMonth() }
  })
  const [showRecurring, setShowRecurring] = useState(false)
  const cur = value[which]
  const set = (ms: number | null) => {
    onChange({ [which]: ms })
    if (ms !== null && which === 'start_at' && value.due_at === null) setWhich('due_at')
  }
  const move = (delta: number) => {
    const d = new Date(cursor.y, cursor.m + delta, 1)
    setCursor({ y: d.getFullYear(), m: d.getMonth() })
  }
  const days = new Set([value.start_at, value.due_at].filter((x) => x !== null).map(startOfDay))
  const today = startOfDay(now)
  const lo = value.start_at !== null ? startOfDay(value.start_at) : null
  const hi = value.due_at !== null ? startOfDay(value.due_at) : null

  const chip = (w: Which, empty: string) => (
    <span className={`date-chip${which === w ? ' on' : ''}`}>
      <button
        type="button"
        className="date-chip-main"
        aria-pressed={which === w}
        onClick={() => setWhich(w)}
      >
        {value[w] === null ? empty : formatChip(value[w], now)}
      </button>
      {value[w] !== null && (
        <button
          type="button"
          className="icon-btn"
          aria-label={`Clear ${w === 'start_at' ? 'start' : 'due'} date`}
          onClick={() => onChange({ [w]: null })}
        >
          <X size={12} />
        </button>
      )}
    </span>
  )
  const summary =
    value.start_at === null && value.due_at === null ? (
      <span className="muted">Empty</span>
    ) : (
      <>
        <span>{value.start_at === null ? 'Start' : formatChip(value.start_at, now)}</span>
        <span className="muted"> → </span>
        <span>{value.due_at === null ? 'Due' : formatChip(value.due_at, now)}</span>
      </>
    )
  return (
    <span className="date-picker">
      <button
        type="button"
        className="prop-btn"
        aria-label="Dates"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        {summary}
      </button>
      {open && (
        <Popover label="Choose dates" className="date-pop" onClose={() => onOpenChange(false)}>
          <div className="date-chips">
            {chip('start_at', 'Start date')}
            <span className="muted">→</span>
            {chip('due_at', 'Due date')}
            <input
              type="time"
              step={900}
              aria-label="Time"
              className="time-in"
              value={cur === null ? '' : hhmm(cur)}
              onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number)
                if (h === undefined || m === undefined || Number.isNaN(h)) return
                set(withTime(cur ?? today, h * 60 + m))
              }}
            />
          </div>
          <div className="date-body">
            <ul className="quick" aria-label="Quick picks">
              {quickPicks(now).map((p) => (
                <li key={p.key}>
                  <button
                    type="button"
                    className="pop-row"
                    onClick={() => set(p.key === 'later' ? p.at : withDay(cur, p.at))}
                  >
                    {p.label}
                    <span className="spacer" />
                    <span className="muted">
                      {p.key === 'later'
                        ? hhmm(p.at)
                        : `${dayName(p.at)}, ${new Date(p.at).getDate()}`}
                    </span>
                  </button>
                </li>
              ))}
              {recurrence && (
                <li>
                  <button
                    type="button"
                    className="pop-row"
                    aria-expanded={showRecurring}
                    onClick={() => setShowRecurring(!showRecurring)}
                  >
                    Set Recurring <span className="spacer" />
                    <ChevronRight size={14} className="muted" />
                  </button>
                </li>
              )}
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
                {WEEK.map((w) => (
                  <span key={w} className="cal-dow">
                    {w}
                  </span>
                ))}
                {monthGrid(cursor.y, cursor.m).map((d) => {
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
                      onClick={() => set(withDay(cur, d))}
                    >
                      {new Date(d).getDate()}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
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
