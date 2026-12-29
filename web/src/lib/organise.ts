/**
 * "Organise sessions by year": a yearly parent (a task such as "Gym 2024" whose subtasks are the
 * sessions) is archived and its direct subtasks become standalone, with year views doing the
 * grouping. Everything here is pure: it plans the row writes and the migration record; the data
 * layer (data/organise.ts) writes them in one transaction so they sync as normal revisions.
 *
 * The record keeps every original relation, so Undo puts back exactly what this run changed and
 * touches nothing else (later edits and new sessions stay as they are).
 */
import { sessionDate } from './year'
import { wall } from './zone'
import type { Item, TimeEntry } from './types'

/** The synced key (budget_settings) of the record of one parent. */
export const organiseKey = (parentId: string) => `organise:${parentId}`
export const ORGANISE_PREFIX = 'organise:'

export interface Conflict {
  id: string
  name: string
  reason: 'deleted' | 'moved'
}

export interface OrganiseRecord {
  v: 1
  /** applied: organised; undone: put back; dismissed: the header prompt was closed. */
  state: 'applied' | 'undone' | 'dismissed'
  listId: string
  parentId: string
  parentName: string
  /** When the organisation ran. */
  at: number
  /** The parent's archive flag before the run. */
  parentArchived: 0 | 1
  /** Each direct child with the parent it had. */
  children: { id: string; parent: string; rev: number | null; updated_at: number }[]
  /** What the time entries of the children looked like (they are never written to). */
  entryCount: number
  entryMs: number
  entryDigest: string
  undoneAt?: number
  conflicts?: Conflict[]
}

const live = (i: Item) => i.deleted_at === null

/** A top-level, unarchived item named with a year ("Gym 2024") that has direct subtasks. */
export const isYearlyParent = (i: Item, all: Item[]): boolean =>
  live(i) &&
  !i.archived &&
  i.parent_item_id === null &&
  /(^|\s)(19|20)\d{2}$/.test(i.name.trim()) &&
  all.some((k) => live(k) && k.parent_item_id === i.id)

export const findYearlyParents = (items: Item[], listId: string): Item[] =>
  items.filter((i) => i.container_id === listId && isYearlyParent(i, items))

/** FNV-1a of the sorted ids: a short fingerprint of exactly which entries were involved. */
export function digest(ids: string[]): string {
  let h = 0x811c9dc5
  for (const c of [...ids].sort().join('|')) {
    h ^= c.charCodeAt(0)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export interface Preview {
  parent: Item
  children: number
  /** Subtasks below the direct children; they keep their place. */
  nested: number
  entryCount: number
  entryMs: number
  entryDigest: string
  /** Time entries on the parent itself: these block the organisation. */
  parentEntries: number
  byYear: { year: number; count: number }[]
  blockers: string[]
}

const durationOf = (e: TimeEntry) => e.duration_ms ?? (e.end_at ?? e.start_at) - e.start_at

export function previewOf(parentId: string, items: Item[], entries: TimeEntry[]): Preview | null {
  const parent = items.find((i) => i.id === parentId && live(i))
  if (!parent) return null
  const kids = items.filter((i) => live(i) && i.parent_item_id === parentId)
  const kidIds = new Set(kids.map((k) => k.id))
  let nested = 0
  let frontier = kids.map((k) => k.id)
  while (frontier.length) {
    const below = items.filter(
      (i) => live(i) && i.parent_item_id !== null && frontier.includes(i.parent_item_id),
    )
    nested += below.length
    frontier = below.map((b) => b.id)
  }
  const liveEntries = entries.filter((e) => e.deleted_at === null)
  const mine = liveEntries.filter((e) => e.item_id !== null && kidIds.has(e.item_id))
  const parentEntries = liveEntries.filter((e) => e.item_id === parentId).length
  const years = new Map<number, number>()
  for (const k of kids) {
    const d = sessionDate(k)
    if (d !== null) years.set(wall(d).y, (years.get(wall(d).y) ?? 0) + 1)
  }
  const blockers: string[] = []
  if (parentEntries)
    blockers.push(
      `${parentName(parent)} holds ${parentEntries} time ${parentEntries === 1 ? 'entry' : 'entries'} of its own. Move them to a session first.`,
    )
  return {
    parent,
    children: kids.length,
    nested,
    entryCount: mine.length,
    entryMs: mine.reduce((s, e) => s + durationOf(e), 0),
    entryDigest: digest(mine.map((e) => e.id)),
    parentEntries,
    byYear: [...years].map(([year, count]) => ({ year, count })).sort((a, b) => a.year - b.year),
    blockers,
  }
}

const parentName = (p: Item) => `"${p.name}"`

export type ApplyPlan =
  | { kind: 'plan'; items: Item[]; record: OrganiseRecord }
  | { kind: 'done' | 'missing' | 'blocked'; reason?: string }

/** The writes of one organisation: direct children to top level, parent archived. */
export function planApply(
  parentId: string,
  items: Item[],
  entries: TimeEntry[],
  now: number,
): ApplyPlan {
  const pre = previewOf(parentId, items, entries)
  if (!pre) return { kind: 'missing' }
  const { parent } = pre
  if (parent.archived) return { kind: 'done' }
  if (!pre.children) return { kind: 'done' }
  if (pre.blockers.length) return { kind: 'blocked', reason: pre.blockers.join(' ') }
  const kids = items.filter((i) => live(i) && i.parent_item_id === parentId)
  const rows: Item[] = [
    ...kids.map((k) => ({ ...k, parent_item_id: null, updated_at: now })),
    { ...parent, archived: 1 as const, updated_at: now },
  ]
  return {
    kind: 'plan',
    items: rows,
    record: {
      v: 1,
      state: 'applied',
      listId: parent.container_id,
      parentId,
      parentName: parent.name,
      at: now,
      parentArchived: parent.archived,
      children: kids.map((k) => ({
        id: k.id,
        parent: parentId,
        rev: k.rev ?? null,
        updated_at: k.updated_at,
      })),
      entryCount: pre.entryCount,
      entryMs: pre.entryMs,
      entryDigest: pre.entryDigest,
    },
  }
}

export interface UndoPlan {
  items: Item[]
  conflicts: Conflict[]
  record: OrganiseRecord
}

/** Puts the original relations back; a session moved or deleted since is reported, not touched. */
export function planUndo(record: OrganiseRecord, items: Item[], now: number): UndoPlan {
  if (record.state !== 'applied') return { items: [], conflicts: [], record }
  const byId = new Map(items.map((i) => [i.id, i]))
  const rows: Item[] = []
  const conflicts: Conflict[] = []
  for (const c of record.children) {
    const cur = byId.get(c.id)
    if (!cur) continue
    if (cur.deleted_at !== null) conflicts.push({ id: c.id, name: cur.name, reason: 'deleted' })
    else if (cur.container_id !== record.listId)
      conflicts.push({ id: c.id, name: cur.name, reason: 'moved' })
    else if (cur.parent_item_id === c.parent) continue
    else if (cur.parent_item_id !== null)
      conflicts.push({ id: c.id, name: cur.name, reason: 'moved' })
    else rows.push({ ...cur, parent_item_id: c.parent, updated_at: now })
  }
  const parent = byId.get(record.parentId)
  if (parent && parent.deleted_at === null && parent.archived !== record.parentArchived) {
    rows.push({ ...parent, archived: record.parentArchived, updated_at: now })
  }
  return {
    items: rows,
    conflicts,
    record: { ...record, state: 'undone', undoneAt: now, conflicts },
  }
}
