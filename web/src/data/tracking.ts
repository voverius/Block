import { store as defaultStore, type Store } from './store'
import {
  DEFAULT_COPY,
  datesAt,
  fires,
  nextOccurrence,
  normalizeRule,
  planCompletion,
  primaryDate,
  taskMinute,
  upcoming,
  type CopyOptions,
  type FinishKind,
  type RecurrenceRule,
  type RepairLog,
} from '../lib/recurrence'
import { planRepair, type RepairPlan } from '../lib/recurrenceRepair'
import { uuidv5 } from '../lib/uuid5'
import { seriesKey } from '../lib/recurrenceInfer'
import { containerPath } from '../lib/tree'
import { makeFieldAuto } from './fieldAuto'
import { getZone, wall, wallToMs } from '../lib/zone'
import { dueReminders, type Reminder, type ReminderSpec } from '../lib/reminders'
import { isClosed, rowsForPath, statusStamps } from '../lib/status'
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
import { formatTracked } from '../lib/format'
import { undoStack } from '../lib/undo'
import { showToast, type ToastInput } from '../ui/controls/toastStore'

/** Namespace of the ids of rows a recurrence copies into its next task. */
const COPY_NAMESPACE = 'b10c4e00-c0b1-5000-8000-0000000000c1'

export interface EntryInput {
  item_id: string | null
  start: number
  end: number
  description?: string | null
  billable?: 0 | 1
  tags?: string[]
}

/** A timer write that failed: why, and how to run it again. */
export interface TimerFailure {
  reason: string
  retry: () => void
}

export interface Ghost {
  key: string
  seriesId: string
  headId: string
  at: number
  start_at: number | null
  due_at: number | null
  name: string
  /** The task's "has a time" flags, so a date without a time previews as one. */
  start_has_time?: Item['start_has_time']
  due_has_time?: Item['due_has_time']
  clickup_id?: Item['clickup_id']
}

