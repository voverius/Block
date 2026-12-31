import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeSettings } from './settings'
import { setPulled } from './pulled'
import { dietAfterKeeping, makeFoodPlan } from './foodPlan'
import { createUndo } from '../lib/undo'
import { dietOn } from '../lib/dietDays'
import { addDays } from '../lib/food'

const TODAY = '2026-03-10'
const YESTERDAY = '2026-03-09'
let clock = 0
let store: Store
let undo: ReturnType<typeof createUndo>
let plan: ReturnType<typeof makeFoodPlan>

beforeEach(async () => {
  clock = new Date(2026, 2, 10, 9, 0).getTime()
  let n = 0
  store = makeStore(
    new BlockDB(`plan${Math.random()}`),
    () => clock++,
    () => `id${++n}`,
  )
  undo = createUndo()
  let m = 0
  plan = makeFoodPlan(store, undo, () => `p${++m}`)
  await setPulled(store.db, 1, 'a')
})

const rows = () => store.db.food_phases.toArray()
const settings = () => makeSettings(store).load()
const on = async (date: string) => dietOn(await rows(), date)
const diet = async (id: string) => (await settings()).diets.find((d) => d.id === id)!

describe('the settings it writes', () => {
  it('writes and queues only the rows it changes', async () => {
    await plan.maintain({ mode: 'maintain', kg: 70, by: null, band: 1, start: 70 }, null, [], TODAY)
    expect((await store.db.settings.toArray()).map((r) => r.id)).toEqual(['goal'])
    expect((await store.db.outbox.toArray()).map((e) => e.k)).toEqual(['settings|goal'])
  })

  it('takes a cleared goal away as a deleted row: the server takes no null value', async () => {
    const goal = { mode: 'maintain' as const, kg: 70, by: null, band: 1, start: 70 }
    await plan.maintain(goal, null, [], TODAY)
    await undo.undo()
    const [row] = await store.db.settings.toArray()
    expect(row).toMatchObject({ id: 'goal', value: goal })
    expect(row!.deleted_at).not.toBeNull()
    expect((await settings()).goal).toBeNull()
    await makeSettings(store).save({ goal })
    expect((await settings()).goal).toEqual(goal)
  })

  it('plans nothing while what the server holds is not here yet', async () => {
    await store.db.meta.delete('pulledRev')
    await plan.setFrom(TODAY, 'keto', TODAY)
    expect(await rows()).toEqual([])
    expect(await store.db.outbox.count()).toBe(0)
  })
})

