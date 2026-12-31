import { describe, expect, it } from 'vitest'
import {
  addUp,
  atCalories,
  DIET_COLOURS,
  dietsFrom,
  gramsOn,
  normalizeDiet,
  normalizeDiets,
  startingDiets,
  weightAt,
  type Diet,
} from './targets'

const g = (value: number) => ({ value, unit: 'g' as const })
const perKg = (value: number) => ({ value, unit: 'g_kg' as const })
const diet = (p: Partial<Diet>): Diet => ({
  id: 'd',
  name: 'Mine',
  colour: '#5b8def',
  kcal: 2000,
  protein: g(150),
  carbs: 'rest',
  fat: g(60),
  fibre: null,
  ...p,
})
const scale = [
  { date: '2026-03-01', kg: 80 },
  { date: '2026-03-08', kg: 90 },
]

describe('starting diets', () => {
  it('are sized by body weight where they can be', () => {
    const at80 = startingDiets().map((d) => gramsOn(d, scale, '2026-03-07'))
    // High protein: 160 g and 64 g of fat, the rest of 2,000 kcal after 30 g of fibre in carbs.
    expect(at80).toEqual([
      { kcal: 2000, protein: 160, carbs: 181, fat: 64, fibre: 30 },
      { kcal: 2000, protein: 128, carbs: 25, fat: 149, fibre: 25 },
      { kcal: 2500, protein: 128, carbs: null, fat: null, fibre: 30 },
    ])
  })

  it('add up, so nothing is said about them', () => {
    for (const d of startingDiets()) expect(addUp(d, scale, '2026-03-07')).toBeNull()
  })
})

describe('grams on a date', () => {
  it('g/kg takes the last weigh-in at or before the day', () => {
    const d = diet({ protein: perKg(2) })
    expect(weightAt(scale, '2026-03-07')).toBe(80)
    expect(gramsOn(d, scale, '2026-03-07').protein).toBe(160)
    expect(gramsOn(d, scale, '2026-03-08').protein).toBe(180)
  })

  it('before the first weigh-in g/kg and the rest have no grams, and it is said', () => {
    const d = diet({ protein: perKg(2) })
    const out = gramsOn(d, scale, '2026-02-01')
    expect([out.protein, out.carbs, out.fat]).toEqual([null, null, 60])
    expect(addUp(d, scale, '2026-02-01')).toBe('No weigh-in yet, so g/kg has no grams')
  })

  it('the rest is what the typed ones leave, fibre at 2 kcal a gram', () => {
    // 2000 - 600 - 540 - 60 = 800
    expect(gramsOn(diet({ fibre: g(30) }), [], '2026-03-01').carbs).toBe(200)
  })

  it('has no rest while another is open', () => {
    const d = diet({ fat: null })
    expect(gramsOn(d, [], '2026-03-01').carbs).toBeNull()
    expect(addUp(d, [], '2026-03-01')).toBe('No rest for carbs while fat is open')
  })

  it('a rest below nothing is 0, and it is said', () => {
    const d = diet({ kcal: 1000, protein: g(200), fat: g(50) })
    expect(gramsOn(d, [], '2026-03-01').carbs).toBe(0)
    expect(addUp(d, [], '2026-03-01')).toBe('250 kcal more than the day')
  })

  it('typed figures that leave much unassigned are said, open ones are not', () => {
    const d = diet({ carbs: g(50) })
    expect(addUp(d, [], '2026-03-01')).toBe('660 kcal not assigned')
    expect(addUp({ ...d, carbs: null }, [], '2026-03-01')).toBeNull()
  })
})

describe('stored diets', () => {
  it('without a list there are the starting ones', () => {
    expect(dietsFrom(undefined).map((d) => d.name)).toEqual(['High protein', 'Keto', 'Free days'])
    expect(dietsFrom([diet({})])).toEqual([diet({})])
  })

  it('normalises what it cannot trust', () => {
    const raw = {
      id: 'x',
      name: `  ${'n'.repeat(50)}  `,
      colour: 'red',
      kcal: 99999,
      protein: perKg(9),
      carbs: 'rest',
      fat: 'rest',
      fibre: 'rest',
    }
    const d = normalizeDiet(raw)!
    expect(d.name).toHaveLength(30)
    expect(d.colour).toBe('#5b8def')
    expect(d.kcal).toBe(2000)
    expect([d.protein, d.carbs, d.fat, d.fibre]).toEqual([null, 'rest', null, null])
    expect(normalizeDiet({ name: 'no id' })).toBeNull()
    expect(normalizeDiets([raw, raw, 7]).map((x) => x.id)).toEqual(['x'])
    expect(normalizeDiets('nonsense')).toEqual([])
  })
})

describe('the same diet at other calories', () => {
  const scale = [{ date: '2026-03-01', kg: 70 }]
  const grams = (diet: Diet) => gramsOn(diet, scale, '2026-03-10')
  const at = (diet: Diet, kcal: number) => atCalories(diet, kcal, scale, '2026-03-10')
  const typed: Diet = {
    id: 'a',
    name: 'A',
    colour: DIET_COLOURS[0]!,
    kcal: 1500,
    protein: { value: 140, unit: 'g' },
    carbs: { value: 100, unit: 'g' },
    fat: { value: 50, unit: 'g' },
    fibre: { value: 25, unit: 'g' },
  }

  it('keeps protein and fibre, and carbs and fat share the rest', () => {
    const more = at(typed, 2400)
    expect(grams(more)).toMatchObject({ kcal: 2400, protein: 140, fibre: 25 })
    // 2400 - 560 - 50 = 1790 for what was 850
    expect(grams(more)).toMatchObject({ carbs: 211, fat: 105 })
    expect(addUp(more, scale, '2026-03-10')).toBeNull()
  })

  it('scales a g/kg figure in its own unit', () => {
    const diet = { ...typed, fat: { value: 0.7, unit: 'g_kg' as const } }
    const more = at(diet, 2400)
    expect(more.fat).toMatchObject({ unit: 'g_kg' })
    expect(addUp(more, scale, '2026-03-10')).toBeNull()
  })

  it('changes only the calories where one takes the rest, or a figure is open', () => {
    const rest = { ...typed, carbs: 'rest' as const }
    const open = { ...typed, fat: null }
    expect(at(rest, 2400)).toEqual({ ...rest, kcal: 2400 })
    expect(at(open, 2400)).toEqual({ ...open, kcal: 2400 })
  })

  it('stays inside the calorie limits', () => {
    expect(at(typed, 9000).kcal).toBe(5000)
  })
})
