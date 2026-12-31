/** Meals: by type, a few at a time; a tap opens one, the plus logs a portion. */
import { useState, useSyncExternalStore } from 'react'
import {
  approx,
  byType,
  fits,
  fmt,
  fmtPortions,
  mealList,
  refines,
  searchRecipes,
  typeShelf,
  usualMeals,
  type MealPick,
} from '../lib/food'
import { MEAL_TYPES, ingredientOf, mealTypeOf, typeForHour } from '../lib/mealTypes'
import { LOW_CARBS } from '../lib/targets'
import { getZone, zoneMinuteOfDay } from '../lib/zone'
import { useSettings } from '../data/settings'
import { dayRing } from '../lib/dayRing'
import { food } from '../data/food'
import type { Recipe } from '../lib/types'
import { Avatar } from './Avatar'
import { Button, Dialog, IconButton } from './controls'
import { Plus } from './icons'
import { ToggleChips } from './chips'
import { GroupNav } from './GroupNav'
import { MealIcon, ingredientHeads } from './MealIcon'
import { TypeGlyph, typeName } from './MealTypeButtons'
import { Sections, type SectionGroup } from './Sections'
import { SportsTabs } from './sportsNav'
import { useGarmin } from './garminData'
import { useRows } from './rows'
import { useCreator, useToday, type FoodData } from './foodData'
import { Macros, OpenRecipe } from './FoodParts'
import { openFood } from './foodNav'
import './meals.css'

const TOGGLES = ['High protein', 'Keto', 'Fits today'] as const
type Toggle = (typeof TOGGLES)[number]

/** The narrowest a card may be: a name of four words and its plus. */
const CARD = 300
/** Below this the full toolbar would wrap: search and a square +, and the types before the toggles. */
const PHONE = '(max-width: 819.98px)'

