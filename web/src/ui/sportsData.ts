/** The synced Sports tables as the screens read them. */
import { useMemo } from 'react'
import { withMarks } from '../lib/sports'
import { useRows } from './rows'

/** The exercises as this person has them: one they hid reads as deleted. */
function useExercises() {
  const rows = useRows('exercises')
  const marks = useRows('exercise_marks')
  return { exercises: useMemo(() => withMarks(rows, marks), [rows, marks]), marks }
}

export const useSportsData = () => ({
  ...useExercises(),
  plans: useRows('workout_plans'),
  templates: useRows('workout_templates'),
  templateExercises: useRows('template_exercises'),
  workouts: useRows('workouts'),
  sets: useRows('workout_sets'),
})

export type SportsData = ReturnType<typeof useSportsData>
