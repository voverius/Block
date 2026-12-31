/** The small tile that says what a meal is: the colour its type, the icon its main ingredient. */
import type { CSSProperties } from 'react'
import {
  Apple,
  BowlChopsticks,
  Beef,
  CakeSlice,
  CookingPot,
  Croissant,
  Drumstick,
  Egg,
  EggFried,
  Fish,
  Sandwich,
  Soup,
  UtensilsCrossed,
  Wheat,
  Wine,
} from 'lucide-react'
import {
  ingredientOf,
  mealTypeOf,
  type Ingredient,
  type Judged,
  type MealType,
} from '../lib/mealTypes'
import './mealTypes.css'

/** Only where a type itself is picked: the left list, chips and type buttons. */
export const TYPE_ICONS: Record<MealType, typeof Wine> = {
  Breakfast: EggFried,
  Lunch: Sandwich,
  Dinner: UtensilsCrossed,
  Snack: Apple,
  Dessert: CakeSlice,
}

const INGREDIENT_ICONS: Record<Ingredient, typeof Wine> = {
  Chicken: Drumstick,
  Meat: Beef,
  Fish,
  'Pasta & rice': BowlChopsticks,
  'Soups & veg': Soup,
  Eggs: Egg,
  'Oats & yoghurt': Wheat,
  'Bread & pancakes': Croissant,
}

/** A dessert is a cake whatever is in it; an ingredient nobody can tell is a pot. */
export function iconFor(type: MealType, ingredient: Ingredient | null) {
  if (type === 'Dessert') return TYPE_ICONS.Dessert
  return ingredient ? INGREDIENT_ICONS[ingredient] : CookingPot
}

/** The ingredient headings inside a type, each with its icon in the type's colour. */
export function ingredientHeads<G extends { name: string }>(groups: G[], type: MealType) {
  return groups.map((group) => {
    const Icon = iconFor(type, group.name in INGREDIENT_ICONS ? (group.name as Ingredient) : null)
    return {
      ...group,
      icon: group.name ? (
        <Icon size={20} className={`ml-glyph mt-${type}`} aria-hidden="true" />
      ) : undefined,
    }
  })
}

type Props = {
  /** The tile's side in px; the icon is half of it. */
  size?: number
  /** Food yellow instead of the type's colour. */
  plain?: boolean
} & ({ meal: Judged; drink?: false } | { drink: true; meal?: undefined })

export function MealIcon({ meal, size = 44, plain }: Props) {
  const type = meal && mealTypeOf(meal)
  const ingredient = meal ? ingredientOf(meal) : null
  const Icon = type ? iconFor(type, ingredient) : Wine
  const look = type && !plain ? `mi mt-${type}` : 'mi mi-plain'
  const title = type ? [type, ingredient].filter(Boolean).join(', ') : 'Drink'
  return (
    <span className={look} style={{ '--mi': `${size}px` } as CSSProperties} title={title}>
      <Icon size={Math.round(size / 2)} aria-hidden="true" />
    </span>
  )
}
