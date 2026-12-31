import { expect, it } from 'vitest'
import type { GarminDay, WeighInRow } from './types'
import { weights } from './weights'

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
const watch = (date: string, weight_kg: number | null): GarminDay => ({
  id: date,
  date,
  steps: null,
  resting_kcal: null,
  active_kcal: null,
  total_kcal: null,
  weight_kg,
  ...stamp,
})
const typed = (date: string, kg: number, deleted_at: number | null = null): WeighInRow => ({
  id: date,
  date,
  kg,
  ...stamp,
  deleted_at,
})

it('gives one weight a day, oldest first, the typed one winning', () => {
  const days = [watch('2026-01-03', 80), watch('2026-01-01', 82), watch('2026-01-02', null)]
  expect(weights(days, [typed('2026-01-03', 79.4), typed('2026-01-02', 81)])).toEqual([
    { date: '2026-01-01', kg: 82 },
    { date: '2026-01-02', kg: 81 },
    { date: '2026-01-03', kg: 79.4 },
  ])
})

it('falls back to the watch when the typed weight is deleted', () => {
  expect(weights([watch('2026-01-01', 82)], [typed('2026-01-01', 70, 5)])).toEqual([
    { date: '2026-01-01', kg: 82 },
  ])
})
