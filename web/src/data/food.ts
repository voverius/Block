/**
 * Food actions: log, change, undo, and keep dishes. Every entry carries its own figures, so later
 * changes to a dish never reach it.
 */
import { store as defaultStore, type Store } from './store'
import { undoStack } from '../lib/undo'
import { uuidv7 } from '../lib/uuid'
import {
  dayId,
  drink,
  drinkKind,
  figuresOf,
  JUST_CALORIES,
  nameRefusal,
  scale,
  YOLO_KCAL,
  type DrinkKind,
  type Usual,
} from '../lib/food'
import { getZone, zoneDayKey, zoneMinuteOfDay } from '../lib/zone'
import { person } from '../lib/person'
import type {
  Figures,
  Flag,
  Food,
  FoodDay,
  FoodEntry,
  MealSlot,
  Recipe,
  RecipeIngredient,
} from '../lib/types'

interface Undo {
  push(label: string, run: () => Promise<void>, loud?: boolean): number
}

export type NewEntry = Partial<Figures> & {
  estimated?: 0 | 1
  id?: string
  date: string
  name: string
  kcal: number
  portions?: number
  slot?: MealSlot | null
  alcohol?: number | null
  recipe_id?: string | null
  note?: string | null
}

export type IngredientInput = Pick<
  RecipeIngredient,
  'name' | 'food_id' | 'amount' | 'unit' | 'grams' | 'aisle' | 'staple' | 'optional'
> & { id?: string }

export type RecipeInput = Partial<Recipe> & { title: string }

export type EntryEdit = Partial<Figures & Pick<FoodEntry, 'name' | 'portions' | 'slot' | 'alcohol'>>

/** Where a meal is made or renamed; sync writes through the store and never comes here. */
function refuse(title: string) {
  const why = nameRefusal(title)
  if (why) throw new Error(why)
}

