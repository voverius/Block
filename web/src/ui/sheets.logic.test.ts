import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Eaten } from './Food'
import { atLine, kcalChips } from './WeightCard'

describe('yolo row', () => {
  const eaten = (rest: number) =>
    renderToStaticMarkup(
      createElement(Eaten, {
        data: { entries: [] } as never,
        date: '2026-12-30',
        yolo: 4000,
        rest,
        total: 4000,
      }),
    )

  it('says what is left of the day', () => {
    expect(eaten(2907)).toContain('Rest of the yolo day')
    expect(eaten(2907)).toContain('4,000 in all')
  })

  it('stays, without a figure, once the day is passed', () => {
    expect(eaten(0)).toContain('Yolo day')
    expect(eaten(0)).not.toContain('Rest of')
    expect(eaten(0)).not.toContain('in all')
  })
})

describe('kcal', () => {
  it('the forecast opens on the figure as eaten', () => {
    expect(kcalChips(1890, 1600, 'now').map((c) => [c.text, c.on])).toEqual([
      ['As now 1,890', true],
      ['Target 1,600', false],
    ])
    expect(kcalChips(1890, 1600, 1500).some((c) => c.on)).toBe(false)
    expect(kcalChips(1890, 1500, 'target')[1]).toMatchObject({ text: 'Target 1,500', on: true })
  })
})

describe('atLine', () => {
  it('names the calories, rounded to tens only as eaten now', () => {
    expect(atLine(1893, true, 68.4, '12 Sep')).toBe('At 1,890 kcal as now: 68.4 kg by 12 Sep')
    expect(atLine(1600, false, 80, '12 Sep')).toBe('At 1,600 kcal: 80.0 kg by 12 Sep')
  })
})
