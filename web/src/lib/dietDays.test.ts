import { describe, expect, it } from 'vitest'
import { dietDays, removeDiet, saveDiet, setFromHere, setOnlyDay, type PlanRow } from './dietDays'
import { startingDiets, type Diet } from './targets'

const g = (value: number) => ({ value, unit: 'g' as const })
const base = startingDiets()
const hp: Diet = { ...base[0]!, kcal: 1650, protein: g(155), carbs: g(115), fat: g(55) }
const keto: Diet = { ...base[1]!, kcal: 1650, protein: g(155), fat: g(90) }
const free: Diet = { ...base[2]!, kcal: 2400, protein: g(155) }
const today = '2026-03-10'

const ruleOf = ({ name, colour, protein, carbs, fat, fibre }: Diet) => ({
  name,
  colour,
  protein,
  carbs,
  fat,
  fibre,
})
const row = (p: Partial<PlanRow> & Pick<PlanRow, 'id' | 'kind' | 'start_date' | 'days'>) => ({
  kcal: 1650,
  protein: 155,
  carbs: 25,
  fat: 90,
  fibre: 25,
  rule: ruleOf(p.kind === 'keto' ? keto : p.kind === 'free' ? free : hp),
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...p,
})
let n = 0
const ctx = { today, now: 5, newId: () => `new${++n}` }
const apply = (rows: PlanRow[], writes: PlanRow[]) => [
  ...rows.filter((r) => !writes.some((w) => w.id === r.id)),
  ...writes,
]
/** The diet of each day from `from`; a dash where none is chosen. */
const ids = (rows: PlanRow[], from = today, count = 6) =>
  dietDays(rows, from, count).map((d) => d.diet?.id ?? '-')

describe('the next days', () => {
  it('covers 14 days, with no diet where none is chosen', () => {
    const rows = [row({ id: 'a', kind: 'keto', start_date: '2026-03-12', days: 2 })]
    const out = dietDays(rows, today)
    expect(out).toHaveLength(14)
    expect(out.slice(0, 5).map((d) => d.diet?.id ?? null)).toEqual([
      null,
      null,
      'keto',
      'keto',
      null,
    ])
    expect(out[2]).toMatchObject({ date: '2026-03-12', diet: { name: 'Keto', kcal: 1650 } })
  })

  it('a row without a rule chooses nothing', () => {
    const rows = [row({ id: 'a', kind: 'keto', start_date: today, days: 3, rule: null })]
    expect(ids(rows, today, 2)).toEqual(['-', '-'])
  })
})

describe('only this day', () => {
  const running = [row({ id: 'a', kind: 'keto', start_date: '2026-03-08', days: 7 })]

  it('splits the stretch around the day', () => {
    const out = apply(running, setOnlyDay(running, '2026-03-12', free, ctx))
    expect(ids(out)).toEqual(['keto', 'keto', 'free', 'keto', 'keto', '-'])
    expect(ids(out, '2026-03-08', 2)).toEqual(['keto', 'keto'])
  })

  it('works on the first day of a stretch and where nothing is planned', () => {
    const later = [row({ id: 'a', kind: 'keto', start_date: today, days: 3 })]
    expect(ids(apply(later, setOnlyDay(later, today, free, ctx)), today, 4)).toEqual([
      'free',
      'keto',
      'keto',
      '-',
    ])
    expect(ids(setOnlyDay([], '2026-03-11', free, ctx), today, 3)).toEqual(['-', 'free', '-'])
  })

  it('writes nothing for a past day or no change', () => {
    expect(setOnlyDay(running, '2026-03-09', free, ctx)).toEqual([])
    expect(setOnlyDay(running, '2026-03-11', keto, ctx)).toEqual([])
  })
})

describe('from here on', () => {
  it('cuts the stretch and drops what was planned later', () => {
    const rows = [
      row({ id: 'a', kind: 'keto', start_date: '2026-03-08', days: 7 }),
      row({ id: 'b', kind: 'high_protein', start_date: '2026-03-15', days: 36500 }),
    ]
    const out = apply(rows, setFromHere(rows, '2026-03-12', free, ctx))
    expect(ids(out)).toEqual(['keto', 'keto', 'free', 'free', 'free', 'free'])
    expect(out.find((r) => r.id === 'b')!.deleted_at).toBe(5)
    expect(setFromHere(out, '2026-03-13', free, ctx)).toEqual([])
    expect(setFromHere(rows, '2026-03-09', free, ctx)).toEqual([])
  })
})

