import { containerPath } from './tree'
import type { Container, Item } from './types'

/** Where a task lives and when it is planned, to tell same-named tasks apart in pickers. */
export function taskContext(item: Item, containers: Container[]): string {
  const byId = new Map(containers.map((c) => [c.id, c.name]))
  const place = containerPath(containers, item.container_id)
    .slice(-2)
    .map((id) => byId.get(id))
    .filter((n): n is string => !!n)
    .join(' / ')
  const when =
    item.start_at === null
      ? ''
      : new Date(item.start_at).toLocaleDateString('en-GB', {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        })
  return [place, when].filter(Boolean).join(' · ')
}
