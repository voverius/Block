/** The ways to add: the Food button with its sheet, and one click for each drink. */
import { useRef, useState } from 'react'
import {
  fmt,
  byType,
  DRINKS,
  findDishes,
  isNamed,
  JUST_CALORIES,
  mealList,
  nameRefusal,
  typeShelf,
  usuals,
  type DrinkKind,
  type MealPick,
  type Usual,
} from '../lib/food'
import { MEAL_TYPES, mealTypeOf, typeForHour, type Judged, type MealType } from '../lib/mealTypes'
import { getZone, zoneMinuteOfDay } from '../lib/zone'
import { food } from '../data/food'
import { Button, Sheet } from './controls'
import { Beer, Martini, Plus, Wine } from './icons'
import { useColumns } from './room'
import type { FoodData } from './foodData'
import { NumberInput, numberOf, TextInput } from './FoodParts'
import { openFood } from './foodNav'
import { MealIcon, ingredientHeads } from './MealIcon'
import { MealTypeButtons } from './MealTypeButtons'
import { Sections, type SectionGroup } from './Sections'
import './meals.css'

export const DRINK_ICONS = { beer: Beer, wine: Wine, spirit: Martini }

export function AddButtons({ data, date, today }: { data: FoodData; date: string; today: string }) {
  const [adding, setAdding] = useState(false)
  const opener = useRef<HTMLElement>(null)
  const close = () => {
    setAdding(false)
    // Later: a tap beside the sheet drops the focus only after the sheet is told to close.
    setTimeout(() => {
      if (document.activeElement === document.body) opener.current?.focus({ preventScroll: true })
    })
  }
  return (
    <div className="fd-adds">
      <div>
        <Button
          variant="primary"
          className="fd-food"
          onClick={(e) => {
            opener.current = e.currentTarget
            setAdding(true)
          }}
        >
          <Plus size={22} />
          Food
        </Button>
        <Button className="fd-meal" onClick={() => openFood('new', date === today ? null : date)}>
          <Plus size={22} />
          New meal
        </Button>
        {(Object.keys(DRINKS) as DrinkKind[]).map((kind) => {
          const Icon = DRINK_ICONS[kind]
          const d = DRINKS[kind]
          return (
            <button type="button" key={kind} onClick={() => void food.logDrink(kind, date)}>
              <Icon size={20} />
              <span>
                <strong>{d.name}</strong>
                <small>{d.ml} ml</small>
              </span>
            </button>
          )
        })}
      </div>
      {adding && <FoodSheet data={data} date={date} today={today} onClose={close} />}
    </div>
  )
}

