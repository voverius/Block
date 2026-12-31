/**
 * Food rules: day totals, targets, drinks and usual dishes. Everything is derived from the logged
 * entries; nothing keeps a counter of its own.
 */
import { dayBudget } from './dayBudget'
import { MEAL_TYPES, ingredientOf, ingredientsFor, mealTypeOf, type MealType } from './mealTypes'
import { finds } from './search'
import { uuidv5 } from './uuid5'
import type {
  Figures,
  Food,
  FoodDay,
  FoodEntry,
  MealSlot,
  Recipe,
  RecipeIngredient,
  RecipeMark,
} from './types'

// The server derives the same ids (src/food.rs).
const NAMESPACE = 'b10c4e00-5b0e-5000-8000-0000000000f0'

export const dayId = (date: string) => uuidv5(`day|${date}`, NAMESPACE)

export interface Targets {
  /** Null while nothing says what the day should hold. */
  kcal: number | null
  protein: number | null
  /** Null where the day leaves it open (Free days). */
  carbs: number | null
  fat: number | null
  fibre: number | null
}

export const YOLO_KCAL = 4000
export const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner']
export const SLOT_NAMES = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' }

const KEYS = ['kcal', 'protein', 'carbs', 'fat', 'fibre'] as const

const live = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

/** Day arithmetic on YYYY-MM-DD, free of any time zone. */
export const addDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export const figuresOf = (f: Figures): Figures => ({
  kcal: f.kcal,
  protein: f.protein,
  carbs: f.carbs,
  fat: f.fat,
  fibre: f.fibre,
})

export function scale(f: Figures, by: number): Figures {
  const out = figuresOf(f)
  for (const k of KEYS) out[k] = f[k] === null ? null : f[k] * by
  return out
}

export const entriesOn = (entries: FoodEntry[], date: string) =>
  live(entries)
    .filter((e) => e.date === date)
    .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || a.created_at - b.created_at)

const MACROS = ['protein', 'carbs', 'fat', 'fibre'] as const

/** A figure as shown; a guess is marked. */
export const approx = (value: number, estimated?: unknown) => `${estimated ? '~' : ''}${fmt(value)}`

/**
 * The day's total (a yolo figure is a floor, never added on top) and what was logged. Calories
 * are summed as each row shows them, so the rows and the rest of a yolo day add up to the total.
 * `unknown` names the macros that some calories came without.
 */
export function dayTotals(entries: FoodEntry[], date: string, yolo: number | null = null) {
  const logged = { kcal: 0, protein: 0, carbs: 0, fat: 0, fibre: 0, alcohol: 0 }
  const unknown = { protein: false, carbs: false, fat: false, fibre: false }
  for (const e of entriesOn(entries, date)) {
    logged.kcal += Math.round(e.kcal)
    logged.alcohol += e.alcohol ?? 0
    for (const k of MACROS) {
      const v = e[k]
      if (v !== null) logged[k] += v
      else if (e.kcal > 0) unknown[k] = true
    }
  }
  const rest = yolo === null ? 0 : Math.max(0, Math.round(yolo) - logged.kcal)
  if (rest > 0) for (const k of MACROS) unknown[k] = true
  return { logged, total: logged.kcal + rest, rest, unknown }
}

/** What was eaten, newest first; the drinks of one kind are one row. */
export function eatenRows(entries: FoodEntry[]) {
  const rows = new Map<string, { entry: FoodEntry; ids: string[]; count: number; kcal: number }>()
  for (const e of entries) {
    const key = drinkKind(e) ?? e.id
    const old = rows.get(key)
    // The row moves to where its newest entry is.
    rows.delete(key)
    rows.set(key, {
      entry: e,
      ids: [...(old?.ids ?? []), e.id],
      count: (old?.count ?? 0) + e.portions,
      kcal: (old?.kcal ?? 0) + Math.round(e.kcal),
    })
  }
  return [...rows.values()].reverse().map(({ entry, ids, count, kcal }) => ({
    id: entry.id,
    ids,
    entry,
    label:
      drinkKind(entry) && count !== 1 ? `${entry.name} \u00d7 ${fmtPortions(count)}` : entry.name,
    kcal,
  }))
}

