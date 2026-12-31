/** What a day may hold: its target plus the share sport earns. src/food.rs matches. */
import { sportRoom } from './food'

/** With no target there is no budget, only what sport would add. */
export function dayBudget(targetKcal: number | null, workoutKcal: number) {
  const sport = sportRoom(workoutKcal)
  return { base: targetKcal, sport, total: targetKcal === null ? null : targetKcal + sport }
}
