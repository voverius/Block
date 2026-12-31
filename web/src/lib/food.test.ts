import { describe, expect, it } from 'vitest'
import {
  creatorOf,
  addDays,
  dayTotals,
  drink,
  findDishes,
  searchFoods,
  isNamed,
  mealList,
  nameRefusal,
  byType,
  typeShelf,
  refines,
  usualMeals,
  eatenRows,
  eatingLine,
  fits,
  ringState,
  scale,
  sportRoom,
  usuals,
  weekPoints,
  withAmount,
} from './food'
import type { FoodEntry, Recipe } from './types'

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
const none = { kcal: null, protein: null, carbs: null, fat: null, fibre: null }

const entry = (p: Partial<FoodEntry>): FoodEntry => ({
  ...stamp,
  ...none,
  id: Math.random().toString(),
  date: '2026-03-10',
  time: null,
  slot: null,
  name: 'Test meal',
  portions: 1,
  kcal: 100,
  alcohol: null,
  recipe_id: null,
  source: 'hand',
  note: null,
  ...p,
})
const recipe = (p: Partial<Recipe> = {}): Recipe => ({
  ...stamp,
  ...none,
  id: 'r1',
  title: 'Test stew',
  url: null,
  own: 1,
  slots: ['dinner'],
  phase: null,
  portions: 4,
  minutes: null,
  figures_basis: 'unknown',
  favourite: 0,
  suggestable: 1,
  addon: 0,
  tags: ['Meat'],
  imported_at: null,
  ...p,
})

describe('the day total', () => {
  const eaten = [entry({ kcal: 900, protein: 50 }), entry({ kcal: 700, protein: 30 })]

  it('sums the entries of that day, deleted ones left out', () => {
    const all = [...eaten, entry({ kcal: 5, deleted_at: 9 }), entry({ date: '2026-03-09' })]
    expect(dayTotals(all, '2026-03-10').total).toBe(1600)
  })

  it('is the yolo figure until logging goes past it, never both', () => {
    expect(dayTotals(eaten, '2026-03-10', 4000).total).toBe(4000)
    const more = [...eaten, entry({ kcal: 3000 })]
    expect(dayTotals(more, '2026-03-10', 4000).total).toBe(4600)
  })

  it('keeps the macros to what was logged', () => {
    expect(dayTotals(eaten, '2026-03-10', 4000).logged.protein).toBe(80)
  })

  it('gives the rest of a yolo day, so the rows sum to the total', () => {
    const rows = [660.4, 130, 0.4].map((kcal) => entry({ kcal }))
    const day = dayTotals(rows, '2026-03-10', 4000)
    expect([day.logged.kcal, day.rest, day.total]).toEqual([790, 3210, 4000])
    expect(dayTotals([entry({ kcal: 4100 })], '2026-03-10', 4000).rest).toBe(0)
    expect(dayTotals(rows, '2026-03-10').rest).toBe(0)
  })

  it('says which macros it does not know', () => {
    const known = { protein: 30, carbs: 40, fat: 10, fibre: 5 }
    const part = entry({ ...known, carbs: null })
    expect(dayTotals([part], '2026-03-10').unknown).toEqual({
      protein: false,
      carbs: true,
      fat: false,
      fibre: false,
    })
    expect(dayTotals([entry(known)], '2026-03-10', 4000).unknown.protein).toBe(true)
    expect(dayTotals([], '2026-03-10').unknown.protein).toBe(false)
  })
})

describe('sport room', () => {
  it('is half the workout calories, down to 10, at most 500', () => {
    expect(sportRoom(0)).toBe(0)
    expect(sportRoom(319)).toBe(150)
    expect(sportRoom(2000)).toBe(500)
  })

  it('is counted against the budget it is added to', () => {
    expect(ringState(876, 2100)).toEqual({ number: 1224, word: 'left' })
    expect(ringState(1850, 1600)).toEqual({ number: 250, word: 'over' })
  })
})

it('scales figures and leaves unknown ones unknown', () => {
  expect(scale({ ...none, kcal: 300 }, 1.5)).toEqual({ ...none, kcal: 450 })
})

it('has three drinks, each with one size a click logs', () => {
  const got = (['beer', 'wine', 'spirit'] as const).map((k) => drink(k))
  expect(got.map((d) => [d.name, d.note, d.kcal, d.alcohol, d.carbs, d.protein])).toEqual([
    ['Beer', '330 ml', 130, 13, 10, 0],
    ['Wine', '150 ml', 125, 15, 4, 0],
    ['Spirit', '50 ml', 110, 16, 0, 0],
  ])
  expect(drink('beer', 500)).toMatchObject({ note: '500 ml', kcal: 197 })
})

