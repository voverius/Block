/** The synced Sports tables as the screens read them. */
import { useRows } from './rows'

export const useSportsData = () => ({
  exercises: useRows('exercises'),
  plans: useRows('workout_plans'),
  templates: useRows('workout_templates'),
  templateExercises: useRows('template_exercises'),
  workouts: useRows('workouts'),
  sets: useRows('workout_sets'),
})

export type SportsData = ReturnType<typeof useSportsData>
