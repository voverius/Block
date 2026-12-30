import { useState } from 'react'
import { age, decisionText, doneAsks, DONE_DAYS, type Ask } from '../../lib/desk'
import { Check, ChevronDown } from '../icons'
import { marked } from './AskCard'

/** What the owner answered: a fold with one line each, and its context on a click. */
export function Done({ asks, now, linked }: { asks: Ask[]; now: number; linked: string | null }) {
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState(linked)
  const { week, shown } = doneAsks(asks, now, filter, linked)
  return (
    <details className="dk-done" open={!!linked && shown.some((a) => a.id === linked)}>
      <summary>
        <b>Done</b>
        <span>{week} answered this week</span>
        <ChevronDown size={16} aria-hidden />
      </summary>
      <input
        type="search"
        placeholder="Filter by topic or decision"
        aria-label="Filter done questions"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {shown.map((a) => (
        <div key={a.id} className={`dk-was${a.id === linked ? ' linked' : ''}`} data-ask={a.id}>
          <button
            type="button"
            aria-expanded={a.id === open}
            onClick={() => setOpen(a.id === open ? null : a.id)}
          >
            <Check size={16} aria-hidden />
            <span className="dk-what">
              <span>
                <b>{a.topic}</b> · {decisionText(a)}
              </span>
              {a.decision?.note && <span className="dk-note">{a.decision.note}</span>}
            </span>
            <span className="dk-age">{age(a.decision?.at, now)}</span>
          </button>
          {a.id === open && a.context && <p>{marked(a.context)}</p>}
        </div>
      ))}
      {!shown.length && (
        <p className="dk-none">
          {filter.trim() ? 'No match.' : `Nothing in the last ${DONE_DAYS} days.`}
        </p>
      )}
    </details>
  )
}
