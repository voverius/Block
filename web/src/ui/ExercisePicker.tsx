/** Exercises with their pictures: the pop-up to pick one, and the small picture used in lists. */
import { useState, type ReactNode } from 'react'
import { browse, NEW_VIEW, type Section } from '../lib/exerciseGroups'
import { capital, filterExercises } from '../lib/sports'
import type { DrawingSize } from '../lib/drawingUrls'
import type { Exercise } from '../lib/types'
import { Button, Sheet } from './controls'
import { Drawing } from './Drawing'
import { ExerciseFilters } from './ExerciseFilters'
import { ExerciseForm } from './ExerciseForm'
import { GroupNav } from './GroupNav'
import { Barbell, Check, Plus } from './icons'
import { useColumns } from './room'

/** The sections of the picked group, each under its heading. */
export function ExerciseSections({
  sections,
  text,
  children,
}: {
  sections: Section[]
  /** What was typed in the search. */
  text: string
  children: (exercises: Exercise[]) => ReactNode
}) {
  const typed = text.trim()
  if (!sections.length) {
    return <p className="ex-none">{typed ? `Nothing found for “${typed}”.` : 'Nothing found.'}</p>
  }
  return sections.map((section) => (
    <section key={section.title ?? ''} className="ex-section">
      {section.title && <h3>{section.title}</h3>}
      {children(section.exercises)}
    </section>
  ))
}

/** A small picture, for lists. */
export function Thumb({
  exercise,
  size,
}: {
  exercise: Pick<Exercise, 'image' | 'name'>
  size?: DrawingSize
}) {
  return (
    <span className="sp-thumb" aria-hidden="true">
      {exercise.image ? (
        <Drawing url={exercise.image} name={exercise.name} thumb size={size} />
      ) : (
        <Barbell size={24} />
      )}
    </span>
  )
}

/** The drawing at card size, with the icon where there is none. */
export function Picture({ exercise, size }: { exercise: Exercise; size?: DrawingSize }) {
  return exercise.image ? (
    <Drawing key={exercise.id} url={exercise.image} name={exercise.name} size={size} />
  ) : (
    <div className="sp-draw">
      <div className="sp-art">
        <Barbell size={40} />
      </div>
    </div>
  )
}

/**
 * The pop-up to swap an exercise or to add some. With `like`, the closest ones stand on top;
 * with `onAdd`, several are ticked and added together.
 */
export function ExercisePicker({
  title,
  exercises,
  like,
  skip,
  used,
  mine,
  onPick,
  onAdd,
  onClose,
}: {
  title: string
  exercises: Exercise[]
  /** The exercise being replaced. */
  like?: Exercise
  /** Exercises not to offer: those already in the workout. */
  skip?: ReadonlySet<string>
  /** Exercises the owner has logged sets of. */
  used: ReadonlySet<string>
  /** Exercises of the owner's workouts: the group it opens on when adding. */
  mine: ReadonlySet<string>
  onPick?: (exerciseId: string) => void
  onAdd?: (exerciseIds: string[]) => void
  onClose: () => void
}) {
  // a swap opens on the muscle of the one replaced, with the same movement on top
  const home = like ? `${like.day}:${like.muscles[0]}` : NEW_VIEW.group
  const [view, setView] = useState({ ...NEW_VIEW, group: home })
  const [ticked, setTicked] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const columns = useColumns()
  const typed = view.text.trim()
  const offered = exercises.filter((e) => e.id !== like?.id && !skip?.has(e.id))
  const found = browse(offered, view, mine, used)
  const moves =
    like && !typed && found.group === home
      ? filterExercises(offered, view).filter((e) => !e.deleted_at && e.movement === like.movement)
      : []
  const sections = moves.length
    ? [
        { title: 'Same movement', exercises: moves },
        ...found.sections.map((section) => ({
          title: 'Same muscle',
          exercises: section.exercises.filter((e) => !moves.includes(e)),
        })),
      ].filter((section) => section.exercises.length)
    : found.sections
  const choose = (id: string) => {
    if (!onAdd) return onPick?.(id)
    setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]))
  }
  if (creating) {
    return (
      <ExerciseForm
        initial={{
          name: typed,
          ...(like && { muscles: like.muscles, measure: like.measure }),
        }}
        onSaved={(id) => {
          setCreating(false)
          choose(id)
        }}
        onClose={() => setCreating(false)}
      />
    )
  }
  const row = (e: Exercise) => (
    <button
      key={e.id}
      type="button"
      className="sp-item"
      aria-pressed={onAdd ? ticked.includes(e.id) : undefined}
      onClick={() => choose(e.id)}
    >
      <Thumb exercise={e} />
      <span>
        {e.name}
        {found.sayMuscle && <small>{capital(e.muscles.join(', '))}</small>}
      </span>
      {onAdd && <span className="ex-tick">{ticked.includes(e.id) && <Check size={18} />}</span>}
    </button>
  )
  return (
    <Sheet
      label={title}
      title={title}
      onClose={onClose}
      closeX
      className={columns > 1 ? 'sp-picker fd-dialog' : onAdd ? 'sp-picker ex-full' : 'sp-picker'}
    >
      <ExerciseFilters value={view} onChange={setView} />
      <GroupNav
        chips
        label="Exercise groups"
        groups={found.groups}
        value={view.text.trim() ? '' : found.group}
        onPick={(group) => setView({ ...view, group, text: '' })}
      />
      <ExerciseSections sections={sections} text={view.text}>
        {(list) => list.map(row)}
      </ExerciseSections>
      <button type="button" className="sp-item" onClick={() => setCreating(true)}>
        <span className="sp-thumb">
          <Plus size={24} />
        </span>
        <span>{typed ? `New exercise “${typed}”` : 'New exercise'}</span>
      </button>
      {onAdd && (
        <div className="ex-picked">
          <Button
            variant="primary"
            className="sp-big"
            disabled={!ticked.length}
            onClick={() => onAdd(ticked)}
          >
            {ticked.length ? `Add ${ticked.length}` : 'Add'}
          </Button>
        </div>
      )}
    </Sheet>
  )
}
