import { describe, expect, it } from 'vitest'
import file from '../../../tests/fixtures/meal_types.json?raw'
import { ingredientOf, mealTypeOf, typeForHour } from './mealTypes'

interface Case {
  title: string
  kcal: number | null
  meal: string | null
  tags: string[]
}

const cases = JSON.parse(file) as Case[]

describe('what a meal is', () => {
  // tests/food.rs holds the server and migration 0039 to the same cases
  it('is worked out from the name, the meal and the calories', () => {
    for (const c of cases) {
      const meal = { title: c.title, kcal: c.kcal, slots: c.meal ? [c.meal] : [] }
      const ingredient = ingredientOf(meal)
      expect([mealTypeOf(meal), ...(ingredient ? [ingredient] : [])], c.title).toEqual(c.tags)
    }
  })

  it('is what its tags hold, before anything the name says', () => {
    const meal = { title: 'Invented cheesecake', tags: ['Snack', 'Fish'] }
    expect([mealTypeOf(meal), ingredientOf(meal)]).toEqual(['Snack', 'Fish'])
  })

  it('reads the dessert kind of before', () => {
    expect(mealTypeOf({ title: 'Invented thing', tags: ['Sweet'] })).toBe('Dessert')
  })

  it('takes a held ingredient into account', () => {
    expect(mealTypeOf({ title: 'Invented pot', tags: ['Soups & veg'], kcal: 450 })).toBe('Lunch')
  })

  it('fits the hour', () => {
    expect([7, 10, 11, 15, 16, 23].map(typeForHour)).toEqual([
      'Breakfast',
      'Breakfast',
      'Lunch',
      'Lunch',
      'Dinner',
      'Dinner',
    ])
  })
})
