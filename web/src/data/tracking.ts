import { store as defaultStore, type Store } from './store'
import {
  DEFAULT_COPY,
  DEFAULT_RULE,
  futureOccurrences,
  nextOccurrence,
  occurrenceId,
  planCompletion,
  type CopyOptions,
  type RecurrenceRule,
} from '../lib/recurrence'
import { uuidv5 } from '../lib/uuid5'
import { dueReminders, type Reminder, type ReminderSpec } from '../lib/reminders'
import { statusStamps } from '../lib/status'
import {
  planResume,
  planStart,
  planToggle,
  runningEntries,
  stopEntry,
  type StartOpts,
  type StartPlan,
} from '../lib/timer'
import type { Item, Recurrence, TimeEntry } from '../lib/types'
import { uuidv7 } from '../lib/uuid'
import { undoStack } from '../lib/undo'

/**
 * How long an on-schedule series waits after its task is completed before it moves on. ClickUp
 * applies it about a minute later, not at the click, so an Undo in that time leaves nothing.
 */
export const SCHEDULE_SETTLE_MS = 60_000

/** Namespace of the ids of rows a recurrence copies into its next task. */
const COPY_NAMESPACE = 'b10c4e00-c0b1-5000-8000-0000000000c1'

/** A timer shorter than this is not worth an entry. */
export const MIN_ENTRY_MS = 60_000

export interface EntryInput {
  item_id: string | null
  start: number
  end: number
  description?: string | null
  billable?: 0 | 1
  tags?: string[]
}

export interface Ghost {
  key: string
  seriesId: string
  headId: string
  at: number
  start_at: number | null
  due_at: number | null
  name: string
}