it('lists what was eaten, the beers of a day as one row whatever their size', () => {
  const beer = { name: 'Beer', note: '330 ml', kcal: 130 }
  const rows = eatenRows([
    entry({ id: 'a', ...beer }),
    entry({ id: 'b', name: 'Soup', kcal: 250 }),
    entry({ id: 'c', ...beer, note: '500 ml', kcal: 197 }),
  ])
  expect(rows.map((r) => [r.id, r.label, r.kcal, r.ids])).toEqual([
    ['c', 'Beer \u00d7 2', 327, ['a', 'c']],
    ['b', 'Soup', 250, ['b']],
  ])
})

describe('your usuals', () => {
  const eaten = [
    entry({ name: 'Porridge', kcal: 600, portions: 2 }),
    entry({ name: 'Porridge', kcal: 300 }),
    entry({ name: 'Soup', kcal: 250 }),
    entry({ name: 'Old', date: '2025-12-01' }),
    entry({ name: 'Beer', alcohol: 13 }),
    entry({ name: 'Just calories' }),
  ]
  const full = { kcal: 400, protein: 30, carbs: 10, fat: 5 }
  const names = (recipes: Recipe[], e = eaten) =>
    usuals(e, recipes, '2026-03-10').map((u) => u.name)

  it('are the most eaten, then favourites, then own complete dishes', () => {
    const recipes = [
      recipe({ id: 'fav', title: 'Fav', own: 0, favourite: 1, kcal: 500 }),
      recipe({ id: 'own', title: 'Own complete', ...full }),
      recipe({ id: 'bare', title: 'Own bare' }),
      recipe({ id: 'other', title: 'Found', own: 0, ...full }),
      recipe({ id: 'side', title: 'Side', addon: 1, ...full }),
    ]
    expect(names(recipes)).toEqual(['Porridge', 'Soup', 'Fav', 'Own complete'])
  })

  it('are eight at most, what was eaten last among them', () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      [1, 2].map(() => entry({ name: `Meal ${i}`, created_at: i })),
    ).flat()
    const got = names([], [...many, entry({ name: 'Newest', created_at: 99 })])
    expect(got).toHaveLength(8)
    expect(got[7]).toBe('Newest')
  })

  it('take a dish as it is now, and drop one that is gone', () => {
    const was = { kcal: 450, recipe_id: 'r1', name: 'Test stew' }
    const gone = { kcal: 100, recipe_id: 'gone', name: 'Gone' }
    const got = usuals(
      [entry(was), entry(gone)],
      [recipe({ kcal: 540 }), recipe({ id: 'gone', title: 'Gone', deleted_at: 2 })],
      '2026-03-10',
    )
    expect(got.map((u) => [u.name, u.figures.kcal, u.recipeId])).toEqual([['Test stew', 540, 'r1']])
  })
})

it('finds dishes and names logged before, own ones first', () => {
  const recipes = [
    recipe({ id: 'b', title: 'Bean stew', own: 0, kcal: 300 }),
    recipe({ id: 'm', title: 'My stew', kcal: 400 }),
    recipe({ id: 'u', title: 'Unknown stew' }),
    recipe({ id: 's', title: 'Stew sauce', addon: 1, kcal: 50 }),
  ]
  const eaten = [entry({ name: 'Stew at work', kcal: 500 })]
  const got = findDishes('stew', eaten, recipes, '2026-03-10')
  expect(got.map((u) => u.name)).toEqual(['My stew', 'Bean stew', 'Stew at work'])
  expect(findDishes(' ', eaten, recipes, '2026-03-10')).toEqual([])
})

it('refines meals by protein and keto', () => {
  const rich = recipe({ kcal: 400, protein: 40, carbs: 40 })
  const lean = recipe({ kcal: 400, protein: 10, carbs: 8 })
  expect([refines(rich, 'High protein'), refines(lean, 'High protein')]).toEqual([true, false])
  expect([refines(rich, 'Keto'), refines(lean, 'Keto')]).toEqual([false, true])
})

