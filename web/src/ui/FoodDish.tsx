/** A new meal, or one changed: its ingredients and what it makes, or just the calories. */
import { useState } from 'react'
import {
  approx,
  fmt,
  fmtPortions,
  searchFoods,
  isNamed,
  nameRefusal,
  withAmount,
} from '../lib/food'
import {
  MEAL_TYPES,
  ingredientOf,
  ingredientsFor,
  mealTypeOf,
  typeForHour,
  type Ingredient,
} from '../lib/mealTypes'
import { getZone, zoneMinuteOfDay } from '../lib/zone'
import { dishFigures, dishLines } from '../lib/cook'
import { food, type IngredientInput } from '../data/food'
import type { Recipe, RecipeIngredient } from '../lib/types'
import { router } from '../lib/route'
import { Button, IconButton } from './controls'
import { Plus, Trash2 } from './icons'
import { ToggleChips } from './chips'
import { MealTypeButtons } from './MealTypeButtons'
import { SportsBar, SportsTabs } from './sportsNav'
import { useToday, type FoodData } from './foodData'
import { Card, NumberInput, numberOf, Portions, TextInput } from './FoodParts'
import { NewIngredient, type Row } from './FoodIngredient'
import { openFood, toDay } from './foodNav'
import './meals.css'

const back = () => router.back(() => openFood('dishes', null, true))

export function DishForm({
  id,
  day,
  data,
}: {
  id: string | null
  /** The past day a new dish is eaten on. */
  day: string | null
  data: FoodData
}) {
  const dish = data.recipes.find((r) => r.id === id && r.deleted_at === null)
  if (id && !dish) {
    return (
      <div className="sp sp-full fd">
        <SportsTabs current="meals" />
        <SportsBar title="Meal" onBack={back} />
      </div>
    )
  }
  return <Form dish={dish} day={day} data={data} />
}

const rowsOf = (all: RecipeIngredient[], dishId: string | null): Row[] =>
  all
    .filter((i) => i.recipe_id === dishId && i.deleted_at === null)
    .sort((a, b) => a.position - b.position)
    .map((i) => ({
      key: i.id,
      id: i.id,
      name: i.name,
      food_id: i.food_id,
      amount: i.amount,
      unit: i.unit,
      grams: i.grams,
      aisle: i.aisle,
      staple: i.staple,
      optional: i.optional,
    }))

const withoutKey = (row: Row): IngredientInput => {
  const rest: IngredientInput & { key?: string } = { ...row }
  delete rest.key
  return rest
}

const linesOf = (rows: Row[], data: FoodData) =>
  dishLines(
    rows.map((r, at) => ({ ...r, position: at, deleted_at: null }) as unknown as RecipeIngredient),
    data.foods,
  )

const text = (v: number | null | undefined) => (v == null ? '' : String(Math.round(v * 10) / 10))

