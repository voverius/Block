import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Chart } from './Chart'
import { HistoryList } from './SportsHistory'
import { axisRoom, MacroRing } from './FoodParts'

vi.mock('../data/settings', () => ({
  useSettings: () => ({ weekStart: 1 }),
  saveSettings: vi.fn(),
}))

const chart = (values: number[]) =>
  renderToStaticMarkup(
    createElement(Chart, {
      label: 'Lift',
      from: '2026-12-01',
      to: '2026-12-29',
      steps: [1, 2.5, 5],
      marks: [],
      lines: [
        {
          className: 'x',
          points: values.map((value, i) => ({ date: `2026-12-0${i + 1}`, value })),
        },
      ],
    }),
  )

describe('food pages', () => {
  it('an empty history says so in one line', () => {
    const empty = { workouts: [], sets: [], templates: [] } as never
    const html = renderToStaticMarkup(createElement(HistoryList, { data: empty, onOpen: () => {} }))
    expect(html).toContain('No workouts yet.')
  })

  it('axis labels are the true values', () => {
    expect(chart([20, 25])).toContain('>22.5<')
  })

  it('a flat line has room above and below', () => {
    expect(chart([40, 40])).toContain('>39<')
    expect(chart([40, 40])).toContain('>41<')
  })

  it('the kcal scale has room for its widest figure', () => {
    expect(axisRoom(2000)).toBeGreaterThanOrEqual(36)
    expect(axisRoom(10000)).toBeGreaterThanOrEqual('10,000'.length * 7 + 6)
  })

  it('a limit is only passed beyond 5 per cent', () => {
    const carbs = (value: number) =>
      renderToStaticMarkup(
        createElement(MacroRing, { label: 'Carbs', value, target: 25, limit: true }),
      )
    expect(carbs(26)).not.toContain('over')
    expect(carbs(27)).toContain('2 g over')
  })
})
