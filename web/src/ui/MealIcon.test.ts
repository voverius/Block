import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BREAKFAST_INGREDIENTS, MAIN_INGREDIENTS } from '../lib/mealTypes'
import { MealIcon, TYPE_ICONS, iconFor, ingredientHeads } from './MealIcon'

const INGREDIENTS = [...BREAKFAST_INGREDIENTS, ...MAIN_INGREDIENTS]

describe('meal icons', () => {
  it('gives each main ingredient its own icon', () => {
    const icons = INGREDIENTS.map((i) => iconFor('Dinner', i))
    expect(new Set(icons).size).toBe(INGREDIENTS.length)
  })

  it('is a cake for every dessert', () => {
    for (const i of [...INGREDIENTS, null]) {
      expect(iconFor('Dessert', i)).toBe(TYPE_ICONS.Dessert)
    }
  })

  it('never stands in a type icon for an unknown ingredient', () => {
    expect(Object.values(TYPE_ICONS)).not.toContain(iconFor('Dinner', null))
  })

  it('takes the colour from the type and names both', () => {
    const html = renderToStaticMarkup(
      createElement(MealIcon, { meal: { title: 'Roulade', tags: ['Dinner', 'Chicken'] } }),
    )
    expect(html).toContain('mt-Dinner')
    expect(html).toContain('title="Dinner, Chicken"')
    expect(html).toContain('lucide-drumstick')
  })

  it('heads a named ingredient group with its icon, a nameless one with none', () => {
    const [fish, whole] = ingredientHeads(
      [
        { id: 'Fish', name: 'Fish', items: [] },
        { id: 'Dinner', name: '', items: [] },
      ],
      'Dinner',
    )
    expect(renderToStaticMarkup(fish!.icon)).toContain('lucide-fish')
    expect(renderToStaticMarkup(fish!.icon)).toContain('mt-Dinner')
    expect(whole!.icon).toBeUndefined()
  })
})
