import { describe, expect, it } from 'vitest'
import { addDays } from './food'
import {
  keepKcal,
  bodyBurn,
  earliestBy,
  goalOutlook,
  isReached,
  maintainState,
  maintenance,
  normalizeBurn,
  normalizeGoal,
  progressTo,
  startFor,
  wrongWay,
  type Goal,
} from './goal'
import { maintaining } from '../ui/diet/text'
import { outlook, type forecast } from './progress'

const today = '2026-03-29'
const goal = (p: Partial<Goal>): Goal => ({
  mode: 'lose',
  kg: 80,
  by: null,
  band: 1,
  start: null,
  ...p,
})
const weighed = (...kg: number[]) =>
  kg.map((v, i) => ({ date: addDays(today, -7 * (kg.length - 1 - i)), kg: v }))
const days = (n: number, eaten: number | null, burnt: number | null) =>
  Array.from({ length: n }, (_, i) => ({ date: addDays(today, -1 - i), eaten, burnt }))
const from = {
  scale: [],
  now: 90,
  eaten: 2200,
  usual: 2200,
  burn: 2500,
  path: [{ date: today, kg: 90 }],
  kg: 90,
} as NonNullable<ReturnType<typeof forecast>>

describe('when the chosen calories get there', () => {
  it('is the day Prediction shows', () => {
    const shown = outlook(from, { typed: 1900, today, goalDate: '2027-03-29', goalKg: 80 })
    const out = goalOutlook(from, goal({}), 1900, today)
    expect(out.reached).toBe(shown.reached)
    expect(out.reached).not.toBeNull()
    expect(out.earliest).toBeNull()
  })

  it('a wished day just short of it does not hide the day', () => {
    const { reached } = goalOutlook(from, goal({}), 1900, today)
    const by = addDays(reached!, -10)
    expect(goalOutlook(from, goal({ by }), 1900, today).reached).toBe(reached)
  })

  it('building gets there on calories above what is burnt', () => {
    const out = goalOutlook(from, goal({ mode: 'build', kg: 92 }), 2800, today)
    expect(out.reached! > today).toBe(true)
  })

  it('a wished day faster than 1 % a week gets the earliest realistic one', () => {
    // 10 kg at 0.9 kg a week
    expect(earliestBy(90, 80, today)).toBe(addDays(today, 78))
    expect(goalOutlook(from, goal({ by: addDays(today, 30) }), 1900, today).earliest).toBe(
      addDays(today, 78),
    )
    expect(goalOutlook(from, goal({ by: addDays(today, 100) }), 1900, today).earliest).toBeNull()
  })
})

describe('what holds the weight', () => {
  const scale = weighed(82, 81.5, 81, 80.5, 80)

  it('is what was eaten, corrected by what the scale did', () => {
    // 2 kg down in 28 days: 2 x 7700 / 28 = 550
    expect(maintenance({ days: days(28, 2000, 3000), scale, today })).toEqual({
      kcal: 2550,
      from: 'measured',
    })
  })

  it('with under 14 days of both it is the average burnt, or the typed number', () => {
    const few = [...days(13, 2000, 2800)]
    expect(maintenance({ days: few, scale, today })).toEqual({ kcal: 2800, from: 'burnt' })
    expect(maintenance({ days: few, scale, today, typed: 2400 })).toEqual({
      kcal: 2400,
      from: 'burnt',
    })
  })

  it('else resting calories times 1.4, else nothing', () => {
    const body = { height: 180, birthYear: 1990, sex: 'male' as const }
    // (800 + 1125 - 180 + 5) x 1.4 = 2450
    expect(bodyBurn(body, 80, today)).toBeCloseTo(2450)
    expect(maintenance({ days: [], scale, today, body })).toEqual({ kcal: 2450, from: 'body' })
    expect(maintenance({ days: [], scale: [], today, body })).toBeNull()
    expect(maintenance({ days: [], scale, today })).toBeNull()
  })
})

describe('maintaining', () => {
  const keep = goal({ mode: 'maintain' })

  it('holds inside the band and one odd weigh-in does not flip it', () => {
    expect(maintainState(keep, weighed(80.4, 80.2, 83), today, 2500)).toMatchObject({
      state: 'holding',
    })
    expect(maintainState(keep, weighed(80.4, 83), today, 2500)).toMatchObject({ state: 'holding' })
  })

  it('says how far past the band and what to eat', () => {
    expect(maintainState(keep, weighed(81.6, 81.6, 81.7), today, 2500)).toEqual({
      state: 'above',
      kg: 81.6,
      off: 0.6,
      step: 150,
      kcal: 2350,
    })
    expect(maintainState(keep, weighed(78.4, 78.4, 78.4), today, null)).toEqual({
      state: 'below',
      kg: 78.4,
      off: 0.6,
      step: 150,
      kcal: null,
    })
    expect(maintainState(keep, [], today, 2500)).toBeNull()
  })

  it('a goal is reached when two of the last three weigh-ins are there', () => {
    expect(isReached(goal({}), weighed(81, 80.5, 79.9), today)).toBe(false)
    expect(isReached(goal({}), weighed(80.5, 80, 79.8), today)).toBe(true)
    expect(isReached(goal({}), weighed(79), today)).toBe(false)
    expect(isReached(goal({ mode: 'build', kg: 85 }), weighed(84, 85.2, 85.1), today)).toBe(true)
    expect(isReached(keep, weighed(80, 80, 80), today)).toBe(false)
  })
})

