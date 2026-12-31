import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Sections, shownIn } from './Sections'

describe('sections', () => {
  it('shows one row, and never fewer than three', () => {
    expect(shownIn(1600, 320, 12, 1)).toEqual({ columns: 4, shown: 4 })
    expect(shownIn(358, 320, 12, 1)).toEqual({ columns: 1, shown: 3 })
    expect(shownIn(700, 320, 12, 1)).toEqual({ columns: 2, shown: 3 })
    expect(shownIn(1600, 320, 12, 2)).toEqual({ columns: 4, shown: 8 })
  })

  const html = (rows?: number) =>
    renderToStaticMarkup(
      createElement(Sections<string>, {
        groups: [
          { id: 'a', name: 'Fish', items: ['1', '2', '3', '4', '5'] },
          { id: 'b', name: 'Meat', items: [] },
        ],
        render: (item: string) => createElement('b', null, item),
        keyOf: (item: string) => item,
        min: 320,
        rows,
      }),
    )

  it('says how many more there are and leaves an empty group out', () => {
    expect(html()).toContain('Fish')
    expect(html()).toContain('2 more')
    expect(html()).not.toContain('Meat')
  })

  it('shows everything when asked for every row', () => {
    expect(html(Infinity)).not.toContain('more')
    expect(html(Infinity)).toContain('<b>5</b>')
  })
})
