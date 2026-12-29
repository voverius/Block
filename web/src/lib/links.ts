export interface LinkRow {
  item_id: string
  other_item_id: string
  kind: 'depends_on' | 'linked'
  deleted_at: number | null
}

export interface TaskLinks {
  /** Tasks this one waits for. */
  waitingOn: string[]
  /** Tasks that wait for this one. */
  blocking: string[]
  /** Symmetric links, whichever side was stored. */
  linked: string[]
}

export function linksOf(rows: LinkRow[], id: string): TaskLinks {
  const out: TaskLinks = { waitingOn: [], blocking: [], linked: [] }
  for (const r of rows) {
    if (r.deleted_at !== null) continue
    if (r.kind === 'depends_on') {
      if (r.item_id === id) out.waitingOn.push(r.other_item_id)
      else if (r.other_item_id === id) out.blocking.push(r.item_id)
    } else if (r.item_id === id) out.linked.push(r.other_item_id)
    else if (r.other_item_id === id) out.linked.push(r.item_id)
  }
  return out
}