export function makeTracking(
  store: Store,
  newId: () => string = uuidv7,
  undo: { push(label: string, run: () => Promise<void>, loud?: boolean): void } = undoStack,
  notify: (t: ToastInput) => void = showToast,
) {
  const { db, now, put } = store
  const fields = makeFieldAuto(store, newId)

  /** The last failed timer write: the control shows it and the toast offers Retry. */
  let failed: TimerFailure | null = null
  const failListeners = new Set<() => void>()
  const setFailed = (f: TimerFailure | null) => {
    failed = f
    failListeners.forEach((l) => l())
  }
  const failure = {
    get: () => failed,
    subscribe(fn: () => void) {
      failListeners.add(fn)
      return () => void failListeners.delete(fn)
    },
  }

  async function nameOf(e: TimeEntry | undefined): Promise<string> {
    const item = e?.item_id ? await db.items.get(e.item_id) : undefined
    return item?.name ?? 'No task'
  }

  /** Switching from a running entry to a new one: one toast, Undo reopens the old entry. */
  async function announceSwitch(before: TimeEntry[], plan: StartPlan) {
    const fresh = plan.start!
    const from = await nameOf(before[0])
    // An entry under a minute is kept and reads "<1m", as in ClickUp.
    const text = `Switched from ${from} to ${await nameOf(fresh)}`
    notify({
      text,
      action: {
        label: 'Undo',
        run: async () => {
          const t = now()
          const others = runningEntries(await allEntries()).filter((e) => e.id !== fresh.id)
          await put('time_entries', [
            ...others.map((e) => stopEntry(e, t)),
            { ...fresh, deleted_at: t, updated_at: t },
            ...before.map((e) => ({
              ...e,
              end_at: null,
              duration_ms: null,
              deleted_at: null,
              updated_at: t,
            })),
          ])
        },
      },
    })
  }

  /**
   * Writes a plan locally. A failed write leaves the previous state, records the failure and
   * offers Retry; a switch gets its one Undo toast.
   */
  async function apply(plan: StartPlan, retry: () => Promise<unknown>): Promise<string | null> {
    const before = runningEntries(await allEntries())
    try {
      const rows = [...plan.stop, ...(plan.start ? [plan.start] : [])]
      if (rows.length) await put('time_entries', rows)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      setFailed({ reason, retry: () => void retry() })
      notify({
        text: `Couldn't ${plan.start ? 'start' : 'stop'} the timer: ${reason}`,
        tone: 'error',
        action: { label: 'Retry', run: async () => void (await retry()) },
      })
      return null
    }
    if (failed) setFailed(null)
    if (plan.start && plan.stop.length) await announceSwitch(before, plan)
    return plan.start?.id ?? null
  }

  async function allEntries(): Promise<TimeEntry[]> {
    return db.time_entries.toArray()
  }

  /** Starts a timer (on a task or none); a running one on another task is stopped first. */
  async function startTimer(itemId: string | null, opts: StartOpts = {}): Promise<string | null> {
    return apply(planStart(await allEntries(), itemId, now(), newId(), opts), () =>
      startTimer(itemId, opts),
    )
  }

  async function stopTimer() {
    const stop = runningEntries(await allEntries()).map((e) => stopEntry(e, now()))
    await apply({ stop, start: null }, stopTimer)
  }

  async function toggleTimer() {
    await apply(planToggle(await allEntries(), now(), newId()), toggleTimer)
  }

  async function resumeLast() {
    await apply(planResume(await allEntries(), now(), newId()), resumeLast)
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

  /** The Timer panel's Add time: one entry, then "Added 1h 30m to Gym" with its own Undo. */
  async function addQuickEntry(p: { item_id: string; start: number; end: number }) {
    const e = await addEntry({ item_id: p.item_id, start: p.start, end: p.end })
    const name = (await db.items.get(p.item_id))?.name ?? 'task'
    notify({
      text: `Added ${formatTracked(e.duration_ms ?? 0)} to ${name}`,
      action: { label: 'Undo', run: () => store.remove('time_entries', e.id) },
    })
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
    undo.push(
      'Time entry deleted',
      async () => {
        await store.update('time_entries', id, { deleted_at: null })
      },
      true,
    )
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

  // Recurrence (clickup-behaviour rules 1-11): ONE task per series, moved on when finished.

  const readRule = (r: Pick<Recurrence, 'rule'>): RecurrenceRule => normalizeRule(r.rule)

  async function recurrenceOf(itemId: string): Promise<Recurrence | undefined> {
    return (await db.recurrences.where('item_id').equals(itemId).toArray()).find(
      (r) => r.deleted_at === null,
    )
  }

  /**
   * Saves a task's rule (the Recur panel's Save). The calendar starts from the task's date as it
   * is now, so the next occurrence follows the rule from there. A task without dates gets its
   * first occurrence from today as its due date.
   */
  async function setRecurrence(itemId: string, rule: RecurrenceRule) {
    const item = await db.items.get(itemId)
    if (!item) return
    const t = now()
    const cur = await recurrenceOf(itemId)
    const old = cur ? readRule(cur) : undefined
    const clean: RecurrenceRule = {
      ...rule,
      v: 2,
      zone: old?.zone ?? rule.zone ?? getZone(),
      key: old?.key ?? rule.key,
      members: old?.members ?? rule.members,
      dismissed: false,
    }
    if (clean.repair === undefined) delete clean.repair
    let anchor = primaryDate(item)
    if (anchor === null) {
      const w = wall(t, clean.zone)
      const first = nextOccurrence(
        { ...clean, timeMin: clean.timeMin ?? 0 },
        wallToMs(w.y, w.m, w.d, 0, 0, 0, 0, clean.zone),
        t - 1,
      )
      anchor = first ?? t
      await store.update('items', itemId, { due_at: anchor })
    }
    await put('recurrences', [
      {
        id: cur?.id ?? newId(),
        item_id: itemId,
        rule: clean,
        anchor_at: anchor,
        // "After N more times" counts from this Save (ClickUp), not from the series' start.
        generated: 0,
        created_at: cur?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      },
    ])
  }

  /**
   * Stop repeating: the rule goes, the task and its history stay as they are, and a detected
   * pattern is never suggested again.
   */
  async function clearRecurrence(itemId: string) {
    const cur = await recurrenceOf(itemId)
    if (!cur) return
    const rule = readRule(cur)
    const head = await db.items.get(cur.item_id)
    const key = rule.key ?? (head ? seriesKey(head.container_id, head.name) : undefined)
    const t = now()
    await put('recurrences', [
      { ...cur, rule: { ...rule, key, dismissed: true }, deleted_at: t, updated_at: t },
    ])
  }

  /** Puts a stopped or changed rule back exactly (Undo). */
  async function restoreRecurrence(row: Recurrence) {
    await put('recurrences', [{ ...row, updated_at: now() }])
  }

  /** The status group a task's status belongs to: Closed (complete), Done, or open. */
  async function finishKind(item: Item): Promise<FinishKind | null> {
    if (!isClosed(item.status)) return null
    if (item.status === 'cancelled') return 'done'
    const rows = rowsForPath(
      (await db.statuses.toArray()).filter((r) => r.deleted_at === null),
      containerPath(await db.containers.toArray(), item.container_id),
    )
    const name = (item.source_status ?? '').trim().toLowerCase()
    const row = rows.find((r) => r.name.trim().toLowerCase() === name)
    return row?.type === 'done' ? 'done' : 'closed'
  }

  /**
   * The store hook for a task's new dates: an ordinary edit of its clock time clears the rule's
   * explicit "at", so the repeats follow the task; a move by whole days keeps it.
   */
  async function onDates(before: Item, after: Item) {
    const cur = await recurrenceOf(after.id)
    if (!cur) return
    const rule = readRule(cur)
    if (rule.v !== 2 || rule.timeMin === null) return
    const was = taskMinute(rule, before)
    const is = taskMinute(rule, after)
    if (was === null || is === null || was === is) return
    await put('recurrences', [{ ...cur, rule: { ...rule, timeMin: null }, updated_at: now() }])
  }

  /**
   * Once the task has moved to an explicit "at", the task's own time is that time: the rule
   * drops it, so a later move of the task is what the repeats follow. Older rules stay as stored.
   */
  const settled = (rule: RecurrenceRule): Partial<Recurrence> =>
    rule.v === 2 && rule.timeMin !== null ? { rule: { ...rule, timeMin: null } } : {}

  /**
   * A series moves on from its task (finished, or skipped): reopens it with the next dates, or
   * leaves it and creates the next task. The step to the last occurrence removes the rule, so
   * that occurrence is a plain task. Returns false when the rule had already ended.
   */
  async function moveOn(cur: Recurrence, item: Item, at: number, skip = false): Promise<boolean> {
    const t = now()
    const rule = readRule(cur)
    const plan = planCompletion({
      rule,
      generated: cur.generated,
      anchorAt: cur.anchor_at,
      item,
      completedAt: at,
      seriesId: cur.id,
    })
    if (plan.kind === 'end') {
      await put('recurrences', [{ ...cur, deleted_at: t, updated_at: t }])
      return false
    }
    const ended = plan.last ? { deleted_at: t } : {}
    if (plan.kind === 'reopen' || skip) {
      await store.update('items', item.id, {
        ...(skip ? {} : { status: plan.status, ...statusStamps(plan.status, t) }),
        start_at: plan.start_at,
        due_at: plan.due_at,
      })
      await put('recurrences', [
        { ...cur, ...settled(rule), generated: plan.generated, updated_at: t, ...ended },
      ])
      return true
    }
    // A day the repair removed stays removed: the series goes on to the next one after it, so a
    // stale or repeated completion cannot bring a copy back.
    const gone = new Set(rule.repair?.removed ?? [])
    let next = plan
    for (let i = 0; i < 400 && next.kind === 'create' && gone.has(next.id!); i++) {
      const after = planCompletion({
        rule,
        generated: next.generated,
        anchorAt: cur.anchor_at,
        item: { start_at: next.start_at, due_at: next.due_at },
        completedAt: Math.max(at, next.due_at ?? next.start_at ?? at),
        seriesId: cur.id,
      })
      if (after.kind !== 'create') break
      next = after
    }
    const id = next.id!
    const known = await db.items.get(id)
    // Another device made it already; a deleted one (an undone completion) comes back.
    if (!known || (known.deleted_at !== null && !gone.has(id))) {
      await cloneItem(item, id, next.start_at, next.due_at, rule.copy)
    }
    await put('recurrences', [
      {
        ...cur,
        ...settled(rule),
        item_id: id,
        generated: next.generated,
        updated_at: t,
        ...(next.last ? { deleted_at: t } : {}),
      },
    ])
    return true
  }

  /**
   * The store hook for a finished task: the rule moves on if its "When" says so. A task moved on
   * from another finished status (`from`, e.g. Done to Closed) moves on only when that status
   * could not have fired the rule.
   */
  async function onComplete(item: Item, from?: Item) {
    const cur = await recurrenceOf(item.id)
    if (!cur) return
    const rule = readRule(cur)
    if (from && fires(rule, await finishKind(from))) return
    if (fires(rule, await finishKind(item))) await moveOn(cur, item, item.closed_at ?? now())
  }

  /**
   * Skip to next date: the task moves to its next occurrence without being finished. Resolves
   * to an undo that puts the dates and the rule back; null when there is nothing to skip to.
   */
  async function skipToNext(itemId: string): Promise<(() => Promise<void>) | null> {
    const cur = await recurrenceOf(itemId)
    const item = await db.items.get(itemId)
    if (!cur || !item) return null
    if (!(await moveOn(cur, item, now(), true))) {
      await restoreRecurrence(cur)
      return null
    }
    return async () => {
      await store.update('items', itemId, { start_at: item.start_at, due_at: item.due_at })
      await restoreRecurrence(cur)
    }
  }

  /**
   * Sync recurrence to due date: the rule's calendar restarts from the task's date as it is
   * now: its weekday (a one-day weekly rule), its day of the month and its time.
   */
  async function syncToDue(itemId: string) {
    const cur = await recurrenceOf(itemId)
    const item = await db.items.get(itemId)
    const p = item ? primaryDate(item) : null
    if (!cur || !item || p === null) return
    const rule = readRule(cur)
    const wd = wall(p, rule.zone ?? getZone()).wd
    const weekdays = rule.unit === 'week' && rule.weekdays.length <= 1 ? [wd] : rule.weekdays
    await put('recurrences', [
      {
        ...cur,
        anchor_at: p,
        rule: { ...rule, v: 2, weekdays, timeMin: null },
        updated_at: now(),
      },
    ])
  }

  /**
   * Copies a task for its next occurrence under `id`, with what the rule's include options say:
   * description, subtasks (dates shifted along), checklists (unticked unless kept), field values,
   * relationships, attachments and tags; never time entries. Copies get ids derived from `id`,
   * so another device makes the same rows. An auto-filled Week follows the new dates.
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
      clickup_id: null,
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
      if (copy.tags) {
        const tags = (await db.item_tags.where('item_id').equals(oldId).toArray()).filter(
          (l) => l.deleted_at === null,
        )
        if (tags.length)
          await put(
            'item_tags',
            tags.map((l) => ({ ...l, item_id: newId, ...stamp })),
          )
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
    // The copied Week value is the old task's: auto-fill recalculates it from the new dates.
    await fields.applyAutoWeek([...ids.values()])
    return copyItem
  }

  /**
   * Previews of a series' coming occurrences in [from, to]: the dates its task will take if it
   * is finished on time, after both its own date and now. Read-only; never stored.
   */
  async function ghosts(from: number, to: number): Promise<Ghost[]> {
    const out: Ghost[] = []
    const t = now()
    const series = (await db.recurrences.toArray()).filter((r) => r.deleted_at === null)
    for (const s of series) {
      const rule = readRule(s)
      if (rule.unit === 'days_after' || rule.dismissed) continue
      const head = await db.items.get(s.item_id)
      if (!head || head.deleted_at !== null || primaryDate(head) === null) continue
      const times = upcoming({
        rule,
        anchorAt: s.anchor_at,
        item: head,
        now: t,
        generated: s.generated,
        until: to,
        count: 400,
      })
      for (const at of times) {
        const d = datesAt(head, at)
        const startAt = d.start_at ?? at
        if ((d.due_at ?? startAt) < from) continue
        out.push({
          key: `${s.id}|${at}`,
          seriesId: s.id,
          headId: head.id,
          at: startAt,
          name: head.name,
          start_at: d.start_at,
          due_at: d.due_at,
          // Previews read their clock like the task: its flags and where it came from.
          start_has_time: head.start_has_time,
          due_has_time: head.due_has_time,
          clickup_id: head.clickup_id,
        })
      }
    }
    return out
  }

  /**
   * The one-time repair of the copies the earlier engine made (see `planRepair`). Idempotent;
   * each series it changes keeps a log on its rule, which `undoRepair` reverses.
   */
  async function repairSeries(): Promise<{ plan: RepairPlan; name: string; announce: boolean }[]> {
    const done: { plan: RepairPlan; name: string; announce: boolean }[] = []
    const series = (await db.recurrences.toArray()).filter((r) => r.deleted_at === null)
    if (!series.length) return done
    const items = await db.items.toArray()
    const entries = new Map<string, string[]>()
    for (const e of await db.time_entries.toArray()) {
      if (e.deleted_at !== null || e.item_id === null) continue
      entries.set(e.item_id, [...(entries.get(e.item_id) ?? []), e.id])
    }
    const withData = new Set<string>()
    const tables = [
      db.comments,
      db.attachments,
      db.checklists,
      db.field_values,
      db.item_tags,
      db.item_links,
    ] as unknown as {
      toArray(): Promise<{ item_id: string | null; deleted_at: number | null }[]>
    }[]
    for (const tbl of tables) {
      for (const r of await tbl.toArray())
        if (r.deleted_at === null && r.item_id) withData.add(r.item_id)
    }
    for (const l of await db.item_links.toArray())
      if (l.deleted_at === null) withData.add(l.other_item_id)
    for (const s of series) {
      const plan = planRepair({ series: s, items, entries, withData })
      if (!plan) continue
      const t = now()
      const keep = items.find((i) => i.id === plan.keepId)!
      for (const id of plan.remove) await store.remove('items', id)
      for (const m of plan.moveEntries)
        await store.update('time_entries', m.id, { item_id: plan.keepId })
      if (plan.description) {
        await store.update('items', plan.keepId, { description_md: plan.description.text })
      }
      const fresh = (await db.recurrences.get(s.id)) ?? s
      const before = readRule(fresh).repair
      const mine: RepairLog = {
        at: t,
        keptId: plan.keepId,
        previousHeadId: plan.previousHeadId,
        removed: plan.remove,
        movedEntries: plan.moveEntries,
        description: plan.description
          ? {
              from: plan.description.from,
              before: keep.description,
              beforeMd: keep.description_md,
              onId: plan.keepId,
            }
          : null,
      }
      // A later run (a stale client brought copies back) joins the earlier log, so one Undo
      // reverses everything the repair removed; the owner is told once.
      const log: RepairLog = before
        ? {
            ...mine,
            removed: [...new Set([...before.removed, ...plan.remove])],
            movedEntries: [...before.movedEntries, ...plan.moveEntries],
            description: mine.description ?? before.description,
            notified: true,
          }
        : { ...mine, notified: true }
      await put('recurrences', [
        {
          ...fresh,
          item_id: plan.keepId,
          rule: { ...readRule(fresh), repair: log },
          updated_at: t,
        },
      ])
      done.push({ plan, name: keep.name, announce: !before?.notified })
    }
    return done
  }

  /** Reverses `repairSeries` for one series from the log on its rule. */
  async function undoRepair(seriesId: string) {
    const s = await db.recurrences.get(seriesId)
    const log = s ? readRule(s).repair : undefined
    if (!s || !log) return
    for (const id of log.removed) await store.update('items', id, { deleted_at: null })
    for (const m of log.movedEntries) await store.update('time_entries', m.id, { item_id: m.from })
    if (log.description) {
      await store.update('items', log.description.onId ?? log.keptId, {
        description: log.description.before,
        description_md: log.description.beforeMd,
      })
    }
    const rule = readRule(s)
    delete rule.repair
    rule.repairUndone = now()
    await put('recurrences', [{ ...s, item_id: log.previousHeadId, rule, updated_at: now() }])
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
    store.hooks.dates.push(onDates)
    store.hooks.timer = { start: (id) => startTimer(id), stop: stopTimer }
  }

  return {
    failure,
    startTimer,
    stopTimer,
    toggleTimer,
    setEntryTags: setTags,
    resumeLast,
    resumeEntry,
    addEntry,
    addQuickEntry,
    editEntry,
    deleteEntry,
    setRunningStart,
    entryTags,
    setRecurrence,
    clearRecurrence,
    restoreRecurrence,
    recurrenceOf,
    readRule,
    skipToNext,
    syncToDue,
    ghosts,
    repairSeries,
    undoRepair,
    createReminder,
    deleteReminder,
    takeDueReminders,
    onComplete,
    register,
  }
}

export const tracking = makeTracking(defaultStore)
tracking.register()

export const createReminder = tracking.createReminder
