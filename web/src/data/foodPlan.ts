/** Diet actions: the kept diets (a setting) and the days they are planned on. */
import { store as defaultStore, type Store } from './store'
import { makeSettings } from './settings'
import { needPulled, NotReady } from './pulled'
import { undoStack } from '../lib/undo'
import { uuidv7 } from '../lib/uuid'
import {
  dietOn,
  removeDiet,
  saveDiet,
  setFromHere,
  OPEN_DAYS,
  setOnlyDay,
  type PlanContext,
  type PlanRow,
} from '../lib/dietDays'
import { settingsOf } from '../lib/settings'
import { atCalories, DIET_COLOURS, type Diet } from '../lib/targets'
import { addDays } from '../lib/food'
import { normalizeGoal, type Goal } from '../lib/goal'
import type { WeighIn } from '../lib/progress'

/** The diet that maintaining eats; the owner's own of that name serves. */
const KEEP = { id: 'maintain', name: 'Maintain' }
const keptIn = (diets: Diet[]) =>
  diets.find((d) => d.id === KEEP.id) ??
  diets.find((d) => d.name.trim().toLowerCase() === KEEP.name.toLowerCase())

/** The diet that runs on, past anything planned by the day. */
const runningOn = (rows: PlanRow[], today: string) =>
  (dietOn(rows, addDays(today, OPEN_DAYS / 10)) ?? dietOn(rows, today))?.id

/** The diet that runs again once a goal to lose or build follows Maintain; none otherwise. */
export function dietAfterKeeping(
  diets: Diet[],
  rows: PlanRow[],
  today: string,
  before: string | undefined,
) {
  const kept = keptIn(diets)
  if (!kept || runningOn(rows, today) !== kept.id) return undefined
  return diets.find((d) => d.id === before) ?? diets.find((d) => d.id !== kept.id)
}

interface Undo {
  push(label: string, run: () => Promise<void>, loud?: boolean): number
}

interface Change {
  diets?: Diet[]
  goal?: Goal | null
  rows: PlanRow[]
}

