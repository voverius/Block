/** The ways between the Workouts pages. */
import { router } from '../lib/route'
import type { Slot } from '../lib/sports'

export const toList = () => router.go({ dest: 'sports', sportsPage: 'workouts' }, true)
export const backToList = () => router.back(toList)
export const toNew = () => router.go({ dest: 'sports', sportsPage: 'new' })
export const toTemplate = (templateId: string, replace = false) =>
  router.go({ dest: 'sports', sportsPage: 'view', templateId }, replace)

/** "3 × 8–12", or "3 sets" where time is held. */
export function repsText(s: Pick<Slot, 'sets' | 'reps_min' | 'reps_max' | 'exercise'>): string {
  if (s.exercise.measure === 'seconds') return `${s.sets} ${s.sets === 1 ? 'set' : 'sets'}`
  const reps = s.reps_min === s.reps_max ? s.reps_min : `${s.reps_min}–${s.reps_max}`
  return `${s.sets} × ${reps}`
}
