import { describe, expect, it } from 'vitest'
import people from '../../../tests/fixtures/two_people.json'
import { dayTargets, type DayData } from './dayTargets'
import { dayRing } from './dayRing'
import type { Burn } from './goal'

/** src/food.rs answers the same file with the same figures (tests/food.rs). */
describe.each(people.map((p) => [p.who, p] as const))('%s', (_, person) => {
  const t = person.tables as unknown as Record<string, never[]>
  const data: DayData = {
    phases: t.food_phases!,
    entries: t.food_entries!,
    days: t.food_days!,
    watch: t.garmin_days!,
    weighIns: t.weigh_ins!,
    burn: person.burn as Burn,
  }

  it.each(person.expect.map((e) => [e.date, e] as const))('on %s', (_, e) => {
    const { date, targets, total } = e
    expect(dayTargets(data, date)).toEqual(targets)
    expect(dayRing(data, t.garmin_activities!, date).budget.total).toBe(total)
  })
})