export function makeTracking(
  store: Store,
  newId: () => string = uuidv7,
  undo: { push(label: string, run: () => Promise<void>): void } = undoStack,
) {
  const { db, now, put } = store

  /** Stopped entries to write: one under a minute is discarded (with an undo) instead of saved as 0m. */
  async function settle(stopped: TimeEntry[]): Promise<TimeEntry[]> {
    const short = stopped.filter((e) => (e.duration_ms ?? 0) < MIN_ENTRY_MS)
    if (short.length) {
      const first = short[0]!.item_id ? await db.items.get(short[0]!.item_id) : undefined
      const on = first ? ` on “${first.name}”` : ''
      undo.push(`Timer${on} under a minute — not saved`, async () => {
        await put(
          'time_entries',
          short.map((e) => ({ ...e, deleted_at: null, updated_at: now() })),
        )
      })
    }
    return stopped.map((e) =>
      (e.duration_ms ?? 0) < MIN_ENTRY_MS ? { ...e, deleted_at: e.end_at ?? now() } : e,
    )
  }

  async function apply(plan: StartPlan): Promise<string | null> {
    const rows = [...(await settle(plan.stop)), ...(plan.start ? [plan.start] : [])]
    if (rows.length) await put('time_entries', rows)
    return plan.start?.id ?? null
  }

  async function allEntries(): Promise<TimeEntry[]> {
    return db.time_entries.toArray()
  }

  /** Starts a timer (on a task or none); a running one on another task is stopped first. */
  async function startTimer(itemId: string | null, opts: StartOpts = {}): Promise<string | null> {
    return apply(planStart(await allEntries(), itemId, now(), newId(), opts))
  }

  async function stopTimer() {
    const rows = await settle(runningEntries(await allEntries()).map((e) => stopEntry(e, now())))
    if (rows.length) await put('time_entries', rows)
  }

  async function toggleTimer() {
    await apply(planToggle(await allEntries(), now(), newId()))
  }

  async function resumeLast() {
    await apply(planResume(await allEntries(), now(), newId()))
  }

  async function resumeEntry(entry: TimeEntry) {
    await startTimer(entry.item_id, { description: entry.description, billable: entry.billable })
  }

  async function setTags(entryId: string, names: string[]) {
    const t = now()
    const wanted = new Set(names.map((n) => n.trim()).filter(Boolean))
    const links = await db.time_entry_tags.where('time_entry_id').equals(entryId).toArray()
    for (const name of wanted) {
      let tag = await db.tags.where('name').equals(name).first()
      if (!tag || tag.deleted_at !== null) {
        tag = {
          id: tag?.id ?? newId(),
          name,
          color_fg: tag?.color_fg ?? null,
          color_bg: tag?.color_bg ?? null,
          created_at: tag?.created_at ?? t,
          updated_at: t,
          deleted_at: null,
        }
        await put('tags', [tag])
      }
      const old = links.find((l) => l.tag_id === tag.id)
      if (!old || old.deleted_at !== null) {
        await put('time_entry_tags', [
          {
            time_entry_id: entryId,
            tag_id: tag.id,
            created_at: old?.created_at ?? t,
            updated_at: t,
            deleted_at: null,
          },
        ])
      }
    }
    const tags = await db.tags.toArray()
    for (const l of links) {
      const name = tags.find((x) => x.id === l.tag_id)?.name
      if (l.deleted_at === null && name !== undefined && !wanted.has(name)) {
        await put('time_entry_tags', [{ ...l, deleted_at: t, updated_at: t }])
      }
    }
  }

  async function addEntry(p: EntryInput): Promise<TimeEntry> {
    const t = now()
    const e: TimeEntry = {
      id: newId(),
      item_id: p.item_id,
      start_at: p.start,
      end_at: p.end,
      duration_ms: Math.max(0, p.end - p.start),
      description: p.description || null,
      billable: p.billable ?? 0,
      source: 'manual',
      created_at: t,
      updated_at: t,
      deleted_at: null,
    }
    await put('time_entries', [e])
    if (p.tags?.length) await setTags(e.id, p.tags)
    return e
  }

  async function editEntry(id: string, p: Partial<EntryInput>) {
    const cur = await db.time_entries.get(id)
    if (!cur) return
    const start = p.start ?? cur.start_at
    const end = p.end === undefined ? cur.end_at : p.end
    await store.update('time_entries', id, {
      item_id: p.item_id === undefined ? cur.item_id : p.item_id,
      start_at: start,
      end_at: end,
      duration_ms: end === null ? null : Math.max(0, end - start),
      description: p.description === undefined ? cur.description : p.description || null,
      billable: p.billable ?? cur.billable,
    })
    if (p.tags) await setTags(id, p.tags)
  }

  /** Deletes at once, like ClickUp: no confirm, an Undo toast instead. */
  async function deleteEntry(id: string) {
    await store.remove('time_entries', id)
    undo.push('Time entry deleted', async () => {
      await store.update('time_entries', id, { deleted_at: null })
    })
  }

  /** Changes when the running timer started; never into the future. */
  async function setRunningStart(start: number) {
    const run = runningEntries(await allEntries())[0]
    if (run) await store.update('time_entries', run.id, { start_at: Math.min(start, now()) })
  }

  async function entryTags(entryId: string): Promise<string[]> {
    const links = (
      await db.time_entry_tags.where('time_entry_id').equals(entryId).toArray()
    ).filter((l) => l.deleted_at === null)
    const tags = await db.tags.toArray()
    return links
      .map((l) => tags.find((t) => t.id === l.tag_id)?.name)
      .filter((n): n is string => !!n)
  }

  // Recurrence

  const readRule = (r: Recurrence): RecurrenceRule => ({ ...DEFAULT_RULE, ...(r.rule as object) })

  async function recurrenceOf(itemId: string): Promise<Recurrence | undefined> {
    return (await db.recurrences.where('item_id').equals(itemId).toArray()).find(
      (r) => r.deleted_at === null,
    )
  }

  /** The series' head task carries the rule; a task inside a series is never its own series. */
  async function setRecurrence(itemId: string, rule: RecurrenceRule) {
    const item = await db.items.get(itemId)
    if (!item) return
    const t = now()
    const cur = await recurrenceOf(itemId)
    const anchor = item.start_at ?? item.due_at ?? t
    await put('recurrences', [
      {
        id: cur?.id ?? newId(),
        item_id: itemId,
        rule,
        anchor_at: cur ? cur.anchor_at : anchor,
        generated: cur?.generated ?? 0,
        created_at: cur?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      },
    ])
  }

  async function clearRecurrence(itemId: string) {
    const cur = await recurrenceOf(itemId)
    if (cur) await put('recurrences', [{ ...cur, deleted_at: now(), updated_at: now() }])
  }

  /** A series moves on from its head task: reopens it with the next dates or creates the next. */
  async function moveOn(cur: Recurrence, item: Item): Promise<boolean> {
    const t = now()
    const plan = planCompletion({
      rule: readRule(cur),
      generated: cur.generated,
      anchorAt: cur.anchor_at,
      item,
      completedAt: item.done_at ?? t,
      seriesId: cur.id,
    })
    if (plan.kind === 'end') return false
    if (plan.kind === 'reopen') {
      await store.update('items', item.id, {
        status: plan.status,
        ...statusStamps(plan.status, t),
        start_at: plan.start_at,
        due_at: plan.due_at,
      })
      await put('recurrences', [{ ...cur, generated: plan.generated, updated_at: t }])
      return true
    }
    const id = plan.id!
    const known = await db.items.get(id)
    // A deleted occurrence (e.g. an undone completion) comes back rather than ending the series.
    if (!known || known.deleted_at !== null) {
      await cloneItem(item, id, plan.start_at, plan.due_at, readRule(cur).copy)
    }
    await put('recurrences', [{ ...cur, item_id: id, generated: plan.generated, updated_at: t }])
    return true
  }

  /** "When complete" series move on at the completion; on-schedule ones wait for the scheduler. */
  async function onComplete(item: Item) {
    const cur = await recurrenceOf(item.id)
    if (cur && readRule(cur).trigger !== 'schedule') await moveOn(cur, item)
  }

  /**
   * Moves on-schedule series along, like ClickUp: a completed task once the completion has
   * settled, and any task, completed or not, once the day of its next occurrence has come (until
   * then that occurrence is a ghost). Returns how many steps were taken.
   */
  async function advanceSchedules(): Promise<number> {
    const t = now()
    const midnight = (ms: number) => {
      const d = new Date(ms)
      return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
    }
    let steps = 0
    for (const first of (await db.recurrences.toArray()).filter((r) => r.deleted_at === null)) {
      let cur: Recurrence | undefined = first
      for (let guard = 0; cur && cur.deleted_at === null && guard < 400; guard++) {
        const rule = readRule(cur)
        const head = await db.items.get(cur.item_id)
        if (rule.trigger !== 'schedule' || !head || head.deleted_at !== null) break
        const settled = head.status === 'complete' && (head.done_at ?? t) <= t - SCHEDULE_SETTLE_MS
        const headAt = head.start_at ?? head.due_at
        const next =
          headAt === null ? null : nextOccurrence(rule, cur.anchor_at, headAt, cur.generated)
        const arrived = next !== null && midnight(next) <= t
        if (!(settled || arrived) || !(await moveOn(cur, head))) break
        steps++
        cur = await db.recurrences.get(cur.id)
      }
    }
    return steps
  }

  /**
   * Copies a task for its next occurrence under `id`, with what the rule's include options say:
   * description, subtasks (dates shifted along), checklists (unticked unless kept), field values,
   * relationships and attachments. Copies get ids derived from `id`, so another device makes
   * the same rows.
   */
  async function cloneItem(
    from: Item,
    id: string,
    start: number | null,
    due: number | null,
    copy: CopyOptions = DEFAULT_COPY,
  ): Promise<Item> {
    const t = now()
    const was = from.start_at ?? from.due_at
    const delta = was === null ? 0 : (start ?? due ?? was) - was
    const derive = (old: string) => uuidv5(`${id}|${old}`, COPY_NAMESPACE)
    const fresh = (
      it: Item,
      newId: string,
      parent: string | null,
      s: number | null,
      d: number | null,
    ) => ({
      ...it,
      id: newId,
      parent_item_id: parent,
      status: 'todo' as const,
      source_status: null,
      start_at: s,
      due_at: d,
      closed_at: null,
      done_at: null,
      created_at: t,
      updated_at: t,
      deleted_at: null,
    })
    const copyItem: Item = {
      ...fresh(from, id, from.parent_item_id, start, due),
      position: t,
      ...(copy.description ? {} : { description: null, description_md: null }),
    }
    const rows: Item[] = [copyItem]
    const ids = new Map([[from.id, id]])
    if (copy.subtasks) {
      const all = await db.items.toArray()
      const walk = (parent: string) => {
        for (const k of all.filter((i) => i.parent_item_id === parent && i.deleted_at === null)) {
          const nid = derive(k.id)
          ids.set(k.id, nid)
          const move = (ms: number | null) =>
            ms === null || !copy.remapSubtaskDates ? ms : ms + delta
          rows.push({
            ...fresh(k, nid, ids.get(parent)!, move(k.start_at), move(k.due_at)),
            ...(copy.description ? {} : { description: null, description_md: null }),
          })
          walk(k.id)
        }
      }
      walk(from.id)
    }
    await put('items', rows)
    const stamp = { created_at: t, updated_at: t, deleted_at: null }
    for (const [oldId, newId] of ids) {
      if (copy.checklists) {
        const lists = (await db.checklists.where('item_id').equals(oldId).toArray()).filter(
          (c) => c.deleted_at === null,
        )
        for (const c of lists) {
          const cid = derive(c.id)
          await put('checklists', [{ ...c, id: cid, item_id: newId, ...stamp }])
          const its = (
            await db.checklist_items.where('checklist_id').equals(c.id).toArray()
          ).filter((i) => i.deleted_at === null)
          if (its.length) {
            await put(
              'checklist_items',
              its.map((i) => ({
                ...i,
                id: derive(i.id),
                checklist_id: cid,
                parent_id: i.parent_id === null ? null : derive(i.parent_id),
                resolved: copy.keepChecked ? i.resolved : (0 as const),
                ...stamp,
              })),
            )
          }
        }
      }
      if (copy.fields) {
        const vals = (await db.field_values.where('item_id').equals(oldId).toArray()).filter(
          (v) => v.deleted_at === null,
        )
        if (vals.length)
          await put(
            'field_values',
            vals.map((v) => ({ ...v, item_id: newId, ...stamp })),
          )
      }
      if (copy.attachments) {
        const atts = (await db.attachments.where('item_id').equals(oldId).toArray()).filter(
          (a) => a.deleted_at === null,
        )
        if (atts.length) {
          await put(
            'attachments',
            atts.map((a) => ({ ...a, id: derive(a.id), item_id: newId, ...stamp })),
          )
        }
      }
    }
    if (copy.relationships) {
      const links = [
        ...(await db.item_links.where('item_id').equals(from.id).toArray()),
        ...(await db.item_links.where('other_item_id').equals(from.id).toArray()),
      ].filter((l) => l.deleted_at === null)
      if (links.length) {
        await put(
          'item_links',
          links.map((l) => ({
            ...l,
            item_id: l.item_id === from.id ? id : l.item_id,
            other_item_id: l.other_item_id === from.id ? id : l.other_item_id,
            ...stamp,
          })),
        )
      }
    }
    const links = (await db.item_tags.where('item_id').equals(from.id).toArray()).filter(
      (l) => l.deleted_at === null,
    )
    if (links.length) {
      await put(
        'item_tags',
        links.map((l) => ({
          ...l,
          item_id: id,
          created_at: t,
          updated_at: t,
        })),
      )
    }
    return copyItem
  }

  /** Future occurrences in [from, to] that no task exists for yet (nor a deleted one). */
  async function ghosts(from: number, to: number): Promise<Ghost[]> {
    const out: Ghost[] = []
    const series = (await db.recurrences.toArray()).filter((r) => r.deleted_at === null)
    for (const s of series) {
      const head = await db.items.get(s.item_id)
      if (!head || head.deleted_at !== null) continue
      const headAt = head.start_at ?? head.due_at
      if (headAt === null) continue
      const times = futureOccurrences({
        rule: readRule(s),
        anchorAt: s.anchor_at,
        headAt,
        generated: s.generated,
        from,
        to,
      })
      for (const at of times) {
        if (await db.items.get(occurrenceId(s.id, at))) continue
        const delta = at - headAt
        out.push({
          key: `${s.id}|${at}`,
          seriesId: s.id,
          headId: head.id,
          at,
          name: head.name,
          start_at: head.start_at === null ? null : head.start_at + delta,
          due_at: head.due_at === null ? null : head.due_at + delta,
        })
      }
    }
    return out
  }

  /** Turns a ghost into a real task so that single occurrence can be edited or completed. */
  async function materialise(g: Ghost): Promise<Item | undefined> {
    const head = await db.items.get(g.headId)
    if (!head) return undefined
    const id = occurrenceId(g.seriesId, g.at)
    const s = (await db.recurrences.get(g.seriesId)) ?? undefined
    return (
      (await db.items.get(id)) ?? cloneItem(head, id, g.start_at, g.due_at, s && readRule(s).copy)
    )
  }

  // Reminders

  async function createReminder(itemId: string | null, spec: ReminderSpec): Promise<Reminder> {
    const t = now()
    const item = itemId ? await db.items.get(itemId) : undefined
    const kind = spec.kind ?? 'at'
    const r: Reminder = {
      id: newId(),
      item_id: itemId,
      title: spec.title ?? item?.name ?? 'Reminder',
      kind,
      at_ms: kind === 'at' ? (spec.at ?? t) : null,
      offset_ms: spec.offset ?? 0,
      fired_at: null,
      created_at: t,
      updated_at: t,
      deleted_at: null,
    }
    await put('reminders', [r])
    return r
  }

  async function deleteReminder(id: string) {
    await store.remove('reminders', id)
  }

  /** Marks due reminders fired and returns them for the caller to show. */
  async function takeDueReminders(): Promise<(Reminder & { itemName: string | null })[]> {
    const items = new Map((await db.items.toArray()).map((i) => [i.id, i]))
    const due = dueReminders(await db.reminders.toArray(), items, now())
    if (due.length) {
      await put(
        'reminders',
        due.map((r) => ({ ...r, fired_at: now(), updated_at: now() })),
      )
    }
    return due.map((r) => ({ ...r, itemName: (r.item_id && items.get(r.item_id)?.name) || null }))
  }

  let registered = false
  function register() {
    if (registered) return
    registered = true
    store.hooks.complete.push(onComplete)
    store.hooks.timer = { start: (id) => startTimer(id), stop: stopTimer }
  }

  return {
    startTimer,
    stopTimer,
    toggleTimer,
    setEntryTags: setTags,
    resumeLast,
    resumeEntry,
    addEntry,
    editEntry,
    deleteEntry,
    setRunningStart,
    entryTags,
    setRecurrence,
    clearRecurrence,
    recurrenceOf,
    readRule,
    ghosts,
    materialise,
    createReminder,
    deleteReminder,
    takeDueReminders,
    onComplete,
    advanceSchedules,
    register,
  }
}

export const tracking = makeTracking(defaultStore)
tracking.register()

export const createReminder = tracking.createReminder