describe('the diet', () => {
  it('takes one day or every day from here on, and Undo takes each back', async () => {
    await plan.setFrom(TODAY, 'keto', TODAY)
    await plan.setOnly(addDays(TODAY, 2), 'free', TODAY)
    expect((await on(addDays(TODAY, 2)))?.id).toBe('free')
    expect((await on(addDays(TODAY, 3)))?.id).toBe('keto')
    expect(await on(YESTERDAY)).toBeNull()
    await undo.undo()
    expect((await on(addDays(TODAY, 2)))?.id).toBe('keto')
    await undo.undo()
    expect(await on(TODAY)).toBeNull()
  })

  it('an edit counts from today, and Undo takes back the diet and its days', async () => {
    await plan.setFrom(YESTERDAY, 'keto', YESTERDAY)
    await plan.save({ ...(await diet('keto')), kcal: 1800 }, TODAY)
    expect([(await on(YESTERDAY))?.kcal, (await on(TODAY))?.kcal]).toEqual([2000, 1800])
    expect((await diet('keto')).kcal).toBe(1800)
    await undo.undo()
    expect((await on(TODAY))?.kcal).toBe(2000)
    expect((await diet('keto')).kcal).toBe(2000)
  })

  it('a new diet is kept without planning it', async () => {
    await plan.save({ ...(await diet('keto')), id: 'mine', name: 'Mine' }, TODAY)
    expect((await settings()).diets.map((d) => d.name).at(-1)).toBe('Mine')
    expect(await rows()).toEqual([])
  })

  it('a deleted diet in use gives way from today; the last one stays', async () => {
    await plan.setFrom(YESTERDAY, 'keto', YESTERDAY)
    await plan.remove('keto', 'free', TODAY)
    expect([(await on(YESTERDAY))?.id, (await on(TODAY))?.id]).toEqual(['keto', 'free'])
    expect((await settings()).diets.map((d) => d.id)).toEqual(['high_protein', 'free'])
    await plan.remove('high_protein', 'free', TODAY)
    await plan.remove('free', 'free', TODAY)
    expect((await settings()).diets.map((d) => d.id)).toEqual(['free'])
  })

  it('a suggested figure changes the running diet from today', async () => {
    await plan.setFrom(YESTERDAY, 'keto', YESTERDAY)
    await plan.useTarget(1750, TODAY)
    expect([(await on(YESTERDAY))?.kcal, (await on(TODAY))?.kcal]).toEqual([2000, 1750])
    expect((await diet('keto')).kcal).toBe(1750)
  })

  it('with no diet running the usual one takes the figure from today', async () => {
    await plan.useTarget(1750, TODAY)
    expect(await on(TODAY)).toMatchObject({ id: 'high_protein', kcal: 1750 })
    expect((await on(addDays(TODAY, 40)))?.kcal).toBe(1750)
  })
})

describe('starting to maintain', () => {
  const keep = { mode: 'maintain' as const, kg: 70, by: null, band: 1, start: 70 }
  const was = { mode: 'lose' as const, kg: 70, by: null, band: 1, start: 80 }
  const scale = [{ date: '2026-03-01', kg: 70 }]
  const goal = async () => (await settings()).goal

  it('sets the goal and eats for it, and one Undo takes both back', async () => {
    await plan.setFrom(YESTERDAY, 'keto', YESTERDAY)
    await makeSettings(store).save({ goal: was })
    await plan.maintain(keep, 2400, scale, TODAY)
    expect(await goal()).toEqual({ ...keep, before: 'keto' })
    expect([(await on(YESTERDAY))?.kcal, (await on(TODAY))?.kcal]).toEqual([2000, 2400])
    await undo.undo()
    expect(await goal()).toEqual(was)
    expect((await on(TODAY))?.kcal).toBe(2000)
    expect((await diet('keto')).kcal).toBe(2000)
  })

  it('takes a first goal back to none', async () => {
    await plan.maintain(keep, null, scale, TODAY)
    expect(await goal()).toEqual(keep)
    await undo.undo()
    expect(await goal()).toBeNull()
  })

  it('starts without a running diet, and leaves the plan alone while the burn is unknown', async () => {
    await plan.maintain(keep, null, scale, TODAY)
    expect(await rows()).toEqual([])
    await plan.maintain(keep, 2400, scale, TODAY)
    expect([(await on(TODAY))?.name, (await on(TODAY))?.kcal]).toEqual(['Maintain', 2400])
    expect((await diet('high_protein')).kcal).toBe(2000)
  })
})

