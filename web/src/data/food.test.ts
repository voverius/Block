import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeFood } from './food'
import { createUndo } from '../lib/undo'
import { dayTotals, withRecipeMarks } from '../lib/food'
import type { Food } from '../lib/types'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

const TODAY = '2026-03-10'
let clock = 0
let store: Store
let undo: ReturnType<typeof createUndo>
let food: ReturnType<typeof makeFood>

beforeEach(() => {
  clock = new Date(2026, 2, 10, 19, 5).getTime()
  let n = 0
  store = makeStore(
    new BlockDB(`food${Math.random()}`),
    () => clock++,
    () => `id${++n}`,
  )
  undo = createUndo()
  let m = 0
  food = makeFood(store, undo, () => `f${++m}`)
})

const entries = async () =>
  (await store.db.food_entries.toArray()).filter((e) => e.deleted_at === null)
const total = async (date = TODAY) => {
  const day = await store.db.food_days.where('date').equals(date).first()
  return dayTotals(await entries(), date, day?.yolo_kcal ?? null).total
}

describe('logging', () => {
  it('logs two drinks as two entries and Undo takes the last one only', async () => {
    await food.logDrink('beer', TODAY)
    await food.logDrink('beer', TODAY)
    expect(await total()).toBe(260)
    await undo.undo()
    expect(await total()).toBe(130)
    expect((await entries())[0]).toMatchObject({
      time: '19:05',
      alcohol: 13,
      source: 'hand',
      note: '330 ml',
    })
  })

  it('leaves the day row to Yolo, so a blank one can never replace it', async () => {
    await food.logDrink('beer', TODAY)
    expect(await store.db.food_days.toArray()).toEqual([])
    await food.logYolo(TODAY)
    expect(await store.db.food_days.toArray()).toMatchObject([{ kcal: null, yolo_kcal: 4000 }])
  })

  it('scales the alcohol with the portions', async () => {
    const id = await food.logDrink('beer', TODAY)
    await food.editEntry(id, { portions: 3 })
    expect((await entries())[0]).toMatchObject({ kcal: 390, alcohol: 39, portions: 3 })
  })

  it('sets a yolo day to 4,000 without adding on top, and undoes it', async () => {
    await food.logQuick({ date: TODAY, kcal: 900, name: '' })
    await food.logYolo(TODAY)
    expect(await total()).toBe(4000)
    await food.logDrink('beer', TODAY)
    expect(await total()).toBe(4000)
    await food.logQuick({ date: TODAY, kcal: 3200, name: 'Feast' })
    expect(await total()).toBe(4230)
    await undo.undo()
    await undo.undo()
    await undo.undo()
    expect(await total()).toBe(900)
  })

  it('edits portions with the figures, and deletes with Undo', async () => {
    const id = await food.logQuick({ date: TODAY, kcal: 400, name: 'Wrap' })
    await food.editEntry(id, { portions: 1.5, slot: 'lunch' })
    expect((await entries())[0]).toMatchObject({ kcal: 600, portions: 1.5, slot: 'lunch' })
    await food.deleteEntry(id)
    expect(await entries()).toEqual([])
    await undo.undo()
    expect(await entries()).toHaveLength(1)
  })
})

const stew = (portions = 6) =>
  food.saveRecipe({ title: 'Test stew', own: 1, portions, kcal: 450, protein: 40 }, [])

describe('drinks', () => {
  it('logs the same size at every click, a spirit without carbs', async () => {
    await food.logDrink('beer', TODAY)
    await food.logDrink('wine', TODAY)
    await food.logDrink('spirit', TODAY)
    expect(await entries()).toMatchObject([
      { name: 'Beer', note: '330 ml', kcal: 130 },
      { name: 'Wine', note: '150 ml', kcal: 125 },
      { name: 'Spirit', note: '50 ml', kcal: 110, carbs: 0 },
    ])
  })

  it('works a new size out from the drink, not from the row it had', async () => {
    const id = await food.logDrink('beer', TODAY)
    await food.setDrinkSize(id, 200)
    expect((await entries())[0]).toMatchObject({ note: '200 ml', kcal: 79 })
    await food.setDrinkSize(id, 500)
    expect((await entries())[0]).toMatchObject({ note: '500 ml', kcal: 197 })
    await food.setDrinkSize(id, 330)
    expect((await entries())[0]).toMatchObject({ note: '330 ml', kcal: 130, alcohol: 13 })
  })

  it('keeps the count of a row the agent logged twice over, or without a size', async () => {
    const id = await food.logQuick({ date: TODAY, kcal: 260, name: 'Beer' })
    await food.editEntry(id, { portions: 2 })
    await food.setDrinkSize(id, 500)
    expect((await entries())[0]).toMatchObject({ note: '500 ml', portions: 2, kcal: 394 })
  })
})

describe('what a toast says', () => {
  it('names the day where it is not today', async () => {
    const said: string[] = []
    undo.subscribe((e) => void (e && said.push(e.label)))
    await food.logDrink('beer', TODAY)
    await food.logDrink('beer', '2026-03-09')
    expect(said[0]).toBe('Beer added')
    expect(said[1]).toMatch(/^Beer added \u00b7 Mon,? 9 Mar$/)
  })
})

