import { useEffect } from 'react'
import { store as defaultStore, type Store, type Written } from './store'
import { defaultValueOf, relevantDefs, toNumber } from '../lib/fields'
import { containerPath } from '../lib/tree'
import { uuidv7 } from '../lib/uuid'
import { undoStack } from '../lib/undo'
import {
  autoWeekValue,
  ensureWeekOptions,
  isWeekAuto,
  weekAutoConfig,
  weekWrites,
  withWeekOverride,
  withoutWeekAuto,
} from '../lib/weekField'
import type { FieldDef, FieldValue, Item } from '../lib/types'

/**
 * Field automation: defaults of new tasks and the Week field's auto-fill. Every task row the
 * store writes passes through `onWritten`, so any path that creates a task or changes its dates
 * (task modal, calendar drag, recurrence) keeps Week in step without calling anything.
 */

const liveRows = <T extends { deleted_at: number | null }>(rows: T[]) =>
  rows.filter((r) => r.deleted_at === null)

const isEmpty = (v: FieldValue | undefined) =>
  !v || v.deleted_at !== null || v.value === null || v.value === undefined || v.value === ''

/** Whether any field needs automation: auto-fill on, or a default for new tasks. */
const automated = (defs: FieldDef[]) =>
  defs.some((d) => d.deleted_at === null && (isWeekAuto(d) || defaultValueOf(d) !== undefined))

