/** A screen's tables, and whether all of them have been read. */
import { useShared } from '../lib/sharedLive'
import { db } from '../data/db'
import type { TableMap, TableName } from '../lib/types'

/** A table not read yet: it reads as empty and is told apart from an empty one by identity. */
const PENDING: never[] = []

export const useRows = <T extends TableName>(name: T) =>
  useShared<TableMap[T][]>(`rows:${name}`, () => db.tbl(name).toArray(), PENDING)

/** No form may copy from a table, and no tap may write from one, before this is true. */
export const loaded = (tables: object) => !Object.values(tables).includes(PENDING)