export function makeFood(store: Store, undo: Undo = undoStack, newId: () => string = uuidv7) {
  const { db, now } = store

  // One action at a time, so two quick taps cannot read the same day.
  let queue: Promise<unknown> = Promise.resolve()
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const out = queue.then(fn)
    queue = out.catch(() => undefined)
    return out
  }

  const stamp = () => {
    const t = now()
    return { created_at: t, updated_at: t, deleted_at: null }
  }

  /** A recipe row: what was there, what is new, and nothing known for the rest. */
  const blank = (input: RecipeInput, id: string, old?: Recipe, t = now()): Recipe => ({
    url: null,
    own: 1,
    slots: null,
    phase: null,
    portions: null,
    minutes: null,
    kcal: null,
    protein: null,
    carbs: null,
    fat: null,
    fibre: null,
    figures_basis: 'unknown',
    tags: [],
    suggestable: 1,
    imported_at: null,
    addon: 0,
    ...old,
    ...input,
    id,
    created_at: old?.created_at ?? t,
    updated_at: t,
    deleted_at: null,
    // the server has the last word on who it was
    created_by: old ? old.created_by : (person?.id ?? null),
  })

  const clockOn = (date: string) => {
    const t = now()
    if (zoneDayKey(t, getZone()) !== date) return null
    const m = zoneMinuteOfDay(t, getZone())
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  }

  async function write(input: NewEntry): Promise<string> {
    const row: FoodEntry = {
      ...stamp(),
      id: input.id ?? newId(),
      date: input.date,
      time: clockOn(input.date),
      slot: input.slot ?? null,
      name: input.name,
      portions: input.portions ?? 1,
      kcal: input.kcal,
      protein: input.protein ?? null,
      carbs: input.carbs ?? null,
      fat: input.fat ?? null,
      fibre: input.fibre ?? null,
      alcohol: input.alcohol ?? null,
      recipe_id: input.recipe_id ?? null,
      source: 'hand',
      note: input.note ?? null,
      estimated: input.estimated ?? 0,
    }
    await store.put('food_entries', [row])
    return row.id
  }

  /** A toast names the day where what it says went to another one than today. */
  const onDay = (date: string) =>
    date === zoneDayKey(now(), getZone())
      ? ''
      : ` \u00b7 ${new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        })}`

  const offerRemove = (table: 'food_entries', id: string, label: string) =>
    undo.push(label, () => serial(() => store.remove(table, id)), true)

  async function logged(input: NewEntry): Promise<string> {
    const id = await write(input)
    offerRemove('food_entries', id, `${input.name} added${onDay(input.date)}`)
    return id
  }

  const add = (input: NewEntry) => serial(() => logged(input))

  const logDrink = (kind: DrinkKind, date: string) => add({ date, ...drink(kind) })

  const logQuick = (p: {
    date: string
    kcal: number
    name: string
    protein?: number | null
    slot?: MealSlot | null
  }) =>
    add({
      date: p.date,
      kcal: p.kcal,
      protein: p.protein,
      name: p.name.trim() || JUST_CALORIES,
      slot: p.slot,
    })

  const fromFigures = (f: Figures) => ({ ...figuresOf(f), kcal: f.kcal ?? 0 })

  const logRecipe = (recipeId: string, date: string, portions = 1) =>
    serial(async () => {
      const r = await db.recipes.get(recipeId)
      // Calories nobody knows are never logged as none.
      if (!r || r.kcal === null) return null
      return logged({
        date,
        name: r.title,
        recipe_id: r.id,
        portions,
        ...fromFigures(scale(r, portions)),
        estimated: r.figures_basis === 'estimated' ? 1 : 0,
      })
    })

  const logUsual = (u: Usual, date: string) =>
    u.recipeId
      ? logRecipe(u.recipeId, date)
      : add({
          date,
          name: u.name,
          alcohol: u.alcohol,
          ...fromFigures(u.figures),
          estimated: u.estimated ? 1 : 0,
        })

  /** A new size of a logged drink: worked out from the drink itself, for each of its portions. */
  const setDrinkSize = (id: string, ml: number) =>
    serial(async () => {
      const e = await db.food_entries.get(id)
      const kind = e && drinkKind(e)
      if (!kind || !(ml > 0)) return
      const one = drink(kind, ml)
      await store.update('food_entries', id, {
        ...scale(one, e.portions),
        kcal: one.kcal * e.portions,
        alcohol: one.alcohol * e.portions,
        note: one.note,
        estimated: 0,
      })
    })

  /**
   * A dish added by its name: kept, so next time it is one tap. A dish of that name is used as it
   * is, and only gets the figures it lacked.
   */
  const addDish = (name: string, kcal: number, protein: number | null, date: string) =>
    serial(async () => {
      const title = name.trim()
      const known = (await db.recipes.toArray()).find(
        (r) =>
          r.deleted_at === null &&
          !r.addon &&
          r.own &&
          r.title.toLowerCase() === title.toLowerCase(),
      )
      const recipe =
        known ?? blank({ title, portions: 1, kcal, protein, figures_basis: 'stated' }, newId())
      if (!known) {
        refuse(title)
        await store.put('recipes', [recipe])
      }
      if (known && known.kcal === null) {
        const figures = { kcal, protein, figures_basis: 'stated' } as const
        await store.update('recipes', known.id, figures)
      }
      // One deleted here, or there from someone else, is wanted again.
      if (known && (await db.recipe_marks.get(known.id))?.hidden) await hide(known.id, 0)
      // The rest is only known where what was typed is what the dish says.
      const rest = known?.kcal === kcal ? known : null
      const id = await write({
        date,
        name: recipe.title,
        recipe_id: recipe.id,
        kcal,
        protein: protein ?? rest?.protein,
        carbs: rest?.carbs,
        fat: rest?.fat,
        fibre: rest?.fibre,
      })
      undo.push(
        `${recipe.title} added${onDay(date)}`,
        () =>
          serial(async () => {
            await store.remove('food_entries', id)
            if (!known) await store.remove('recipes', recipe.id)
          }),
        true,
      )
      return id
    })

  /** Yolo is all a day row holds; its targets come from the plan. */
  async function writeYolo(date: string, kcal: number | null) {
    const old = await db.food_days.get(dayId(date))
    const none = { kcal: null, protein: null, carbs: null, fat: null, fibre: null }
    const row: FoodDay =
      old && old.deleted_at === null
        ? old
        : { ...stamp(), id: dayId(date), date, ...none, yolo_kcal: null }
    await store.put('food_days', [{ ...row, yolo_kcal: kcal, updated_at: now() }])
    return row.yolo_kcal
  }

  const logYolo = (date: string, kcal = YOLO_KCAL) =>
    serial(async () => {
      const before = await writeYolo(date, kcal)
      undo.push(
        `Yolo day added${onDay(date)}`,
        () => serial(async () => void (await writeYolo(date, before))),
        true,
      )
    })

  /** Changes a yolo day's figure, or takes it off with Undo. */
  const setYolo = (date: string, kcal: number | null) =>
    serial(async () => {
      const before = await writeYolo(date, kcal)
      if (kcal !== null) return
      undo.push(
        `Yolo day removed${onDay(date)}`,
        () => serial(async () => void (await writeYolo(date, before))),
        true,
      )
    })

  const editEntry = (id: string, patch: EntryEdit) =>
    serial(async () => {
      const e = await db.food_entries.get(id)
      if (!e) return
      const portions = patch.portions ?? e.portions
      const by = portions !== e.portions && e.portions > 0 ? portions / e.portions : null
      const scaled =
        by === null ? {} : { ...scale(e, by), alcohol: e.alcohol === null ? null : e.alcohol * by }
      // A typed number is the owner's own.
      const typed = patch.kcal === undefined ? {} : { estimated: 0 as const }
      const next = { ...scaled, ...patch, ...typed }
      await store.update('food_entries', id, next as Partial<FoodEntry>)
    })

  const deleteEntry = (id: string) =>
    serial(async () => {
      const e = await db.food_entries.get(id)
      if (!e) return
      await store.remove('food_entries', id)
      undo.push(
        `${e.name} deleted`,
        () =>
          serial(async () => void (await store.update('food_entries', id, { deleted_at: null }))),
        true,
      )
    })

  /**
   * Saves a recipe with its ingredients, in order. Every save moves its `updated_at`, which
   * tells the import the owner changed it.
   */
  const saveRecipe = (input: RecipeInput, ingredients: IngredientInput[] | null) =>
    serial(async () => {
      const old = input.id ? await db.recipes.get(input.id) : undefined
      // Only a new name is held to the limit: a long one already held can still be saved.
      if (input.title.trim() !== old?.title.trim()) refuse(input.title)
      const id = input.id ?? newId()
      const t = now()
      const recipe = blank(input, id, old, t)
      let rows: RecipeIngredient[] = []
      if (ingredients) {
        const before = await db.recipe_ingredients.where('recipe_id').equals(id).toArray()
        const byId = new Map(before.map((r) => [r.id, r]))
        rows = ingredients.map((i, at) => ({
          ...i,
          id: i.id ?? newId(),
          recipe_id: id,
          position: at + 1,
          created_at: byId.get(i.id ?? '')?.created_at ?? t,
          updated_at: t,
          deleted_at: null,
        }))
        const kept = new Set(rows.map((r) => r.id))
        for (const r of before) {
          if (!kept.has(r.id) && r.deleted_at === null) {
            rows.push({ ...r, deleted_at: t, updated_at: t })
          }
        }
      }
      await store.putAll({ recipes: [recipe], recipe_ingredients: rows })
      return id
    })

  async function hide(id: string, hidden: Flag) {
    const t = now()
    const old = await db.recipe_marks.get(id)
    await store.put('recipe_marks', [
      {
        recipe_id: id,
        favourite: old?.favourite ?? 0,
        hidden,
        created_at: old?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      },
    ])
  }

  /** Takes a meal out of this person's list; what was eaten of it stays, and others keep it. */
  const deleteRecipe = (id: string) =>
    serial(async () => {
      const r = await db.recipes.get(id)
      if (!r) return
      await hide(id, 1)
      undo.push(`${r.title} deleted`, () => serial(() => hide(id, 0)), true)
    })

  /** A food typed in by hand, figures per 100 g, kept for next time. */
  const addFood = (name: string, per100: Figures) =>
    serial(async () => {
      const row: Food = {
        ...stamp(),
        id: newId(),
        name: name.trim(),
        aliases: null,
        aisle: null,
        staple: 0,
        ...figuresOf(per100),
        g_per_piece: null,
        g_per_ml: null,
        imported_at: null,
      }
      await store.put('foods', [row])
      return row
    })

  return {
    logDrink,
    setDrinkSize,
    logQuick,
    logRecipe,
    logUsual,
    addDish,
    logYolo,
    setYolo,
    editEntry,
    deleteEntry,
    saveRecipe,
    deleteRecipe,
    addFood,
  }
}

export const food = makeFood(defaultStore)