export function makeFieldAuto(
  store: Store,
  newId: () => string = uuidv7,
  undo: { push(label: string, run: () => Promise<void>, loud?: boolean): void } = undoStack,
) {
  const { db } = store

  /** The field defs that show on a task (its list's fields). */
  async function defsOf(item: Item): Promise<FieldDef[]> {
    const [containers, defs, locations, own] = await Promise.all([
      db.containers.toArray(),
      db.field_defs.toArray(),
      db.field_locations.toArray(),
      db.field_values.where('item_id').equals(item.id).toArray(),
    ])
    const scope = new Set([item.container_id, ...containerPath(containers, item.container_id)])
    const mine = new Set(liveRows(own).map((v) => v.field_def_id))
    return relevantDefs(liveRows(defs), scope, mine, new Set(), locations)
  }

  const valueRow = (
    itemId: string,
    defId: string,
    value: unknown,
    old?: FieldValue,
  ): FieldValue => {
    const t = store.now()
    return {
      item_id: itemId,
      field_def_id: defId,
      value,
      created_at: old?.created_at ?? t,
      updated_at: t,
      deleted_at: null,
    }
  }

  /** Adds week options the date needs (week 53) and returns the def as stored. */
  async function withWeekOption(def: FieldDef, item: Item): Promise<FieldDef> {
    if (autoWeekValue(def, item) !== undefined) return def
    const config = ensureWeekOptions(def, newId)
    if (config === null) return def
    return (await store.update('field_defs', def.id, { config })) ?? def
  }

  /** Brings the auto-filled Week of these tasks in line with their dates. */
  async function applyAutoWeek(itemIds: string[]): Promise<void> {
    for (const id of itemIds) {
      const item = await db.items.get(id)
      if (!item || item.deleted_at !== null) continue
      for (const d of await defsOf(item)) {
        if (!isWeekAuto(d)) continue
        const def = await withWeekOption(d, item)
        const old = await db.field_values.get([item.id, def.id])
        const cur = new Map<string, unknown>(old && !isEmpty(old) ? [[item.id, old.value]] : [])
        const w = weekWrites(def, [item], cur)
        if (w.length) await store.put('field_values', [valueRow(item.id, def.id, w[0]!.value, old)])
      }
    }
  }

  /** A new task gets its fields' defaults (where it has no value yet) and its automatic week. */
  async function applyNewTaskDefaults(itemId: string): Promise<void> {
    const item = await db.items.get(itemId)
    if (!item || item.deleted_at !== null) return
    const rows: FieldValue[] = []
    for (const def of await defsOf(item)) {
      const value = defaultValueOf(def)
      if (value === undefined) continue
      const old = await db.field_values.get([item.id, def.id])
      if (isEmpty(old)) rows.push(valueRow(item.id, def.id, value, old))
    }
    if (rows.length) await store.put('field_values', rows)
    await applyAutoWeek([item.id])
  }

  let pending = Promise.resolve()
  /** The store listener: new tasks get defaults, changed ones their automatic week. */
  function onWritten(written: Written[]) {
    const created: string[] = []
    const changed: string[] = []
    for (const w of written) {
      if (w.table !== 'items') continue
      const row = w.row as unknown as Item
      if (row.deleted_at !== null) continue
      ;(row.created_at === row.updated_at ? created : changed).push(row.id)
    }
    if (!created.length && !changed.length) return
    // One at a time, after the write that triggered it.
    pending = pending
      .then(async () => {
        if (!automated(await db.field_defs.toArray())) return
        for (const id of created) await applyNewTaskDefaults(id)
        await applyAutoWeek(changed)
      })
      .catch((e: unknown) => console.warn('field automation', e))
  }

  /** Starts listening; resolves the queue for tests through `settled`. */
  const start = () => store.subscribe(onWritten)
  const settled = () => pending

  /** Tasks that show the def: those of the lists where it lives. */
  async function tasksWith(def: FieldDef): Promise<Item[]> {
    const items = liveRows(await db.items.toArray())
    const containers = await db.containers.toArray()
    const locations = await db.field_locations.toArray()
    const values = liveRows(await db.field_values.toArray()).filter(
      (v) => v.field_def_id === def.id,
    )
    const has = new Set(values.map((v) => v.item_id))
    const paths = new Map<string, Set<string>>()
    return items.filter((i) => {
      let scope = paths.get(i.container_id)
      if (!scope) {
        scope = new Set([i.container_id, ...containerPath(containers, i.container_id)])
        paths.set(i.container_id, scope)
      }
      const own = has.has(i.id) ? new Set([def.id]) : new Set<string>()
      return relevantDefs([def], scope, own, new Set(), locations).length > 0
    })
  }

  /**
   * Turns Week auto-fill on: adds missing week options, keeps differing values as overrides and
   * fills the dated tasks that are empty or automatic. Resolves to the number of values written.
   */
  async function enableWeekAuto(defId: string): Promise<number> {
    let def = await db.field_defs.get(defId)
    if (!def) return 0
    const before = def.config
    const items = await tasksWith(def)
    const rows = liveRows(await db.field_values.toArray()).filter((v) => v.field_def_id === defId)
    const values = new Map<string, unknown>(rows.map((v) => [v.item_id, v.value]))
    const withOptions = ensureWeekOptions(def, newId)
    if (withOptions !== null) def = { ...def, config: withOptions }
    const config = weekAutoConfig(def, items, values)
    def = (await store.update('field_defs', defId, { config })) ?? def
    const writes = weekWrites(def, items, values)
    const old = new Map(rows.map((v) => [v.item_id, v]))
    if (writes.length) {
      await store.put(
        'field_values',
        writes.map((w) => valueRow(w.item_id, defId, w.value, old.get(w.item_id))),
      )
    }
    // One toast with Undo: the setting and every value it wrote go back as they were.
    const n = writes.length
    undo.push(
      `Week fills itself from task dates · ${n} task${n === 1 ? '' : 's'} updated`,
      async () => {
        const t = store.now()
        await store.update('field_defs', defId, { config: before })
        await store.put(
          'field_values',
          writes.map((w) => {
            const prev = old.get(w.item_id)
            return prev
              ? { ...prev, updated_at: t }
              : { ...valueRow(w.item_id, defId, null), deleted_at: t }
          }),
        )
      },
      true,
    )
    return n
  }

  /** Turns Week auto-fill off; every value stays. */
  async function disableWeekAuto(defId: string): Promise<void> {
    const def = await db.field_defs.get(defId)
    if (def) await store.update('field_defs', defId, { config: withoutWeekAuto(def) })
  }

  /** A value picked by hand: stored, and an override while auto-fill is on. */
  async function setFieldByHand(itemId: string, defId: string, value: unknown) {
    const def = await db.field_defs.get(defId)
    if (def && isWeekAuto(def)) {
      const item = await db.items.get(itemId)
      const auto = item ? autoWeekValue(def, item) : undefined
      // Picking the automatic week by hand changes nothing: it stays automatic.
      const manual = !(auto !== undefined && toNumber(auto) === toNumber(value))
      await store.update('field_defs', defId, { config: withWeekOverride(def, itemId, manual) })
    }
    await store.setFieldValue(itemId, defId, value)
  }

  /** "Use automatic week": drops the override and writes the computed week. */
  async function restoreAutomaticWeek(itemId: string, defId: string): Promise<void> {
    const def = await db.field_defs.get(defId)
    if (!def) return
    await store.update('field_defs', defId, { config: withWeekOverride(def, itemId, false) })
    await applyAutoWeek([itemId])
  }

  return {
    applyAutoWeek,
    applyNewTaskDefaults,
    enableWeekAuto,
    disableWeekAuto,
    setFieldByHand,
    restoreAutomaticWeek,
    start,
    settled,
  }
}

export const fieldAuto = makeFieldAuto(defaultStore)

let started = 0
/** Runs field automation while the app is open (mounted once in App). */
export function useFieldAutomation(): void {
  useEffect(() => {
    if (started++ > 0) return () => void started--
    const off = fieldAuto.start()
    return () => {
      started--
      off()
    }
  }, [])
}
