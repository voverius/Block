import { containerPath } from './tree'
import { rowsForPath, statusColorIn, statusPalette, type StatusPalette } from './status'
import type { Container, Item, StatusDef } from './types'

/** Status colours from the `statuses` table, resolved per container with ancestor fallback. */
export function makeStatusColors(rows: StatusDef[], containers: Container[]) {
  const cache = new Map<string, ReturnType<typeof rowsForPath>>()
  const rowsOf = (containerId: string | null) => {
    if (!containerId) return []
    let found = cache.get(containerId)
    if (!found) {
      found = rowsForPath(rows, containerPath(containers, containerId))
      cache.set(containerId, found)
    }
    return found
  }
  return {
    colorOf: (item: Pick<Item, 'container_id' | 'status' | 'source_status'>) =>
      statusColorIn(rowsOf(item.container_id), item.status, item.source_status),
    paletteOf: (containerId: string | null): StatusPalette => statusPalette(rowsOf(containerId)),
  }
}

export type StatusColors = ReturnType<typeof makeStatusColors>
