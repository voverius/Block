import { STATUSES, mapStatus } from './status'
import type { Item, Status } from './types'

export type Zone = 'before' | 'after' | 'inside'

/** Where a dragged task lands: next to or onto a row, or at the end of a group. */
export type DropTarget =
  { kind: 'row'; id: string; zone: Zone } | { kind: 'end'; container: string }

export interface DropPlan {
  patch: { parent_item_id: string | null; container_id: string; position: number }
  /** The status name to set when the task lands at the top level of another status group. */
  status: string | null
}

/** The zone under the pointer: edges insert before or after, the middle nests. */
export function zoneAt(y: number, height: number, nest = true): Zone {
  if (!nest) return y < height / 2 ? 'before' : 'after'
  if (y < height / 4) return 'before'
  return y > (height * 3) / 4 ? 'after' : 'inside'
}

/** Whether `id` is `ancestor` or one of its subtasks. */
export function isWithin(items: Item[], id: string | null, ancestor: string): boolean {
  const byId = new Map(items.map((i) => [i.id, i]))
  const seen = new Set<string>()
  for (let at = id; at && !seen.has(at); at = byId.get(at)?.parent_item_id ?? null) {
    if (at === ancestor) return true
    seen.add(at)
  }
  return false
}

const order = (a: Item, b: Item) => a.position - b.position || a.name.localeCompare(b.name)

/**
 * The parent, list and position a drop gives the dragged task, and the status it takes when it
 * lands at the top level of another status group; null when the drop is invalid (it would make
 * the task its own ancestor) or changes nothing.
 */
export function planDrop(
  items: Item[],
  movingId: string,
  target: DropTarget,
  o: { groupStatus: string | null; statusOf?: (i: Item) => string },
): DropPlan | null {
  const byId = new Map(items.map((i) => [i.id, i]))
  const moving = byId.get(movingId)
  if (!moving) return null
  const parentOf = (i: Item) =>
    i.parent_item_id && byId.has(i.parent_item_id) ? i.parent_item_id : null
  const siblings = (parent: string | null, container: string) =>
    items
      .filter((i) => parentOf(i) === parent && (parent !== null || i.container_id === container))
      .sort(order)

  let parent: string | null
  let container: string
  let position: number
  if (target.kind === 'end') {
    parent = null
    container = target.container
    const rest = siblings(null, container).filter((i) => i.id !== movingId)
    position = rest.length ? rest[rest.length - 1]!.position + 1 : moving.position
  } else {
    const t = byId.get(target.id)
    if (!t || target.id === movingId) return null
    container = t.container_id
    if (target.zone === 'inside') {
      parent = t.id
      const kids = siblings(t.id, container).filter((i) => i.id !== movingId)
      position = kids.length ? kids[kids.length - 1]!.position + 1 : moving.position
    } else {
      parent = parentOf(t)
      const all = siblings(parent, container)
      const rest = all.filter((i) => i.id !== movingId)
      const at = rest.indexOf(t) + (target.zone === 'after' ? 1 : 0)
      const same = parentOf(moving) === parent && moving.container_id === container
      if (same && all.indexOf(moving) === at) {
        position = moving.position
      } else {
        const prev = rest[at - 1]
        const next = rest[at]
        position =
          prev && next
            ? (prev.position + next.position) / 2
            : prev
              ? prev.position + 1
              : next
                ? next.position - 1
                : moving.position
      }
    }
    if (parent && isWithin(items, parent, movingId)) return null
  }

  const status =
    parent === null && o.groupStatus && o.statusOf && o.statusOf(moving) !== o.groupStatus
      ? o.groupStatus
      : null
  const unchanged =
    parent === parentOf(moving) && container === moving.container_id && position === moving.position
  if (unchanged && !status) return null
  return { patch: { parent_item_id: parent, container_id: container, position }, status }
}

/**
 * A board drop: the card takes the lane's status and keeps its parent. Its position goes between
 * the cards it lands between in the order the lane shows (the end of the lane without a target
 * card), so cards of different parents reorder too. Null when nothing changes.
 */
