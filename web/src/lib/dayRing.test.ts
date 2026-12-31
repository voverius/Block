import { expect, it } from 'vitest'
import { dayRing } from './dayRing'
import type { DayData } from './dayTargets'
import type { FoodDay, FoodEntry, GarminActivity, GarminDay, Workout } from './types'

const nothing: DayData = {
  entries: [],
  days: [],
  phases: [],
  watch: [],
  weighIns: [],
  burn: { source: 'garmin', height: null, birthYear: null, sex: null, typed: null },
}

it('gives the home and the food page one total, target and sport budget for a day', () => {
  const date = '2026-12-29'
  const stamp = { date, deleted_at: null, created_at: 1, updated_at: 1 }
  const data = {
    ...nothing,
    entries: [{ ...stamp, id: 'e', kcal: 450 } as FoodEntry],
    days: [{ ...stamp, id: 'd', kcal: 1600, yolo_kcal: null } as FoodDay],
    watch: [{ ...stamp, id: 'w', active_kcal: 600 } as GarminDay],
    // nothing but the typed burn says what holds the weight
    burn: { source: 'typed', typed: 1600 } as DayData['burn'],
  }
  const run = { ...stamp, id: 'a', type: 'running', kcal: 340, bmr_kcal: 0 } as GarminActivity
  expect(dayRing(data, [run], date)).toMatchObject({
    total: 450,
    targets: { kcal: 1600 },
    budget: { base: 1600, sport: 170, total: 1770 },
  })
})

it('makes room for hand-typed cardio without Garmin, and once when Garmin has it too', () => {
  const date = '2026-12-29'
  const stamp = { deleted_at: null }
  const data = nothing
  const hand = { ...stamp, type: 'spin', day: date, kcal: 300, finished_at: 1 } as Workout
  const typed = { ...hand, garmin_activity_id: null }
  expect(dayRing(data, [], date, [typed]).budget.sport).toBe(150)
  const ride = { ...stamp, id: 'a', date, type: 'cycling', kcal: 340, bmr_kcal: 0 }
  const matched = { ...hand, garmin_activity_id: 'a' }
  expect(dayRing(data, [ride as GarminActivity], date, [matched]).budget.sport).toBe(170)
})
