import { normalizeRule, occurrenceId } from './recurrence'
import { isClosed } from './status'
import type { Item, Recurrence } from './types'

/**
 * One-time repair of what the earlier engine did wrong: an on-schedule series made a new task
 * for every day that arrived, finished or not, so a daily routine such as Gym piled up open
 * tasks for past days. ClickUp keeps ONE open task per series. This keeps the earliest open
 * task (the one nobody finished, as ClickUp would still show it) and removes the later open
 * copies Block made, soft-deleted with a log so the repair can be undone.
 *
 * A copy counts as Block-made only by its id: the earlier engine derived it from the series id
 * and the occurrence day, and it has no ClickUp id. Imported or hand-made tasks are never
 * removed, and neither is a copy with data of its own beyond a description or time entries
 * (those two move to the kept task); both are listed instead.
 */

type RepairItem = Pick<
  Item,
  | 'id'
  | 'name'
  | 'status'
  | 'start_at'
  | 'due_at'
  | 'deleted_at'
  | 'parent_item_id'
  | 'description'
  | 'description_md'
> & { clickup_id?: string | null }

export interface RepairInput {
  series: Pick<Recurrence, 'id' | 'item_id' | 'rule' | 'deleted_at'>
  items: readonly RepairItem[]
  /** Live time entries per task id. */
  entries: ReadonlyMap<string, string[]>
  /** Tasks with other data of their own: comments, attachments, checklists, values, tags... */
  withData: ReadonlySet<string>
}

export interface RepairPlan {
  seriesId: string
  keepId: string
  previousHeadId: string
  remove: string[]
  moveEntries: { id: string; from: string }[]
  /** A removed task's description to put on the kept task, whose own is empty. */
  description: { from: string; text: string } | null
  /** Open tasks of the series left alone, and why. */
  listed: { id: string; reason: string }[]
}

const at = (i: { start_at: number | null; due_at: number | null }) => i.start_at ?? i.due_at
const textOf = (i: { description: string | null; description_md: string | null }) =>
  (i.description_md ?? i.description ?? '').trim()

/** Whether the earlier engine made this task for the series (by its derived id). */
export function blockMade(
  seriesId: string,
  i: { id: string; start_at: number | null; due_at: number | null; clickup_id?: string | null },
): boolean {
  const t = at(i)
  return !i.clickup_id && t !== null && occurrenceId(seriesId, t) === i.id
}

/** Tasks of a series: its head, the tasks it linked, and copies it made. */
function inSeries(
  s: RepairInput['series'],
  members: ReadonlySet<string>,
  i: RepairInput['items'][number],
) {
  return i.id === s.item_id || members.has(i.id) || blockMade(s.id, i)
}

/** What the repair would do for one series; null when it has at most one open task. */
export function planRepair(input: RepairInput): RepairPlan | null {
  const { series } = input
  if (series.deleted_at !== null) return null
  const rule = normalizeRule(series.rule)
  if (rule.repairUndone) return null
  const members = new Set([...(rule.members ?? []), ...(rule.repair ? [rule.repair.keptId] : [])])
  const open = input.items
    .filter((i) => i.deleted_at === null && !isClosed(i.status) && at(i) !== null)
    .filter((i) => inSeries(series, members, i))
    .sort((a, b) => at(a)! - at(b)!)
  if (open.length < 2) return null
  // First run: the earliest open task stays (the one nobody finished, as ClickUp shows it).
  // After an earlier repair the series has moved on and its head is the live task; the task the
  // earlier repair kept is then one more extra copy, unless it carries data of its own.
  const prior = rule.repair
  const head = prior ? open.find((i) => i.id === series.item_id) : undefined
  const keep = head ?? open[0]!
  const plan: RepairPlan = {
    seriesId: series.id,
    keepId: keep.id,
    previousHeadId: series.item_id,
    remove: [],
    moveEntries: [],
    description: null,
    listed: [],
  }
  let keptText = textOf(keep)
  for (const i of open) {
    if (i === keep) continue
    const released = !!head && i.id === prior?.keptId
    if (!released && !blockMade(series.id, i)) {
      plan.listed.push({ id: i.id, reason: 'not made by Block (imported or added by hand)' })
      continue
    }
    const entries = input.entries.get(i.id) ?? []
    const own = input.withData.has(i.id) || input.items.some((k) => k.parent_item_id === i.id)
    if (own || (released && entries.length)) {
      plan.listed.push({ id: i.id, reason: 'has data of its own' })
      continue
    }
    const text = textOf(i)
    if (text && text !== keptText) {
      if (keptText) {
        plan.listed.push({ id: i.id, reason: 'has its own description' })
        continue
      }
      plan.description = { from: i.id, text: i.description_md ?? i.description ?? '' }
      keptText = text
    }
    for (const e of entries) plan.moveEntries.push({ id: e, from: i.id })
    plan.remove.push(i.id)
  }
  return plan.remove.length ? plan : null
}