function Form({
  dish,
  day,
  data,
}: {
  dish: Recipe | undefined
  day: string | null
  data: FoodData
}) {
  const today = useToday()
  const saved = rowsOf(data.ingredients, dish?.id ?? null)
  const [title, setTitle] = useState(dish?.title ?? '')
  // Null until an ingredient is changed: the rows then follow the dish, and Save leaves them.
  const [edited, setRows] = useState<Row[] | null>(null)
  const rows = edited ?? saved
  const [listed, setListed] = useState(!dish || saved.length > 0)
  const [makes, setMakes] = useState(dish?.portions ?? 1)
  const [kcal, setKcal] = useState<string | null>(null)
  const [protein, setProtein] = useState<string | null>(null)
  const [type, setType] = useState(() =>
    dish ? mealTypeOf(dish) : typeForHour(Math.floor(zoneMinuteOfDay(Date.now(), getZone()) / 60)),
  )
  const [ingredient, setIngredient] = useState<Ingredient | null>(() =>
    dish ? ingredientOf(dish) : null,
  )
  // A type only offers its own ingredients: breakfast has no chicken.
  const offered = ingredientsFor(type)
  const main = ingredient && offered.includes(ingredient) ? ingredient : null

  const typedKcal = kcal ?? text(dish?.kcal)
  const typedProtein = protein ?? text(dish?.protein)

  /** What Save writes about the figures. */
  const figures = (): Partial<Recipe> => {
    if (listed) return dishFigures(dish, linesOf(saved, data), linesOf(rows, data), makes)
    const k = kcal === null ? (dish?.kcal ?? null) : numberOf(kcal)
    const p = protein === null ? (dish?.protein ?? null) : numberOf(protein)
    if (k === (dish?.kcal ?? null) && p === (dish?.protein ?? null)) return {}
    // Carbs and fat of other calories are not known any more.
    const rest = k === (dish?.kcal ?? null) ? {} : { carbs: null, fat: null, fibre: null }
    return { kcal: k, protein: p, ...rest, figures_basis: k === null ? 'unknown' : 'stated' }
  }
  const patch = figures()
  const shown = { kcal: null, protein: null, figures_basis: 'unknown', ...dish, ...patch }
  const guess = shown.figures_basis === 'estimated'
  const named = title.trim() !== ''
  const refused = title.trim() === (dish?.title ?? '').trim() ? null : nameRefusal(title)
  const counted = shown.kcal !== null
  const lacks = !dish && !counted
  // What Save still lacks is named at its field; it turns red once the form is begun.
  const begun = named || counted || rows.length > 0

  const save = async () => {
    const saving = await food.saveRecipe(
      {
        ...(dish ? { id: dish.id } : { portions: listed ? makes : 1 }),
        title: title.trim(),
        tags: main ? [type, main] : [type],
        ...patch,
      },
      listed && edited ? rows.map(withoutKey) : null,
    )
    return saving
  }

  return (
    <div className="sp sp-full fd sp-narrow">
      <SportsTabs current="meals" />
      <SportsBar title={dish ? 'Edit meal' : 'New meal'} onBack={back} />
      <div className="sp-scroll">
        <Card>
          <TextInput
            label={named ? 'Name' : 'Name \u00b7 needed'}
            value={title}
            onChange={setTitle}
            invalid={(!named && begun) || !!refused}
          />
          {refused && (
            <p className="ml-refused" role="alert">
              {refused}
            </p>
          )}
          <div className="fd-switch" role="group" aria-label="Figures from">
            {([true, false] as const).map((v) => (
              <button
                type="button"
                key={String(v)}
                aria-pressed={listed === v}
                onClick={() => setListed(v)}
              >
                {v ? 'Ingredients' : 'Just the calories'}
              </button>
            ))}
          </div>
          {listed ? (
            <>
              <Ingredients
                rows={rows}
                data={data}
                onChange={setRows}
                needed={lacks}
                begun={begun}
              />
              <Portions label="Makes" step={1} value={makes} onChange={setMakes} />
              <p className="fd-result" aria-live="polite">
                {counted
                  ? `${approx(shown.kcal!, guess)} kcal` +
                    (shown.protein === null ? '' : ` · ${fmt(shown.protein!)} g protein`)
                  : '— kcal'}
                <small> a portion</small>
              </p>
            </>
          ) : (
            <div className="fd-grid">
              <NumberInput
                label={lacks ? 'kcal a portion \u00b7 needed' : 'kcal a portion'}
                value={typedKcal}
                onChange={setKcal}
                invalid={lacks && begun}
              />
              <NumberInput label="Protein g" value={typedProtein} onChange={setProtein} />
            </div>
          )}
          <div className="ml-choice">
            <span className="sp-label">When</span>
            <MealTypeButtons label="When" options={MEAL_TYPES} value={type} onPick={setType} />
          </div>
          <div className="ml-choice">
            <span className="sp-label">Main ingredient</span>
            <ToggleChips
              label="Main ingredient"
              options={offered}
              selected={main ? [main] : []}
              onToggle={(i) => setIngredient(i === main ? null : i)}
            />
          </div>
        </Card>
      </div>
      <footer className="sp-foot">
        <Button
          className="sp-big"
          disabled={!named || !!refused || (!dish && !counted)}
          onClick={() => void save().then(back)}
        >
          Save
        </Button>
        <Button
          variant="primary"
          className="sp-big"
          disabled={!named || !!refused || !counted}
          onClick={() => {
            const date = day && day < today ? day : today
            void save().then(async (saved) => {
              await food.logRecipe(saved, date)
              toDay(date, today)
            })
          }}
        >
          Save and eat
        </Button>
      </footer>
    </div>
  )
}

