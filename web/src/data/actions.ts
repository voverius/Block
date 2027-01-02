import type { Store } from './store'
import { undoStack, type createUndo } from '../lib/undo'
import { containerPath, descendantIds, planMove, type DropPlace } from '../lib/tree'
import { dateToToday } from '../lib/home'
import { fixedRanks, missingFixed } from '../lib/fixedLists'
import { formatDayHeader } from '../lib/format'
import { wouldCycle } from '../lib/subtasks'
import {
  closingStatusName,
  isClosed,
  mapStatus,
  rowsForPath,
  statusLabel,
  statusStamps,
  type StatusRow,
} from '../lib/status'
import { dropStatus } from '../lib/listDnd'
import { itemsInSet, planItems, type Draft } from '../lib/statusEdit'
import type { Applied, Pending } from '../lib/slash'
import type { Container, Item, Status, StatusDef, View } from '../lib/types'
import { uuidv7 } from '../lib/uuid'
import { zoneDayKey } from '../lib/zone'

type Undo = ReturnType<typeof createUndo>
type NamedStatus = { status: Status; source_status: string | null }
type Restore = () => Promise<void>

/** The named status a built-in one means in these status rows. */
function namedIn(rows: StatusRow[], status: Status): NamedStatus {
  const name =
    status === 'complete'
      ? closingStatusName(rows)
      : (rows.find((r) => mapStatus(r.name, r.type) === status)?.name ?? statusLabel(status))
  return dropStatus(name, rows)
}

/** Two status sets that offer the same names and types. */
const sameSet = (a: StatusRow[], b: StatusRow[]) =>
  a.length === b.length && a.every((r, i) => r.name === b[i]!.name && r.type === b[i]!.type)

const withSubtasks = (n: number) => `Status changed, with ${n} ${n === 1 ? 'subtask' : 'subtasks'}`

/**
 * A finished task moved to another finished named status (Done to Closed): both map to the same
 * status, but entering the new one may be what the recurrence's "When" waits for.
 */
function refinishes(old: Item, to: { status: Status; source_status: string | null }): boolean {
  const key = (s: string | null) => (s ?? '').trim().toLowerCase()
  return (
    isClosed(to.status) &&
    old.status === to.status &&
    key(old.source_status) !== key(to.source_status)
  )
}

