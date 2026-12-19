import { dayLabel, dayName, monthName } from './dates'
import { matchScore, rankMatches } from './match'
import { clockText, type TimeFormat } from './settings'
import { statusLabel } from './status'
import {
  buildContainerTree,
  containerKind,
  containerPath,
  unpickableIds,
  type ContainerKind,
  type ContainerNode,
} from './tree'
import type { Container, Status } from './types'

/** One row of the location tree in the move picker (ClickUp's "Browse"). */
export interface LocationRow {
  container: Container
  kind: ContainerKind
  depth: number
  /** Icon colour: the list's own, else its space's. */
  color: string | null
  /** Has children that can be shown. */
  hasKids: boolean
  open: boolean
  /** A list: tasks can move there. */
  target: boolean
  /** Score of the row's own name against the query; null when shown for a relative's match. */
  score: number | null
}

/** Containers pickers may offer: live, not archived or hidden, nor below one that is. */
export function pickableContainers(containers: Container[]): Container[] {
  const out = unpickableIds(containers)
  return containers.filter((c) => !out.has(c.id))
}

/** Spaces and folders open by default: the ones holding `current`. */
export function openFor(containers: Container[], current: string | null | undefined): string[] {
  return current ? containerPath(containers, current).slice(0, -1) : []
}

/**
 * The visible rows of the location tree. Without a query the tree follows `expanded`. With
 * one, a row shows when its name matches (word-prefix), when an ancestor matches (its whole
 * branch) or when a descendant matches (the path down to it); every shown branch is open.
 */
export function locationRows(
  containers: Container[],
  query: string,
  expanded: ReadonlySet<string>,
): LocationRow[] {
  const tree = buildContainerTree(containers)
  const q = query.trim()
  const hits = new Map<string, boolean>()
  const below = (n: ContainerNode): boolean => {
    let any = false
    for (const k of n.children) {
      const own = matchScore(q, k.container.name) !== null
      if (below(k) || own) any = true
    }
    hits.set(n.container.id, any)
    return any
  }
  if (q) tree.forEach(below)
  const out: LocationRow[] = []
  const walk = (
    nodes: ContainerNode[],
    depth: number,
    spaceColor: string | null,
    inHit: boolean,
  ) => {
    for (const n of nodes) {
      const c = n.container
      const score = q ? matchScore(q, c.name) : null
      const shown = !q || inHit || score !== null || hits.get(c.id) === true
      if (!shown) continue
      const kind = containerKind(c, n.children.length > 0)
      const color = depth === 0 ? c.color : (c.color ?? spaceColor)
      const open = q ? n.children.length > 0 : expanded.has(c.id)
      out.push({
        container: c,
        kind,
        depth,
        color,
        hasKids: n.children.length > 0,
        open,
        target: kind === 'list',
        score,
      })
      if (open)
        walk(n.children, depth + 1, depth === 0 ? c.color : spaceColor, inHit || score !== null)
    }
  }
  walk(tree, 0, null, false)
  return out
}

/** The list Enter picks: the best-scoring target row, the first one on a tie. */
export function bestTarget(rows: LocationRow[]): LocationRow | undefined {
  let best: LocationRow | undefined
  for (const r of rows) {
    if (!r.target) continue
    if (!best || (r.score ?? 3) < (best.score ?? 3)) best = r
  }
  return best
}

/** Most recent first, without duplicates, at most `max`. */
export function pushRecent(recents: string[], id: string, max = 5): string[] {
  return [id, ...recents.filter((r) => r !== id)].slice(0, max)
}

interface ParentTask {
  id: string
  name: string
  status: string
}

/**
 * The tasks "Change parent" offers: recents first (the ones that still match), then the rest in
 * the given order, best name match first. Closed tasks stay hidden unless asked for, except the
 * current parent; `hiddenClosed` counts the ones hidden.
 */
export function parentRows<T extends ParentTask>(
  candidates: T[],
  o: {
    q: string
    current: string | null
    recents: string[]
    showClosed: boolean
    isClosed: (status: string) => boolean
  },
): { recent: T[]; rows: T[]; hiddenClosed: number } {
  const byId = new Map(candidates.map((c) => [c.id, c]))
  const visible = (c: T) => o.showClosed || c.id === o.current || !o.isClosed(c.status)
  const hiddenClosed = candidates.filter((c) => !visible(c)).length
  const recent = o.recents
    .map((id) => byId.get(id))
    .filter((c): c is T => !!c && c.id !== o.current && visible(c))
    .filter((c) => matchScore(o.q, c.name) !== null)
  const skip = new Set(recent.map((c) => c.id))
  const ordered = [
    ...candidates.filter((c) => c.id === o.current),
    ...candidates.filter((c) => c.id !== o.current),
  ].filter((c) => visible(c) && !skip.has(c.id))
  return { recent, rows: rankMatches(o.q, ordered, (c) => c.name), hiddenClosed }
}

/** Secondary text of a task row: "Subtask of Plan · Mon 21 Dec · TO DO", to tell twins apart. */
export function taskHint(
  t: {
    status: string
    parent_item_id: string | null
    start_at: number | null
    due_at: number | null
  },
  parentName: string | undefined,
  now: number,
): string {
  const at = t.due_at ?? t.start_at
  return [
    t.parent_item_id && parentName ? `Subtask of ${parentName}` : null,
    at === null ? 'No date' : dayLabel(at, now),
    statusLabel(t.status as Status),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The right-hand hint of a quick date pick: "Sat 2 Jan", or the clock for "Later". */
export function quickHint(p: { key: string; at: number }, format: TimeFormat): string {
  if (p.key === 'later') return clockText(p.at, format)
  const d = new Date(p.at)
  return `${dayName(p.at)} ${d.getDate()} ${monthName(d.getMonth())}`
}

/** Minute of the day of typed text in either clock ("07:00", "7:15 pm", "930"); else null. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?m?\.?$/i.exec(text.trim())
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] === undefined ? 0 : Number(m[2])
  if (min > 59) return null
  if (m[3]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0)
  }
  return h > 23 ? null : h * 60 + min
}
