import {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type CSSProperties,
} from 'react'
import { useNow } from '../app'
import { router, type FoodPage } from '../lib/route'
import {
  eatenRows,
  eatingLine,
  entriesOn,
  fmt,
  fmtPortions,
  weekPoints,
  drinkKind,
  type DrinkKind,
} from '../lib/food'
import { caloriesWhy, dayOrder, dayRing, sportKcal, sportParts } from '../lib/dayRing'
import { dietOn } from '../lib/dietDays'
import { mealTypeOf } from '../lib/mealTypes'
import { MealIcon } from './MealIcon'
import { CardHead } from './CardHead'
import { CalendarDays, Flame, Utensils } from './icons'
import { zoneMinuteOfDay } from '../lib/zone'
import { useSettings } from '../data/settings'
import { tapGuard } from '../lib/tapGuard'
import type { FoodEntry } from '../lib/types'
import { Button } from './controls'
import { WeightCard } from './WeightCard'
import { useGarmin } from './garminData'
import { loaded, useRows } from './rows'
import { SportsTabs } from './sportsNav'
import { useFoodData, useToday, type FoodData } from './foodData'
import { CalorieRing, Card, FoodRow, MacroRing, SportButton, WeekLine } from './FoodParts'
import { AddButtons, DRINK_ICONS } from './FoodAdd'
import { DrinkDialog, EntryDialog, YoloDialog } from './FoodDetail'
import { DietPage } from './diet/DietPage'
import { dayTargets } from '../lib/dayTargets'
import { FoodDishes } from './FoodDishes'
import { DishForm } from './FoodDish'

export function Food({ page, id }: { page: FoodPage | null; id: string | null }) {
  const data = useFoodData()
  const today = useToday()
  const ready = loaded(data)
  useLayoutEffect(() => {
    tapGuard.arm()
    // Toasts get a strip of their own under the page.
    document.body.classList.add('sp-page')
    return () => document.body.classList.remove('sp-page')
  }, [page, id])
  // The pages copy rows into forms: a plain page until every table has been read.
  if (!ready) return null
  if (page === 'plan') return <DietPage />
  // The older addresses of the meal lists lead to the one there is.
  if (page === 'dishes' || page === 'library' || page === 'recipes') {
    return <FoodDishes data={data} />
  }
  if (page === 'recipe' || page === 'cook') return <FoodDishes key={id} data={data} open={id} />
  if (page === 'new') return <DishForm key="new" id={null} day={id} data={data} />
  if (page === 'edit' && id) return <DishForm key={id} id={id} day={null} data={data} />
  // Nothing is eaten ahead of time.
  const date = page === 'day' && id && id < today ? id : today
  return <Day data={data} today={today} date={date} />
}

const dayTitle = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })

function Day({ data, today, date }: { data: FoodData; today: string; date: string }) {
  const past = date !== today
  const { activities } = useGarmin()
  const { fasting, eatFrom, eatTo, burn } = useSettings()
  const now = zoneMinuteOfDay(useNow(30_000))
  const workouts = useRows('workouts')
  const dayData = { ...data, burn }
  const points = weekPoints(
    data.entries,
    data.days,
    today,
    (day) => dayTargets(dayData, day).kcal,
    (day) => sportKcal(data.watch, activities, day, workouts),
  )
  const { targets, budget, yolo, logged, total, rest, unknown } = dayRing(
    dayData,
    activities,
    date,
    workouts,
  )
  const templates = useRows('workout_templates')
  const sport = sportParts(data.watch, activities, date, workouts, templates)
  // Where Today and Trend stand side by side, the weight chart fills what is left of the height.
  const wide = useWide()
  const why = caloriesWhy({
    diet: dietOn(data.phases, date)?.name ?? null,
    base: budget.base,
    sport: budget.sport,
    eaten: total,
    yolo: yolo !== null,
  })
  const scroll = useRef<HTMLDivElement>(null)
  // Another day starts at its top.
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [date])
  const rings = (
    <Card className="fd-rings">
      <CardHead
        icon={<Flame />}
        title="Calories and macros"
        tone="var(--block-yellow)"
        right={fasting && !past ? eatingLine(now, eatFrom, eatTo) : undefined}
      />
      <div className="fd-four">
        <CalorieRing total={total} target={budget.total} why={why} />
        <MacroRing
          label="Protein"
          value={logged.protein}
          target={targets.protein}
          unknown={unknown.protein}
          protein
          past={past}
        />
        <MacroRing
          label="Carbs"
          value={logged.carbs}
          target={targets.carbs}
          unknown={unknown.carbs}
          limit
        />
        <MacroRing
          label="Fat"
          value={logged.fat}
          target={targets.fat}
          unknown={unknown.fat}
          limit
        />
      </div>
      {budget.base !== null && <SportButton sport={budget.sport} parts={sport} />}
    </Card>
  )
  const open = (d: string) => {
    if (scroll.current) scroll.current.scrollTop = 0
    router.go(d === today ? { dest: 'food' } : { dest: 'food', foodPage: 'day', foodId: d }, past)
  }
  return (
    <div className="sp sp-full fd">
      <SportsTabs current="food" />
      <div className="sp-scroll fd-day" ref={scroll}>
        <section className="fd-area fd-now" aria-label={past ? dayTitle(date) : 'Today'}>
          <DayHead title={past ? dayTitle(date) : 'Today'} past={past} />
          <AddButtons data={data} date={date} today={today} />
          <div className="fd-now-cards">
            {rings}
            <Eaten data={data} date={date} yolo={yolo} rest={rest} total={total} />
          </div>
        </section>
        <section className="fd-area fd-trend" aria-label="Trend">
          <DayHead title="Trend" />
          <div className="fd-history">
            <Card className="fd-past">
              <CardHead icon={<CalendarDays />} title="Past 7 days" />
              <WeekLine points={points} shown={date} onDay={open} />
            </Card>
            <WeightCard ahead fill={wide} />
          </div>
        </section>
      </div>
    </div>
  )
}