export function makeFoodPlan(
  store: Store = defaultStore,
  undo: Undo = undoStack,
  newId: () => string = uuidv7,
) {
  const { db, now } = store

  let queue: Promise<unknown> = Promise.resolve()
  function serial<T>(fn: () => Promise<T>): Promise<T> {
    const out = queue.then(fn)
    queue = out.catch(() => undefined)
    return out
  }

  const current = async () => settingsOf(await db.settings.toArray())

  /** The diet's days and the settings that go with them, as one write. */
  const write = ({ rows, ...patch }: Change) =>
    store.batch(async () => {
      await store.putAll({ food_phases: rows })
      if (Object.keys(patch).length) await makeSettings(store, now).save(patch)
    })

  /** Writes one change to the diet, with one Undo for all of it. */
  const change = (
    today: string,
    make: (diets: Diet[], rows: PlanRow[], ctx: PlanContext, goal: Goal | null) => Change,
  ) =>
    serial(async () => {
      // The toast says why, as with any other setting.
      try {
        await needPulled(db)
      } catch (e) {
        if (e instanceof NotReady) return
        throw e
      }
      const was = await current()
      const phases = await db.food_phases.toArray()
      const next = make(was.diets, phases, { today, now: now(), newId }, was.goal)
      if (!next.diets && !('goal' in next) && !next.rows.length) return
      await write(next)
      undo.push(
        'goal' in next ? 'Goal changed' : 'Diet changed',
        () =>
          serial(() => {
            const t = now()
            return write({
              ...(next.diets && { diets: was.diets }),
              ...('goal' in next && { goal: was.goal }),
              rows: next.rows.map((r) => {
                const old = phases.find((p) => p.id === r.id)
                return old ? { ...old, updated_at: t } : { ...r, deleted_at: t, updated_at: t }
              }),
            })
          }),
        true,
      )
    })

  const planned = (set: typeof setOnlyDay, date: string, id: string, today: string) =>
    change(today, (diets, rows, ctx) => {
      const diet = diets.find((d) => d.id === id)
      return { rows: diet ? set(rows, date, diet, ctx) : [] }
    })

  /** One day on this diet. */
  const setOnly = (date: string, id: string, today: string) => planned(setOnlyDay, date, id, today)
  /** This diet from the day on. */
  const setFrom = (date: string, id: string, today: string) => planned(setFromHere, date, id, today)

  const edited = (diets: Diet[], diet: Diet, rows: PlanRow[], ctx: PlanContext): Change => ({
    diets: diets.some((d) => d.id === diet.id)
      ? diets.map((d) => (d.id === diet.id ? diet : d))
      : [...diets, diet],
    rows: saveDiet(rows, diet, ctx),
  })

  /** A new or changed diet; its days from today on follow. */
  const save = (diet: Diet, today: string) =>
    change(today, (diets, rows, ctx) => edited(diets, diet, rows, ctx))

  /** Drops a diet; from today its days take `instead`. The last diet stays. */
  const remove = (id: string, instead: string, today: string) =>
    change(today, (diets, rows, ctx) => {
      const other = diets.find((d) => d.id === instead && d.id !== id)
      if (!other) return { rows: [] }
      return { diets: diets.filter((d) => d.id !== id), rows: removeDiet(rows, id, other, ctx) }
    })

  /** New calories for the running diet; with none running the usual one starts at them. */
  const useTarget = (kcal: number, today: string, scale: WeighIn[] = []) =>
    change(today, (diets, rows, ctx) => {
      const running = diets.find((d) => d.id === dietOn(rows, today)?.id)
      const diet = atCalories(running ?? diets[0]!, kcal, scale, today)
      const out = edited(diets, diet, rows, ctx)
      return running ? out : { ...out, rows: setFromHere(rows, today, diet, ctx) }
    })

  /**
   * The goal to hold, and from today the Maintain diet at the calories that hold it; the other
   * diets stay as they are. Unknown calories change the goal alone.
   */
  const maintain = (goal: Goal, kcal: number | null, scale: WeighIn[], today: string) =>
    change(today, (diets, rows, ctx, was) => {
      const kept = keptIn(diets)
      const running = runningOn(rows, today)
      const before = kept && running === kept.id ? was?.before : running
      const next: Goal = { ...goal, ...(before && { before }) }
      if (kcal === null) return { goal: next, rows: [] }
      const like = diets.find((d) => d.id === running) ?? diets[0]!
      const own = kept ?? { ...like, ...KEEP, colour: DIET_COLOURS[3]! }
      const diet = atCalories(own, kcal, scale, today)
      const saved = edited(diets, diet, rows, ctx)
      const written = new Map(saved.rows.map((r) => [r.id, r]))
      const after = [...rows.filter((r) => !written.has(r.id)), ...saved.rows]
      for (const row of setFromHere(after, today, diet, ctx)) written.set(row.id, row)
      return { goal: next, diets: saved.diets, rows: [...written.values()] }
    })

  /** A goal to lose or build after maintaining: the diet from before runs again from today. */
  const aim = (goal: Goal, today: string) =>
    change(today, (diets, rows, ctx, was) => {
      const back = dietAfterKeeping(diets, rows, today, was?.before)
      return { goal, rows: back ? setFromHere(rows, today, back, ctx) : [] }
    })

  /** A changed goal to lose or build; the diet days stay as they are. */
  const setGoal = (goal: Goal, today: string) =>
    change(today, (_diets, _rows, _ctx, was) =>
      JSON.stringify(normalizeGoal(goal)) === JSON.stringify(was)
        ? { rows: [] }
        : { goal, rows: [] },
    )

  return { setOnly, setFrom, save, remove, useTarget, maintain, aim, setGoal }
}

export const foodPlan = makeFoodPlan()