function useMedia(query: string) {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', changed)
      return () => list.removeEventListener('change', changed)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** Kept while looking at one thing and coming back. */
let kept: { query: string; group: MealPick | null; on: Toggle[] } = {
  query: '',
  group: null,
  on: [],
}

export function FoodDishes({ data, open = null }: { data: FoodData; open?: string | null }) {
  const today = useToday()
  const [{ query, group, on }, setShown] = useState(kept)
  const show = (next: Partial<typeof kept>) => setShown((kept = { ...kept, ...next }))
  const [dish, setDish] = useState(open)
  const { activities } = useGarmin()
  const { burn } = useSettings()
  const day = dayRing({ ...data, burn }, activities, today, useRows('workouts'))

  // The toggles narrow every group; all that are on hold at once.
  let meals = mealList(data.recipes, data.entries)
  if (on.includes('High protein')) meals = meals.filter((r) => refines(r, 'High protein'))
  if (on.includes('Keto')) meals = meals.filter((r) => refines(r, 'Keto'))
  if (on.includes('Fits today')) {
    // Only a low-carb day narrows by carbs.
    const most = day.targets.carbs
    const carbs = most !== null && most <= LOW_CARBS ? most - day.logged.carbs : null
    const left = day.budget.total === null ? Infinity : day.budget.total - day.total
    const room = new Set(fits(meals, left, carbs, Infinity).map((r) => r.id))
    meals = meals.filter((r) => room.has(r.id))
  }

  const usual = usualMeals(meals, data.entries)
  const phone = useMedia(PHONE)
  const groups = (['Usual', ...MEAL_TYPES] as const).map((id) => ({
    id,
    name: typeName(id),
    icon: <TypeGlyph type={id} />,
    count: id === 'Usual' ? usual.length : meals.filter((r) => mealTypeOf(r) === id).length,
  }))
  // Nothing eaten yet leaves no usual ones to open on.
  const picked: MealPick =
    group ??
    (usualMeals(mealList(data.recipes, data.entries), data.entries).length
      ? 'Usual'
      : typeForHour(Math.floor(zoneMinuteOfDay(Date.now(), getZone()) / 60)))

  const typed = query.trim()
  const found = new Set(searchRecipes(data.recipes, typed).map((r) => r.id))
  const underTypes = (list: Recipe[]): SectionGroup<Recipe>[] =>
    byType(list, mealTypeOf).map((g) => ({ ...g, tone: `var(--meal-${g.id})` }))
  const shelf =
    typed || picked === 'Usual'
      ? {
          groups: underTypes(typed ? meals.filter((r) => found.has(r.id)) : usual),
          rows: Infinity,
        }
      : typeShelf(meals, picked)
  // In Usual and in a search the headings are types, which carry no icon.
  const sections =
    typed || picked === 'Usual' ? shelf.groups : ingredientHeads(shelf.groups, picked)
  const empty = shelf.groups.every((g) => g.items.length === 0)

  const opened = data.recipes.find((r) => r.id === dish && r.deleted_at === null)
  const close = () => {
    setDish(null)
    if (open) openFood('dishes', null, true)
  }
  const refine = (
    <ToggleChips
      label="Refine"
      options={TOGGLES}
      selected={on}
      onToggle={(t) => show({ on: on.includes(t) ? on.filter((x) => x !== t) : [...on, t] })}
    />
  )
  return (
    <div className="sp sp-full fd">
      <SportsTabs current="meals" />
      <div className="sp-scroll">
        <div className="fd-tools">
          <input
            className="fd-search"
            type="search"
            aria-label="Search meals"
            placeholder="Search"
            value={query}
            onChange={(e) => show({ query: e.target.value })}
          />
          {!phone && refine}
          <Button
            variant="primary"
            className={phone ? 'ml-new' : undefined}
            aria-label={phone ? 'New meal' : undefined}
            icon={<Plus size={phone ? 22 : 18} />}
            onClick={() => openFood('new')}
          >
            {phone ? null : 'New meal'}
          </Button>
        </div>
        <div className="gn-layout fd-meals">
          <GroupNav
            label="Types of meal"
            groups={groups}
            value={typed ? '' : picked}
            onPick={(id) => show({ group: id as MealPick, query: '' })}
          />
          {phone && refine}
          <div className="fd-meal-list">
            {empty && <p className="sp-label">Nothing found</p>}
            <Sections
              key={typed ? 'search' : picked}
              groups={sections}
              rows={shelf.rows}
              min={CARD}
              keyOf={(r) => r.id}
              render={(r) => (
                <MealCard
                  meal={r}
                  onOpen={() => setDish(r.id)}
                  onAdd={() => void food.logRecipe(r.id, today)}
                />
              )}
            />
          </div>
        </div>
      </div>
      {opened && <DishView dish={opened} data={data} onClose={close} />}
    </div>
  )
}

export function MealCard({
  meal,
  onOpen,
  onAdd,
}: {
  meal: Recipe
  onOpen: () => void
  onAdd: () => void
}) {
  const creator = useCreator(meal)
  return (
    <div className="fd-mcard">
      <button type="button" className="fd-mcard-open" onClick={onOpen}>
        <MealIcon meal={meal} />
        <span className="fd-mcard-text">
          <strong title={meal.title}>{meal.title}</strong>
          <span className="fd-mcard-figures">
            {meal.kcal !== null && <b>{fmt(meal.kcal)} kcal</b>}
            {meal.protein !== null && <span>{fmt(meal.protein)} g protein</span>}
          </span>
        </span>
        {creator && (
          <span className="fd-by" role="img" aria-label={`By ${creator.name}`} title={creator.name}>
            <Avatar person={creator} size={18} />
          </span>
        )}
      </button>
      {meal.kcal !== null && (
        <IconButton label={`Add ${meal.title}`} icon={<Plus size={22} />} onClick={onAdd} />
      )}
    </div>
  )
}

export function DishView({
  dish,
  data,
  onClose,
}: {
  dish: Recipe
  data: FoodData
  onClose: () => void
}) {
  const today = useToday()
  const lines = data.ingredients
    .filter((i) => i.recipe_id === dish.id && i.deleted_at === null)
    .sort((a, b) => a.position - b.position)
  const creator = useCreator(dish)
  const type = mealTypeOf(dish)
  const ingredient = ingredientOf(dish)
  return (
    <Dialog
      title={dish.title}
      onClose={onClose}
      closeX
      onDelete={() => {
        void food.deleteRecipe(dish.id)
        onClose()
      }}
      deleteLabel="Delete meal"
    >
      <div className="sp fd-add">
        <p className="ml-what">
          <MealIcon meal={dish} size={32} />
          {[type, ingredient, creator && `by ${creator.name}`].filter(Boolean).join(' · ')}
        </p>
        <p className="fd-kcal">
          <strong>
            {dish.kcal === null ? '—' : approx(dish.kcal, dish.figures_basis === 'estimated')}
          </strong>{' '}
          kcal a portion
        </p>
        <Macros figures={dish} />
        {lines.length > 0 && (
          <>
            {dish.portions !== null && dish.portions > 1 && (
              <span className="sp-label">Makes {fmtPortions(dish.portions)} portions</span>
            )}
            <ul className="fd-lines">
              {lines.map((i) => (
                <li key={i.id}>
                  <span>{i.name}</span>
                  <span className="sp-label">
                    {i.amount === null ? '' : `${fmtPortions(i.amount)} ${i.unit ?? ''}`}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
        <OpenRecipe url={dish.url} />
        {dish.kcal !== null && (
          <Button
            variant="primary"
            className="sp-wide"
            onClick={() => {
              void food.logRecipe(dish.id, today)
              onClose()
            }}
          >
            Add to today
          </Button>
        )}
        <Button className="sp-wide" onClick={() => openFood('edit', dish.id)}>
          Edit
        </Button>
      </div>
    </Dialog>
  )
}
