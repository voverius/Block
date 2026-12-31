import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CalorieRing, MacroRing } from './FoodParts'

const html = (el: React.ReactElement) => renderToStaticMarkup(el)
const macro = (value: number, limit: boolean) =>
  html(createElement(MacroRing, { label: 'Carbs', value, target: 25, limit }))

describe('going over', () => {
  it('a limit passed says by how much and drops the goal look', () => {
    expect(macro(96, true)).toContain('71 g over')
    expect(macro(96, true)).toContain('fd-over')
  })

  it('a limit reached, or protein passed, stays as it was', () => {
    expect(macro(25, true)).toContain('of 25 g')
    expect(macro(96, false)).not.toContain('over')
  })

  it('calories passed are marked as well as worded', () => {
    expect(html(createElement(CalorieRing, { total: 1900, target: 1750 }))).toContain('fd-over')
  })
})
