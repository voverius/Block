import { orderDates, withTime } from '../../lib/dates'
import { DateInput } from './DateInput'
import { dayOfMs, msOfDay } from './dateText'
import { TimeInput } from './TimeInput'

export interface DateTimeRangeValue {
  start: number | null
  end: number | null
}

interface Props {
  /** Accessible name of the group, e.g. "Dates". */
  label: string
  value: DateTimeRangeValue
  onChange: (next: DateTimeRangeValue) => void
  startLabel?: string
  endLabel?: string
  /** "Now" for typed words and empty days; the clock by default. */
  now?: number
}

const minuteOf = (ms: number) => {
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes()
}

/**
 * `[date time] → [date time]` on one line (design-system 11). A midnight time counts as no time,
 * as in the rest of the app. A start after the end clears the end, an end before the start
 * clears the start, the way ClickUp keeps them in order.
 */
export function DateTimeRange({
  label,
  value,
  onChange,
  startLabel = 'Start',
  endLabel = 'Due',
  now,
}: Props) {
  const set = (key: 'start' | 'end', ms: number | null) => {
    const cur = { start_at: value.start, due_at: value.end }
    const patch = orderDates(cur, key === 'start' ? { start_at: ms } : { due_at: ms })
    const next = { ...cur, ...patch }
    onChange({ start: next.start_at, end: next.due_at })
  }
  const part = (key: 'start' | 'end', name: string) => {
    const ms = value[key]
    const min = ms === null ? null : minuteOf(ms)
    return (
      <span className="ui-range-part">
        <DateInput
          label={`${name} date`}
          hideLabel
          optional
          now={now}
          value={ms === null ? null : dayOfMs(ms)}
          onChange={(day) => {
            const at = day === null ? null : msOfDay(day)
            set(key, at === null ? null : withTime(at, min ?? 0))
          }}
        />
        <TimeInput
          label={`${name} time`}
          hideLabel
          optional
          value={min === 0 ? null : min}
          onChange={(m) => {
            const base = ms ?? new Date(now ?? Date.now()).setHours(0, 0, 0, 0)
            set(key, withTime(base, m ?? 0))
          }}
        />
      </span>
    )
  }
  return (
    <div className="ui-range" role="group" aria-label={label}>
      {part('start', startLabel)}
      <span className="ui-range-arrow" aria-hidden="true">
        →
      </span>
      {part('end', endLabel)}
    </div>
  )
}