describe('stored values', () => {
  it('normalises a goal', () => {
    expect(normalizeGoal({ mode: 'lose', kg: 80, by: '2027-01-01' })).toEqual(
      goal({ by: '2027-01-01' }),
    )
    expect(normalizeGoal({ mode: 'build', kg: 80, start: 9, band: -1 })).toEqual(
      goal({ mode: 'build' }),
    )
    expect(normalizeGoal({ mode: 'lose', kg: 10 })).toBeNull()
    expect(normalizeGoal(null)).toBeNull()
  })

  it('normalises where the burnt figure comes from', () => {
    expect(normalizeBurn(undefined)).toEqual({
      source: 'garmin',
      height: null,
      birthYear: null,
      sex: null,
      typed: null,
    })
    expect(normalizeBurn({ source: 'typed', typed: 2400, height: 3 })).toMatchObject({
      source: 'typed',
      typed: 2400,
      height: null,
    })
  })
})

describe('where he stands', () => {
  it('starts from the weight the goal was set at, and keeps it while the mode stays', () => {
    expect(startFor(null, 'lose', 75, 84)).toBe(84)
    expect(startFor(goal({ start: 90 }), 'lose', 80, 84)).toBe(90)
    expect(startFor(goal({ start: 90 }), 'build', 95, 84)).toBe(84)
    expect(startFor(goal({ start: null }), 'lose', 80, null)).toBeNull()
  })

  it('keeps the start through maintaining and back', () => {
    const lose = goal({ kg: 75, start: 90 })
    const keep = maintaining(lose, 76)
    expect(keep).toMatchObject({ start: 90, from: 'lose' })
    expect(normalizeGoal(keep)).toMatchObject({ start: 90, from: 'lose' })
    expect(startFor(lose, 'maintain', 75, 76)).toBe(90)
    expect(startFor(keep, 'lose', 75, 76)).toBe(90)
    expect(startFor(keep, 'build', 80, 76)).toBe(76)
    expect(startFor(goal({ mode: 'maintain', start: 76 }), 'lose', 70, 75)).toBe(75)
  })

  it('starts again when the new goal lies behind the old start', () => {
    expect(startFor(goal({ start: 80 }), 'lose', 82, 85)).toBe(85)
  })

  it('is the share of the way from the start, never outside it', () => {
    expect(progressTo(90, 85, 80)).toBe(0.5)
    expect(progressTo(90, 92, 80)).toBe(0)
    expect(progressTo(90, 78, 80)).toBe(1)
    expect(progressTo(70, 73, 76)).toBe(0.5)
    expect(progressTo(80, 80, 80)).toBeNull()
    expect(progressTo(null, 80, 75)).toBeNull()
    expect(progressTo(90, null, 75)).toBeNull()
  })

  it('knows a goal that is on the other side of the weight', () => {
    expect(wrongWay('lose', 85, 80)).toBe(true)
    expect(wrongWay('lose', 75, 80)).toBe(false)
    expect(wrongWay('build', 75, 80)).toBe(true)
    expect(wrongWay('maintain', 85, 80)).toBe(false)
    expect(wrongWay('lose', 85, null)).toBe(false)
  })

  it('holding carries the weight it was judged on', () => {
    const keep = goal({ mode: 'maintain' })
    expect(maintainState(keep, weighed(80, 82, 81), today, 2500)!.kg).toBe(81)
  })
})

describe('what starting to maintain eats', () => {
  const keep = goal({ mode: 'maintain', kg: 80, band: 1 })

  it('is what holds the weight, with the step back where the weight is off the band', () => {
    expect(keepKcal(keep, weighed(80, 80, 80), today, 2400)).toBe(2400)
    const above = maintainState(keep, weighed(83, 83, 83), today, 2400)!
    expect(keepKcal(keep, weighed(83, 83, 83), today, 2400)).toBe(above.kcal)
    expect(above.kcal).toBeLessThan(2400)
    expect(keepKcal(keep, weighed(77, 77, 77), today, 2400)).toBeGreaterThan(2400)
  })

  it('needs no weigh-in, stays inside the limits, and is unknown with the burn', () => {
    expect(keepKcal(keep, [], today, 2400)).toBe(2400)
    expect(keepKcal(keep, weighed(90, 90, 90), today, 1200)).toBe(1000)
    expect(keepKcal(keep, [], today, null)).toBeNull()
  })
})

describe('a figure the owner picked', () => {
  const scale = weighed(80, 80, 80)
  const days = Array.from({ length: 28 }, (_, i) => ({
    date: addDays(today, i - 28),
    eaten: 2000,
    burnt: 2600,
  }))
  const month = [{ date: addDays(today, -28), kg: 80 }, ...scale]
  const body = { height: 180, birthYear: 1990, sex: 'male' as const }

  it('rules over the measured one, and a typed number stays as typed', () => {
    const typed = maintenance({ days, scale: month, today, typed: 2455, picked: 'typed' })
    expect(typed).toEqual({ kcal: 2455, from: 'burnt' })
    const own = maintenance({ days, scale: month, today, body, picked: 'body' })
    expect(own?.from).toBe('body')
    expect(maintenance({ days, scale: [], today, body, picked: 'body' })).toBeNull()
    expect(maintenance({ days, scale: month, today, body })?.from).toBe('measured')
  })
})
