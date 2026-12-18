import { descendantIds } from './tree'
import type { Container, Item, Status } from './types'

/** Saved view filters, as ClickUp's "Location/List is" and "Status is"; null means any. */
export interface ViewFilters {
  lists: string[] | null
  statuses: Status[] | null
}

export const NO_FILTERS: ViewFilters = { lists: null, statuses: null }

const active = (v: unknown[] | null): v is unknown[] => v !== null && v.length > 0

export const filterCount = (f: ViewFilters) =>
  Number(active(f.lists)) + Number(active(f.statuses))

/** Predicate for items passing every active filter (locations include their contents). */
export function matchesFilters(f: ViewFilters, containers: Container[]) {
  const places = active(f.lists)
    ? new Set(f.lists.flatMap((id) => [id, ...descendantIds(containers, id)]))
    : null
  const statuses = active(f.statuses) ? new Set(f.statuses) : null
  return (i: Pick<Item, 'container_id' | 'status'>) =>
    (!places || places.has(i.container_id)) && (!statuses || statuses.has(i.status))
}
