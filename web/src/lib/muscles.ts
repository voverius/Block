/** Where a muscle puts an exercise: the day it is trained on and the half of the body. */
import type { ExerciseDay, ExerciseHalf } from './types'

const DAY_OF: Record<string, ExerciseDay> = {
  chest: 'Push',
  shoulders: 'Push',
  triceps: 'Push',
  back: 'Pull',
  'lower back': 'Pull',
  biceps: 'Pull',
  forearms: 'Pull',
  quads: 'Legs',
  hamstrings: 'Legs',
  glutes: 'Legs',
  calves: 'Legs',
  'inner thigh': 'Legs',
  abs: 'Core',
}

/** The muscles an exercise can name, as `muscles` spells them. */
export const MUSCLES = Object.keys(DAY_OF)

export const dayOfMuscle = (muscle: string | undefined): ExerciseDay =>
  DAY_OF[muscle ?? ''] ?? 'Core'

export function halfOfMuscle(muscle: string | undefined): ExerciseHalf {
  const day = dayOfMuscle(muscle)
  return day === 'Legs' ? 'Lower' : day === 'Core' ? 'Core' : 'Upper'
}
