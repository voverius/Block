/**
 * When a meal is eaten and what it is mostly made of, both held in `recipes.tags`, the type first.
 * `meal_type` in src/food.rs holds the same rule; change the two together.
 */

export type MealType = 'Breakfast' | 'Lunch' | 'Dinner' | 'Snack' | 'Dessert'
export type Ingredient =
  | 'Chicken'
  | 'Meat'
  | 'Fish'
  | 'Pasta & rice'
  | 'Soups & veg'
  | 'Eggs'
  | 'Oats & yoghurt'
  | 'Bread & pancakes'

export const MEAL_TYPES: readonly MealType[] = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Dessert']
/** What breakfasts are headed by, and what every other meal is. */
export const BREAKFAST_INGREDIENTS: readonly Ingredient[] = [
  'Eggs',
  'Oats & yoghurt',
  'Bread & pancakes',
]
export const MAIN_INGREDIENTS: readonly Ingredient[] = [
  'Chicken',
  'Meat',
  'Fish',
  'Pasta & rice',
  'Soups & veg',
]
export const ingredientsFor = (type: MealType) =>
  type === 'Breakfast' ? BREAKFAST_INGREDIENTS : MAIN_INGREDIENTS

/** What of a meal the rule reads; a recipe is one. */
export interface Judged {
  title: string
  tags?: readonly string[] | null
  kcal?: number | null
  slots?: readonly string[] | null
}

/** Words looked for in the name between spaces, so ' egg ' is a whole word and ' oat' starts one. */
const DESSERT = [
  ' cake',
  'cheesecake',
  'cupcake',
  'cookie',
  'tiramisu',
  'mousse',
  'jelly',
  'dessert',
  'slushy',
  'brownie',
  'pudding',
  'ice cream',
]
const MORNING = ['omelet', 'porridge', ' oat', ' breakfast ', 'pancake', 'granola']
const LIGHT = ['soup', 'salad', ' wrap', 'sandwich', ' bowl ']
const NIBBLE = [' snack', 'hummus', ' jerky', ' dip ', ' nuts ', ' bites ', ' bar ', ' bars ']

/** The first row whose words are in the name gives the ingredient. */
const BY_NAME: readonly (readonly [Ingredient, readonly string[]])[] = [
  ['Soups & veg', ['soup', 'salad']],
  [
    'Pasta & rice',
    ['pasta', 'spaghetti', 'ramen', 'noodle', ' rice ', 'risotto', 'sushi', 'gnocchi', 'lasagn'],
  ],
  ['Fish', ['salmon', 'tuna', 'prawn', 'shrimp', 'mahi', ' fish ', ' cod ']],
  ['Chicken', ['chicken', 'turkey']],
  [
    'Meat',
    [
      'beef',
      'pork',
      'steak',
      ' lamb ',
      ' ham ',
      'ragu',
      'kebab',
      'sausage',
      'bacon',
      'chorizo',
      ' fuet ',
      ' meat',
    ],
  ],
  [
    'Soups & veg',
    [
      'veg',
      'mushroom',
      'potato',
      'cabbage',
      'chickpea',
      'lentil',
      ' bean',
      'tofu',
      ' peas ',
      ' peppers ',
      'cucumber',
      ' dhal ',
    ],
  ],
]
const MORNING_FOOD: readonly (readonly [Ingredient, readonly string[]])[] = [
  ['Eggs', ['omelet', ' egg ', ' eggs ', 'frittata', 'shakshuka']],
  ['Oats & yoghurt', [' oat', 'porridge', 'yoghurt', 'yogurt', 'granola', 'skyr', ' chia ']],
  ['Bread & pancakes', ['pancake', 'toast', ' bread ', 'waffle', 'bagel', 'crepe']],
]

const has = (name: string, words: readonly string[]) => words.some((w) => name.includes(w))
const byName = (table: typeof BY_NAME, name: string) =>
  table.find(([, words]) => has(name, words))?.[0] ?? null
const padded = (title: string) => ` ${title.toLowerCase()} `

/** The main ingredient: the one held, else the one the name says, else none. */
export function ingredientOf(meal: Judged): Ingredient | null {
  const held = meal.tags?.find((t): t is Ingredient =>
    [...MAIN_INGREDIENTS, ...BREAKFAST_INGREDIENTS].includes(t as Ingredient),
  )
  if (held) return held
  return byName(mealTypeOf(meal) === 'Breakfast' ? MORNING_FOOD : BY_NAME, padded(meal.title))
}

/** Always a type, so no meal is missing from the lists. */
export function mealTypeOf(meal: Judged): MealType {
  const tags = meal.tags ?? []
  const held = tags.find((t): t is MealType => MEAL_TYPES.includes(t as MealType))
  if (held) return held
  const name = padded(meal.title)
  // 'Sweet' was the dessert kind before meals had types.
  if (tags.includes('Sweet') || has(name, DESSERT)) return 'Dessert'
  const morningOnly =
    !!meal.slots?.includes('breakfast') &&
    !meal.slots.includes('lunch') &&
    !meal.slots.includes('dinner')
  const morningFood = BREAKFAST_INGREDIENTS.some((i) => tags.includes(i))
  if (morningOnly || morningFood || has(name, MORNING)) return 'Breakfast'
  if (has(name, LIGHT)) return 'Lunch'
  if (has(name, NIBBLE)) return 'Snack'
  if (has(name, [' egg ', ' eggs '])) return 'Breakfast'
  const kcal = meal.kcal ?? null
  const veg = tags.includes('Soups & veg') || byName(BY_NAME, name) === 'Soups & veg'
  if (kcal !== null && (kcal < 400 || (veg && kcal < 500))) return 'Lunch'
  return 'Dinner'
}

/** The type that fits the hour: to 11 breakfast, to 16 lunch, then dinner. */
export const typeForHour = (hour: number): MealType =>
  hour < 11 ? 'Breakfast' : hour < 16 ? 'Lunch' : 'Dinner'