/** The window is wide enough for the two areas side by side; styles.css holds the same width. */
const WIDE = '(min-width: 1600px)'
function useWide() {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(WIDE)
      list.addEventListener('change', changed)
      return () => list.removeEventListener('change', changed)
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  )
}

function DayHead({ title, past = false }: { title: string; past?: boolean }) {
  return (
    <div className="fd-rings-top">
      <h2>{title}</h2>
      {past && <Button onClick={() => router.go({ dest: 'food' }, true)}>Back to today</Button>}
    </div>
  )
}

/**
 * What makes up the ring: the meals and the drinks, each in the order of the day with its own
 * sum, then the total. A yolo day's remainder counts with the meals.
 */
export function Eaten({
  data,
  date,
  yolo,
  rest,
  total,
}: {
  data: FoodData
  date: string
  yolo: number | null
  rest: number
  total: number
}) {
  const [open, setOpen] = useState<{ id: string } | { drink: DrinkKind } | 'yolo' | null>(null)
  const entries = entriesOn(data.entries, date)
  const rows = eatenRows(entries).reverse()
  const close = () => setOpen(null)
  const entry = open && typeof open === 'object' && 'id' in open ? open.id : null
  const opened = entries.find((e) => e.id === entry)
  const drinks =
    open && typeof open === 'object' && 'drink' in open
      ? entries.filter((e) => drinkKind(e) === open.drink)
      : []
  const sum = (list: typeof rows) => list.reduce((n, r) => n + r.kcal, 0)
  const judged = (e: FoodEntry) =>
    data.recipes.find((r) => r.id === e.recipe_id) ?? {
      title: e.name,
      kcal: e.kcal,
      slots: e.slot ? [e.slot] : null,
    }
  const at = (e: FoodEntry) => dayOrder(e, mealTypeOf(judged(e)))
  const eaten = [...rows].sort((a, b) => at(a.entry).localeCompare(at(b.entry)))
  const meals = eaten.filter((r) => !drinkKind(r.entry))
  const drunk = eaten.filter((r) => drinkKind(r.entry))
  const row = (r: (typeof eaten)[number]) => {
    const kind = drinkKind(r.entry)
    return (
      <FoodRow
        key={r.id}
        icon={
          kind ? <DrinkIcon kind={kind} /> : <MealIcon meal={judged(r.entry)} plain size={32} />
        }
        title={r.label}
        sub={about(entries.filter((e) => r.ids.includes(e.id)))}
        value={fmt(r.kcal)}
        onOpen={() => setOpen(kind ? { drink: kind } : { id: r.id })}
      />
    )
  }
  const section = (name: string, kcal: number, children: ReactNode) => (
    <div className="fd-section">
      <h3>
        <span>{name}</span>
        <span>{fmt(kcal)} kcal</span>
      </h3>
      <div className="sp-list fd-meals">{children}</div>
    </div>
  )
  const nothing = eaten.length === 0 && yolo === null
  return (
    <Card className="fd-eaten">
      <CardHead icon={<Utensils />} title="Eaten" tone="var(--block-yellow)" />
      {nothing && <p className="sp-label">Nothing yet.</p>}
      {(meals.length > 0 || yolo !== null) &&
        section(
          'Meals',
          sum(meals) + rest,
          <>
            {meals.map(row)}
            {yolo !== null && (
              <FoodRow
                icon={
                  <span className="mi mi-plain" style={{ '--mi': '32px' } as CSSProperties}>
                    <Utensils size={16} aria-hidden="true" />
                  </span>
                }
                title={rest ? 'Rest of the yolo day' : 'Yolo day'}
                sub={rest ? `${fmt(yolo)} in all` : undefined}
                value={rest ? fmt(rest) : undefined}
                onOpen={() => setOpen('yolo')}
              />
            )}
          </>,
        )}
      {drunk.length > 0 && section('Drinks', sum(drunk), drunk.map(row))}
      {!nothing && (
        <p className="fd-total">
          <span>Total</span>
          <strong>{fmt(total)} kcal</strong>
        </p>
      )}
      {opened && <EntryDialog key={opened.id} entry={opened} onClose={close} />}
      {drinks.length > 0 && <DrinkDialog entries={drinks} onClose={close} />}
      {open === 'yolo' && yolo !== null && <YoloDialog date={date} yolo={yolo} onClose={close} />}
    </Card>
  )
}

/** A drink's tile, with the icon its button has. */
function DrinkIcon({ kind }: { kind: DrinkKind }) {
  const Icon = DRINK_ICONS[kind]
  return (
    <span className="mi mi-plain" style={{ '--mi': '32px' } as CSSProperties} title="Drink">
      <Icon size={16} aria-hidden="true" />
    </span>
  )
}

/** How much of it, where that is not plain from the name: a size, or portions. */
function about(entries: FoodEntry[]) {
  const notes = [...new Set(entries.flatMap((e) => (e.note ? [e.note] : [])))]
  if (notes.length) return notes.join(', ')
  const n = entries.reduce((sum, e) => sum + e.portions, 0)
  return n === 1 || drinkKind(entries[0]!) ? '' : `${fmtPortions(n)} portions`
}
