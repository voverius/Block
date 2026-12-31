/** The exercise catalogue, and the groups and cards it shares with the workout editor. */
import { useEffect, useState, type HTMLAttributes } from 'react'
import { useSettings } from '../data/settings'
import { prefetch } from '../lib/drawings'
import { browse, inMyWorkouts, NEW_VIEW, nextGroup } from '../lib/exerciseGroups'
import { router } from '../lib/route'
import { capital, usedExercises } from '../lib/sports'
import type { Exercise } from '../lib/types'
import { Button, IconButton } from './controls'
import { ExerciseFilters } from './ExerciseFilters'
import { ExerciseForm } from './ExerciseForm'
import { ExerciseSections, Thumb } from './ExercisePicker'
import { GroupNav } from './GroupNav'
import { Plus } from './icons'
import type { SportsData } from './sportsData'
import { SportsTabs } from './sportsNav'

export const toExercise = (exerciseId: string) =>
  router.goFromPopup({ dest: 'sports', sportsPage: 'exercise', exerciseId })

export const toExercises = (replace = false) =>
  router.go({ dest: 'sports', sportsPage: 'exercises' }, replace)

/** Cards of one size: the picture, the name and, where no heading says it, the main muscle. */
export function ExerciseCards({
  exercises,
  muscle,
  onOpen,
  onAdd,
  drag,
}: {
  exercises: Exercise[]
  muscle?: boolean
  /** A tap on the card. */
  onOpen?: (exercise: Exercise) => void
  /** A plus on each card. */
  onAdd?: (exercise: Exercise) => void
  /** Makes each card one to drag. */
  drag?: (exercise: Exercise) => HTMLAttributes<HTMLLIElement>
}) {
  return (
    <ul className="ex-cards">
      {exercises.map((e) => {
        const inside = (
          <>
            <Thumb exercise={e} size="m" />
            <strong title={e.name}>{e.name}</strong>
            {muscle && <small>{capital(e.muscles[0] ?? '')}</small>}
          </>
        )
        return (
          <li key={e.id} className={drag ? 'ex-card ex-lift' : 'ex-card'} {...drag?.(e)}>
            {onOpen ? (
              <button type="button" className="ex-open" onClick={() => onOpen(e)}>
                {inside}
              </button>
            ) : (
              <div className="ex-open">{inside}</div>
            )}
            {onAdd && (
              <IconButton
                className="ex-add"
                label={`Add ${e.name}`}
                icon={<Plus size={20} />}
                onClick={() => onAdd(e)}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Once a group is up and the browser rests, the pictures of the next one are fetched. */
function useWarm(exercises: Exercise[]) {
  const { accent } = useSettings()
  const images = exercises.flatMap((e) => e.image ?? []).join('\n')
  useEffect(() => {
    let stale = false
    const fetchThem = () =>
      void prefetch(images.split('\n'), { accent, size: 'm', atOnce: 2, stopped: () => stale })
    // Safari has no idle callback: a short wait does there
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(fetchThem)
      : window.setTimeout(fetchThem, 1000)
    return () => {
      stale = true
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle)
      else clearTimeout(idle)
    }
  }, [images, accent])
}

/** Kept while looking at one exercise and coming back. */
let kept = NEW_VIEW

export function Exercises({ data }: { data: SportsData }) {
  const [view, setView] = useState(kept)
  const [adding, setAdding] = useState(false)
  const change = (next: typeof view) => setView((kept = next))
  const mine = inMyWorkouts(data)
  const used = usedExercises(data.sets)
  const found = browse(data.exercises, view, mine, used)
  const next = browse(
    data.exercises,
    { ...view, text: '', group: nextGroup(found.groups, found.group) },
    mine,
    used,
  )
  useWarm(next.sections.flatMap((s) => s.exercises))
  return (
    <div className="sp sp-full">
      <SportsTabs current="exercises" />
      <div className="sp-scroll">
        <div className="ex-toolbar">
          <ExerciseFilters value={view} onChange={change} />
          <Button icon={<Plus size={18} />} className="ex-new" onClick={() => setAdding(true)}>
            New exercise
          </Button>
        </div>
        <div className="gn-layout ex-layout">
          <GroupNav
            label="Exercise groups"
            groups={found.groups}
            value={view.text.trim() ? '' : found.group}
            onPick={(group) => change({ ...view, group, text: '' })}
          />
          <div className="ex-list">
            <ExerciseSections sections={found.sections} text={view.text}>
              {(exercises) => (
                <ExerciseCards
                  exercises={exercises}
                  muscle={found.sayMuscle}
                  onOpen={(e) => toExercise(e.id)}
                />
              )}
            </ExerciseSections>
          </div>
        </div>
      </div>
      {adding && (
        <ExerciseForm
          initial={{ name: view.text.trim() }}
          onSaved={(id) => {
            setAdding(false)
            toExercise(id)
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  )
}
