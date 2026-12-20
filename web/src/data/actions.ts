import type { Store } from './store'
import { undoStack, type createUndo } from '../lib/undo'
import { containerPath, descendantIds, planMove, type DropPlace } from '../lib/tree'
import { dateToToday } from '../lib/home'
import { dayName, monthName } from '../lib/dates'
import { wouldCycle } from '../lib/subtasks'
import { closingStatusName, mapStatus, rowsForPath, statusLabel } from '../lib/status'
import { dropStatus } from '../lib/listDnd'
import type { Applied, Pending } from '../lib/slash'
import type { Container, Item, Status, View } from '../lib/types'
import { uuidv7 } from '../lib/uuid'

type Undo = ReturnType<typeof createUndo>

/** Ids of every subtask below `id`, at any depth. */
function subtree(all: Item[], id: string): Set<string> {
  const below = new Set<string>()
  const walk = (pid: string) => {
    for (const k of all) {
      if (k.parent_item_id === pid && !below.has(k.id) && k.id !== id) {
        below.add(k.id)
        walk(k.id)
      }
    }
  }
  walk(id)
  return below
}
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
    const name = (await db.items.get(id))?.name
    await store.remove('items', id)
    undo.push(name ? `Deleted “${name}”` : 'Deleted task', async () => {
      await store.update('items', id, { deleted_at: null })
    })
  }

  /**
   * Moves a task to another list with its subtasks. A subtask leaves its parent, which stays
   * in the old list.
   */
  async function moveItem(id: string, containerId: string) {
    const old = await db.items.get(id)
    if (!old || old.container_id === containerId) return
    const all = await db.items.toArray()
    const below = subtree(all, id)
    const kids = all.filter((k) => below.has(k.id) && k.container_id === old.container_id)
    await store.update('items', id, { container_id: containerId, parent_item_id: null })
    for (const k of kids) await store.update('items', k.id, { container_id: containerId })
    const dest = (await db.containers.get(containerId))?.name
    undo.push(`Moved “${old.name}”${dest ? ` to ${dest}` : ''}`, async () => {
      await store.update('items', id, {
        container_id: old.container_id,
        parent_item_id: old.parent_item_id,
      })
      for (const k of kids) await store.update('items', k.id, { container_id: k.container_id })
    })
  }

  /**
   * Captures a task's status state and its recurrence before a status change. The returned
   * function restores both exactly, without another status transition, and removes a task the
   * change's recurrence created.
   */
  async function statusSnapshot(id: string): Promise<() => Promise<void>> {
    const old = await db.items.get(id)
    const series = (await db.recurrences.where('item_id').equals(id).toArray()).filter(
      (r) => r.deleted_at === null,
    )
    const since = store.now()
    return async () => {
      if (!old) return
      for (const s of series) {
        const cur = await db.recurrences.get(s.id)
        const made = cur && cur.item_id !== id ? await db.items.get(cur.item_id) : undefined
        if (made && made.deleted_at === null && made.created_at >= since) {
          // The created task and the subtasks it copied go together.
          const all = await db.items.toArray()
          for (const k of [made.id, ...subtree(all, made.id)]) {
            const row = all.find((x) => x.id === k)
            if (row && row.deleted_at === null && row.created_at >= since)
              await store.remove('items', k)
          }
        }
        await store.put('recurrences', [{ ...s, updated_at: store.now() }])
      }
      const { status, source_status, closed_at, done_at, start_at, due_at } = old
      await store.update('items', id, {
        status,
        source_status,
        closed_at,
        done_at,
        start_at,
        due_at,
      })
    }
  }

  /** The live recurrence a task carries, if any. */
  const seriesOf = async (id: string) =>
    (await db.recurrences.where('item_id').equals(id).toArray()).find((r) => r.deleted_at === null)

  /** What completing a recurring task did: "next on Sun 27 Dec" or the created task's date. */
  async function repeatNote(id: string, seriesId: string | undefined): Promise<string | null> {
    if (!seriesId) return null
    const it = await db.items.get(id)
    const series = await db.recurrences.get(seriesId)
    if (!it || !series) return null
    const day = (ms: number | null) => {
      if (ms === null) return ''
      const d = new Date(ms)
      return ` ${dayName(ms)} ${d.getDate()} ${monthName(d.getMonth())}`
    }
    if (series.item_id === id) {
      return it.status === 'complete' ? null : `next on${day(it.start_at ?? it.due_at)}`
    }
    const made = await db.items.get(series.item_id)
    return made ? `next task created for${day(made.start_at ?? made.due_at)}` : null
  }

  /**
   * Sets a built-in status (calendar, Today, slash command) as the task's location names it,
   * with the same toast and undo step as the list's status picker.
   */
  async function setStatus(id: string, status: Status) {
    const it = await db.items.get(id)
    if (!it) return
    const rows = rowsForPath(
      (await db.statuses.toArray()).filter((r) => r.deleted_at === null),
      containerPath(await db.containers.toArray(), it.container_id),
    )
    const name =
      status === 'complete'
        ? closingStatusName(rows)
        : (rows.find((r) => mapStatus(r.name, r.type) === status)?.name ?? statusLabel(status))
    await setNamedStatus([id], dropStatus(name, rows))
  }

  /**
   * Applies a list drop: the task's new parent, list and position, with its whole subtree when
   * it changes list, and the status of the group it lands in. One undo entry restores it all.
   */
  async function dropTask(
    id: string,
    patch: { parent_item_id: string | null; container_id: string; position: number },
    to: { status: Status; source_status: string | null } | null,
  ) {
    const old = await db.items.get(id)
    if (!old) return
    const all = await db.items.toArray()
    const below = old.container_id === patch.container_id ? new Set<string>() : subtree(all, id)
    const moved = all.filter((i) => below.has(i.id) && i.container_id !== patch.container_id)
    const restore = to ? await statusSnapshot(id) : null
    await store.update('items', id, patch)
    for (const k of moved) await store.update('items', k.id, { container_id: patch.container_id })
    if (to) {
      await store.update('items', id, { source_status: to.source_status })
      if (old.status !== to.status) await store.setStatus(id, to.status)
    }
    const parent = patch.parent_item_id ? await db.items.get(patch.parent_item_id) : undefined
    const label =
      parent && patch.parent_item_id !== old.parent_item_id
        ? `Made “${old.name}” a subtask of “${parent.name}”`
        : old.parent_item_id && !patch.parent_item_id
          ? `Made “${old.name}” a top-level task`
          : to && old.status !== to.status
            ? 'Status changed'
            : old.container_id !== patch.container_id
              ? `Moved “${old.name}” to ${(await db.containers.get(patch.container_id))?.name ?? 'another list'}`
              : `Reordered “${old.name}”`
    undo.push(label, async () => {
      if (restore) await restore()
      const { parent_item_id, container_id, position } = old
      await store.update('items', id, { parent_item_id, container_id, position })
      for (const k of moved) await store.update('items', k.id, { container_id: k.container_id })
    })
  }

  /**
   * Sets a location's named status (its ClickUp status when imported) on tasks, one undo step;
   * `label` names the change for one task.
   */
  async function setNamedStatus(
    ids: string[],
    to: { status: Status; source_status: string | null },
  ): Promise<void> {
    const restores: (() => Promise<void>)[] = []
    let series: string | undefined
    for (const id of ids) {
      const old = await db.items.get(id)
      if (!old || old.deleted_at !== null) continue
      series = old.status === 'complete' ? undefined : (await seriesOf(id))?.id
      restores.push(await statusSnapshot(id))
      await store.update('items', id, { source_status: to.source_status })
      if (old.status !== to.status) await store.setStatus(id, to.status)
    }
    if (!restores.length) return
    const repeat =
      ids.length === 1 && to.status === 'complete' ? await repeatNote(ids[0]!, series) : null
    undo.push(
      repeat
        ? `Status changed, ${repeat}`
        : restores.length === 1
          ? 'Status changed'
          : `Status changed on ${restores.length} tasks`,
      async () => {
        for (const r of restores) await r()
      },
    )
  }

  /** Applies one change to several tasks as one undo step: archive, delete, move or dates. */
  async function bulk(
    ids: string[],
    change:
      | { kind: 'archive' }
      | { kind: 'delete' }
      | { kind: 'move'; containerId: string }
      | { kind: 'dates'; patch: Partial<Dates> },
  ): Promise<number> {
    const olds: Item[] = []
    const all = change.kind === 'move' ? await db.items.toArray() : []
    const carried: Item[] = []
    for (const id of ids) {
      const old = await db.items.get(id)
      if (!old || old.deleted_at !== null) continue
      olds.push(old)
      if (change.kind === 'archive') await store.update('items', id, { archived: 1 })
      else if (change.kind === 'delete') await store.remove('items', id)
      else if (change.kind === 'dates') await store.update('items', id, change.patch)
      else if (old.container_id !== change.containerId) {
        const below = subtree(all, id)
        const kids = all.filter(
          (k) => below.has(k.id) && k.container_id === old.container_id && !ids.includes(k.id),
        )
        const moved = ids.includes(old.parent_item_id ?? '') ? {} : { parent_item_id: null }
        await store.update('items', id, { container_id: change.containerId, ...moved })
        for (const k of kids) {
          carried.push(k)
          await store.update('items', k.id, { container_id: change.containerId })
        }
      }
    }
    if (!olds.length) return 0
    const n = olds.length
    const what = n === 1 ? `“${olds[0]!.name}”` : `${n} tasks`
    const label =
      change.kind === 'archive'
        ? `Archived ${what}`
        : change.kind === 'delete'
          ? `Deleted ${what}`
          : change.kind === 'dates'
            ? `Changed dates of ${what}`
            : `Moved ${what}`
    undo.push(label, async () => {
      for (const o of olds) {
        const { archived, deleted_at, start_at, due_at, container_id, parent_item_id } = o
        await store.update('items', o.id, {
          archived,
          deleted_at,
          start_at,
          due_at,
          container_id,
          parent_item_id,
        })
      }
      for (const k of carried) await store.update('items', k.id, { container_id: k.container_id })
    })
    return n
  }

  /** Adds tracked time that ends now to a task, as ClickUp's "Add time". */
  async function addTime(itemId: string, ms: number) {
    const end = store.now()
    const e = await store.addManualEntry(itemId, end - ms, end)
    undo.push('Added time', async () => {
      await store.remove('time_entries', e.id)
    })
  }

  /** Sets a custom field value of a task with an undo step. */
  async function setField(itemId: string, defId: string, value: unknown) {
    const old = await db.field_values.get([itemId, defId])
    await store.setFieldValue(itemId, defId, value)
    undo.push('Changed field', async () => {
      await store.setFieldValue(itemId, defId, old && old.deleted_at === null ? old.value : null)
    })
  }

  /** Renames a custom field (the column header's Rename); blank names change nothing. */
  async function renameField(defId: string, name: string) {
    const n = name.trim()
    const old = await db.field_defs.get(defId)
    if (!n || !old || old.name === n) return
    await store.update('field_defs', defId, { name: n })
    undo.push('Renamed field', async () => {
      await store.update('field_defs', defId, { name: old.name })
    })
  }

  /** Adds a list view to a location, after its other views; returns the view. */
  async function createView(p: {
    kind: View['location_kind']
    locationId: string | null
    name: string
    type: 'list'
    settings: unknown
    position?: number
  }): Promise<View> {
    const t = store.now()
    const views = (await db.views.toArray()).filter(
      (v) => v.deleted_at === null && v.location_id === p.locationId,
    )
    const view: View = {
      id: uuidv7(t),
      clickup_id: null as unknown as string,
      location_kind: p.kind,
      location_id: p.locationId,
      name: p.name,
      type: p.type,
      position: p.position ?? Math.max(0, ...views.map((v) => v.position + 1)),
      settings: p.settings,
      created_at: t,
      updated_at: t,
      deleted_at: null,
    }
    await store.put('views', [view])
    undo.push(`Added view “${p.name}”`, async () => {
      await store.remove('views', view.id)
    })
    return view
  }

  async function renameView(id: string, name: string) {
    const n = name.trim()
    const old = await db.views.get(id)
    if (!n || !old || old.name === n) return
    await store.update('views', id, { name: n })
    undo.push('Renamed view', async () => {
      await store.update('views', id, { name: old.name })
    })
  }

  async function deleteView(id: string) {
    const old = await db.views.get(id)
    if (!old) return
    await store.remove('views', id)
    undo.push(`Deleted view “${old.name}”`, async () => {
      await store.update('views', id, { deleted_at: null })
    })
  }

  /** Makes a view the one its location opens first. */
  async function setDefaultView(id: string) {
    const old = await db.views.get(id)
    if (!old) return
    const others = (await db.views.toArray()).filter(
      (v) => v.deleted_at === null && v.location_id === old.location_id && v.id !== id,
    )
    await store.update('views', id, { position: Math.min(0, ...others.map((v) => v.position)) - 1 })
    undo.push('Changed default view', async () => {
      await store.update('views', id, { position: old.position })
    })
  }

  /** Makes `id` a subtask of `parentId` (null: a top-level task); refuses a loop. */
  async function setParent(id: string, parentId: string | null): Promise<boolean> {
    const old = await db.items.get(id)
    if (!old || old.parent_item_id === parentId) return false
    if (parentId !== null) {
      const all = await db.items.toArray()
      const parent = all.find((i) => i.id === parentId)
      if (!parent || wouldCycle(all, id, parentId)) return false
      await store.update('items', id, {
        parent_item_id: parentId,
        container_id: parent.container_id,
      })
    } else await store.update('items', id, { parent_item_id: null })
    const parentName = parentId ? (await db.items.get(parentId))?.name : undefined
    undo.push(
      parentName
        ? `Made “${old.name}” a subtask of “${parentName}”`
        : `Made “${old.name}” a top-level task`,
      async () => {
        await store.update('items', id, {
          parent_item_id: old.parent_item_id,
          container_id: old.container_id,
        })
      },
    )
    return true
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
    const seeded = await store.seedStatuses(c.id)
    undo.push(`Created ${kind}`, async () => {
      await store.remove('containers', c.id)
      for (const id of seeded) await store.remove('statuses', id)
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

  /** Area B: the icon of a list or folder (null restores the default one). */
  async function setIcon(id: string, icon: string | null) {
    const old = await db.containers.get(id)
    if (!old) return
    await store.update('containers', id, { icon })
    undo.push('Changed icon', async () => {
      await store.update('containers', id, { icon: old.icon ?? null })
    })
  }

  /** Area B: adds a location to Favorites or removes it. */
  async function setFavorite(id: string, on: boolean) {
    await store.update('containers', id, { favorite: on ? 1 : 0 })
    undo.push(on ? 'Added to favourites' : 'Removed from favourites', async () => {
      await store.update('containers', id, { favorite: on ? 0 : 1 })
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

  /**
   * Deletes a container, its descendants and their live tasks as one local write, with one undo
   * step that puts every row back as it was (tasks deleted earlier stay deleted). Time entries
   * and recurrences are not touched, so they come back with their tasks.
   */
  async function deleteContainer(id: string) {
    const all = await live()
    const ids = new Set([id, ...descendantIds(all, id)])
    const containers = all.filter((c) => ids.has(c.id))
    const items = (
      await db.items
        .where('container_id')
        .anyOf([...ids])
        .toArray()
    ).filter((i) => i.deleted_at === null)
    const t = store.now()
    const gone = { deleted_at: t, updated_at: t }
    await store.putAll({
      containers: containers.map((c) => ({ ...c, ...gone })),
      items: items.map((i) => ({ ...i, ...gone })),
    })
    const name = all.find((c) => c.id === id)?.name
    undo.push(name ? `Deleted “${name}”` : 'Deleted', async () => {
      const back = store.now()
      await store.putAll({
        containers: containers.map((c) => ({ ...c, updated_at: back })),
        items: items.map((i) => ({ ...i, updated_at: back })),
      })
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
      const own = (await db.statuses.where('container_id').equals(c.id).toArray()).filter(
        (r) => r.deleted_at === null,
      )
      if (own.length) await store.seedStatuses(n.id, own)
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

  /** Creates a task with the choices made in the form (list, status, dates) in one undo step. */
  async function createTaskWith(
    containerId: string,
    name: string,
    pending: Pending = {},
    base?: Dates,
    undoable = true,
  ) {
    const dates = {
      start_at: pending.start_at !== undefined ? pending.start_at : (base?.start_at ?? null),
      due_at: pending.due_at !== undefined ? pending.due_at : (base?.due_at ?? null),
    }
    const where = pending.containerId ?? containerId
    const item = undoable
      ? await createTask(where, name, dates)
      : await store.createItem({ container_id: where, name, ...dates })
    if (pending.status && pending.status !== 'todo') await store.setStatus(item.id, pending.status)
    return (await db.items.get(item.id)) ?? item
  }

  /** Applies a slash command's result to an existing task. */
  async function applySlash(id: string, a: Applied) {
    const item = await db.items.get(id)
    if (!item) return
    if (a.kind === 'move') return moveItem(id, a.containerId)
    if (a.kind === 'dates') {
      const to = { start_at: item.start_at, due_at: item.due_at, ...a.patch }
      return setDates(id, to, 'Changed dates')
    }
    if (a.kind === 'status') {
      await setStatus(id, a.status)
    } else if (a.kind === 'dependency' && a.taskId !== id) {
      const t = store.now()
      const [from, to] = a.relation === 'waiting' ? [id, a.taskId] : [a.taskId, id]
      await store.put('item_links', [
        {
          item_id: from,
          other_item_id: to,
          kind: 'depends_on',
          created_at: t,
          updated_at: t,
          deleted_at: null,
        },
      ])
    } else if (a.kind === 'checklist') {
      await store.createChecklist(id, 'Checklist')
    }
  }

  return {
    createTask,
    createTaskWith,
    applySlash,
    setDates,
    moveToToday,
    unschedule,
    renameItem,
    archiveItem,
    deleteItem,
    moveItem,
    setStatus,
    dropTask,
    setNamedStatus,
    bulk,
    addTime,
    setField,
    renameField,
    createView,
    renameView,
    deleteView,
    setDefaultView,
    setParent,
    duplicateItem,
    createChild,
    renameContainer,
    recolor,
    setIcon,
    setFavorite,
    setArchived,
    moveContainer,
    deleteContainer,
    duplicateContainer,
  }
}

export type Actions = ReturnType<typeof makeActions>
