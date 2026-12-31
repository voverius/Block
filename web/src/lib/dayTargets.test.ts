import { describe, expect, it } from 'vitest'
import file from '../../../tests/fixtures/two_people.json?raw'
import { dayTargets, type DayData } from './dayTargets'
import { dayRing } from './dayRing'
import type { Burn } from './goal'

interface Person {
  who: string
  burn: Burn
  tables: Record<string, never[]>
  expect: { date: string; targets: unknown; total: number | null }[]
}

const people = JSON.parse(file) as Person[]

/** src/food.rs answers the same file with the same figures (tests/food.rs). */
describe.each(people.map((p) => [p.who, p] as const))('%s', (_, person) => {
  const t = person.tables
  const data: DayData = {
    phases: t.food_phases!,
    entries: t.food_entries!,
    days: t.food_days!,
    watch: t.garmin_days!,
    weighIns: t.weigh_ins!,
    burn: person.burn,
  }

  it.each(person.expect.map((e) => [e.date, e] as const))('on %s', (_, e) => {
    const { date, targets, total } = e
    expect(dayTargets(data, date)).toEqual(targets)
    expect(dayRing(data, t.garmin_activities!, date).budget.total).toBe(total)
  })
})