describe('the meal groups', () => {
  const soup = recipe({ id: 'soup', title: 'Soup', own: 0, tags: ['Soups & veg'] })
  const stew = recipe({ id: 'stew', title: 'Stew', tags: ['Meat'] })
  const odd = recipe({ id: 'odd', title: 'Aioli', tags: [] })
  const hidden = [
    recipe({ id: 'side', addon: 1 }),
    recipe({ id: 'gone', deleted_at: 1 }),
    recipe({ id: 'off', own: 0, suggestable: 0 }),
  ]
  const ate = (recipe_id: string, n: number) =>
    Array.from({ length: n }, () => entry({ recipe_id }))

  it('lists one’s own first, then the suggestable ones, and nothing else', () => {
    const meals = mealList([soup, stew, odd, ...hidden], [])
    expect(meals.map((r) => r.id)).toEqual(['odd', 'stew', 'soup'])
  })

  it('has the most eaten as usual, twelve at most and only meals still there', () => {
    const many = Array.from({ length: 13 }, (_, i) => recipe({ id: `m${i}` }))
    const entries = [...ate('gone', 9), ...ate('soup', 3), ...ate('stew', 2)]
    const meals = mealList([soup, stew, odd, ...hidden], entries)
    expect(usualMeals(meals, entries).map((r) => r.id)).toEqual(['soup', 'stew'])
    expect(
      usualMeals(
        many,
        many.flatMap((r) => ate(r.id, 1)),
      ),
    ).toHaveLength(12)
  })
})

it('gives the last seven days, empty ones as gaps', () => {
  const points = weekPoints([entry({})], [], '2026-03-10', () => 1600)
  expect(points.map((p) => p.date)).toEqual(
    [-6, -5, -4, -3, -2, -1, 0].map((n) => addDays('2026-03-10', n)),
  )
  expect(points.map((p) => p.total)).toEqual([null, null, null, null, null, null, 100])
  expect(points[0]!.target).toBe(1600)
})

describe('a new amount on an ingredient', () => {
  it('takes its weight along, also after the box was emptied', () => {
    const cup = { amount: 2, unit: 'cup', grams: 200 }
    expect(withAmount(cup, 3)).toMatchObject({ amount: 3, unit: 'cup', grams: 300 })
    expect(withAmount(cup, null)).toMatchObject({ amount: null, grams: null })
  })

  it('is grams where the recipe gave neither amount nor unit', () => {
    const bare = { amount: null, unit: null, grams: null }
    expect(withAmount(bare, 500)).toEqual({ amount: 500, unit: 'g', grams: 500 })
    expect(withAmount(bare, null)).toEqual(bare)
  })

  it('stays a count where there was an amount without a unit', () => {
    const count = { amount: 2, unit: null, grams: null }
    expect(withAmount(count, 3)).toEqual({ amount: 3, unit: null, grams: null })
  })
})

describe('ideas that fit and the fasting line', () => {
  const r = (title: string, kcal: number, protein: number, p: Partial<Recipe> = {}) =>
    ({
      id: title,
      title,
      kcal,
      protein,
      carbs: 40,
      own: 0,
      addon: 0,
      deleted_at: null,
      ...p,
    }) as Recipe

  it('offers what fits what is left, own ones first, then protein', () => {
    const all = [
      r('A', 500, 20),
      r('B', 500, 50),
      r('C', 900, 90),
      r('D', 400, 10, { own: 1 }),
      r('E', 100, 1, { addon: 1 }),
    ]
    expect(fits(all, 600, null).map((x) => x.title)).toEqual(['D', 'B', 'A'])
    expect(fits(all, 600, 10)).toEqual([])
    expect(fits(all, -50, null)).toEqual([])
  })

  it('says until when to eat or fast, also across midnight', () => {
    expect(eatingLine(13 * 60, 12 * 60, 20 * 60)).toBe('Eating until 20:00')
    expect(eatingLine(20 * 60, 12 * 60, 20 * 60)).toBe('Fasting until 12:00')
    expect(eatingLine(60, 20 * 60, 4 * 60)).toBe('Eating until 04:00')
    expect(eatingLine(5 * 60, 20 * 60, 4 * 60)).toBe('Fasting until 20:00')
  })
})

describe('estimated figures', () => {
  const guess = (p: Partial<Recipe>) => recipe({ kcal: 300, protein: 10, carbs: 30, fat: 12, ...p })

  it('does not fill the usuals with guesses, but keeps a guess that is a favourite', () => {
    const all = [
      guess({ id: 'a', title: 'Guessed', figures_basis: 'estimated' }),
      guess({ id: 'b', title: 'Sure', figures_basis: 'stated' }),
      guess({ id: 'c', title: 'Loved', figures_basis: 'estimated', favourite: 1 }),
    ]
    const shown = usuals([], all, '2026-03-10')
    expect(shown.map((u) => [u.name, u.estimated])).toEqual([
      ['Loved', true],
      ['Sure', false],
    ])
  })

  it('takes the figures of a recipe that has since become exact', () => {
    const logged = entry({ recipe_id: 'a', name: 'Toast', kcal: 300, estimated: 1 })
    const exact = guess({ id: 'a', title: 'Toast', kcal: 340, figures_basis: 'stated' })
    expect(usuals([logged], [exact], '2026-03-10')[0]).toMatchObject({
      figures: { kcal: 340 },
      estimated: false,
    })
  })
})

