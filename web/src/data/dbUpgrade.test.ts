import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { BlockDB } from './db'

it('upgrading to the routines schema makes the next pull start from 0', async () => {
  const name = `up${Math.random()}`
  const old = new Dexie(name)
  old.version(13).stores({ meta: 'key' })
  await old.open()
  await old.table('meta').put({ key: 'rev', value: 500 })
  old.close()
  const db = new BlockDB(name)
  await db.open()
  expect(await db.getMeta<number>('rev')).toBe(0)
  db.close()
})
