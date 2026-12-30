import Dexie, { type Table } from 'dexie'
import { BlockDB, db as defaultDb } from './db'
import { planStart, runningEntries, stopEntry } from '../lib/timer'
import { rowKey } from '../lib/merge'
import { STATUSES, isClosed, statusStamps } from '../lib/status'
import { timeFlags } from '../lib/calendar'
import { uuidv7 } from '../lib/uuid'
import {
  KEY_COLUMNS,
  type Container,
  type FieldDef,
  type Item,
  type Status,
  type StatusDef,
  type TableMap,
  type TableName,
  type TimeEntry,
} from '../lib/types'

export type Store = ReturnType<typeof makeStore>

type IdTable = {
  [K in TableName]: 'id' extends (typeof KEY_COLUMNS)[K][number] ? K : never
}[TableName]

/** All local writes go through here: mirror table and outbox change in one transaction. */
/** A row a local write stored and queued for the server. */
export interface Written {
  table: TableName
  key: string
  row: Record<string, unknown>
}

export function makeStore(
  db: BlockDB = defaultDb,
  now: () => number = Date.now,
  newId: () => string = uuidv7,
) {
  const listeners = new Set<(written: Written[]) => void>()
  // Rows written since the last change event, handed to listeners (the sync keeps them in memory
  // so a page closing right after an edit can still send it).
  let written: Written[] = []
  const emit = () => {
    const w = written
    written = []
    listeners.forEach((l) => l(w))
  }

  async function tx<T>(fn: () => Promise<T>): Promise<T> {
    // Inside another write (`batch`) this joins its transaction, which reports the change.
    if (Dexie.currentTransaction) return db.transaction('rw', db.allTables(), fn)
    let out: T
    try {
      out = await db.transaction('rw', db.allTables(), fn)
    } catch (e) {
      written = []
      throw e
    }
    emit()
    return out
  }

  async function writeRows<T extends TableName>(table: T, rows: TableMap[T][]) {
    await db.tbl(table).bulkPut(rows)
    const keys = rows.map((r) => rowKey(table, r as unknown as Record<string, unknown>))
    await db.outbox.bulkPut(keys.map((key) => ({ k: `${table}|${key}`, table, key })))
    rows.forEach((row, i) =>
      written.push({ table, key: keys[i]!, row: row as unknown as Record<string, unknown> }),
    )
  }

  async function update<T extends IdTable>(
    table: T,
    id: string,
    patch: Partial<TableMap[T]>,
  ): Promise<TableMap[T] | undefined> {
    let before: Item | undefined
    const out = await tx(async () => {
      const t = db.tbl(table) as unknown as Table<{ id: string; updated_at: number }, string>
      const cur = await t.get(id)
      if (!cur) return undefined
      before = cur as unknown as Item
      // New clock times on an imported task's dates keep its "has a time" flags true.
      const flags = table === 'items' ? timeFlags(cur as never, patch as never) : {}
      const next = { ...cur, ...patch, ...flags, updated_at: now() } as unknown as TableMap[T]
      await writeRows(table, [next])
      return next
    })
    // A task's dates changed here (not by a sync): owners such as recurrence react.
    const p = patch as Partial<Item>
    if (table === 'items' && out && before && ('start_at' in p || 'due_at' in p))
      for (const h of hooks.dates) await h(before, out as unknown as Item)
    return out
  }

  async function remove(table: IdTable, id: string) {
    const t = now()
    await update(table, id, { deleted_at: t } as never)
  }

  async function siblingPosition(parent: string | null): Promise<number> {
    const all = await db.containers.toArray()
    return (
      all.filter((c) => c.parent_id === parent).reduce((m, c) => Math.max(m, c.position), 0) + 1
    )
  }

  async function createContainer(p: {
    name: string
    parent_id: string | null
    color?: string | null
  }): Promise<Container> {
    return tx(async () => {
      const t = now()
      const c: Container = {
        id: newId(),
        parent_id: p.parent_id,
        name: p.name,
        color: p.color ?? null,
        position: await siblingPosition(p.parent_id),
        archived: 0,
        source_kind: p.parent_id === null ? 'space' : null,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }
      await writeRows('containers', [c])
      return c
    })
  }

  /** Gives a container Block's own four statuses (the owner's set everywhere), or copies `from`. */
  async function seedStatuses(containerId: string, from?: StatusDef[]): Promise<string[]> {
    return tx(async () => {
      const t = now()
      const defs =
        from ??
        STATUSES.map((x, position) => ({
          name: x.label,
          color: x.color,
          type:
            position === 0
              ? 'open'
              : x.key === 'complete'
                ? 'closed'
                : x.closed
                  ? 'done'
                  : 'custom',
          position,
        }))
      const rows: StatusDef[] = defs.map((d) => ({
        id: newId(),
        container_id: containerId,
        name: d.name,
        color: d.color,
        type: d.type,
        position: d.position,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }))
      await writeRows('statuses', rows)
      return rows.map((r) => r.id)
    })
  }

  async function createItem(p: {
    /** A caller-chosen id, so the UI can name the task before the save finishes. */
    id?: string
    container_id: string
    name: string
    parent_item_id?: string | null
    start_at?: number | null
    due_at?: number | null
  }): Promise<Item> {
    return tx(async () => {
      const t = now()
      const item: Item = {
        id: p.id ?? newId(),
        container_id: p.container_id,
        parent_item_id: p.parent_item_id ?? null,
        name: p.name,
        description: null,
        description_md: null,
        status: 'todo',
        source_status: null,
        start_at: p.start_at ?? null,
        due_at: p.due_at ?? null,
        time_estimate_ms: null,
        position: t,
        archived: 0,
        closed_at: null,
        done_at: null,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }
      await writeRows('items', [item])
      return item
    })
  }

  /**
   * Sets a status and stamps it; a finished status runs the completion hooks. `from` is the task
   * before a move between two finished statuses (Done to Closed): the hooks then see where it was.
   */
  async function setStatus(id: string, status: Status, from?: Item) {
    const t = now()
    const next = await update('items', id, {
      status,
      ...statusStamps(status, t),
    })
    // Any finished status (Closed or Done): the recurrence decides by its "When".
    if (next && isClosed(status)) for (const h of hooks.complete) await h(next, from)
    return next
  }

  /** Extension points owned by other modules, e.g. recurrence applies on completion. */
  const hooks = {
    complete: [] as ((item: Item, from?: Item) => Promise<void>)[],
    /** A task's dates were written locally: the task before and after. */
    dates: [] as ((before: Item, after: Item) => Promise<void>)[],
    /** The timer rules (a stop under a minute is discarded) once tracking registers them. */
    timer: null as { start(itemId: string): Promise<unknown>; stop(): Promise<void> } | null,
  }

  /**
   * Runs several writes as one: all or nothing, one change event and one redraw. `fn` may only
   * wait for this database.
   */
  const batch = <T>(fn: () => Promise<T>): Promise<T> => tx(fn)

  async function put<T extends TableName>(table: T, rows: TableMap[T][]) {
    await tx(() => writeRows(table, rows))
  }

  /** Writes rows of several tables in one transaction (one change event), e.g. a subtree. */
  async function putAll(groups: { [K in TableName]?: TableMap[K][] }) {
    await tx(async () => {
      for (const [table, rows] of Object.entries(groups) as [TableName, never[]][]) {
        if (rows.length) await writeRows(table, rows)
      }
    })
  }

  async function addTag(itemId: string, rawName: string) {
    const name = rawName.trim()
    if (!name) return
    await tx(async () => {
      const t = now()
      let tag = await db.tags.where('name').equals(name).first()
      if (!tag) {
        tag = {
          id: newId(),
          name,
          color_fg: null,
          color_bg: null,
          created_at: t,
          updated_at: t,
          deleted_at: null,
        }
        await writeRows('tags', [tag])
      } else if (tag.deleted_at !== null) {
        tag = { ...tag, deleted_at: null, updated_at: t }
        await writeRows('tags', [tag])
      }
      const old = await db.item_tags.get([itemId, tag.id])
      await writeRows('item_tags', [
        {
          item_id: itemId,
          tag_id: tag.id,
          created_at: old?.created_at ?? t,
          updated_at: t,
          deleted_at: null,
        },
      ])
    })
  }

  async function removeTag(itemId: string, tagId: string) {
    await tx(async () => {
      const old = await db.item_tags.get([itemId, tagId])
      if (old) await writeRows('item_tags', [{ ...old, deleted_at: now(), updated_at: now() }])
    })
  }

  async function setFieldValue(itemId: string, defId: string, value: unknown) {
    await tx(async () => {
      const t = now()
      const old = await db.field_values.get([itemId, defId])
      await writeRows('field_values', [
        {
          item_id: itemId,
          field_def_id: defId,
          value,
          created_at: old?.created_at ?? t,
          updated_at: t,
          deleted_at: null,
        },
      ])
    })
  }

  async function createFieldDef(p: {
    container_id: string | null
    name: string
    type: string
    config: unknown
  }): Promise<FieldDef> {
    return tx(async () => {
      const t = now()
      const def: FieldDef = {
        id: newId(),
        ...p,
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }
      await writeRows('field_defs', [def])
      return def
    })
  }

  async function createChecklist(itemId: string, name: string): Promise<string> {
    const id = newId()
    await tx(async () => {
      const t = now()
      await writeRows('checklists', [
        {
          id,
          item_id: itemId,
          name,
          position: t,
          created_at: t,
          updated_at: t,
          deleted_at: null,
        },
      ])
    })
    return id
  }

  async function addComment(itemId: string, text: string) {
    const body = text.trim()
    if (!body) return
    await tx(async () => {
      const t = now()
      await writeRows('comments', [
        {
          id: newId(),
          item_id: itemId,
          parent_comment_id: null,
          author: 'You',
          text: body,
          rich: null,
          resolved: 0,
          created_at: t,
          updated_at: t,
          deleted_at: null,
        },
      ])
    })
  }

  async function createChecklistItem(checklistId: string, name: string, parentId: string | null) {
    await tx(async () => {
      const t = now()
      await writeRows('checklist_items', [
        {
          id: newId(),
          checklist_id: checklistId,
          parent_id: parentId,
          name,
          resolved: 0,
          position: t,
          created_at: t,
          updated_at: t,
          deleted_at: null,
        },
      ])
    })
  }

  async function addManualEntry(itemId: string, start: number, end: number): Promise<TimeEntry> {
    return tx(async () => {
      const t = now()
      const e: TimeEntry = {
        id: newId(),
        item_id: itemId,
        start_at: start,
        end_at: end,
        duration_ms: Math.max(0, end - start),
        description: null,
        billable: 0,
        source: 'manual',
        created_at: t,
        updated_at: t,
        deleted_at: null,
      }
      await writeRows('time_entries', [e])
      return e
    })
  }

  async function editEntry(id: string, start: number, end: number | null) {
    await update('time_entries', id, {
      start_at: start,
      end_at: end,
      duration_ms: end === null ? null : Math.max(0, end - start),
    })
  }

  async function startTimer(itemId: string) {
    if (hooks.timer) return void (await hooks.timer.start(itemId))
    await tx(async () => {
      const all = (await db.time_entries.toArray()).filter((e) => e.end_at === null)
      const plan = planStart(all, itemId, now(), newId())
      const rows = [...plan.stop, ...(plan.start ? [plan.start] : [])]
      if (rows.length) await writeRows('time_entries', rows)
    })
  }

  async function stopTimer() {
    if (hooks.timer) return hooks.timer.stop()
    await tx(async () => {
      const all = (await db.time_entries.toArray()).filter((e) => e.end_at === null)
      const rows = runningEntries(all).map((e) => stopEntry(e, now()))
      if (rows.length) await writeRows('time_entries', rows)
    })
  }

  return {
    db,
    now,
    subscribe: (fn: (written: Written[]) => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    hooks,
    batch,
    put,
    putAll,
    update,
    remove,
    createContainer,
    seedStatuses,
    createItem,
    setStatus,
    addTag,
    removeTag,
    setFieldValue,
    createFieldDef,
    createChecklist,
    createChecklistItem,
    addComment,
    addManualEntry,
    editEntry,
    startTimer,
    stopTimer,
  }
}

export const store = makeStore()