it('knows whether what was typed is already a name, so that Add stays offered otherwise', () => {
  const names = ['Chicken kebab wrap', 'Doner']
  expect(isNamed(names, 'kebab')).toBe(false)
  expect(isNamed(names, ' doner ')).toBe(true)
})

it('puts ingredients found by their name before those found by another word for them', () => {
  const foods = [
    { id: '1', name: 'stock cube', aliases: ['chicken stock cube'], ...stamp },
    { id: '2', name: 'chicken breast', aliases: [], ...stamp },
  ] as unknown as Parameters<typeof searchFoods>[0]
  expect(searchFoods(foods, 'chicken').map((f) => f.name)).toEqual(['chicken breast', 'stock cube'])
})

describe('a meal’s name', () => {
  it('holds four words at most; a sign alone is not a word', () => {
    expect(['Stew', 'Mac & cheese with peas', 'Skyr 0% with berries'].map(nameRefusal)).toEqual([
      null,
      null,
      null,
    ])
    expect(nameRefusal('  One two three four five ')).toBe('Four words at most')
  })

  it('counts words that a sign joins, a hyphenated one once', () => {
    for (const five of ['Eggs,ham,cheese,toast,beans', 'a;b;c;d;e', 'a/b+c&d e']) {
      expect(nameRefusal(five)).toBe('Four words at most')
    }
    expect(nameRefusal('Low-carb slow-cooked beef-and-bean stew')).toBeNull()
  })
})

describe('meals on their shelves', () => {
  const meal = (id: string, ...tags: Recipe['tags']) => recipe({ id, title: `Test ${id}`, tags })
  const many = (n: number, ...tags: Recipe['tags']) =>
    Array.from({ length: n }, (_, i) => meal(`${tags.join()}${i}`, ...tags))
  const shape = (shelf: ReturnType<typeof typeShelf>) => [
    shelf.rows,
    shelf.groups.map((g) => [g.name, g.items.length]),
  ]

  it('stand under their types, in order, with the one asked for first', () => {
    const meals = [
      meal('a', 'Dinner'),
      meal('b', 'Dessert'),
      meal('c', 'Snack'),
      meal('d', 'Lunch'),
    ]
    const names = (first?: 'Dinner') => byType(meals, (m) => m.tags[0] as never, first)
    expect(names().map((g) => g.name)).toEqual(['Lunch', 'Dinner', 'Snacks', 'Dessert'])
    expect(names('Dinner').map((g) => g.id)).toEqual(['Dinner', 'Lunch', 'Snack', 'Dessert'])
  })

  it('has no headings under twelve meals, and shows them all', () => {
    const meals = [...many(11, 'Dinner', 'Fish'), ...many(20, 'Lunch', 'Meat')]
    expect(shape(typeShelf(meals, 'Dinner'))).toEqual([Infinity, [['', 11]]])
  })

  it('has headings by main ingredient from twelve on, one row each', () => {
    const meals = [
      ...many(7, 'Dinner', 'Fish'),
      ...many(5, 'Dinner', 'Chicken'),
      meal('x', 'Dinner'),
    ]
    expect(shape(typeShelf(meals, 'Dinner'))).toEqual([
      1,
      [
        ['Chicken', 5],
        ['Fish', 7],
        ['Other', 1],
      ],
    ])
  })

  it('shows two rows of snacks and desserts, however many', () => {
    expect(shape(typeShelf(many(15, 'Dessert'), 'Dessert'))).toEqual([2, [['', 15]]])
  })
})

it('names who added a home-made meal, when that was someone else', () => {
  const names = { a: 'Alex', s: 'Sam' }
  expect(creatorOf({ own: 1, created_by: 's' }, 'a', names)).toEqual({ id: 's', name: 'Sam' })
  expect(creatorOf({ own: 1, created_by: 'a' }, 'a', names)).toBeNull()
  expect(creatorOf({ own: 0, created_by: 's' }, 'a', names)).toBeNull()
  expect(creatorOf({ own: 1, created_by: 'gone' }, 'a', names)).toBeNull()
})
