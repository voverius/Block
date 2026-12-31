import { describe, expect, it } from 'vitest'
import { startingDiets } from '../../lib/targets'
import { day, dietOfDraft, draftOfDiet, lateBy, macroLine, otherUnit, resultLine } from './text'

const [hp, keto, free] = startingDiets()

describe('words', () => {
  it('a day this year has no year', () => {
    expect(day('2026-08-04', '2026-03-01')).toBe('4 Aug')
    expect(day('2027-02-03', '2026-03-01')).toBe('3 Feb 2027')
  })

  it('a diet in one line', () => {
    expect(macroLine({ protein: 160, carbs: 110, fat: 50, fibre: 30 })).toBe(
      'Protein 160 · Carbs 110 · Fat 50 · Fibre 30',
    )
    expect(macroLine({ protein: 160, carbs: null, fat: null, fibre: null })).toBe('Protein 160')
  })

  it('shows the other unit at the last weight', () => {
    expect(otherUnit('160', 'g', 80)).toBe('2')
    expect(otherUnit('1,8', 'g_kg', 80)).toBe('144')
    expect(otherUnit('160', 'g', null)).toBe('')
    expect(otherUnit('', 'g', 80)).toBe('')
  })
})

describe('the diet sheet', () => {
  it('gives back the diet it was opened with', () => {
    for (const d of [hp!, keto!, free!]) expect(dietOfDraft(draftOfDiet(d))).toEqual(d)
  })

  it('empty carbs take the rest, unless open; other empty figures are open', () => {
    const draft = draftOfDiet(hp!)
    const out = dietOfDraft({
      ...draft,
      carbs: { text: '', unit: 'g' },
      fat: { text: '', unit: 'g' },
    })!
    expect([out.carbs, out.fat]).toEqual(['rest', null])
    const open = { ...draft, carbs: { text: '', unit: 'g' as const }, carbsOpen: true }
    expect(dietOfDraft(open)!.carbs).toBeNull()
  })

  it('is no diet with a figure outside the limits or without a name', () => {
    const draft = draftOfDiet(hp!)
    expect(dietOfDraft({ ...draft, kcal: '900' })).toBeNull()
    expect(dietOfDraft({ ...draft, name: ' ' })).toBeNull()
    expect(dietOfDraft({ ...draft, protein: { text: '9', unit: 'g_kg' } })).toBeNull()
    expect(dietOfDraft({ ...draft, fat: { text: 'x', unit: 'g' } })).toBeNull()
  })
})

describe('when it gets there', () => {
  const at = { today: '2026-03-10', kcal: 1980, kg: 70, by: null, reached: null }
  it('one line for the card and the sheet', () => {
    expect(resultLine({ ...at, reached: '2026-08-04' })).toBe('At 1,980 kcal by 4 Aug')
    expect(resultLine(at)).toBe('1,980 kcal will not reach 70 kg')
  })
})

describe('a missed day', () => {
  it('is named in weeks, only when the wished day is passed', () => {
    expect(lateBy('2026-05-31', '2026-08-12')).toBe('10 weeks late')
    expect(lateBy('2026-05-31', '2026-06-02')).toBe('1 week late')
    expect(lateBy('2026-05-31', '2026-05-31')).toBeNull()
    expect(lateBy(null, '2026-08-12')).toBeNull()
    expect(lateBy('2026-05-31', null)).toBeNull()
  })
})
