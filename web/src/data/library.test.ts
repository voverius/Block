import 'fake-indexeddb/auto'
import { beforeEach, expect, it } from 'vitest'
import { BlockDB } from './db'
import { makeLibrary } from './library'
import { makeStore } from './store'

let db: BlockDB
let library: ReturnType<typeof makeLibrary>
let clock = 0
beforeEach(() => {
  db = new BlockDB(`library${Math.random()}`)
  clock = 1000
  library = makeLibrary(makeStore(db, () => ++clock))
})
const queue = async () =>
  (await db.title_marks.toArray())
    .filter((m) => m.queue_pos !== null)
    .sort((a, b) => a.queue_pos! - b.queue_pos!)
    .map((m) => m.title_id)

it('queues books at the end and moves them between others', async () => {
  for (const id of ['a', 'b', 'c']) await library.enqueue(id)
  expect(await queue()).toEqual(['a', 'b', 'c'])
  await library.move('c', 'a', 'b')
  expect(await queue()).toEqual(['a', 'c', 'b'])
  await library.move('b', undefined, 'a')
  expect(await queue()).toEqual(['b', 'a', 'c'])
  const undo = await library.move('b', 'c', undefined)
  expect(await queue()).toEqual(['a', 'c', 'b'])
  await undo()
  expect(await queue()).toEqual(['b', 'a', 'c'])
})

it('undoes one mark without touching the others, and syncs both writes', async () => {
  await library.mark('a', { snoozed_at: 3 })
  const undo = await library.mark('a', { dismissed_at: 9 })
  await undo()
  expect(await db.title_marks.get('a')).toMatchObject({ snoozed_at: 3, dismissed_at: null })
  expect((await db.outbox.toArray()).map((o) => o.k)).toEqual(['title_marks|a'])
})

it('saves settings over the stored ones', async () => {
  await library.saveSettings({ minRating: 3.9 })
  const undo = await library.saveSettings({ window: 1 })
  const value = async () => (await db.library_state.get('settings'))!.value
  expect(await value()).toMatchObject({ minRating: 3.9, window: 1 })
  await undo()
  expect(await value()).toMatchObject({ minRating: 3.9, window: 8 })
})
