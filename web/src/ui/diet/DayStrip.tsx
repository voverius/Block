/** The next 14 days, each in its diet's colour. */
import { fmt } from '../../lib/food'
import { dayMonth } from '../progressText'
import { weekday } from './text'
import './diet.css'

export interface StripDay {
  date: string
  name: string
  colour: string
  /** Null on a day with no diet. */
  kcal: number | null
}

export function DayStrip({ days, onOpen }: { days: StripDay[]; onOpen: (date: string) => void }) {
  return (
    <section className="sp-card dt-days" aria-label="Next 14 days">
      <span className="sp-label">Next 14 days</span>
      <div className="dt-strip">
        {days.map((d) => (
          <button
            key={d.date}
            type="button"
            style={{ '--dt': d.colour } as React.CSSProperties}
            aria-label={`${weekday(d.date)} ${dayMonth(d.date)}, ${d.name}${d.kcal === null ? '' : `, ${fmt(d.kcal)} kcal`}`}
            onClick={() => onOpen(d.date)}
          >
            <small>{weekday(d.date)}</small>
            <b>{Number(d.date.slice(8))}</b>
          </button>
        ))}
      </div>
    </section>
  )
}
