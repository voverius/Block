/** The workouts of this week: how many, and behind a click each day with what was done. */
import { usePersisted } from '../app'
import { addDays } from '../lib/food'
import { dayOfWorkout, shortDay } from '../lib/history'
import { weekRange } from '../lib/home'
import { finishedWorkouts, groupOf, weekCount, weekText, workoutName } from '../lib/sports'
import { zoneDayKey } from '../lib/zone'
import { saveSettings, useSettings } from '../data/settings'
import { MAX_WEEK_GOAL } from '../lib/settings'
import { CardHead } from './CardHead'
import { useToday } from './foodData'
import { ChevronDown, ChevronUp, Dumbbell } from './icons'
import type { SportsData } from './sportsData'
import { Stepper } from './SportsStepper'
import { WorkoutBadge } from './WorkoutBadge'

export function WeekCard({ data, onOpen }: { data: SportsData; onOpen: (id: string) => void }) {
  const { weekStart, workoutsPerWeek: goal } = useSettings()
  const today = useToday()
  const [open, setOpen] = usePersisted('sports-week', false)
  const count = weekCount(data.workouts, data.sets, Date.now(), weekStart)
  // noon of the first day, so a clock change cannot move it to its neighbour
  const first = zoneDayKey(weekRange(Date.now(), weekStart).from + 12 * 3_600_000)
  const done = finishedWorkouts(data.workouts, data.sets)
  const days = Array.from({ length: 7 }, (_, i) => addDays(first, i))
  return (
    <section className="sp-card">
      <button type="button" className="hi-week" aria-expanded={open} onClick={() => setOpen(!open)}>
        <CardHead
          inButton
          icon={<Dumbbell />}
          title="Workouts this week"
          tone="var(--sport-weights)"
          right={
            <span className="sp-label">
              {weekText(count, goal)}
              {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </span>
          }
        />
        <span className="sp-segments" aria-hidden>
          {Array.from({ length: goal }, (_, i) => (
            <span key={i} className={i < count ? 'done' : ''} />
          ))}
        </span>
      </button>
      {open && (
        <ul className="hi-days">
          {days.map((day) => (
            <li key={day} aria-current={day === today ? 'date' : undefined}>
              <span>
                {shortDay(Date.parse(`${day}T12:00:00Z`))
                  .split(' ')
                  .slice(0, 2)
                  .join(' ')}
              </span>
              <div>
                {done
                  .filter((w) => dayOfWorkout(w) === day)
                  .reverse()
                  .map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      aria-label={workoutName(w, data.templates)}
                      onClick={() => onOpen(w.id)}
                    >
                      <WorkoutBadge group={groupOf(w, data.templates)} cardio={w.type} compact />
                      {w.minutes != null && <small>{w.minutes} min</small>}
                    </button>
                  ))}
              </div>
            </li>
          ))}
        </ul>
      )}
      {open && (
        <Stepper
          label="Workouts a week"
          value={goal}
          step={1}
          max={MAX_WEEK_GOAL}
          onChange={(n) => void saveSettings({ workoutsPerWeek: Math.max(1, n) })}
        />
      )}
    </section>
  )
}