/** The yolo figure of a day, when it has one. */
export const yoloOn = (days: FoodDay[], date: string) =>
  live(days).find((d) => d.date === date)?.yolo_kcal ?? null

/** Room a workout makes: half its calories, down to 10, at most 500. */
export const sportRoom = (workoutKcal: number) =>
  Math.max(0, Math.min(500, Math.floor(workoutKcal / 20) * 10))

/** The big ring: what is left of the day's budget, or how far past it. */
export function ringState(total: number, target: number) {
  const over = Math.round(total) > Math.round(target)
  return {
    number: Math.abs(Math.round(target) - Math.round(total)),
    word: over ? ('over' as const) : ('left' as const),
  }
}

type Ingredient = Pick<RecipeIngredient, 'food_id' | 'amount' | 'unit' | 'grams' | 'staple'> &
  Partial<Pick<RecipeIngredient, 'optional'>>

/** The weight of an ingredient's amount; null when it cannot be told. */
type Weighed = { amount: number | null; unit: string | null; grams: number | null }

/**
 * An ingredient as it opened, with a new amount and the weight that goes with it. Where the recipe
 * gave neither amount nor unit, the number typed is grams.
 */
export function withAmount<T extends Weighed>(opened: T, amount: number | null): T {
  if (opened.amount === null && opened.unit === null && amount !== null) {
    return { ...opened, amount, unit: 'g', grams: amount }
  }
  if (opened.amount === null && opened.unit === null) return opened
  const { grams } = opened
  const known = grams !== null && opened.amount && amount !== null
  return { ...opened, amount, grams: known ? (grams * amount) / opened.amount! : null }
}

export function gramsOf(i: Ingredient, food: Food | undefined): number | null {
  if (i.grams !== null) return i.grams
  if (i.amount === 0) return 0
  if (i.amount === null) return null
  if (i.unit === 'g') return i.amount
  const per = i.unit === 'ml' ? food?.g_per_ml : i.unit === 'piece' ? food?.g_per_piece : undefined
  return per ? i.amount * per : null
}

/** One click of each drink, with the sizes it can be changed to; src/food.rs has the same. */
export const DRINKS = {
  beer: { name: 'Beer', ml: 330, sizes: [200, 330, 500], kcal: 130, alcohol: 13, carbs: 10 },
  wine: { name: 'Wine', ml: 150, sizes: [100, 150, 200], kcal: 125, alcohol: 15, carbs: 4 },
  spirit: { name: 'Spirit', ml: 50, sizes: [25, 50, 75], kcal: 110, alcohol: 16, carbs: 0 },
}
export type DrinkKind = keyof typeof DRINKS

/** A drink of a size; its figures go by the millilitres. */
export function drink(kind: DrinkKind, ml = DRINKS[kind].ml) {
  const d = DRINKS[kind]
  const by = ml / d.ml
  return {
    name: d.name,
    note: `${ml} ml`,
    kcal: Math.round(d.kcal * by),
    protein: 0,
    carbs: d.carbs * by,
    fat: 0,
    fibre: 0,
    alcohol: d.alcohol * by,
  }
}

/** Which drink an entry is; null for food. */
export const drinkKind = (e: Pick<FoodEntry, 'name' | 'recipe_id'>): DrinkKind | null =>
  (e.recipe_id
    ? undefined
    : (Object.keys(DRINKS) as DrinkKind[]).find((k) => DRINKS[k].name === e.name)) ?? null

