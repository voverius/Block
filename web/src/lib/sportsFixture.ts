/** Invented rows for the Sports tests. */
import type { Exercise, TemplateExercise, WorkoutPlan, WorkoutTemplate } from './types'

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }

const exercise = (
  id: string,
  movement: string,
  name: string,
  variant: Exercise['variant'],
  measure: Exercise['measure'] = 'weight_reps',
): Exercise => ({
  id,
  movement,
  name,
  variant,
  measure,
  rest_seconds: 150,
  weight_step: 2.5,
  start_weight: measure === 'weight_reps' ? 20 : null,
  image: null,
  guide_url: null,
  muscles: [],
  day: 'Push',
  half: 'Upper',
  kit: variant === 'machine' ? 'Machine' : 'Dumbbell',
  level: 'main',
  top: 0,
  ...stamp,
})

export const exercises: Exercise[] = [
  exercise('chest', 'chest_push', 'Chest press', 'machine'),
  exercise('db-bench', 'chest_push', 'Dumbbell bench press', 'free'),
  exercise('plank', 'core', 'Plank', 'machine', 'seconds'),
]

export const plans: WorkoutPlan[] = [
  { id: 'fb', name: 'Full body', position: 1, ...stamp },
  { id: 'ppl', name: 'Push/pull/legs', position: 2, ...stamp },
]

const template = (id: string, plan: string, name: string, position: number): WorkoutTemplate => ({
  id,
  plan_id: plan,
  type: name.replace(/ \d$/, ''),
  name,
  muscles: '',
  position,
  in_rotation: 1,
  ...stamp,
})

export const templates: WorkoutTemplate[] = [
  ...[1, 2, 3].map((n) => template(`fb${n}`, 'fb', `Full body ${n}`, n)),
  ...[1, 2, 3].flatMap((n) =>
    ['Push', 'Pull', 'Legs'].map((t, i) =>
      template(`${t.toLowerCase()}${n}`, 'ppl', `${t} ${n}`, (n - 1) * 3 + i + 1),
    ),
  ),
]

export const templateExercises: TemplateExercise[] = ['chest', 'plank'].map((exerciseId, i) => ({
  id: `te${i}`,
  template_id: 'push1',
  exercise_id: exerciseId,
  position: i + 1,
  sets: 3,
  reps_min: 8,
  reps_max: 12,
  weight: null,
  auto_raise: 0,
  ...stamp,
}))
