import { currentRowOf, mapStatus, rowsForPath, type StatusRow } from './status'
import { containerPath } from './tree'
import type { Container, Item, Status } from './types'

/** What a status means for tasks in it. */
export type Behaviour = 'open' | 'active' | 'complete' | 'closed'

export interface Draft {
  id: string
  name: string
  color: string
  type: string
}

export const BEHAVIOURS: { key: Behaviour; label: string }[] = [
  { key: 'open', label: 'Not started' },
  { key: 'active', label: 'Active' },
  { key: 'complete', label: 'Completed' },
  { key: 'closed', label: 'Closed without completion' },
]

const norm = (s: string) => s.trim().toLowerCase()
const isCancelName = (s: string) => ['cancelled', 'canceled'].includes(norm(s))

export function behaviourOf(r: Pick<Draft, 'name' | 'type'>): Behaviour {
  if (r.type === 'open') return 'open'
  if (r.type === 'custom') return 'active'
  if (r.type === 'done' || isCancelName(r.name)) return 'closed'
  return r.type === 'closed' ? 'complete' : 'active'
}

/** The stored type of a behaviour: ClickUp's `done` group is closed without completion. */
export const typeOf = (b: Behaviour): string =>
  ({ open: 'open', active: 'custom', complete: 'closed', closed: 'done' })[b]

/** Reasons a status set cannot be saved; empty when it can. */
export function validateStatuses(rows: Draft[]): string[] {
  const out: string[] = []
  const names = rows.map((r) => norm(r.name))
  if (names.some((n) => !n)) out.push('Give every status a name')
  if (new Set(names.filter(Boolean)).size < names.filter(Boolean).length)
    out.push('Status names must be different')
  const count = (b: Behaviour) => rows.filter((r) => behaviourOf(r) === b).length
  if (count('open') === 0) out.push('Keep one status that new tasks start in')
  if (count('open') > 1) out.push('Only one status can be the starting one')
  if (count('complete') === 0) out.push('Keep one status that means completed')
  if (count('complete') > 1) out.push('Only one status can mean completed')
  return out
}

/** How many tasks sit in each status of a list, by lower-case status name. */
export function occupancy(
  rows: Draft[],
  items: Pick<Item, 'status' | 'source_status'>[],
): Map<string, number> {
  const live = rows.map((r) => ({ ...r, container_id: '', color: r.color, position: 0 }))
  const out = new Map<string, number>()
  for (const item of items) {
    const row = currentRowOf(live as unknown as StatusRow[], item.status, item.source_status)
    if (row) out.set(norm(row.name), (out.get(norm(row.name)) ?? 0) + 1)
  }
  return out
}

export interface ItemMove {
  id: string
  status: Status
  source_status: string
}

/**
 * The tasks a saved set changes: a rename or a new behaviour re-maps the tasks in that status,
 * a removed status moves its tasks to `replacements[old id]` (a draft id). Everything else, and
 * every other list, stays as it is.
 */
export function planItems(
  old: (StatusRow & { id: string })[],
  drafts: Draft[],
  replacements: Record<string, string>,
  items: Pick<Item, 'id' | 'status' | 'source_status'>[],
): ItemMove[] {
  const moves: ItemMove[] = []
  for (const item of items) {
    const row = currentRowOf(old, item.status, item.source_status) as
      (StatusRow & { id: string }) | undefined
    if (!row) continue
    const draft = drafts.find((d) => d.id === row.id)
    const target = draft ?? drafts.find((d) => d.id === replacements[row.id])
    if (!target) continue
    if (draft && draft.name === row.name && draft.type === row.type) continue
    const status = mapStatus(target.name, target.type)
    if (status !== item.status || target.name !== item.source_status) {
      if (draft && status === item.status && norm(target.name) === norm(item.source_status ?? ''))
        continue
      moves.push({ id: item.id, status, source_status: target.name })
    }
  }
  return moves
}

/**
 * The live tasks that sit in the status set of `containerId`: its own and those of lists below
 * it that inherit it. A list below with its own set keeps it, and so do sibling lists.
 */
export function itemsInSet<T extends Pick<Item, 'container_id' | 'deleted_at'>>(
  containers: Container[],
  rows: StatusRow[],
  containerId: string,
  items: T[],
): T[] {
  const live = rows.filter((r) => r.deleted_at === null)
  return items.filter((i) => {
    if (i.deleted_at !== null) return false
    const path = containerPath(containers, i.container_id)
    const at = path.indexOf(containerId)
    if (at < 0) return false
    const owner = rowsForPath(live, path)[0]?.container_id
    return !owner || path.indexOf(owner) <= at
  })
}
