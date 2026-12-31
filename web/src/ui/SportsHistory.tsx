/** Past workouts: the latest few as a list, and all of them as a calendar of weeks. */
import { useLayoutEffect, useRef, useState } from 'react'
import { calendarMonths, dayOfWorkout, shortDay } from '../lib/history'
import { finishedWorkouts, groupOf, workoutName } from '../lib/sports'
import { useSettings } from '../data/settings'
import type { Workout } from '../lib/types'
import { AddCardio } from './AddCardio'
import { Button } from './controls'
import { useToday } from './foodData'
import type { SportsData } from './sportsData'
import { SportsTabs } from './sportsNav'
import { WorkoutBadge } from './WorkoutBadge'
import { WorkoutPopup } from './WorkoutPopup'

export function HistoryList({
  data,
  onOpen,
  limit,
}: {
  data: SportsData
  onOpen: (id: string) => void
  limit?: number
}) {
  const done = finishedWorkouts(data.workouts, data.sets).slice(0, limit)
  if (!done.length) return <p className="sp-label">No workouts yet.</p>
  return (
    <div className="sp-list">
      {done.map((w) => (
        <button key={w.id} className="sp-item hi-row" onClick={() => onOpen(w.id)}>
          <WorkoutBadge
            group={groupOf(w, data.templates)}
            cardio={w.type}
            word={w.type === 'weights' ? undefined : 'Cardio'}
            compact
          />
          <span>
            <strong>{workoutName(w, data.templates)}</strong>
            <small>{shortDay(w.finished_at!, Date.now())}</small>
          </span>
          {w.minutes != null && <span className="hi-min">{w.minutes} min</span>}
        </button>
      ))}
    </div>
  )
}

const FILTERS = ['All', 'Weights', 'Cardio'] as const
type Filter = (typeof FILTERS)[number]

const matches = (w: Workout, filter: Filter) =>
  filter === 'All' || (w.type === 'weights') === (filter === 'Weights')

const utc = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(date).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' })

/** At least this many weeks, so there is a calendar before there is much in it. */
const WEEKS = 12
const WEEK = 7 * 86_400_000
const noon = (date: string) => Date.parse(`${date}T12:00:00Z`)

export function HistoryPage({ data }: { data: SportsData }) {
  const { weekStart } = useSettings()
  const today = useToday()
  const [filter, setFilter] = useState<Filter>('All')
  const [opened, setOpened] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [away, setAway] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  // at the newest end, also when weeks arrive above, until it is scrolled away from
  const pinned = useRef(true)
  const toToday = () => {
    const box = scroll.current
    if (box) box.scrollTop = box.scrollHeight
  }
  useLayoutEffect(() => {
    if (pinned.current) toToday()
  })
  const scrolled = () => {
    const box = scroll.current!
    pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 8
    const day = box.querySelector('[aria-current]')?.getBoundingClientRect()
    const view = box.getBoundingClientRect()
    setAway(!!day && (day.bottom <= view.top || day.top >= view.bottom))
  }

  const done = finishedWorkouts(data.workouts, data.sets)
  const byDay = new Map<string, Workout[]>()
  for (const w of done) {
    if (!matches(w, filter)) continue
    const date = dayOfWorkout(w)
    byDay.set(date, [w, ...(byDay.get(date) ?? [])])
  }
  const oldest = done.reduce((min, w) => (dayOfWorkout(w) < min ? dayOfWorkout(w) : min), today)
  // weeks go back as far as there is anything to see, with one over for where a week starts
  const count = Math.max(WEEKS, Math.ceil((noon(today) - noon(oldest)) / WEEK) + 1)
  const months = calendarMonths(noon(today), weekStart, count)

  return (
    <div className="sp sp-full">
      <SportsTabs current="history" />
      <div className="hc-top">
        <div className="hc-actions">
          <div className="hc-filters" role="group" aria-label="Show">
            {FILTERS.map((f) => (
              <button
                key={f}
                className="ac-kind"
                aria-pressed={f === filter}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          {away && <Button onClick={toToday}>Today</Button>}
          <Button onClick={() => setAdding(true)}>Add cardio</Button>
        </div>
        <div className="hc-week hc-days" aria-hidden>
          {months[0]!.weeks[0]!.map((date) => (
            <span key={date}>{utc(date, { weekday: 'short' })}</span>
          ))}
        </div>
      </div>
      <div ref={scroll} className="sp-scroll hc-scroll" onScroll={scrolled}>
        {months.map(({ month, weeks }) => (
          <section key={month} className="hc-month">
            <h2>{utc(`${month}-01`, { month: 'long', year: 'numeric' })}</h2>
            {weeks.map((days) => (
              <div key={days[0]} className="hc-week">
                {days.map((date) => (
                  <div
                    key={date}
                    className={`hc-day${date > today ? ' hc-ahead' : ''}`}
                    aria-current={date === today ? 'date' : undefined}
                  >
                    <span>{Number(date.slice(8))}</span>
                    {byDay.get(date)?.map((w) => (
                      <button
                        key={w.id}
                        className="hc-workout"
                        aria-label={`${workoutName(w, data.templates)}, ${shortDay(w.finished_at!, Date.now())}`}
                        onClick={() => setOpened(w.id)}
                      >
                        <WorkoutBadge group={groupOf(w, data.templates)} cardio={w.type} compact />
                      </button>
                    ))}
                  </div>
                ))}
              </div>
            ))}
          </section>
        ))}
      </div>
      {opened && <WorkoutPopup data={data} id={opened} onClose={() => setOpened(null)} />}
      {adding && <AddCardio onClose={() => setAdding(false)} />}
    </div>
  )
}
