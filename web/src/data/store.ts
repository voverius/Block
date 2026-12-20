import type { Table } from 'dexie'
import { BlockDB, db as defaultDb } from './db'
import { planStart, runningEntries, stopEntry } from '../lib/timer'
import { rowKey } from '../lib/merge'
import { STATUSES, statusStamps } from '../lib/status'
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
    return tx(async () => {
      const t = db.tbl(table) as unknown as Table<{ id: string; updated_at: number }, string>
      const cur = await t.get(id)
      if (!cur) return undefined
      const next = { ...cur, ...patch, updated_at: now() } as unknown as TableMap[T]
      await writeRows(table, [next])
      return next
    })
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
                ? 'done'
                : x.closed
                  ? 'closed'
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
    container_id: string
    name: string
    parent_item_id?: string | null
    start_at?: number | null
    due_at?: number | null
  }): Promise<Item> {
    return tx(async () => {
      const t = now()
      const item: Item = {
        id: newId(),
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

  async function setStatus(id: string, status: Status) {
    const t = now()
    const next = await update('items', id, {
      status,
      ...statusStamps(status, t),
    })
    if (next && status === 'complete') for (const h of hooks.complete) await h(next)
    return next
  }

  /** Extension points owned by other modules, e.g. recurrence applies on completion. */
  const hooks = {
    complete: [] as ((item: Item) => Promise<void>)[],
    /** The timer rules (a stop under a minute is discarded) once tracking registers them. */
    timer: null as { start(itemId: string): Promise<unknown>; stop(): Promise<void> } | null,
  }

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
