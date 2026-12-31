import { workoutFacts } from '../lib/history'
import { cardioText, loggedPositions, setsAt, setText, workoutName } from '../lib/sports'
import { useSportsData } from './sportsData'

/** The workout logged on a task: its name, its figures and each exercise with its sets. */
export function WorkoutSummary({ itemId }: { itemId: string }) {
  const data = useSportsData()
  const mine = data.workouts.filter((w) => w.task_id === itemId && !w.deleted_at)
  return (
    <>
      {mine.map((w) => {
        const name = workoutName(w, data.templates)
        const about = [...workoutFacts(w), cardioText(w.settings)].filter(Boolean).join(', ')
        return (
          <section key={w.id} className="tp-section sp-summary" aria-label={name}>
            <h3 className="tp-h">{name}</h3>
            {about && <p className="sp-setting">{about}</p>}
            <ul>
              {loggedPositions(w, data.sets).map((position) => {
                const sets = setsAt(w.id, position, data.sets)
                const ids = new Set(sets.map((s) => s.exercise_id))
                return (
                  <li key={position}>
                    <span>
                      {[...ids]
                        .map((id) => data.exercises.find((e) => e.id === id)?.name)
                        .join(', ')}
                    </span>
                    <span>{sets.map(setText).join(' · ')}</span>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </>
  )
}
