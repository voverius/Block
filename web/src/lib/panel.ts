import { dayLabel } from './dates'
import { matchScore } from './match'
import { containerLabel, unpickableIds } from './tree'
import type { Container, Item } from './types'

/** The palette section a result is listed under. */
export type HitGroup = 'Lists' | 'Folders' | 'Spaces' | 'Tasks'

/** Section order of the palette. */
export const HIT_GROUPS: HitGroup[] = ['Lists', 'Folders', 'Spaces', 'Tasks']

export interface Hit {
  kind: 'item' | 'container'
  id: string
  label: string
  /** Location path ("Work / Time Blocking"). */
  hint: string
  group: HitGroup
  /** Extra line for a task: "Next Mon 21 Dec" for a collapsed series, else its date. */
  detail?: string
  /** Tasks of the same name and list folded into this result (1 = a single task). */
  count?: number
}

const hasDate = (i: Item) => i.start_at !== null || i.due_at !== null
const at = (i: Item) => i.start_at ?? i.due_at ?? 0

/**
 * The task a series result opens and its date line: the next occurrence from now, else the
 * latest one.
 */
export function pickOccurrence(
  members: Item[],
  now: number,
): { item: Item; detail: string | undefined } {
  const dated = members.filter(hasDate).sort((a, b) => at(a) - at(b))
  const next = dated.find((i) => (i.due_at ?? i.start_at ?? 0) >= now)
  if (next) return { item: next, detail: `Next ${dayLabel(at(next), now)}` }
  const last = dated[dated.length - 1]
  if (last) return { item: last, detail: `Last ${dayLabel(at(last), now)}` }
  return { item: members[0]!, detail: undefined }
}

/**
 * Command palette search over live tasks and containers, word-prefix matched (every query word
 * starts a word of the name), name-prefix matches first. Archived and hidden locations and
 * their tasks are left out. Tasks of one name in one list (a recurring series) are one result
 * showing the next date.
 */
export function searchAll(
  query: string,
  items: Item[],
  containers: Container[],
  limit = 30,
  now = Date.now(),
): Hit[] {
  if (!query.trim()) return []
  const out_ = unpickableIds(containers)
  const liveC = containers.filter((c) => c.deleted_at === null)
  const okC = liveC.filter((c) => !out_.has(c.id))
  const ok = new Set(okC.map((c) => c.id))
  const parents = new Set(liveC.map((c) => c.parent_id))
  const out: { hit: Hit; s: number }[] = []
  for (const c of okC) {
    const s = matchScore(query, c.name)
    if (s !== null) {
      const kind =
        c.source_kind ?? (c.parent_id === null ? 'space' : parents.has(c.id) ? 'folder' : 'list')
      const group: HitGroup = kind === 'space' ? 'Spaces' : kind === 'folder' ? 'Folders' : 'Lists'
      const path = containerLabel(liveC, c.parent_id ?? c.id)
      out.push({
        s: s - 0.5,
        hit: { kind: 'container', id: c.id, label: c.name, hint: c.parent_id ? path : '', group },
      })
    }
  }
  const series = new Map<string, { s: number; members: Item[] }>()
  for (const i of items) {
    if (i.deleted_at !== null || !ok.has(i.container_id)) continue
    const s = matchScore(query, i.name)
    if (s === null) continue
    const key = `${i.container_id}\u0000${i.name.trim().toLowerCase()}`
    const g = series.get(key)
    if (g) g.members.push(i)
    else series.set(key, { s, members: [i] })
  }
  for (const { s, members } of series.values()) {
    const { item, detail } = pickOccurrence(members, now)
    out.push({
      s,
      hit: {
        kind: 'item',
        id: item.id,
        label: item.name,
        hint: containerLabel(liveC, item.container_id),
        group: 'Tasks',
        detail: members.length > 1 ? detail : undefined,
        count: members.length,
      },
    })
  }
  return out
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map((o) => o.hit)
}
