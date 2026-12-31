/** One exercise: its picture and tags, what was lifted, and the workouts it is in. */
import { router } from '../lib/route'
import { useState, useRef } from 'react'
import { sports } from '../data/sports'
import { capital, exerciseHistory, setText, type SetValues } from '../lib/sports'
import type { Exercise } from '../lib/types'
import { Button, IconButton } from './controls'
import { ExerciseForm } from './ExerciseForm'
import { Picture } from './ExercisePicker'
import { toExercises } from './Exercises'
import { ExternalLink, Pencil, Trash2 } from './icons'
import { LiftRanges, TrendMark } from './SportsCharts'
import type { SportsData } from './sportsData'
import { SportsBar, SportsTabs } from './sportsNav'
import { toTemplate } from './workoutsNav'

export function ExercisePage({ id, data }: { id: string; data: SportsData }) {
  const exercise = data.exercises.find((e) => e.id === id)
  const back = () => router.back(() => toExercises(true))
  if (!exercise)
    return (
      <div className="sp sp-full">
        <SportsTabs current="exercises" />
        <SportsBar title="Exercise" onBack={back} />
      </div>
    )
  return <Page exercise={exercise} data={data} onBack={back} />
}

const day = (at: number) =>
  new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** The number the line follows: the weight, else the reps or the seconds. */
const measured = (s: SetValues) => s.weight ?? s.reps ?? s.seconds ?? 0

function Page({
  exercise,
  data,
  onBack,
}: {
  exercise: Exercise
  data: SportsData
  onBack: () => void
}) {
  const [editing, setEditing] = useState(false)
  const busy = useRef(false)
  const gone = exercise.deleted_at !== null
  const history = exerciseHistory(exercise.id, data.workouts, data.sets)
  const last = history.at(-1)
  const top = [...history].sort(
    (a, b) =>
      measured(b.set) - measured(a.set) || (b.set.reps ?? 0) - (a.set.reps ?? 0) || b.at - a.at,
  )[0]
  const inside = new Set(
    data.templateExercises
      .filter((r) => r.exercise_id === exercise.id && !r.deleted_at)
      .map((r) => r.template_id),
  )
  const templates = data.templates
    .filter((t) => !t.deleted_at && inside.has(t.id))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const tags = [
    ...exercise.muscles.map(capital),
    exercise.day,
    exercise.half === 'Core' ? '' : `${exercise.half} body`,
    exercise.kit,
  ]
  const remove = async () => {
    if (busy.current) return
    busy.current = true
    onBack()
    await sports.deleteExercise(exercise.id)
  }
  const record = (label: string, entry: typeof last, mark?: React.ReactNode) => (
    <div>
      <span className="sp-label">{label}</span>
      <strong>
        {entry ? setText(entry.set) : '–'} {mark}
      </strong>
      <span className="sp-label">{entry ? day(entry.at) : ''}</span>
    </div>
  )
  return (
    <div className="sp sp-full wk-page">
      <SportsTabs current="exercises" />
      <SportsBar
        title={exercise.name}
        onBack={onBack}
        right={
          !gone && (
            <IconButton
              className="sp-bin"
              label="Delete"
              icon={<Trash2 size={20} />}
              onClick={() => void remove()}
            />
          )
        }
      />
      <div className="sp-scroll">
        <div className="ex-page">
          <section className="sp-card">
            <Picture exercise={exercise} size="l" />
            <ul className="ex-tags" aria-label="Tags">
              {tags
                .filter((t, i) => t && tags.indexOf(t) === i)
                .map((t) => (
                  <li key={t}>{t}</li>
                ))}
            </ul>
            {exercise.guide_url && (
              <a
                className="ex-guide"
                href={exercise.guide_url}
                target="_blank"
                rel="noreferrer noopener"
              >
                How to do it <ExternalLink size={16} />
              </a>
            )}
          </section>
          <div className="ex-side">
            <section className="sp-card" aria-label="History">
              {history.length === 0 ? (
                <p className="ex-none">Not done yet.</p>
              ) : (
                <>
                  <div className="ex-records">
                    {record('Best', top)}
                    {record('Last', last, <TrendMark data={data} id={exercise.id} />)}
                  </div>
                  {history.length > 1 && <LiftRanges data={data} id={exercise.id} />}
                </>
              )}
            </section>
            {templates.length > 0 && (
              <section className="sp-card" aria-label="Workouts with it">
                <h2>In</h2>
                <div className="ex-in">
                  {templates.map((t) => (
                    <Button key={t.id} onClick={() => toTemplate(t.id)}>
                      {t.name}
                    </Button>
                  ))}
                </div>
              </section>
            )}
            {gone ? (
              <p className="ex-none">This exercise was deleted.</p>
            ) : (
              <div className="wk-actions">
                <Button icon={<Pencil size={18} />} onClick={() => setEditing(true)}>
                  Edit
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
      {editing && (
        <ExerciseForm
          exercise={exercise}
          onSaved={() => setEditing(false)}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  )
}
