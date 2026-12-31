import { useEffect, useState } from 'react'
import { useItems } from '../app'
import { useTable } from '../lib/sharedLive'
import { countText, groupOf, improvements, workoutName } from '../lib/sports'
import { sports, type Rating, type RatingField } from '../data/sports'
import { Button } from './controls'
import { Check, TrendingUp } from './icons'
import { SportsBar, toSports } from './sportsNav'
import type { SportsData } from './sportsData'
import { WorkoutBadge } from './WorkoutBadge'

const SCALES: Record<Rating, { label: string; low: string; high: string }> = {
  energy: { label: 'Energy', low: 'Low', high: 'High' },
  tired: { label: 'Tired', low: 'Not at all', high: 'Very' },
}

export function SportsDone({ id, data }: { id: string; data: SportsData }) {
  const workout = data.workouts.find((w) => w.id === id)
  const items = useItems()
  const defs = useTable('field_defs')
  const [fields, setFields] = useState<Partial<Record<Rating, RatingField>>>({})
  const [picked, setPicked] = useState<Partial<Record<Rating, number>>>({})
  const taskId = workout?.task_id
  useEffect(() => {
    if (taskId) void sports.ratingFields(taskId).then(setFields)
  }, [taskId, items, defs])
  const gone = workout?.deleted_at != null
  useEffect(() => {
    if (gone) toSports()
  }, [gone])
  if (!workout || gone) return null

  const sets = data.sets.filter((s) => s.workout_id === id && !s.deleted_at).length
  const better = improvements(id, data.exercises, data.sets, data.workouts)
  const save = async () => {
    await sports.rate(id, picked)
    toSports()
  }
  const rated = Object.keys(fields).length > 0
  return (
    <div className={rated ? 'sp sp-full' : 'sp sp-full sp-narrow'}>
      <SportsBar title={workoutName(workout, data.templates)} />
      <div className={rated ? 'sp-scroll sp-two sp-even' : 'sp-scroll'}>
        <section className="sp-card">
          <div className="sp-head">
            <span className="sp-icon sp-ok">
              <Check size={24} />
            </span>
            <div className="sp-title">
              <strong>Done</strong>
              <span className="sp-label">{countText(sets, 'set')}</span>
            </div>
            <WorkoutBadge group={groupOf(workout, data.templates)} />
          </div>
          {better.length > 0 && (
            <ul className="sp-gains">
              {better.map((b) => (
                <li key={b.name} className="sp-better">
                  <TrendingUp size={20} />
                  <span>{b.name}</span>
                  <strong>{b.gain}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="sp-col">
          {(Object.keys(SCALES) as Rating[]).map((key) => {
            const field = fields[key]
            if (!field) return null
            const scale = SCALES[key]
            const value = picked[key] ?? workout[key]
            return (
              <section key={key} className="sp-card" role="group" aria-label={scale.label}>
                <strong>{scale.label}</strong>
                <div className="sp-rating">
                  {Array.from({ length: field.max }, (_, i) => (
                    <button
                      key={i}
                      aria-pressed={value === i + 1}
                      onClick={() => setPicked({ ...picked, [key]: i + 1 })}
                    >
                      {i + 1}
                    </button>
                  ))}
                </div>
                <div className="sp-row sp-label">
                  <span>{scale.low}</span>
                  <span>{scale.high}</span>
                </div>
              </section>
            )
          })}
        </div>
      </div>
      <footer className="sp-foot">
        <Button variant="primary" className="sp-big" onClick={() => void save()}>
          Save
        </Button>
      </footer>
    </div>
  )
}
