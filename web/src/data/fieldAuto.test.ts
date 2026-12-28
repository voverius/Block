import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeFieldAuto } from './fieldAuto'
import { setZone } from '../lib/zone'
import { createUndo } from '../lib/undo'

let n = 0
let store: Store
let auto: ReturnType<typeof makeFieldAuto>
let list: string

const DEC_1 = Date.parse('2026-12-01T15:00:00Z') // ISO week 49 -> orderindex 48
const NOV_15 = Date.parse('2026-11-15T10:00:00Z') // ISO week 46 -> orderindex 45
const DEC_29 = Date.parse('2026-12-29T09:00:00Z') // ISO week 53

const weekConfig = () => ({
  default: 0,
  options: Array.from({ length: 52 }, (_, i) => ({
    id: `w${i + 1}`,
    name: `${i + 1}`,
    orderindex: i,
  })),
})
const value = async (item: string, def: string) =>
  (await store.db.field_values.get([item, def]))?.value

beforeEach(async () => {
  n += 1
  setZone('Europe/Madrid')
  let id = 0
  let clock = 1_000
  store = makeStore(
    new BlockDB(`fieldauto-${n}`),
    () => ++clock,
    () => `id${++id}`,
  )
  auto = makeFieldAuto(store, () => `opt${++id}`)
  const space = await store.createContainer({ name: 'Life', parent_id: null })
  list = (await store.createContainer({ name: 'Gym', parent_id: space.id })).id
})

async function weekDef() {
  return store.createFieldDef({
    container_id: list,
    name: 'Week',
    type: 'drop_down',
    config: weekConfig(),
  })
}

describe('week auto-fill', () => {
  it('enabling fills empty dated tasks, keeps differing values as overrides', async () => {
    const def = await weekDef()
    const a = await store.createItem({ container_id: list, name: 'Gym', start_at: DEC_1 })
    const b = await store.createItem({ container_id: list, name: 'Gym', start_at: DEC_1 })
    const c = await store.createItem({ container_id: list, name: 'Gym' })
    await store.setFieldValue(b.id, def.id, 30)
    expect(await auto.enableWeekAuto(def.id)).toBe(1)
    expect(await value(a.id, def.id)).toBe(48)
    expect(await value(b.id, def.id)).toBe(30)
    expect(await value(c.id, def.id)).toBeUndefined()
    const cfg = (await store.db.field_defs.get(def.id))!.config as {
      options: unknown[]
      autofill: { manual: string[] }
    }
    expect(cfg.options).toHaveLength(53)
    expect(cfg.autofill.manual).toEqual([b.id])
  })

  it('follows date changes made anywhere through the store', async () => {
    const def = await weekDef()
    const a = await store.createItem({ container_id: list, name: 'Gym', start_at: DEC_1 })
    await auto.enableWeekAuto(def.id)
    const off = auto.start()
    await store.update('items', a.id, { start_at: NOV_15 })
    await auto.settled()
    expect(await value(a.id, def.id)).toBe(45)
    await store.update('items', a.id, { start_at: DEC_29 })
    await auto.settled()
    const cfg = (await store.db.field_defs.get(def.id))!.config as {
      options: { name: string; orderindex: number }[]
    }
    const w53 = cfg.options.find((o) => o.name === '53')!
    expect(await value(a.id, def.id)).toBe(w53.orderindex)
    off()
  })

  it('fills a new task created in the list', async () => {
    const def = await weekDef()
    await auto.enableWeekAuto(def.id)
    const off = auto.start()
    const t = await store.createItem({ container_id: list, name: 'Gym', start_at: NOV_15 })
    await auto.settled()
    expect(await value(t.id, def.id)).toBe(45)
    off()
  })

  it('a manual pick survives date changes until "Use automatic week"', async () => {
    const def = await weekDef()
    const a = await store.createItem({ container_id: list, name: 'Gym', start_at: DEC_1 })
    await auto.enableWeekAuto(def.id)
    const off = auto.start()
    await auto.setFieldByHand(a.id, def.id, 3)
    await store.update('items', a.id, { start_at: NOV_15 })
    await auto.settled()
    expect(await value(a.id, def.id)).toBe(3)
    await auto.restoreAutomaticWeek(a.id, def.id)
    expect(await value(a.id, def.id)).toBe(45)
    off()
  })

  it('picking the computed week by hand stays automatic', async () => {
    const def = await weekDef()
    const a = await store.createItem({ container_id: list, name: 'Gym', start_at: DEC_1 })
    await auto.enableWeekAuto(def.id)
    await auto.setFieldByHand(a.id, def.id, 48)
    const cfg = (await store.db.field_defs.get(def.id))!.config as {
      autofill: { manual: string[] }
    }
    expect(cfg.autofill.manual).toEqual([])
  })

  it('does nothing while auto-fill is off', async () => {
    const def = await weekDef()
    const off = auto.start()
    const t = await store.createItem({ container_id: list, name: 'Gym', start_at: NOV_15 })
    await auto.settled()
    expect(await value(t.id, def.id)).toBeUndefined()
    off()
  })
})

describe('turning auto-fill on, then Undo', () => {
  it('restores the setting and every value it wrote', async () => {
    const undo = createUndo()
    const a2 = makeFieldAuto(store, () => 'x', undo)
    const def = await weekDef()
    const a = await store.createItem({ container_id: list, name: 'Gym', start_at: DEC_1 })
    const b = await store.createItem({ container_id: list, name: 'Gym', start_at: NOV_15 })
    await store.setFieldValue(b.id, def.id, 10)
    const before = (await store.db.field_defs.get(def.id))!.config
    expect(await a2.enableWeekAuto(def.id)).toBe(1)
    expect(await value(a.id, def.id)).toBe(48)
    expect((await undo.undo())?.label).toMatch(/1 task updated/)
    expect((await store.db.field_defs.get(def.id))!.config).toEqual(before)
    expect((await store.db.field_values.get([a.id, def.id]))!.deleted_at).not.toBeNull()
    expect(await value(b.id, def.id)).toBe(10)
  })
})

describe('defaults', () => {
  it('a new task in the list gets the default option; other lists do not', async () => {
    const def = await store.createFieldDef({
      container_id: list,
      name: 'Kind',
      type: 'drop_down',
      config: {
        default: 1,
        default_option_id: 'b',
        options: [
          { id: 'a', name: 'A', orderindex: 0 },
          { id: 'b', name: 'B', orderindex: 7 },
        ],
      },
    })
    const other = await store.createContainer({ name: 'Other', parent_id: null })
    const off = auto.start()
    const t = await store.createItem({ container_id: list, name: 'x' })
    const u = await store.createItem({ container_id: other.id, name: 'y' })
    await auto.settled()
    expect(await value(t.id, def.id)).toBe(7)
    expect(await value(u.id, def.id)).toBeUndefined()
    off()
  })

  it('ignores the imported `default` key', async () => {
    const def = await store.createFieldDef({
      container_id: list,
      name: 'Kind',
      type: 'drop_down',
      config: { default: 0, options: [{ id: 'a', name: 'A', orderindex: 0 }] },
    })
    const off = auto.start()
    const t = await store.createItem({ container_id: list, name: 'x' })
    await auto.settled()
    expect(await value(t.id, def.id)).toBeUndefined()
    off()
  })
})