describe('dishes', () => {
  it('logs half a portion, and a changed dish never changes what was eaten', async () => {
    const id = await stew()
    await food.logRecipe(id, TODAY)
    await food.logRecipe(id, TODAY, 0.5)
    await food.saveRecipe({ id, title: 'Test stew', portions: 5, kcal: 540 }, null)
    await food.logRecipe(id, TODAY)
    expect((await entries()).map((e) => e.kcal)).toEqual([450, 225, 540])
  })

  it('deletes a dish with Undo and leaves what was eaten', async () => {
    const id = await stew()
    await food.logRecipe(id, TODAY)
    await food.deleteRecipe(id)
    const shown = async () =>
      withRecipeMarks(
        await store.db.recipes.toArray(),
        await store.db.recipe_marks.toArray(),
      ).filter((r) => r.deleted_at === null).length
    expect(await shown()).toBe(0)
    // The recipe itself stays, for whoever else has it.
    expect((await store.db.recipes.get(id))!.deleted_at).toBeNull()
    expect(await total()).toBe(450)
    await undo.undo()
    expect(await shown()).toBe(1)
    await food.deleteRecipe(id)
    await food.addDish('test stew', 450, 40, TODAY)
    expect(await shown()).toBe(1)
    expect(await store.db.recipes.count()).toBe(1)
  })

  it('takes a yolo day off with Undo', async () => {
    await food.logYolo(TODAY)
    await food.setYolo(TODAY, null)
    expect(await total()).toBe(0)
    await undo.undo()
    expect(await total()).toBe(4000)
  })
})

describe('a dish added by name', () => {
  const dishes = async () => (await store.db.recipes.toArray()).filter((r) => r.deleted_at === null)

  it('is kept, so next time is one tap, and goes again with Undo', async () => {
    await food.addDish('Kebab', 700, null, TODAY)
    expect(await dishes()).toMatchObject([{ title: 'Kebab', kcal: 700, own: 1 }])
    await undo.undo()
    expect(await dishes()).toEqual([])
    expect(await entries()).toEqual([])
  })

  it('reuses a dish of that name without doubling it or changing its figures', async () => {
    const id = await stew()
    await food.addDish(' test STEW', 600, null, TODAY)
    expect(await dishes()).toMatchObject([{ id, kcal: 450, protein: 40, portions: 6 }])
    expect(await entries()).toMatchObject([{ recipe_id: id, kcal: 600, name: 'Test stew' }])
  })

  it('gives a dish the figures it lacked', async () => {
    const id = await food.saveRecipe({ title: 'Soup', own: 1 }, [])
    expect(await food.logRecipe(id, TODAY)).toBeNull()
    await food.addDish('Soup', 300, 20, TODAY)
    expect(await dishes()).toMatchObject([{ id, kcal: 300, protein: 20 }])
  })
})

describe('a guess', () => {
  it('is marked on the entry and cleared when the calories are typed', async () => {
    const id = await food.saveRecipe(
      { title: 'Guessed', own: 1, kcal: 500, figures_basis: 'estimated' },
      [],
    )
    const entry = (await food.logRecipe(id, TODAY))!
    expect((await entries())[0]!.estimated).toBe(1)
    await food.editEntry(entry, { kcal: 520 })
    expect((await entries())[0]).toMatchObject({ kcal: 520, estimated: 0 })
  })
})

it('keeps a typed-in food for next time', async () => {
  const made = await food.addFood('Tofu', {
    kcal: 120,
    protein: 13,
    carbs: 2,
    fat: 7,
    fibre: 1,
  })
  expect(((await store.db.foods.get(made.id)) as Food).name).toBe('Tofu')
})

it('keeps a recipe’s ingredients and drops removed ones', async () => {
  const row = {
    food_id: null,
    amount: 1,
    unit: 'piece',
    grams: null,
    staple: 0,
    optional: 0,
  } as const
  const id = await food.saveRecipe({ title: 'Toast' }, [
    { ...row, name: 'Bread', aisle: null },
    { ...row, name: 'Jam', aisle: null },
  ])
  const before = (await store.db.recipe_ingredients.where('recipe_id').equals(id).toArray()).sort(
    (a, b) => a.position - b.position,
  )
  await food.saveRecipe({ id, title: 'Toast' }, [before[0]!])
  const left = (await store.db.recipe_ingredients.toArray()).filter((i) => !i.deleted_at)
  expect(left.map((i) => i.name)).toEqual(['Bread'])
})

describe('a meal’s name is four words at most', () => {
  const long = 'Invented stew with far too much'
  const titles = async () => (await store.db.recipes.toArray()).map((r) => r.title)

  it('is refused for a new meal, made or added by name', async () => {
    await expect(food.saveRecipe({ title: long, own: 1 }, [])).rejects.toThrow('Four words at most')
    await expect(food.addDish(long, 500, null, TODAY)).rejects.toThrow('Four words at most')
    expect(await titles()).toEqual([])
  })

  it('is refused on renaming, while a long name already held can still be saved', async () => {
    const id = await stew()
    await expect(food.saveRecipe({ id, title: long }, null)).rejects.toThrow('Four words at most')
    await store.update('recipes', id, { title: long })
    await food.saveRecipe({ id, title: long, kcal: 500 }, null)
    await food.addDish(long, 500, null, TODAY)
    expect(await titles()).toEqual([long])
  })
})