/** A task's dates as an undo puts them back, with an imported task's "has a time" flags. */
function datesOf(i: Item): Pick<Item, 'start_at' | 'due_at' | 'start_has_time' | 'due_has_time'> {
  const { start_at, due_at, start_has_time, due_has_time } = i
  return {
    start_at,
    due_at,
    ...(start_has_time !== undefined ? { start_has_time } : {}),
    ...(due_has_time !== undefined ? { due_has_time } : {}),
  }
}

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
  /** Runs the undos of a chain of changes as one write, the last change first. */
  const rewind = (restores: Restore[]) =>
    store.batch(async () => {
      for (const r of [...restores].reverse()) await r()
    })
  const { db } = store
  const live = async () => (await db.containers.toArray()).filter((c) => c.deleted_at === null)

  async function createTask(containerId: string, name: string, dates?: Dates, id?: string) {
    const item = await store.createItem({ id, container_id: containerId, name, ...dates })
    undo.push('Created task', async () => {
      await store.remove('items', item.id)
    })
    return item
  }

  /**
   * The live rules of these tasks as they are now: a date change may clear a rule's "at", and
   * its undo puts the rule back exactly (after the dates).
   */
  async function rulesOf(ids: string[]): Promise<() => Promise<void>> {
    const rows = (await db.recurrences.toArray()).filter(
      (r) => r.deleted_at === null && ids.includes(r.item_id),
    )
    return async () => {
      if (rows.length)
        await store.put(
          'recurrences',
          rows.map((r) => ({ ...r, updated_at: store.now() })),
        )
    }
  }

  async function setDates(id: string, to: Dates, label = 'Rescheduled') {
    const old = await db.items.get(id)
    if (!old) return
    const rules = await rulesOf([id])
    await store.update('items', id, to)
    undo.push(label, async () => {
      await store.update('items', id, datesOf(old))
      await rules()
    })
  }

  /** Moves overdue tasks so they end today (one undo entry); returns how many moved. */
  async function moveToToday(ids: string[], now = store.now()): Promise<number> {
    const moved: Item[] = []
    const rules = await rulesOf(ids)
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
        for (const o of moved) await store.update('items', o.id, datesOf(o))
        await rules()
      },
      moved.length > 1,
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
    undo.push(
      'Archived task',
      async () => {
        await store.update('items', id, { archived: 0 })
      },
      true,
    )
  }

  async function deleteItem(id: string) {
    const name = (await db.items.get(id))?.name
    await store.remove('items', id)
    undo.push(
      name ? `Deleted “${name}”` : 'Deleted task',
      async () => {
        await store.update('items', id, { deleted_at: null })
      },
      true,
    )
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
    const day = zoneDayKey(since)
    const checkins = await Promise.all(
      series.map(async (r) => [r.id, await db.routine_checkins.get([r.id, day])] as const),
    )
    return async () => {
      if (!old) return
      // A routine's task-sourced check-in for this task goes back as it was (or away).
      for (const [rid, before] of checkins) {
        const cur = await db.routine_checkins.get([rid, day])
        if (!cur || cur.deleted_at !== null || cur.source !== 'task' || cur.item_id !== id) continue
        const t = store.now()
        await store.put('routine_checkins', [
          before ? { ...before, updated_at: t } : { ...cur, deleted_at: t, updated_at: t },
        ])
      }
      // The task first, so its dates going back cannot clear the rule restored after it.
      const { status, source_status, closed_at, done_at } = old
      await store.update('items', id, {
        status,
        source_status,
        closed_at,
        done_at,
        ...datesOf(old),
      })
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
    const day = (ms: number | null) => (ms === null ? '' : ` ${formatDayHeader(ms)}`)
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
    const to = await statusTarget(id, status)
    if (to) await setNamedStatus([id], to)
  }

  /** The named status a built-in one means in the task's own list (its ClickUp name). */
  async function statusTarget(id: string, status: Status): Promise<NamedStatus | null> {
    const it = await db.items.get(id)
    if (!it) return null
    return namedIn((await statusSets())(it.container_id), status)
  }

  /** The status rows in force in each container, from one read of the tables. */
  async function statusSets(): Promise<(containerId: string) => StatusRow[]> {
    const rows = (await db.statuses.toArray()).filter((r) => r.deleted_at === null)
    const containers = await db.containers.toArray()
    const known = new Map<string, StatusRow[]>()
    return (id) => {
      let set = known.get(id)
      if (!set) known.set(id, (set = rowsForPath(rows, containerPath(containers, id))))
      return set
    }
  }

  /** Ids of the live, unarchived, open subtasks at any depth, also below ones that are not. */
  async function openSubtasks(id: string): Promise<string[]> {
    const seen = new Set([id])
    const open: string[] = []
    let level = [id]
    while (level.length) {
      const kids = (await db.items.where('parent_item_id').anyOf(level).toArray()).filter(
        (k) => !seen.has(k.id),
      )
      level = kids.map((k) => k.id)
      for (const k of kids) {
        seen.add(k.id)
        if (k.deleted_at === null && !k.archived && !isClosed(k.status)) open.push(k.id)
      }
    }
    return open
  }

  /**
   * Reads the open subtasks of the picked tasks, so call it before changing them. The returned
   * function runs after a picked task was completed: it completes the subtasks and returns their
   * undos. A task that its recurrence reopened keeps its subtasks open for the next date.
   */
  async function planSubtasks(picked: string[]) {
    const below = new Map<string, string[]>()
    for (const id of picked) below.set(id, await openSubtasks(id))
    const taken = new Set(picked)

    const complete = async (rootId: string, to: NamedStatus): Promise<Restore[]> => {
      const ids = (below.get(rootId) ?? []).filter((id) => !taken.has(id))
      const root = ids.length ? await db.items.get(rootId) : undefined
      if (root?.status !== 'complete') return []
      for (const id of ids) taken.add(id)
      const restores = await Promise.all(ids.map(statusSnapshot))
      const rowsOf = await statusSets()
      const own = rowsOf(root.container_id)
      const t = store.now()
      const kids = (await db.items.bulkGet(ids)) as Item[]
      await store.put(
        'items',
        kids.map((k) => {
          const rows = rowsOf(k.container_id)
          const named = sameSet(rows, own) ? to : namedIn(rows, 'complete')
          return { ...k, source_status: named.source_status, updated_at: t }
        }),
      )
      for (const id of ids) await store.setStatus(id, 'complete')
      return restores
    }
    return (rootId: string, to: NamedStatus) => store.batch(() => complete(rootId, to))
  }

  /**
   * Saves a list's status set from the Statuses editor, in one undo step. `drafts` is the final
   * set in order (ids of the set the editor opened, new ones any id); `replacements` maps a
   * removed status id to the draft id its tasks move to. Editing an inherited set writes an
   * explicit one for this list only; a removed or renamed name revives its row (names are
   * unique per list). Tasks outside this list's own set are never rewritten.
   */
  async function saveStatusSet(
    containerId: string,
    drafts: Draft[],
    replacements: Record<string, string>,
  ) {
    const containers = await db.containers.toArray()
    const all = await db.statuses.toArray()
    const t = store.now()
    const shown = rowsForPath(
      all.filter((r) => r.deleted_at === null),
      containerPath(containers, containerId),
    ) as unknown as (StatusDef & { id: string })[]
    const own = all.filter((r) => r.container_id === containerId)
    const norm = (s: string) => s.trim().toLowerCase()
    const used = new Set<string>()
    const rows: StatusDef[] = drafts.map((d, position) => {
      const same =
        own.find((r) => r.name === d.name.trim() && !used.has(r.id)) ??
        own.find((r) => norm(r.name) === norm(d.name) && !used.has(r.id))
      if (same) used.add(same.id)
      return {
        ...(same ?? { id: uuidv7(), container_id: containerId, created_at: t }),
        container_id: containerId,
        name: d.name.trim(),
        color: d.color,
        type: d.type,
        position,
        updated_at: t,
        deleted_at: null,
        local_edit: 1,
      } as StatusDef
    })
    const dropped = own
      .filter((r) => !used.has(r.id) && r.deleted_at === null)
      .map((r) => ({ ...r, updated_at: t, deleted_at: t, local_edit: 1 }))
    // Tasks that sit in this list's set: its own and those of lists inheriting from it.
    const items = itemsInSet(containers, all, containerId, await db.items.toArray())
    const moves = planItems(shown, drafts, replacements, items)
    const restores: (() => Promise<void>)[] = []
    // A move into a closed status runs the recurrence hook one task at a time; every other
    // move is written in one batch, so a set with hundreds of tasks saves at once.
    const byId = new Map(items.map((i) => [i.id, i]))
    const slow = moves.filter((m) => byId.get(m.id)!.status !== m.status && isClosed(m.status))
    const slowIds = new Set(slow.map((m) => m.id))
    for (const m of slow) restores.push(await statusSnapshot(m.id))
    const batch = moves.filter((m) => !slowIds.has(m.id))
    const olds = batch.map((m) => byId.get(m.id)!)
    await store.put('statuses', [...rows, ...dropped])
    const u0 = store.now()
    await store.put(
      'items',
      batch.map((m, n) => {
        const old = olds[n]!
        const stamps = old.status === m.status ? {} : statusStamps(m.status, u0)
        return {
          ...old,
          source_status: m.source_status,
          status: m.status,
          ...stamps,
          updated_at: u0,
        }
      }),
    )
    restores.push(async () => {
      const u = store.now()
      await store.put(
        'items',
        olds.map((o) => ({ ...o, updated_at: u })),
      )
    })
    for (const m of slow) {
      await store.update('items', m.id, { source_status: m.source_status })
      await store.setStatus(m.id, m.status)
    }
    const before = own
    undo.push('Statuses changed', async () => {
      for (const r of restores) await r()
      const made = rows.filter((r) => !before.some((b) => b.id === r.id))
      const u = store.now()
      await store.put('statuses', [
        ...before.map((b) => ({ ...b, updated_at: u })),
        ...made.map((r) => ({ ...r, updated_at: u, deleted_at: u })),
      ])
    })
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
    const completes = to?.status === 'complete' && old.status !== 'complete'
    const cascade = completes ? await planSubtasks([id]) : null
    const restore = to ? await statusSnapshot(id) : null
    await store.update('items', id, patch)
    for (const k of moved) await store.update('items', k.id, { container_id: patch.container_id })
    if (to) {
      await store.update('items', id, { source_status: to.source_status })
      if (old.status !== to.status) await store.setStatus(id, to.status)
      else if (refinishes(old, to) && (await seriesOf(id)))
        await store.setStatus(id, to.status, old)
    }
    const subtasks = to && cascade ? await cascade(id, to) : []
    const parent = patch.parent_item_id ? await db.items.get(patch.parent_item_id) : undefined
    const label =
      parent && patch.parent_item_id !== old.parent_item_id
        ? `Made “${old.name}” a subtask of “${parent.name}”`
        : old.parent_item_id && !patch.parent_item_id
          ? `Made “${old.name}” a top-level task`
          : to && old.status !== to.status
            ? subtasks.length
              ? withSubtasks(subtasks.length)
              : 'Status changed'
            : old.container_id !== patch.container_id
              ? `Moved “${old.name}” to ${(await db.containers.get(patch.container_id))?.name ?? 'another list'}`
              : `Reordered “${old.name}”`
    undo.push(
      label,
      async () => {
        await rewind(subtasks)
        if (restore) await restore()
        const { parent_item_id, container_id, position } = old
        await store.update('items', id, { parent_item_id, container_id, position })
        for (const k of moved) await store.update('items', k.id, { container_id: k.container_id })
      },
      subtasks.length > 0,
    )
  }

  /**
   * Sets a location's named status (its ClickUp status when imported) on tasks, one undo step;
   * `label` names the change for one task. Completing a task completes its subtasks too.
   */
  async function setNamedStatus(
    ids: string[],
    to: { status: Status; source_status: string | null },
  ): Promise<void> {
    const restores: Restore[] = []
    const cascade = to.status === 'complete' ? await planSubtasks(ids) : null
    let changed = 0
    let subtasks = 0
    let series: string | undefined
    await store.batch(async () => {
      for (const id of ids) {
        const old = await db.items.get(id)
        if (!old || old.deleted_at !== null) continue
        // Only a repeating task needs the move: others keep their completion dates.
        const again = refinishes(old, to) && !!(await seriesOf(id))
        series = old.status === 'complete' && !again ? undefined : (await seriesOf(id))?.id
        restores.push(await statusSnapshot(id))
        await store.update('items', id, { source_status: to.source_status })
        if (old.status !== to.status) await store.setStatus(id, to.status)
        else if (again) await store.setStatus(id, to.status, old)
        changed += 1
        if (cascade && old.status !== 'complete') {
          const below = await cascade(id, to)
          subtasks += below.length
          restores.push(...below)
        }
      }
    })
    if (!changed) return
    const repeat =
      ids.length === 1 && to.status === 'complete' ? await repeatNote(ids[0]!, series) : null
    undo.push(
      repeat
        ? `Status changed, ${repeat}`
        : changed > 1
          ? `Status changed on ${changed} tasks`
          : subtasks
            ? withSubtasks(subtasks)
            : 'Status changed',
      () => rewind(restores),
      repeat !== null || changed > 1 || subtasks > 0,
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
    const rules = change.kind === 'dates' ? await rulesOf(ids) : async () => {}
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
    undo.push(
      label,
      async () => {
        for (const o of olds) {
          const { archived, deleted_at, container_id, parent_item_id } = o
          await store.update('items', o.id, {
            archived,
            deleted_at,
            ...datesOf(o),
            container_id,
            parent_item_id,
          })
        }
        for (const k of carried) await store.update('items', k.id, { container_id: k.container_id })
        await rules()
      },
      n > 1 || change.kind === 'archive' || change.kind === 'delete',
    )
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
    undo.push(
      `Deleted view “${old.name}”`,
      async () => {
        await store.update('views', id, { deleted_at: null })
      },
      true,
    )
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

  const isFixed = async (id: string) => fixedRanks(await live()).has(id)

  /** Gives every space the compulsory lists it lacks. Nobody did it, so there is no undo. */
  async function addFixedLists() {
    await store.batch(async () => {
      const rows = missingFixed(await db.containers.toArray(), store.now())
      if (rows.length) await store.put('containers', rows)
    })
  }

  async function createSpace(name: string, color?: string): Promise<Container> {
    const c = await store.createContainer({ name, parent_id: null, color })
    await store.seedStatuses(c.id)
    await addFixedLists()
    return c
  }

  async function renameContainer(id: string, name: string) {
    const n = name.trim()
    const old = await db.containers.get(id)
    if (!n || !old || old.name === n || (await isFixed(id))) return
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
    if (archived && (await isFixed(id))) return
    await store.update('containers', id, { archived: archived ? 1 : 0 })
    undo.push(
      archived ? 'Archived' : 'Unarchived',
      async () => {
        await store.update('containers', id, { archived: archived ? 0 : 1 })
      },
      true,
    )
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
    if (fixedRanks(all).has(id)) return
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
    undo.push(
      name ? `Deleted “${name}”` : 'Deleted',
      async () => {
        const back = store.now()
        await store.putAll({
          containers: containers.map((c) => ({ ...c, updated_at: back })),
          items: items.map((i) => ({ ...i, updated_at: back })),
        })
      },
      true,
    )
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
    id?: string,
  ) {
    const dates = {
      start_at: pending.start_at !== undefined ? pending.start_at : (base?.start_at ?? null),
      due_at: pending.due_at !== undefined ? pending.due_at : (base?.due_at ?? null),
    }
    const where = pending.containerId ?? containerId
    const item = undoable
      ? await createTask(where, name, dates, id)
      : await store.createItem({ id, container_id: where, name, ...dates })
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
    statusTarget,
    statusSnapshot,
    planSubtasks,
    rewind,
    dropTask,
    setNamedStatus,
    saveStatusSet,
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
    createSpace,
    addFixedLists,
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
