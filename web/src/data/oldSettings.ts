/** The settings as versions before 0.6 keep them: one row, `app`, with every setting in it. */
import type { Transaction } from 'dexie'
import { normalizeSettings, settingValues, splitSettings } from '../lib/settings'
import type { SettingRow } from '../lib/types'
import type { BlockDB } from './db'

const APP = 'app'
const QUEUED = `budget_settings|${APP}`
/** Meta: `app` as it was last taken over. */
const TAKEN = 'takenApp'
type Taken = Pick<SettingRow, 'created_at' | 'value'>

const rowOf = (from: SettingRow, id: string, value: unknown): SettingRow => ({
  id,
  value,
  created_at: from.created_at,
  updated_at: from.updated_at,
  deleted_at: null,
})
const entryOf = ({ id }: SettingRow) => ({
  k: `settings|${id}`,
  table: 'settings' as const,
  key: id,
})

/**
 * The upgrade: each setting becomes a row of its own, and so does the year list beside it, as
 * migration 0030 does on the server. What was waiting to be sent still waits, with the time it was
 * edited: all of it, since nothing here tells which setting had changed. `app` itself stays, for a
 * tab of the version before that is still open.
 */
export async function splitAppRow(tx: Transaction): Promise<void> {
  const [old, outbox] = [tx.table('budget_settings'), tx.table('outbox')]
  const split = {
    [APP]: splitSettings,
    year_list: (v: unknown) => (typeof v === 'string' ? { yearList: v } : {}),
  }
  for (const [id, fields] of Object.entries(split)) {
    const row = (await old.get(id)) as SettingRow | undefined
    const rows = Object.entries(row ? fields(row.value) : {}).map(([k, v]) => rowOf(row!, k, v))
    await tx.table('settings').bulkPut(rows)
    if (await outbox.get(`budget_settings|${id}`)) await outbox.bulkPut(rows.map(entryOf))
    await outbox.delete(`budget_settings|${id}`)
    if (row && id === APP) {
      await tx.table('meta').put({ key: TAKEN, value: row })
    } else await old.delete(id)
  }
}

/**
 * Before a push: a tab of the version before has changed a setting and queued the whole of `app`,
 * which no server reads any more. Only what it changed is taken over, as an edit of that time.
 */
export async function takeOldSettings(db: BlockDB): Promise<void> {
  if (!(await db.outbox.get(QUEUED))) return
  await db.transaction('rw', db.allTables(), async () => {
    const row = await db.budget_settings.get(APP)
    if (row) {
      const taken = await db.getMeta<Taken>(TAKEN)
      // That version keeps `created_at` of the row it changes: another one started from nothing.
      const was = taken?.created_at === row.created_at ? taken.value : {}
      const before = settingValues(normalizeSettings(was))
      const { timeZone, ...after } = settingValues(normalizeSettings(row.value))
      // It fills in a zone of its own where there was none.
      const chosen = (was as { timeZone?: unknown }).timeZone ? { ...after, timeZone } : after
      const rows: SettingRow[] = []
      for (const [id, value] of Object.entries(chosen)) {
        if (JSON.stringify(value) === JSON.stringify(before[id])) continue
        const here = await db.settings.get(id)
        if (!here || here.updated_at <= row.updated_at) rows.push(rowOf(row, id, value))
      }
      await db.settings.bulkPut(rows)
      await db.outbox.bulkPut(rows.map(entryOf))
      await db.setMeta(TAKEN, { created_at: row.created_at, value: row.value })
    }
    await db.outbox.delete(QUEUED)
  })
}
