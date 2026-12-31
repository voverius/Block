/** Body weight by day: what every chart and the forecast read. */
import type { WeighIn } from './progress'
import type { GarminDay, WeighInRow } from './types'

/** One weight a day, oldest first. A typed one wins over Garmin's of that day. */
export function weights(garminDays: GarminDay[], weighIns: WeighInRow[]): WeighIn[] {
  const byDate = new Map<string, number>()
  for (const d of garminDays) {
    if (d.deleted_at === null && d.weight_kg !== null) byDate.set(d.date, d.weight_kg)
  }
  for (const w of weighIns) if (w.deleted_at === null) byDate.set(w.date, w.kg)
  return [...byDate]
    .map(([date, kg]) => ({ date, kg }))
    .sort((a, b) => a.date.localeCompare(b.date))
}
