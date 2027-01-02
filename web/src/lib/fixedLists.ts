import type { Container } from './types'
import { uuidv5 } from './uuid5'

/** What every space holds at its top level, in this order. All-day tasks come only from these. */
export const FIXED_NAMES = ['Tasks', 'Recurring'] as const
const NAMESPACE = '5c1f7d0e-7b0b-4c39-9a53-3d0a6a0f4c11'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.toLowerCase()

/** The same on every device, so two that add it at once make one list. */
export const fixedListId = (spaceId: string, name: string) =>
  uuidv5(`${spaceId}|${name}`, NAMESPACE)

/** The place directly in the space that has this name; the oldest one when there are several. */
function fixedIn(containers: Container[], spaceId: string, name: string): Container | undefined {
  return containers
    .filter((c) => c.parent_id === spaceId && c.deleted_at === null && same(c.name, name))
    .sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1))[0]
}

/** The compulsory places of all spaces with their rank: they stay where they are. */
export function fixedRanks(containers: Container[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const s of containers) {
    if (s.parent_id !== null || s.deleted_at !== null) continue
    FIXED_NAMES.forEach((name, rank) => {
      const c = fixedIn(containers, s.id, name)
      if (c) out.set(c.id, rank)
    })
  }
  return out
}

/**
 * The rows that give every space in use its compulsory lists. A new one is as old as its space,
 * so it never wins over a change another device made to it.
 */
export function missingFixed(containers: Container[], now: number): Container[] {
  const byId = new Map(containers.map((c) => [c.id, c]))
  const out: Container[] = []
  for (const s of containers) {
    if (s.parent_id !== null || s.deleted_at !== null || s.archived) continue
    FIXED_NAMES.forEach((name, rank) => {
      const found = fixedIn(containers, s.id, name)
      if (found && !found.archived) return
      const id = fixedListId(s.id, name)
      const old = found ?? byId.get(id)
      out.push(
        old
          ? {
              ...old,
              ...(found ? {} : { name, parent_id: s.id }),
              archived: 0,
              deleted_at: null,
              updated_at: now,
            }
          : {
              id,
              parent_id: s.id,
              name,
              color: null,
              position: rank,
              archived: 0,
              source_kind: 'list',
              created_at: s.created_at,
              updated_at: s.created_at,
              deleted_at: null,
            },
      )
    })
  }
  return out
}
