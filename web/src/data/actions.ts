import type { Store } from './store'
import { undoStack, type createUndo } from '../lib/undo'
import { descendantIds, planMove, type DropPlace } from '../lib/tree'
import { dateToToday } from '../lib/home'
import type { Container, Item } from '../lib/types'

type Undo = ReturnType<typeof createUndo>
export interface Dates {
  start_at: number | null
  due_at: number | null
}

/** User-level item and container operations. Each reversible one registers an undo entry. */
export function makeActions(store: Store, undo: Undo = undoStack) {
  const { db } = store
  const live = async () => (await db.containers.toArray()).filter((c) => c.deleted_at === null)

  async function createTask(containerId: string, name: string, dates?: Dates) {
    const item = await store.createItem({ container_id: containerId, name, ...dates })
    undo.push('Created task', async () => {
      await store.remove('items', item.id)
    })
    return item
  }

  async function setDates(id: string, to: Dates, label = 'Rescheduled') {
    const old = await db.items.get(id)
    if (!old) return
    await store.update('items', id, to)
    undo.push(label, async () => {
      await store.update('items', id, { start_at: old.start_at, due_at: old.due_at })
    })
  }

  /** Moves overdue tasks so they end today (one undo entry); returns how many moved. */
  async function moveToToday(ids: string[], now = store.now()): Promise<number> {
    const moved: Item[] = []
    for (const id of ids) {
      const old = await db.items.get(id)
      const to = old && old.deleted_at === null ? dateToToday(old, now) : null
      if (!old || !to) continue
      await store.update('items', id, to)
      moved.push(old)
    }
    if (moved.length === 0) return 0
    undo.push(
      moved.length === 1 ? 'Moved task to today' : `Moved ${moved.length} tasks to today`,
      async () => {
        for (const o of moved)
          await store.update('items', o.id, { start_at: o.start_at, due_at: o.due_at })
      },
    )
    return moved.length
  }

  const unschedule = (id: string) =>
    setDates(id, { start_at: null, due_at: null }, 'Unscheduled task')

  async function renameItem(id: string, name: string) {
    const n = name.trim()
    const old = await db.items.get(id)
    if (!n || !old || old.name === n) return
    await store.update('items', id, { name: n })
    undo.push('Renamed task', async () => {
      await store.update('items', id, { name: old.name })
    })
  }

  async function archiveItem(id: string) {
    await store.update('items', id, { archived: 1 })
    undo.push('Archived task', async () => {
      await store.update('items', id, { archived: 0 })
    })
  }

  async function deleteItem(id: string) {
    await store.remove('items', id)
    undo.push('Deleted task', async () => {
      await store.update('items', id, { deleted_at: null })
    })
  }

  async function moveItem(id: string, containerId: string) {
    const old = await db.items.get(id)
    if (!old || old.container_id === containerId) return
    await store.update('items', id, { container_id: containerId })
    undo.push('Moved task', async () => {
      await store.update('items', id, { container_id: old.container_id })
    })
  }

  async function duplicateItem(id: string): Promise<Item | undefined> {
    const src = await db.items.get(id)
    if (!src) return undefined
    const made = await store.createItem({
      container_id: src.container_id,
      name: src.name,
      parent_item_id: src.parent_item_id,
      start_at: src.start_at,
      due_at: src.due_at,
    })
    const copy = await store.update('items', made.id, {
      description: src.description,
      description_md: src.description_md,
      time_estimate_ms: src.time_estimate_ms,
    })
    undo.push('Duplicated task', async () => {
      await store.remove('items', made.id)
    })
    return copy
  }

  async function createChild(parentId: string, name: string, kind: 'folder' | 'list') {
    const c = await store.createContainer({ name, parent_id: parentId })
    const out = await store.update('containers', c.id, { source_kind: kind })
    undo.push(`Created ${kind}`, async () => {
      await store.remove('containers', c.id)
    })
    return out ?? c
  }

  async function renameContainer(id: string, name: string) {
    const n = name.trim()
    const old = await db.containers.get(id)
    if (!n || !old || old.name === n) return
    await store.update('containers', id, { name: n })
    undo.push('Renamed', async () => {
      await store.update('containers', id, { name: old.name })
    })
  }

  async function recolor(id: string, color: string) {
    const old = await db.containers.get(id)
    if (!old) return
    await store.update('containers', id, { color })
    undo.push('Changed colour', async () => {
      await store.update('containers', id, { color: old.color })
    })
  }

  async function setArchived(id: string, archived: boolean) {
    await store.update('containers', id, { archived: archived ? 1 : 0 })
    undo.push(archived ? 'Archived' : 'Unarchived', async () => {
      await store.update('containers', id, { archived: archived ? 0 : 1 })
    })
  }

  async function moveContainer(id: string, targetId: string, place: DropPlace): Promise<boolean> {
    const all = await live()
    const plan = planMove(all, id, targetId, place)
    if (plan === null) return false
    const before = new Map(all.map((c) => [c.id, c]))
    for (const p of plan)
      await store.update('containers', p.id, { parent_id: p.parent_id, position: p.position })
    undo.push('Moved', async () => {
      for (const p of plan) {
        const o = before.get(p.id)!
        await store.update('containers', p.id, { parent_id: o.parent_id, position: o.position })
      }
    })
    return true
  }

  async function deleteContainer(id: string) {
    const all = await live()
    const ids = [id, ...descendantIds(all, id)]
    const set = new Set(ids)
    const items = (await db.items.toArray()).filter(
      (i) => i.deleted_at === null && set.has(i.container_id),
    )
    for (const c of ids) await store.remove('containers', c)
    for (const i of items) await store.remove('items', i.id)
    undo.push('Deleted', async () => {
      for (const c of ids) await store.update('containers', c, { deleted_at: null })
      for (const i of items) await store.update('items', i.id, { deleted_at: null })
    })
  }

  async function duplicateContainer(id: string): Promise<Container | undefined> {
    const all = await live()
    const src = all.find((c) => c.id === id)
    if (!src) return undefined
    const made: string[] = []
    const mapItems: string[] = []
    const clone = async (c: Container, parent: string | null, name: string) => {
      const n = await store.createContainer({ name, parent_id: parent, color: c.color })
      const out = (await store.update('containers', n.id, { source_kind: c.source_kind })) ?? n
      made.push(n.id)
      const items = (await db.items.where('container_id').equals(c.id).toArray()).filter(
        (i) => i.deleted_at === null && !i.archived,
      )
      const ids = new Map<string, string>()
      for (const i of items.sort((a, b) => a.created_at - b.created_at)) {
        const k = await store.createItem({ container_id: n.id, name: i.name })
        ids.set(i.id, k.id)
        mapItems.push(k.id)
        await store.update('items', k.id, {
          description: i.description,
          description_md: i.description_md,
          time_estimate_ms: i.time_estimate_ms,
          parent_item_id: i.parent_item_id ? (ids.get(i.parent_item_id) ?? null) : null,
        })
      }
      for (const k of all.filter((x) => x.parent_id === c.id)) await clone(k, n.id, k.name)
      return out
    }
    const copy = await clone(src, src.parent_id, `${src.name} copy`)
    undo.push('Duplicated', async () => {
      for (const c of made) await store.remove('containers', c)
      for (const i of mapItems) await store.remove('items', i)
    })
    return copy
  }

  return {
    createTask,
    setDates,
    moveToToday,
    unschedule,
    renameItem,
    archiveItem,
    deleteItem,
    moveItem,
    duplicateItem,
    createChild,
    renameContainer,
    recolor,
    setArchived,
    moveContainer,
    deleteContainer,
    duplicateContainer,
  }
}

export type Actions = ReturnType<typeof makeActions>
