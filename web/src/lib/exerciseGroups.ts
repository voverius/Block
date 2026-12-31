/** How the exercises are grouped: my workouts, then Push, Pull, Legs and Core with their muscles. */
import { capital, filterExercises, rankExercises, type ExerciseFilter } from './sports'
import type { Exercise, ExerciseDay, TemplateExercise, WorkoutTemplate } from './types'

export interface ExerciseView extends ExerciseFilter {
  /** `mine`, a day (`Push`) or a day's muscle (`Push:chest`). */
  group: string
}

export const NEW_VIEW: ExerciseView = { text: '', kits: [], group: 'mine' }

export interface Group {
  id: string
  name: string
  count: number
  children?: { id: string; name: string; count: number }[]
}

export interface Section {
  /** Null where the picked group already says it. */
  title: string | null
  exercises: Exercise[]
}

const DAYS: readonly ExerciseDay[] = ['Push', 'Pull', 'Legs', 'Core']
/** Big muscles first; one not listed comes last. */
const MUSCLE_ORDER = [
  'chest',
  'back',
  'biceps',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'shoulders',
  'triceps',
  'forearms',
  'abs',
]
const rank = (muscle: string) => {
  const at = MUSCLE_ORDER.indexOf(muscle)
  return at < 0 ? MUSCLE_ORDER.length : at
}

/** The exercises of the workouts there are. */
export function inMyWorkouts(data: {
  templates: Pick<WorkoutTemplate, 'id' | 'deleted_at'>[]
  templateExercises: Pick<TemplateExercise, 'template_id' | 'exercise_id' | 'deleted_at'>[]
}): Set<string> {
  const live = new Set(data.templates.filter((t) => !t.deleted_at).map((t) => t.id))
  return new Set(
    data.templateExercises
      .filter((t) => !t.deleted_at && live.has(t.template_id))
      .map((t) => t.exercise_id),
  )
}

const musclesOf = (exercises: Exercise[]) =>
  [...new Set(exercises.map((e) => e.muscles[0] ?? ''))]
    .filter(Boolean)
    .sort((a, b) => rank(a) - rank(b))

const byDay = (exercises: Exercise[]): Section[] =>
  DAYS.map((day) => ({ title: day, exercises: exercises.filter((e) => e.day === day) })).filter(
    (s) => s.exercises.length,
  )

export function browse(
  exercises: Exercise[],
  view: ExerciseView,
  mine: ReadonlySet<string>,
  used: ReadonlySet<string> = new Set(),
) {
  const live = exercises.filter((e) => !e.deleted_at)
  const kept = rankExercises(filterExercises(live, { text: '', kits: view.kits }), used)
  const own = kept.filter((e) => mine.has(e.id))
  const groups: Group[] = [
    { id: 'mine', name: 'In my workouts', count: own.length },
    ...DAYS.map((day) => {
      const of = kept.filter((e) => e.day === day)
      // the muscles stay listed when a toggle empties them
      const muscles = musclesOf(live.filter((e) => e.day === day))
      return {
        id: day,
        name: day,
        count: of.length,
        ...(muscles.length > 1 && {
          children: muscles.map((muscle) => ({
            id: `${day}:${muscle}`,
            name: capital(muscle),
            count: of.filter((e) => e.muscles[0] === muscle).length,
          })),
        }),
      }
    }),
  ]
  // nothing of mine yet: the first day instead
  const none = view.group === 'mine' && !live.some((e) => mine.has(e.id))
  const group = none ? 'Push' : view.group

  if (view.text.trim()) {
    return { groups, group, sections: byDay(filterExercises(kept, view)), sayMuscle: true }
  }
  if (group === 'mine') return { groups, group, sections: byDay(own), sayMuscle: true }
  const [day, muscle] = group.split(':')
  const of = kept.filter((e) => e.day === day && (!muscle || e.muscles[0] === muscle))
  const sections: Section[] = muscle
    ? [{ title: null, exercises: of }]
    : musclesOf(of).map((m) => ({
        title: capital(m),
        exercises: of.filter((e) => e.muscles[0] === m),
      }))
  return { groups, group, sections: sections.filter((s) => s.exercises.length), sayMuscle: false }
}

/** The group after this one, round to the first: what is likely looked at next. */
export function nextGroup(groups: Group[], group: string): string {
  const day = group.split(':')[0]
  const at = groups.findIndex((g) => g.id === day)
  return groups[(at + 1) % groups.length]!.id
}