/** The size of a logged drink; the usual one where none was noted. */
export const drinkMl = (e: Pick<FoodEntry, 'note'>, kind: DrinkKind) =>
  Number(/^(\d+) ?ml$/.exec(e.note ?? '')?.[1] ?? DRINKS[kind].ml)

export const JUST_CALORIES = 'Just calories'

export interface Usual {
  key: string
  name: string
  recipeId: string | null
  /** Per portion. */
  figures: Figures
  alcohol: number | null
  estimated?: boolean
}

/** What was logged in the last 60 days, per portion, the most frequent first. */
function loggedFoods(entries: FoodEntry[], today: string): (Usual & { at: number })[] {
  const since = addDays(today, -59)
  const logged = new Map<string, { count: number; last: FoodEntry }>()
  const recent = live(entries)
    .filter((e) => e.date >= since && e.date <= today && e.portions > 0)
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at - b.created_at)
  for (const e of recent) {
    if (e.name === JUST_CALORIES || drinkKind(e)) continue
    const key = e.recipe_id ?? e.name.trim().toLowerCase()
    logged.set(key, { count: (logged.get(key)?.count ?? 0) + 1, last: e })
  }
  return [...logged.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].last.date.localeCompare(a[1].last.date))
    .map(([key, { last }]) => ({
      at: last.created_at,
      key,
      name: last.name,
      recipeId: last.recipe_id,
      figures: scale(last, 1 / last.portions),
      alcohol: last.alcohol === null ? null : last.alcohol / last.portions,
      estimated: !!last.estimated,
    }))
}

/** The dishes that can be logged: known calories, not an add-on. */
const loggable = (recipes: Recipe[]) => live(recipes).filter((r) => !r.addon && r.kcal !== null)

const asUsual = (r: Recipe): Usual => ({
  key: r.id,
  name: r.title,
  recipeId: r.id,
  figures: figuresOf(r),
  alcohol: null,
  estimated: r.figures_basis === 'estimated',
})

/**
 * What was eaten, as it would be logged now: a dish with the figures it has today, a bare name
 * with those of the last time. A dish since deleted is gone.
 */
function eatenBefore(entries: FoodEntry[], recipes: Recipe[], today: string) {
  const dishes = new Map(loggable(recipes).map((r) => [r.id, r]))
  return loggedFoods(entries, today).flatMap((u) => {
    if (!u.recipeId) return [u]
    const r = dishes.get(u.recipeId)
    return r ? [{ ...asUsual(r), at: u.at }] : []
  })
}

const oneEach = (list: Usual[]) =>
  list.filter((u, i) => {
    const name = u.name.toLowerCase()
    return list.findIndex((o) => o.key === u.key || o.name.toLowerCase() === name) === i
  })

/**
 * Up to `n` to log with one tap: the most eaten in the last 60 days, then favourites, then own
 * complete ones. What was logged last always has a place.
 */
export function usuals(entries: FoodEntry[], recipes: Recipe[], today: string, n = 8): Usual[] {
  const logged = eatenBefore(entries, recipes, today)
  const all = loggable(recipes).sort((a, b) => a.title.localeCompare(b.title))
  const complete = (r: Recipe) => [r.protein, r.carbs, r.fat].every((v) => v !== null)
  const sure = (r: Recipe) => r.own && complete(r) && r.figures_basis !== 'estimated'
  const rest = [...all.filter((r) => r.favourite), ...all.filter(sure)].map(asUsual)
  const out = oneEach([...logged, ...rest])
  const shown = out.slice(0, n)
  const newest = logged.reduce<(typeof logged)[number] | null>(
    (a, b) => (a && a.at >= b.at ? a : b),
    null,
  )
  if (newest && !shown.some((u) => u.key === newest.key)) {
    const kept = out.find((u) => u.key === newest.key)
    if (kept) shown.splice(n - 1, 1, kept)
  }
  return shown
}