describe('editing a diet', () => {
  const more: Diet = { ...keto, kcal: 1800, protein: { value: 2, unit: 'g_kg' } }

  it('splits the running stretch at today and changes what is to come', () => {
    const rows = [
      row({ id: 'a', kind: 'keto', start_date: '2026-03-08', days: 7 }),
      row({ id: 'b', kind: 'free', start_date: '2026-03-15', days: 1, kcal: 2400 }),
      row({ id: 'c', kind: 'keto', start_date: '2026-03-16', days: 36500 }),
    ]
    const out = apply(rows, saveDiet(rows, more, ctx))
    const days = dietDays(out, '2026-03-08', 10).map((d) => d.diet!)
    expect(days.map((d) => d.kcal)).toEqual([
      1650, 1650, 1800, 1800, 1800, 1800, 1800, 2400, 1800, 1800,
    ])
    expect(days[2]!.rule.protein).toEqual({ value: 2, unit: 'g_kg' })
    expect(days[1]!.rule.protein).toEqual({ value: 155, unit: 'g' })
    expect(saveDiet(out, more, ctx)).toEqual([])
  })

  it('a stretch begun today is changed in place', () => {
    const rows = [row({ id: 'a', kind: 'keto', start_date: today, days: 3 })]
    const writes = saveDiet(rows, more, ctx)
    expect(writes.map((w) => [w.id, w.start_date, w.days])).toEqual([['a', today, 3]])
  })

  it('gives no diet to days that have none', () => {
    const rows = [row({ id: 'a', kind: 'keto', start_date: '2026-03-12', days: 2 })]
    const out = apply(rows, saveDiet(rows, more, ctx))
    const days = dietDays(out, '2026-03-10', 6)
    expect(days.map((d) => d.diet?.kcal ?? null)).toEqual([null, null, 1800, 1800, null, null])
  })

  it('a deleted diet gives way from today and keeps its name before', () => {
    const rows = [row({ id: 'a', kind: 'keto', start_date: '2026-03-08', days: 36500 })]
    const out = apply(rows, removeDiet(rows, 'keto', hp, ctx))
    const days = dietDays(out, '2026-03-09', 2)
    expect(days.map((d) => d.diet?.name)).toEqual(['Keto', 'High protein'])
  })
})

describe('rows as they come back from the server', () => {
  const reversed = (value: unknown): never =>
    (value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value)
            .reverse()
            .map(([k, v]) => [k, reversed(v)]),
        )
      : value) as never
  const open = setFromHere([], today, keto, ctx).map((r) => ({ ...r, rule: reversed(r.rule) }))

  it('are unchanged whatever the order of their keys', () => {
    expect(saveDiet(open, keto, ctx)).toEqual([])
    expect(setOnlyDay(open, today, keto, ctx)).toEqual([])
    expect(setFromHere(open, today, keto, ctx)).toEqual([])
  })

  it('a row without a rule is left alone while its diet is unchanged', () => {
    const rows = [row({ id: 'a', kind: 'keto', start_date: '2026-03-08', days: 7 })]
    expect(saveDiet(rows, keto, ctx)).toEqual([])
  })

  it('a rule that cannot be trusted is read as far as it can be', () => {
    const rows = [
      row({
        id: 'a',
        kind: 'keto',
        start_date: today,
        days: 2,
        rule: { name: 'Keto', protein: 'lots', carbs: { value: 20, unit: 'g' } } as never,
      }),
    ]
    const day = dietDays(rows, today, 1)[0]!.diet!
    expect([day.rule.protein, day.rule.carbs]).toEqual([null, { value: 20, unit: 'g' }])
  })
})

describe('stretches that lie over each other', () => {
  const more: Diet = { ...hp, kcal: 2000 }
  const under = row({ id: 'a', kind: 'high_protein', start_date: '2026-03-01', days: 36500 })

  it('editing the one underneath leaves what is on top', () => {
    const rows = [under, row({ id: 'b', kind: 'keto', start_date: today, days: 3 })]
    const out = apply(rows, saveDiet(rows, more, ctx))
    const days = dietDays(out, today, 5).map((d) => d.diet!)
    expect(days.map((d) => [d.id, d.kcal])).toEqual([
      ['keto', 1650],
      ['keto', 1650],
      ['keto', 1650],
      ['high_protein', 2000],
      ['high_protein', 2000],
    ])
  })

  it('one day changed leaves a stretch that starts the next day', () => {
    const rows = [under, row({ id: 'b', kind: 'keto', start_date: '2026-03-12', days: 2 })]
    const out = apply(rows, setOnlyDay(rows, '2026-03-11', free, ctx))
    expect(ids(out)).toEqual([
      'high_protein',
      'free',
      'keto',
      'keto',
      'high_protein',
      'high_protein',
    ])
  })
})
