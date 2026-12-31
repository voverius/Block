import { expect, it } from 'vitest'
import { dayBudget } from './dayBudget'
import { weekPoints } from './food'

it('adds half the workout calories to the target, down to 10 and at most 500', () => {
  expect(dayBudget(1600, 319)).toEqual({ base: 1600, sport: 150, total: 1750 })
  expect(dayBudget(1600, 0)).toEqual({ base: 1600, sport: 0, total: 1600 })
  expect(dayBudget(1600, 4000).total).toBe(2100)
})

it('gives each day of the week its own budget', () => {
  const points = weekPoints(
    [],
    [],
    '2026-03-10',
    (date) => (date === '2026-03-01' ? null : 1600),
    (date) => (date === '2026-03-09' ? 300 : 0),
  )
  expect(points.map((p) => p.target)).toEqual([1600, 1600, 1600, 1600, 1600, 1750, 1600])
})
