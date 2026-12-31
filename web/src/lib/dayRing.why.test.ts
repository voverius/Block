import { describe, expect, it } from 'vitest'
import { caloriesWhy, dayOrder, sportParts, sportWhy, type SportPart } from './dayRing'
import type { GarminActivity, Workout, WorkoutTemplate } from './types'

const date = '2026-12-29'
const act = (id: string, type: string, kcal: number, start = '2026-12-29 08:00:00') =>
  ({ id, date, type, kcal, bmr_kcal: 0, seconds: 2880, start, deleted_at: null }) as GarminActivity
const hand = (id: string, kcal: number, garmin: string | null = null) =>
  ({
    id,
    type: 'spin',
    day: date,
    kcal,
    minutes: 30,
    garmin_activity_id: garmin,
    finished_at: 1,
    deleted_at: null,
  }) as Workout
const push = {
  id: 'w',
  type: 'weights',
  template_id: 't',
  garmin_activity_id: 'a',
  kcal: null,
  day: date,
  finished_at: 1,
  deleted_at: null,
} as unknown as Workout
const templates = [{ id: 't', name: 'Push' } as WorkoutTemplate]
const part = (name: string, kcal: number): SportPart => ({
  id: name,
  name,
  kind: 'cardio',
  minutes: null,
  kcal,
})
const sum = (lines: { value: string }[]) =>
  lines.reduce((n, l) => n + Number(l.value.replace(/\D/g, '')), 0)

describe('what made the sport figure', () => {
  it('names each workout, takes a matched one once and adds cardio nothing covers', () => {
    const parts = sportParts(
      [],
      [act('a', 'strength_training', 340), act('b', 'walking', 200)],
      date,
      [push, hand('h', 60), hand('m', 99, 'a')],
      templates,
    )
    expect(parts.map((p) => [p.name, p.kind, p.kcal, p.minutes])).toEqual([
      ['Push', 'weights', 340, 48],
      ['Spin', 'cardio', 60, 30],
    ])
  })

  it('has lines that add up to what the budget halved', () => {
    const parts = sportParts(
      [],
      [act('a', 'cycling', 169.6), act('b', 'running', 170.2)],
      date,
      [],
      [],
    )
    const why = sportWhy(parts)!
    const workouts = why.lines
    expect(sum(workouts)).toBe(339)
    expect(why.result).toEqual({ label: 'Half counts', value: '160' })
  })

  it('names the cap only when it bites', () => {
    const under = sportWhy([part('Cycling', 1019)])!
    expect(under.result).toEqual({ label: 'Half counts', value: '500' })
    expect(JSON.stringify(under)).not.toContain('Most in a day')
    const over = sportWhy([part('Cycling', 1300)])!
    expect(over.lines.at(-1)).toEqual({ label: 'Half counts', value: '650' })
    expect(over.result).toEqual({ label: 'Most in a day', value: '500' })
    expect(over.note).toBe('Watches are rough, so only half counts.')
  })

  it('is nothing without sport', () => {
    expect(sportWhy([])).toBeNull()
    expect(sportWhy([part('Cycling', 19)])).toBeNull()
  })
})

describe('why the calorie ring says so', () => {
  const day = { diet: 'High protein', base: 1600, sport: 170, eaten: 1200, yolo: false }

  it('goes from the diet over sport and eating to what is left or over', () => {
    const why = caloriesWhy(day)
    expect(why.lines.map((l) => [l.label, l.value])).toEqual([
      ['High protein', '1,600'],
      ['Sport', '+170'],
      ['Eaten', '1,200'],
    ])
    expect(why.result).toEqual({ label: 'Left', value: '570' })
    expect(caloriesWhy({ ...day, eaten: 2000 }).result).toEqual({ label: 'Over', value: '230' })
  })

  it('invents no diet name, and says a yolo day and no target plainly', () => {
    expect(caloriesWhy({ ...day, diet: null, sport: 0 }).lines[0]!.label).toBe('Maintenance')
    expect(caloriesWhy({ ...day, yolo: true }).lines.at(-1)!.label).toBe('Eaten, yolo day')
    const open = caloriesWhy({ ...day, diet: null, base: null })
    expect(open.result).toEqual({ label: 'Eaten', value: '1,200' })
    expect(open.lines).toEqual([])
  })
})

describe('the order of what was eaten', () => {
  it('goes by time, else by slot, then by the type of the meal', () => {
    const rows = [
      ['dinner', dayOrder({ time: null, slot: 'dinner' }, 'Dinner')],
      ['shake', dayOrder({ time: null, slot: null }, 'Lunch')],
      ['sweet', dayOrder({ time: null, slot: 'dinner' }, 'Dessert')],
      ['lunch', dayOrder({ time: null, slot: 'lunch' }, 'Lunch')],
      ['snack', dayOrder({ time: null, slot: null }, 'Snack')],
      ['early', dayOrder({ time: '07:10', slot: null }, 'Dinner')],
    ]
    expect(rows.sort((a, b) => a[1]!.localeCompare(b[1]!)).map((r) => r[0])).toEqual([
      'early',
      'shake',
      'lunch',
      'snack',
      'dinner',
      'sweet',
    ])
  })
})
