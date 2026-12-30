import { useRef, useState, type ReactNode } from 'react'
import { useIsMobile } from '../../app'
import { useSettings } from '../../data/settings'
import { ChevronDown, ChevronLeft, ChevronRight } from '../icons'
import { DatePanel } from './DateInput'
import { Popover } from './Popover'

export interface TimeNavProps {
  /** The shown period on the date button: `Sunday 27 December`, `21 – 27 December 2026`. */
  label: string
  /** The phone's shorter label: `Sun 27 Dec`, `21 – 27 Dec`. */
  shortLabel?: string
  /** The phone's week number, `WK 53`, before the arrows. */
  week?: string
  /** The middle button: `Today` (default), `This year`... */
  todayLabel?: string
  /** The current period is showing: the middle button is tinted. */
  isCurrent: boolean
  onPrev: () => void
  onNext: () => void
  onToday: () => void
  /** Accessible names of the arrows: `Previous day`, `Next week`... */
  prevLabel?: string
  nextLabel?: string
  /** The ends of a bounded range (Budget's years): the arrow is disabled. */
  canPrev?: boolean
  canNext?: boolean
  /** The mini calendar: the shown day (YYYY-MM-DD) and what picking a day does. */
  day?: string
  onPickDay?: (day: string) => void
  /** A custom picker instead of the mini calendar (Budget: a year list); gets `close`. */
  picker?: (close: () => void) => ReactNode
}

/**
 * The one time navigation of every view (design-r8 B): a joined `‹ | Today | ›` group and
 * then a date button that opens the mini calendar. `Today` always returns to the current
 * period and is tinted while that period shows. Phone: one slim `‹ date ›` with the short
 * label; `Today` appears only away from the current period, and not where a list picks it.
 */
export function TimeNav({
  label,
  shortLabel,
  week,
  todayLabel = 'Today',
  isCurrent,
  onPrev,
  onNext,
  onToday,
  prevLabel = 'Previous',
  nextLabel = 'Next',
  canPrev = true,
  canNext = true,
  day,
  onPickDay,
  picker,
}: TimeNavProps) {
  const phone = useIsMobile()
  const cfg = useSettings()
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const canPick = !!picker || (!!day && !!onPickDay)
  const text = phone && shortLabel ? shortLabel : label
  const arrow = (dir: 'prev' | 'next') => (
    <button
      type="button"
      className="tn-btn tn-arrow"
      aria-label={dir === 'prev' ? prevLabel : nextLabel}
      title={dir === 'prev' ? prevLabel : nextLabel}
      disabled={dir === 'prev' ? !canPrev : !canNext}
      onClick={dir === 'prev' ? onPrev : onNext}
    >
      {dir === 'prev' ? (
        <ChevronLeft size={16} aria-hidden />
      ) : (
        <ChevronRight size={16} aria-hidden />
      )}
    </button>
  )
  const today = (
    <button
      type="button"
      className={`tn-btn tn-today${isCurrent ? ' cur' : ''}`}
      aria-pressed={isCurrent}
      onClick={onToday}
    >
      {todayLabel}
    </button>
  )
  const date = canPick ? (
    <button
      ref={btn}
      type="button"
      className="tn-date"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`${label}, choose a date`}
      onClick={() => setOpen(!open)}
    >
      <span className="tn-date-text">{text}</span>
      <ChevronDown size={14} aria-hidden className="tn-caret" />
    </button>
  ) : (
    <span className="tn-date static">
      <span className="tn-date-text">{text}</span>
    </span>
  )
  return (
    <div className="time-nav">
      {phone ? (
        <>
          {week && <span className="tn-week">{week}</span>}
          {arrow('prev')}
          {date}
          {arrow('next')}
          {!isCurrent && !picker && today}
        </>
      ) : (
        <>
          <div className="tn-group" role="group" aria-label="Time navigation">
            {arrow('prev')}
            {today}
            {arrow('next')}
          </div>
          {date}
        </>
      )}
      {open && (
        <Popover anchor={btn} label="Choose a date" title="Go to" onClose={close} autoFocus={false}>
          {picker ? (
            picker(close)
          ) : (
            <DatePanel
              value={day ?? null}
              now={Date.now()}
              weekStart={cfg.weekStart}
              onPick={(d) => {
                close()
                onPickDay?.(d)
              }}
            />
          )}
        </Popover>
      )}
    </div>
  )
}