export function planBoardDrop(
  items: Item[],
  movingId: string,
  lane: { status: string; order: string[] },
  target: { id: string; zone: 'before' | 'after' } | null,
  statusOf: (i: Item) => string,
): DropPlan | null {
  const byId = new Map(items.map((i) => [i.id, i]))
  const moving = byId.get(movingId)
  if (!moving) return null
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const status = same(statusOf(moving), lane.status) ? null : lane.status
  const rest = lane.order.filter((id) => id !== movingId && byId.has(id))
  const t = target && rest.includes(target.id) ? target : null
  const at = t ? rest.indexOf(t.id) + (t.zone === 'after' ? 1 : 0) : rest.length
  let position = moving.position
  if (lane.order.indexOf(movingId) !== at) {
    const prev = byId.get(rest[at - 1] ?? '')?.position
    const next = byId.get(rest[at] ?? '')?.position
    position =
      prev !== undefined && next !== undefined
        ? (prev + next) / 2
        : prev !== undefined
          ? prev + 1
          : next !== undefined
            ? next - 1
            : moving.position
  }
  if (position === moving.position && !status) return null
  const { parent_item_id, container_id } = moving
  return { patch: { parent_item_id, container_id, position }, status }
}

/** Pixels a mouse moves before a press becomes a drag, and a finger before it is a scroll. */
const MOUSE_SLOP = 4
const TOUCH_SLOP = 8

/**
 * What a pointer move does to a pressed, not yet dragging pointer: a mouse starts dragging once
 * it moves a little; a finger that moves before the long press fires is scrolling instead.
 */
export function gestureOnMove(type: string, distance: number): 'wait' | 'start' | 'abort' {
  if (type === 'mouse') return distance >= MOUSE_SLOP ? 'start' : 'wait'
  return distance > TOUCH_SLOP ? 'abort' : 'wait'
}

/**
 * Whether releasing the pointer drops: a drag under way, or a mouse released far enough from
 * where it was pressed with no move in between (a fast one-jump drag). The drop target is then
 * found at the release point.
 */
export function dropsOnRelease(type: string, active: boolean, distance: number): boolean {
  return active || (type === 'mouse' && gestureOnMove(type, distance) === 'start')
}

/**
 * Autoscroll speed in pixels per frame for a pointer at `pos` in a scroller spanning
 * `start`..`end`: negative near the start, positive near the end, faster closer to the edge.
 */
export function edgeSpeed(pos: number, start: number, end: number, edge = 48, max = 18): number {
  const near = (d: number) => max * (1 - Math.min(Math.max(d / edge, 0), 1))
  if (pos < start + edge) return -near(pos - start)
  if (pos > end - edge) return near(end - pos)
  return 0
}

/**
 * Positions for subtasks typed into the inline row under a parent: like ClickUp they go after
 * the existing subtasks, in the order typed. `base` is fixed when the row opens; `n` counts
 * entries so far.
 */
export function inlineSubtaskBase(items: Item[], parentId: string, now: number): number {
  const kids = items.filter((i) => i.parent_item_id === parentId && i.deleted_at === null)
  return kids.length ? Math.max(...kids.map((k) => k.position)) + 1 : now
}

export const inlineSubtaskPosition = (base: number, n: number): number => base + n

/** The position of a task added at the end of a list's top level (manual order). */
export function endPosition(items: Item[], containerId: string, now: number): number {
  const tops = items.filter(
    (i) => i.container_id === containerId && i.parent_item_id === null && i.deleted_at === null,
  )
  return Math.max(now, ...tops.map((i) => i.position + 1))
}

/**
 * The status a task takes when dropped into the group named `name`: the location's imported
 * status of that name, else the native status whose label it is, else ClickUp's name mapping.
 */
export function dropStatus(
  name: string,
  rows: { name: string; type: string | null }[],
): { status: Status; source_status: string | null } {
  const key = name.trim().toLowerCase()
  const r = rows.find((x) => x.name.trim().toLowerCase() === key)
  if (r) return { status: mapStatus(r.name, r.type), source_status: r.name }
  const native = STATUSES.find((s) => s.label.toLowerCase() === key)
  if (native) return { status: native.key, source_status: null }
  return { status: mapStatus(name, null), source_status: name }
}
