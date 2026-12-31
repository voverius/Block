import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeStore, type Store } from './store'
import { makeWeighIns } from './weighIns'

let store: Store
let weighIns: ReturnType<typeof makeWeighIns>
let undo: () => Promise<void>
const listed = async () =>
  (await store.db.weigh_ins.toArray())
    .filter((w) => w.deleted_at === null)
    .map((w) => [w.date, w.kg])

beforeEach(async () => {
  store = makeStore(
    new BlockDB(`wi${Math.random()}`),
    () => 1,
    () => 'id',
  )
  weighIns = makeWeighIns(store, { push: (_label, run) => ((undo = run), 1) })
  await weighIns.add('2026-03-01', 80)
  await weighIns.add('2026-03-02', 79)
})

describe('a typed weigh-in', () => {
  it('is deleted, and Undo brings it back', async () => {
    await weighIns.remove('2026-03-01')
    expect(await listed()).toEqual([['2026-03-02', 79]])
    await undo()
    expect(await listed()).toEqual([
      ['2026-03-01', 80],
      ['2026-03-02', 79],
    ])
  })

  it('moves over another day’s, and Undo restores both', async () => {
    await weighIns.change('2026-03-01', '2026-03-02', 81)
    expect(await listed()).toEqual([['2026-03-02', 81]])
    await undo()
    expect(await listed()).toEqual([
      ['2026-03-01', 80],
      ['2026-03-02', 79],
    ])
  })

  it('moves to an empty day, and Undo empties it again', async () => {
    await weighIns.change('2026-03-01', '2026-03-03', 80.5)
    expect(await listed()).toEqual([
      ['2026-03-02', 79],
      ['2026-03-03', 80.5],
    ])
    await undo()
    expect(await listed()).toEqual([
      ['2026-03-01', 80],
      ['2026-03-02', 79],
    ])
  })
})