/** Search with the most eaten ready; one tap logs a portion and closes. */
function FoodSheet({
  data,
  date,
  today,
  onClose,
}: {
  data: FoodData
  date: string
  today: string
  onClose: () => void
}) {
  const wide = useColumns() > 1
  const [query, setQuery] = useState('')
  const [form, setForm] = useState<'dish' | 'calories' | null>(null)
  const typed = query.trim()
  // The type that fits the hour comes first, on the buttons and in the lists.
  const [now] = useState(() => typeForHour(Math.floor(zoneMinuteOfDay(Date.now(), getZone()) / 60)))
  const [pick, setPick] = useState<MealPick>('Usual')
  const list = typed
    ? findDishes(typed, data.entries, data.recipes, today)
    : usuals(data.entries, data.recipes, today, 12)
  const log = (u: Usual) => {
    void food.logUsual(u, date)
    onClose()
  }
  const meals = new Map(data.recipes.map((r) => [r.id, r]))
  const judged = (u: Usual): Judged =>
    meals.get(u.recipeId ?? '') ?? { title: u.name, kcal: u.figures.kcal }
  const row = (meal: Judged, name: string, kcal: number) => (
    <>
      <MealIcon meal={meal} size={32} />
      <span>{name}</span>
      <b>{fmt(kcal)} kcal</b>
    </>
  )
  const underTypes: SectionGroup<Usual>[] = byType(list, (u) => mealTypeOf(judged(u)), now).map(
    (g) => ({
      ...g,
      tone: `var(--meal-${g.id})`,
    }),
  )
  const shelf =
    pick === 'Usual' || typed
      ? null
      : typeShelf(
          mealList(data.recipes, data.entries).filter((r) => r.kcal !== null),
          pick,
        )
  return (
    <Sheet
      label="Food"
      title={form === 'calories' ? JUST_CALORIES : 'Food'}
      onClose={onClose}
      onBack={form ? () => setForm(null) : undefined}
      closeX
      className={wide ? 'fd-sheet fd-dialog' : 'fd-sheet'}
    >
      <div className="sp fd-add">
        {form ? (
          <Quick name={form === 'dish' ? typed : null} date={date} onDone={onClose} />
        ) : (
          <>
            <input
              className="fd-search"
              type="search"
              aria-label="Search meals"
              placeholder="Search"
              // on a phone the keyboard would cover the choices
              autoFocus={wide}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {!typed && (
              <MealTypeButtons
                label="Type of meal"
                options={['Usual', now, ...MEAL_TYPES.filter((t) => t !== now)]}
                value={pick}
                onPick={setPick}
              />
            )}
            <div className="ml-list fd-found">
              {shelf ? (
                <Sections
                  key={pick}
                  groups={ingredientHeads(shelf.groups, pick as MealType)}
                  rows={shelf.rows}
                  min={9999}
                  keyOf={(r) => r.id}
                  render={(r) => (
                    <button
                      type="button"
                      className="ml-row"
                      onClick={() => {
                        void food.logRecipe(r.id, date)
                        onClose()
                      }}
                    >
                      {row(r, r.title, r.kcal!)}
                    </button>
                  )}
                />
              ) : (
                <Sections
                  groups={underTypes}
                  rows={Infinity}
                  min={9999}
                  keyOf={(u) => u.key}
                  render={(u) => (
                    <button type="button" className="ml-row" onClick={() => log(u)}>
                      {row(judged(u), u.name, u.figures.kcal ?? 0)}
                    </button>
                  )}
                />
              )}
              {typed !== '' &&
                !isNamed(
                  list.map((u) => u.name),
                  typed,
                ) && (
                  <button type="button" className="ml-row" onClick={() => setForm('dish')}>
                    <Plus size={18} />
                    <span>Add “{typed}”</span>
                  </button>
                )}
            </div>
            <div className="sp-list fd-more">
              <button type="button" className="sp-item" onClick={() => setForm('calories')}>
                {JUST_CALORIES}
              </button>
              <button
                type="button"
                className="sp-item"
                onClick={() => {
                  void food.logYolo(date)
                  onClose()
                }}
              >
                Yolo day
              </button>
              <button
                type="button"
                className="sp-item"
                onClick={() => {
                  onClose()
                  openFood('new', date === today ? null : date)
                }}
              >
                New meal
              </button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  )
}

/** Calories typed in: kept as a dish where there is a name, else only logged. */
function Quick({ name, date, onDone }: { name: string | null; date: string; onDone: () => void }) {
  const [title, setTitle] = useState(name ?? '')
  const [kcal, setKcal] = useState('')
  const [protein, setProtein] = useState('')
  const value = numberOf(kcal)
  const refused = name === null ? null : nameRefusal(title)
  const ready = value !== null && !refused && (name === null || title.trim() !== '')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!ready) return
        if (name === null) void food.logQuick({ date, kcal: value, name: '' })
        else void food.addDish(title, value, numberOf(protein), date)
        onDone()
      }}
    >
      {name !== null && (
        <TextInput label="Name" value={title} onChange={setTitle} invalid={!!refused} />
      )}
      {refused && (
        <p className="ml-refused" role="alert">
          {refused}
        </p>
      )}
      <NumberInput label="kcal" value={kcal} onChange={setKcal} autoFocus />
      {name !== null && (
        <NumberInput label="Protein g (optional)" value={protein} onChange={setProtein} />
      )}
      <Button type="submit" variant="primary" className="sp-big" disabled={!ready}>
        Add
      </Button>
    </form>
  )
}
