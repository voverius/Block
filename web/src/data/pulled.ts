/**
 * How far this device has everything the server holds, under keys of its own: a tab of an older
 * version shares the database and moves `rev` on past rows of tables it does not know.
 */
import type { BlockDB } from './db'
import { showToast } from '../ui/controls/toastStore'

const REV = 'pulledRev'
const DB = 'pulledDb'

/** The revision of the last pull; undefined until this version has pulled everything once. */
export const pulledRev = (db: BlockDB) => db.getMeta<number>(REV)

/** The server's database the local copy is of; an older version may have been the last to say. */
export const pulledDb = async (db: BlockDB) =>
  (await db.getMeta<string>(DB)) ?? (await db.getMeta<string>('dbId'))

export async function setPulled(db: BlockDB, rev: number, dbId?: string): Promise<void> {
  // An older version goes on from here, open beside this one or after going back to it.
  for (const key of [REV, 'rev']) await db.setMeta(key, rev)
  if (dbId) for (const key of [DB, 'dbId']) await db.setMeta(key, dbId)
}

export class NotReady extends Error {}

/** Refuses a change of something the server may hold and this device has not been told of yet. */
export async function needPulled(db: BlockDB): Promise<void> {
  if ((await pulledRev(db)) !== undefined) return
  const text = 'Your settings are still loading'
  showToast({ text, tone: 'error' })
  throw new NotReady(text)
}