/** The ingredients with their weights, and the box that adds one by typing. */
function Ingredients({
  rows,
  data,
  onChange,
  needed,
  begun,
}: {
  begun: boolean
  rows: Row[]
  data: FoodData
  onChange: (rows: Row[]) => void
  /** The calories are not known yet. */
  needed: boolean
}) {
  const [query, setQuery] = useState('')
  const [making, setMaking] = useState(false)
  const found = searchFoods(data.foods, query)
  const add = (row: Row) => {
    onChange([...rows, row])
    setQuery('')
  }
  return (
    <>
      {rows.map((row) => (
        <Amount
          key={row.key}
          row={row}
          onAmount={(next) => onChange(rows.map((r) => (r.key === row.key ? next : r)))}
          onRemove={() => onChange(rows.filter((r) => r.key !== row.key))}
          lacking={needed && linesOf([row], data)[0]!.kcal === null}
        />
      ))}
      <input
        className="fd-search"
        type="search"
        aria-label="Add ingredient"
        aria-invalid={(needed && !rows.length && begun) || undefined}
        placeholder={needed && !rows.length ? 'Add ingredient \u00b7 needed' : 'Add ingredient'}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query.trim() !== '' && (
        <div className="sp-list fd-found">
          {found.map((f) => (
            <button
              type="button"
              key={f.id}
              className="sp-item"
              onClick={() =>
                add({
                  key: `new-${f.id}-${Date.now()}`,
                  name: f.name,
                  food_id: f.id,
                  amount: 100,
                  unit: 'g',
                  grams: 100,
                  aisle: f.aisle,
                  staple: f.staple,
                  optional: 0,
                })
              }
            >
              <span>{f.name}</span>
              <Plus size={18} />
            </button>
          ))}
          {!isNamed(
            found.flatMap((f) => [f.name, ...(f.aliases ?? [])]),
            query,
          ) && (
            <button type="button" className="sp-item" onClick={() => setMaking(true)}>
              <span>Add “{query.trim()}”</span>
              <Plus size={18} />
            </button>
          )}
        </div>
      )}
      {making && (
        <NewIngredient
          data={data}
          name={query.trim()}
          onClose={() => setMaking(false)}
          onAdd={(row) => {
            add(row)
            setMaking(false)
          }}
        />
      )}
    </>
  )
}

function Amount({
  row,
  onAmount,
  onRemove,
  lacking,
}: {
  /** This ingredient is why the calories are not known. */
  lacking: boolean
  row: Row
  onAmount: (next: Row) => void
  onRemove: () => void
}) {
  // Follows the row until typed in; scaling then starts from the row as it was.
  const [typed, setTyped] = useState<{ text: string; from: Row } | null>(null)
  const from = typed?.from ?? row
  const shown = typed?.text ?? (row.amount === null ? '' : fmtPortions(row.amount))
  return (
    <div className="fd-ing">
      <span>
        {row.name}
        {row.optional ? <small className="sp-label"> optional</small> : null}
        {lacking ? <small className="sp-label"> {'\u00b7'} calories unknown</small> : null}
      </span>
      <input
        aria-label={`Amount of ${row.name}`}
        aria-invalid={lacking || undefined}
        inputMode="decimal"
        value={shown}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setTyped({ text: e.target.value, from })
          onAmount(withAmount(from, numberOf(e.target.value)))
        }}
      />
      <span className="sp-label">{row.unit ?? (from.amount === null ? 'g' : '')}</span>
      <IconButton label={`Remove ${row.name}`} icon={<Trash2 size={16} />} onClick={onRemove} />
    </div>
  )
}