/** Every dish and bare name the words are in: own dishes first. */
export function findDishes(
  query: string,
  entries: FoodEntry[],
  recipes: Recipe[],
  today: string,
): Usual[] {
  if (!query.trim()) return []
  const has = finds(query.trim())
  const dishes = searchRecipes(loggable(recipes), query.trim()).map(asUsual)
  const loose = loggedFoods(entries, today).filter((u) => !u.recipeId && has(u.name))
  return oneEach([...dishes, ...loose]).slice(0, 20)
}

/** The seven days ending today; a day with nothing logged has no total. */
export function weekPoints(
  entries: FoodEntry[],
  days: FoodDay[],
  today: string,
  targetOn: (date: string) => number | null,
  workoutOn: (date: string) => number = () => 0,
) {
  return Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6)
    const yolo = yoloOn(days, date)
    const any = yolo !== null || entriesOn(entries, date).length > 0
    return {
      date,
      total: any ? dayTotals(entries, date, yolo).total : null,
      target: dayBudget(targetOn(date), workoutOn(date)).total,
    }
  })
}

/** Own recipes first, then by title; `query` matches the title. */
export function searchRecipes(recipes: Recipe[], query: string): Recipe[] {
  const has = finds(query)
  return live(recipes)
    .filter((r) => has(r.title))
    .sort((a, b) => b.own - a.own || a.title.localeCompare(b.title))
}

export function searchFoods(foods: Food[], query: string): Food[] {
  if (!query.trim()) return []
  const has = finds(query)
  const byAlias = (f: Food) => Number(!has(f.name))
  return live(foods)
    .filter((f) => [f.name, ...(f.aliases ?? [])].some(has))
    .sort((a, b) => byAlias(a) - byAlias(b) || a.name.length - b.name.length)
    .slice(0, 8)
}

/** Whether what was typed is one of the names as it stands, so there is nothing to add. */
export function isNamed(names: string[], typed: string): boolean {
  const want = typed.trim().toLowerCase()
  return names.some((n) => n.toLowerCase() === want)
}

export const TOO_LONG = 'Four words at most'

