import { containerLabel } from './tree'
import type { Container, Item } from './types'

export interface Hit {
  kind: 'item' | 'container'
  id: string
  label: string
  hint: string
}

/** Command palette search over live tasks and containers. Every word must match. */
export function searchAll(
  query: string,
  items: Item[],
  containers: Container[],
  limit = 30,
): Hit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const liveC = containers.filter((c) => c.deleted_at === null)
  const score = (text: string): number | null => {
    const t = text.toLowerCase()
    if (!words.every((w) => t.includes(w))) return null
    return t.startsWith(words[0]!) ? 0 : t.includes(` ${words[0]!}`) ? 1 : 2
  }
  const out: { hit: Hit; s: number }[] = []
  for (const c of liveC) {
    const s = score(c.name)
    if (s !== null) {
      const path = containerLabel(liveC, c.id)
      out.push({ s: s - 0.5, hit: { kind: 'container', id: c.id, label: c.name, hint: path } })
    }
  }
  const byId = new Map(liveC.map((c) => [c.id, c]))
  for (const i of items) {
    if (i.deleted_at !== null || !byId.has(i.container_id)) continue
    const s = score(i.name)
    if (s !== null) {
      out.push({
        s,
        hit: { kind: 'item', id: i.id, label: i.name, hint: containerLabel(liveC, i.container_id) },
      })
    }
  }
  return out
    .sort((a, b) => a.s - b.s)
    .slice(0, limit)
    .map((o) => o.hit)
}