describe('the Maintain diet', () => {
  const keep = { mode: 'maintain' as const, kg: 80, by: '2026-09-01', band: 1, start: 83 }
  const lose = { mode: 'lose' as const, kg: 75, by: '2026-09-01', band: 1, start: 83 }
  const named = async () => (await settings()).diets.filter((d) => d.name !== 'Maintain')
  const goalNow = async () => (await settings()).goal

  it('is its own diet: the named ones stay, the one before comes back, each undone at once', async () => {
    await plan.setFrom(YESTERDAY, 'keto', YESTERDAY)
    const before = await named()
    await plan.maintain(keep, 2300, [], TODAY)
    expect((await on(TODAY))?.name).toBe('Maintain')
    expect((await on(TODAY))?.kcal).toBe(2300)
    expect((await on(YESTERDAY))?.id).toBe('keto')
    expect(await goalNow()).toMatchObject({ before: 'keto', by: '2026-09-01' })
    await plan.maintain(keep, 1800, [], TODAY)
    expect((await on(TODAY))?.kcal).toBe(1800)
    expect((await settings()).diets.filter((d) => d.name === 'Maintain')).toHaveLength(1)
    expect((await goalNow())?.before).toBe('keto')
    expect(await named()).toEqual(before)
    await plan.aim(lose, TODAY)
    expect((await on(TODAY))?.id).toBe('keto')
    expect((await on(addDays(TODAY, 30)))?.id).toBe('keto')
    expect(await goalNow()).toEqual(lose)
    expect(await named()).toEqual(before)
    await undo.undo()
    expect((await on(TODAY))?.name).toBe('Maintain')
    await undo.undo()
    expect((await on(TODAY))?.kcal).toBe(2300)
    await undo.undo()
    expect((await on(TODAY))?.id).toBe('keto')
    expect((await settings()).diets).toEqual(before)
    expect(await goalNow()).toBeNull()
  })

  it('reuses a diet of that name, and remembers the running one under a one-day diet', async () => {
    await plan.save({ ...(await diet('keto')), id: 'mine', name: 'maintain' }, TODAY)
    await plan.setFrom(TODAY, 'high_protein', TODAY)
    await plan.setOnly(TODAY, 'free', TODAY)
    await plan.maintain(keep, 2300, [], TODAY)
    expect((await on(TODAY))?.id).toBe('mine')
    expect((await goalNow())?.before).toBe('high_protein')
  })
})

describe('the diet that comes back after maintaining', () => {
  const keep = { mode: 'maintain' as const, kg: 80, by: null, band: 1, start: 83 }

  it('is the one from before, another if that is gone, none unless Maintain runs', async () => {
    await plan.setFrom(YESTERDAY, 'keto', YESTERDAY)
    const coming = async (before: string) =>
      dietAfterKeeping((await settings()).diets, await rows(), TODAY, before)?.id
    expect(await coming('keto')).toBeUndefined()
    await plan.maintain(keep, 2300, [], TODAY)
    expect(await coming('keto')).toBe('keto')
    expect(await coming('gone')).toBe('high_protein')
  })
})

describe('saving a goal', () => {
  const was = { mode: 'lose' as const, kg: 80, by: '2026-09-01', band: 1, start: 83 }
  const next = { ...was, kg: 78, by: null }

  it('has one Undo that brings back exactly the former goal', async () => {
    await plan.setGoal(was, TODAY)
    await plan.setFrom(TODAY, 'keto', TODAY)
    const [days, size] = [await rows(), undo.size()]
    await plan.setGoal(next, TODAY)
    expect((await settings()).goal).toEqual(next)
    expect(undo.size()).toBe(size + 1)
    expect(await rows()).toEqual(days)
    expect((await undo.undo())?.label).toBe('Goal changed')
    expect((await settings()).goal).toEqual(was)
    expect(await rows()).toEqual(days)
  })

  it('brings back no goal where there was none, and says so loudly', async () => {
    const loud: boolean[] = []
    undo.subscribe((e) => e && loud.push(e.loud))
    await plan.setGoal(next, TODAY)
    expect(loud).toEqual([true])
    await undo.undo()
    expect((await settings()).goal).toBeNull()
  })

  it('leaves a running Maintain diet alone', async () => {
    await plan.maintain({ ...was, mode: 'maintain' }, 2300, [], TODAY)
    await plan.setGoal(was, TODAY)
    expect((await on(TODAY))?.id).toBe('maintain')
  })

  it('says nothing when the goal is as it was', async () => {
    await plan.setGoal(was, TODAY)
    const size = undo.size()
    await plan.setGoal({ ...was }, TODAY)
    expect(undo.size()).toBe(size)
  })
})
