import { KEY_COLUMNS, type TableName } from './types'

interface Stamp {
  updated_at: number
}

/** Last writer wins by updated_at; the server wins ties. */
export function mergeRow<T extends Stamp>(
  local: T | undefined,
  remote: T,
): { row: T; remoteWon: boolean } {
  if (!local || remote.updated_at >= local.updated_at) return { row: remote, remoteWon: true }
  return { row: local, remoteWon: false }
}

export function rowKey(table: TableName, row: Record<string, unknown>): string {
  return KEY_COLUMNS[table].map((c) => String(row[c])).join('|')
}

export function keyValues(table: TableName, key: string): unknown[] {
  return key.split('|').slice(0, KEY_COLUMNS[table].length)
}

/** Clients never send rev or clickup_id. */
export function pushPayload(row: Record<string, unknown>): Record<string, unknown> {
  const { rev: _rev, clickup_id: _clickup, ...rest } = row
  void _rev
  void _clickup
  return rest
}
