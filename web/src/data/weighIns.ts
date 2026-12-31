/** Weigh-ins typed by hand: one a day, the day being the row's id. Each change can be undone. */
import { undoStack } from '../lib/undo'
import type { WeighInRow } from '../lib/types'
import { store as defaultStore, type Store } from './store'

interface Undo {
  push(label: string, run: () => Promise<void>, loud?: boolean): number
}

export function makeWeighIns(store: Store, undo: Undo = undoStack) {
  const { db, now } = store
  const row = (day: string, kg: number): WeighInRow => {
    const at = now()
    return { id: day, date: day, kg, created_at: at, updated_at: at, deleted_at: null }
  }
  /** Puts days back as they were; a day that had no row loses the one it got. */
  const restore = (days: string[], before: (WeighInRow | undefined)[]) => async () => {
    for (const [i, day] of days.entries()) {
      const was = before[i]
      if (was) await store.put('weigh_ins', [{ ...was, updated_at: now() }])
      else await store.remove('weigh_ins', day)
    }
  }

  const add = (day: string, kg: number) => store.put('weigh_ins', [row(day, kg)])

  /** Changes the weigh-in of `from`; on another day it moves there, over what that day had. */
  async function change(from: string, day: string, kg: number) {
    const days = day === from ? [day] : [from, day]
    const before = await db.weigh_ins.bulkGet(days)
    if (day !== from) await store.remove('weigh_ins', from)
    await add(day, kg)
    undo.push('Weight changed', restore(days, before), true)
  }

  async function remove(day: string) {
    const before = await db.weigh_ins.bulkGet([day])
    await store.remove('weigh_ins', day)
    undo.push('Weight deleted', restore([day], before), true)
  }

  return { add, change, remove }
}

export const weighIns = makeWeighIns(defaultStore)