/** Why a meal cannot be called this, else null. A sign alone, as in "Mac & cheese", is no word. */
export const nameRefusal = (title: string): string | null =>
  title.split(/[\s,;/+&]+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length > 4 ? TOO_LONG : null

export type MealPick = 'Usual' | MealType

export interface Shelf<T> {
  id: string
  name: string
  items: T[]
}

/** Under their types, in the order of the day; `first` leads where one is asked for. */
export function byType<T>(
  items: T[],
  typeOf: (item: T) => MealType,
  first?: MealType,
): (Shelf<T> & { id: MealType })[] {
  return [...MEAL_TYPES]
    .sort((a, b) => Number(b === first) - Number(a === first))
    .map((type) => ({
      id: type,
      name: type === 'Snack' ? 'Snacks' : type,
      items: items.filter((item) => typeOf(item) === type),
    }))
    .filter((g) => g.items.length > 0)
}

/** Fewer meals than this in a type need no headings. */
const HEADINGS_FROM = 12

/**
 * The meals of one type and how many rows of each group show: by main ingredient, one row each;
 * snacks and desserts two rows without headings; a short list whole.
 */
export function typeShelf(
  meals: Recipe[],
  type: MealType,
): { groups: Shelf<Recipe>[]; rows: number } {
  const items = meals.filter((r) => mealTypeOf(r) === type)
  const whole = [{ id: type, name: '', items }]
  if (type === 'Snack' || type === 'Dessert') return { groups: whole, rows: 2 }
  if (items.length < HEADINGS_FROM) return { groups: whole, rows: Infinity }
  const known = ingredientsFor(type)
  const groups = [...known, null].map((ingredient) => ({
    id: ingredient ?? 'Other',
    name: ingredient ?? 'Other',
    items: items.filter((r) => {
      const held = ingredientOf(r)
      return ingredient === (held && known.includes(held) ? held : null)
    }),
  }))
  return { groups: groups.filter((g) => g.items.length > 0), rows: 1 }
}

const eatenTimes = (entries: FoodEntry[]) => {
  const times = new Map<string, number>()
  for (const e of entries) {
    if (e.deleted_at !== null || !e.recipe_id) continue
    times.set(e.recipe_id, (times.get(e.recipe_id) ?? 0) + 1)
  }
  return times
}

/**
 * The recipes as one person has them. They are everyone's, so deleting one only marks it hidden
 * for whoever did, and it then reads as deleted.
 */
export function withRecipeMarks(recipes: Recipe[], marks: RecipeMark[]): Recipe[] {
  const mine = new Map(live(marks).map((m) => [m.recipe_id, m]))
  if (!mine.size || !recipes.length) return recipes
  return recipes.map((r) => {
    const mark = mine.get(r.id)
    if (!mark) return r
    const deleted_at = r.deleted_at ?? (mark.hidden ? mark.updated_at : null)
    return { ...r, favourite: mark.favourite, deleted_at }
  })
}

/** Who added a home-made meal; null for one of this person's own or a found one. */
export function creatorOf(
  r: Pick<Recipe, 'own' | 'created_by'>,
  me: string | undefined,
  names: Record<string, string>,
): { id: string; name: string } | null {
  const name = r.own && r.created_by && r.created_by !== me ? names[r.created_by] : undefined
  return name === undefined ? null : { id: r.created_by!, name }
}

/** Every meal there is to pick: one's own (made, marked or eaten) first, then the suggestable. */
export function mealList(recipes: Recipe[], entries: FoodEntry[]): Recipe[] {
  const eaten = eatenTimes(entries)
  const mine = (r: Recipe) => Number(!!r.own || !!r.favourite || eaten.has(r.id))
  return live(recipes)
    .filter((r) => !r.addon && (mine(r) || r.suggestable))
    .sort((a, b) => mine(b) - mine(a) || a.title.localeCompare(b.title))
}

/** The meals eaten most often. */
export function usualMeals(meals: Recipe[], entries: FoodEntry[], n = 12): Recipe[] {
  const times = eatenTimes(entries)
  return meals
    .filter((r) => times.has(r.id))
    .sort((a, b) => times.get(b.id)! - times.get(a.id)! || a.title.localeCompare(b.title))
    .slice(0, n)
}

export function refines(r: Recipe, by: 'High protein' | 'Keto'): boolean {
  if (by === 'High protein') {
    // At least 20 g, and 30% of the calories.
    const rich = r.protein !== null && r.kcal !== null && r.protein >= 20
    return r.phase === 'high_protein' || (rich && r.protein! * 4 >= 0.3 * r.kcal!)
  }
  return r.phase === 'keto' || (r.carbs !== null && r.carbs <= 10)
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
/** Portions such as 1, 1.5 or 0.25. */
export const fmtPortions = (n: number) => String(Math.round(n * 100) / 100)

/** Recipes that suit what is left of a day: own ones first, then the most protein. */
export function fits(recipes: Recipe[], kcal: number, carbs: number | null, n = 3): Recipe[] {
  return loggable(recipes)
    .filter((r) => r.kcal! > 0 && r.kcal! <= kcal)
    .filter((r) => carbs === null || (r.carbs !== null && r.carbs <= carbs))
    .sort(
      (a, b) =>
        b.own - a.own || (b.protein ?? 0) - (a.protein ?? 0) || a.title.localeCompare(b.title),
    )
    .slice(0, n)
}

/** Minutes after midnight as "12:00". */
export const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

/** Where the fasting day stands at `now` minutes; the window may cross midnight. */
export function eatingLine(now: number, from: number, to: number) {
  const length = (to - from + 1440) % 1440 || 1440
  const inside = (now - from + 1440) % 1440 < length
  return inside ? `Eating until ${clock(to)}` : `Fasting until ${clock(from)}`
}
