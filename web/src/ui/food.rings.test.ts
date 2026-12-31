import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Eaten } from './Food'
import { CalorieRing, laps, MacroRing, SportButton } from './FoodParts'

const html = (el: React.ReactElement) => renderToStaticMarkup(el)
const ring = (label: string, value: number, target: number | null, p: object = {}) =>
  html(createElement(MacroRing, { label, value, target, ...p }))

describe('lap rings', () => {
  it('goes round again for what is past the target, twice at most', () => {
    expect(laps(50, 100)).toEqual([0.5])
    expect(laps(100, 100)).toEqual([1])
    expect(laps(130, 100).map((n) => n.toFixed(1))).toEqual(['1.0', '0.3'])
    expect(laps(500, 100)).toEqual([1, 1])
    expect(laps(0, 100)).toEqual([])
  })

  it('keeps the target under the ring and says the difference inside', () => {
    const fat = ring('Fat', 90, 60, { limit: true })
    expect(fat).toContain('of 60 g')
    expect(fat).toContain('30 g over')
    expect(fat).toContain('fd-lap-2')
    expect(fat).toContain('#ff4d61')
    expect(fat).toContain('r="39.5"')
  })

  it('runs nothing inside while a limit still counts as reached', () => {
    const near = ring('Carbs', 114, 110, { limit: true })
    expect(near).toContain('fd-lap-1')
    expect(near).not.toContain('fd-lap-2')
    expect(near).not.toContain('over')
  })

  it('leaves protein past its target yellow and calls it extra', () => {
    const protein = ring('Protein', 162, 150, { protein: true })
    expect(protein).toContain('12 g extra')
    expect(protein).toContain('fd-lap-2')
    expect(protein.match(/stroke="var\(--block-yellow\)"/g)).toHaveLength(2)
    expect(protein).not.toContain('#ff4d61')
    expect(protein).not.toContain('fd-over')
  })

  it('says protein is short only on a past day under nine tenths', () => {
    const p = { protein: true, past: true }
    expect(ring('Protein', 63, 150, p)).toContain('87 g short')
    expect(ring('Protein', 140, 150, p)).not.toContain('short')
    expect(ring('Protein', 63, 150, { protein: true })).not.toContain('short')
    expect(ring('Protein', 0, 150, p)).not.toContain('short')
    expect(ring('Protein', 63, 150, { ...p, unknown: true })).not.toContain('short')
  })

  it('gives calories past the budget a second lap', () => {
    const over = html(createElement(CalorieRing, { total: 2000, target: 1750 }))
    expect(over).toContain('fd-lap-2')
    expect(over).toContain('of 1,750')
    expect(over).not.toContain('sport')
  })

  it('shows the sport share as a button, and nothing without sport', () => {
    const part = (kind: 'weights' | 'cardio', kcal: number) => ({
      id: kind,
      name: kind === 'weights' ? 'Push' : 'Cycling',
      kind,
      minutes: 30,
      kcal,
    })
    const both = html(
      createElement(SportButton, {
        sport: 170,
        parts: [part('weights', 200), part('cardio', 140)],
      }),
    )
    expect(both).toContain('+170 kcal')
    expect(both).toContain('from sport')
    expect(both).toContain('fd-tile-weights')
    expect(both).toContain('fd-tile-cardio')
    expect(html(createElement(SportButton, { sport: 0, parts: [] }))).toBe('')
  })

  it('keeps the number plain and names what is unknown or open under it', () => {
    const unknown = ring('Protein', 73, 160, { protein: true, unknown: true })
    expect(unknown).toContain('73 g')
    expect(unknown).not.toContain('73+')
    expect(unknown).toContain('>of 160 g</small>')
    expect(unknown).toContain('>part unknown</small>')
    expect(ring('Carbs', 40, null, { limit: true })).toContain('no limit')
  })

  it('draws no further lap while the rounded figures are the same', () => {
    expect(laps(160.4, 160)).toEqual([1])
    const full = ring('Protein', 160.4, 160, { protein: true })
    expect(full).not.toContain('fd-lap-2')
    expect(full).not.toContain('extra')
  })

  it('fills the inner ring in red from twice the target on', () => {
    const far = ring('Fat', 160, 60, { limit: true })
    expect(far.match(/fd-lap-/g)).toHaveLength(2)
    expect(far).toContain('#ff4d61')
  })
})

describe('eaten', () => {
  it('keeps entries that tie in the order they were added', () => {
    const entry = (id: string, name: string, at: number) => ({
      id,
      name,
      date: '2026-12-28',
      time: null,
      slot: 'breakfast',
      kcal: 100,
      portions: 1,
      recipe_id: null,
      created_at: at,
      deleted_at: null,
    })
    const data = { entries: [entry('a', 'Porridge', 1), entry('b', 'Omelette', 2)], recipes: [] }
    const out = html(
      createElement(Eaten, {
        data: data as never,
        date: '2026-12-28',
        yolo: null,
        rest: 0,
        total: 200,
      }),
    )
    expect(out.indexOf('Porridge')).toBeGreaterThan(-1)
    expect(out.indexOf('Porridge')).toBeLessThan(out.indexOf('Omelette'))
  })
})
