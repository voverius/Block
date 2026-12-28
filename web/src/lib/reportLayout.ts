/**
 * How the owner arranged the Reports dashboard: the order of the periods, how wide and tall each
 * is, and how its two cards share the width. Whatever was never touched keeps its default, so a
 * new period or year falls into its usual place.
 */
export interface PeriodLayout {
  /** Width in twelfths of the page. */
  w?: number
  /** Card height in px; without it the cards fit their rows. */
  h?: number
  /** The first card's share of the period's width. */
  split?: number
  /** By Project before Overall. */
  flip?: boolean
  /** Starts a line of its own. */
  row?: boolean
}

export interface ReportLayout {
  /** Period keys in the owner's order. */
  order: string[]
  size: Record<string, PeriodLayout>
}

export interface Placed {
  key: string
  w: number
  h: number | null
  split: number
  flip: boolean
  row: boolean
}

export type Side = 'left' | 'right' | 'top' | 'bottom'

export const COLUMNS = 12
export const MIN_W = 4
export const MIN_H = 120
export const MAX_H = 1600
export const NO_LAYOUT: ReportLayout = { order: [], size: {} }

const within = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined

/** Whole twelfths, never narrower than a readable card pair. */
export const clampW = (v: number) => Math.round(within(v, MIN_W, COLUMNS)!)
export const clampH = (v: number) => Math.round(within(v, MIN_H, MAX_H)!)
export const clampSplit = (v: number) => Math.round(within(v, 0.2, 0.8)! * 100) / 100

export function normalizeLayout(raw: unknown): ReportLayout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const order = Array.isArray(r.order)
    ? [...new Set(r.order.filter((k): k is string => typeof k === 'string'))]
    : []
  const size: Record<string, PeriodLayout> = {}
  const from = r.size && typeof r.size === 'object' ? (r.size as Record<string, unknown>) : {}
  for (const [key, v] of Object.entries(from)) {
    if (!v || typeof v !== 'object') continue
    const s = v as Record<string, unknown>
    const w = within(s.w, MIN_W, COLUMNS)
    const h = within(s.h, MIN_H, MAX_H)
    const split = within(s.split, 0.2, 0.8)
    const out: PeriodLayout = {
      ...(w === undefined ? {} : { w: clampW(w) }),
      ...(h === undefined ? {} : { h: clampH(h) }),
      ...(split === undefined ? {} : { split: clampSplit(split) }),
      ...(typeof s.flip === 'boolean' ? { flip: s.flip } : {}),
      ...(typeof s.row === 'boolean' ? { row: s.row } : {}),
    }
    if (Object.keys(out).length) size[key] = out
  }
  return { order, size }
}

export const isDefaultLayout = (l: ReportLayout) =>
  l.order.length === 0 && Object.keys(l.size).length === 0

/** The periods in the owner's order; one it does not know goes before its usual follower. */
function ordered<T extends { key: string }>(sections: T[], order: string[]): T[] {
  const out = order.flatMap((k) => sections.filter((s) => s.key === k))
  for (let i = sections.length - 1; i >= 0; i--) {
    const s = sections[i]!
    if (out.includes(s)) continue
    const next = sections[i + 1]
    out.splice(next ? out.indexOf(next) : out.length, 0, s)
  }
  return out
}

/** Every period with its place and size. A year is two thirds wide on a line of its own. */
export function placePeriods(
  sections: { key: string; year: number | null }[],
  layout: ReportLayout,
): Placed[] {
  return ordered(sections, layout.order).map((s) => {
    const own = layout.size[s.key] ?? {}
    const year = s.year !== null
    return {
      key: s.key,
      w: own.w ?? (year ? 8 : 6),
      h: own.h ?? null,
      split: own.split ?? 0.5,
      flip: own.flip ?? false,
      row: own.row ?? year,
    }
  })
}

/** The periods as the grid breaks them into lines. */
export function linesOf(placed: Placed[]): Placed[][] {
  const out: Placed[][] = []
  let used = 0
  for (const p of placed) {
    if (!out.length || p.row || used + p.w > COLUMNS) {
      out.push([])
      used = 0
    }
    out.at(-1)!.push(p)
    used += p.w
  }
  return out
}

/** `layout` with a period's size changed. */
export const resized = (layout: ReportLayout, key: string, patch: PeriodLayout): ReportLayout => ({
  ...layout,
  size: { ...layout.size, [key]: { ...layout.size[key], ...patch } },
})

/**
 * Drops a period at one side of another: left or right puts it on the same line (both become
 * half wide when they would not fit), top or bottom gives it a line of its own.
 */
export function movePeriod(
  layout: ReportLayout,
  placed: Placed[],
  key: string,
  target: string,
  side: Side,
): ReportLayout {
  const me = placed.find((p) => p.key === key)
  const at = placed.find((p) => p.key === target)
  if (!me || !at || me === at) return layout
  let lines = linesOf(placed)
    .map((l) => l.filter((p) => p !== me))
    .filter((l) => l.length)
  const i = lines.findIndex((l) => l.includes(at))
  if (side === 'top' || side === 'bottom') {
    lines.splice(side === 'top' ? i : i + 1, 0, [me])
  } else {
    const line = lines[i]!
    const j = line.indexOf(at) + (side === 'left' ? 0 : 1)
    let next = [...line.slice(0, j), me, ...line.slice(j)]
    if (next.length === 2 && me.w + at.w > COLUMNS) next = next.map((p) => ({ ...p, w: 6 }))
    lines = lines.map((l, n) => (n === i ? next : l))
  }
  let out: ReportLayout = { ...layout, order: lines.flat().map((p) => p.key) }
  for (const line of lines) {
    line.forEach((p, n) => {
      const was = placed.find((x) => x.key === p.key)!
      const patch: PeriodLayout = {}
      if (was.row !== (n === 0)) patch.row = n === 0
      if (was.w !== p.w) patch.w = p.w
      if (Object.keys(patch).length) out = resized(out, p.key, patch)
    })
  }
  return out
}

/** One place up or down in reading order, for the menu and the one-column layouts. */
export function stepPeriod(
  layout: ReportLayout,
  placed: Placed[],
  key: string,
  dir: -1 | 1,
): ReportLayout {
  const order = placed.map((p) => p.key)
  const i = order.indexOf(key)
  const j = i + dir
  if (i < 0 || j < 0 || j >= order.length) return layout
  ;[order[i], order[j]] = [order[j]!, order[i]!]
  // The two trade places on the page, so the line starts stay where they were.
  const [a, b] = [placed[i]!, placed[j]!]
  const out = { ...layout, order }
  return a.row === b.row ? out : resized(resized(out, a.key, { row: b.row }), b.key, { row: a.row })
}

/**
 * Sets a period's width. A line of two that was full stays full: the other one gives or takes the
 * difference, until it would get too narrow and moves to the next line at its own width.
 */
export function widened(
  layout: ReportLayout,
  placed: Placed[],
  key: string,
  width: number,
): ReportLayout {
  const w = clampW(width)
  const out = resized(layout, key, { w })
  const line = linesOf(placed).find((l) => l.some((p) => p.key === key))
  const other = line?.length === 2 ? line.find((p) => p.key !== key)! : null
  if (!other || line!.reduce((n, p) => n + p.w, 0) !== COLUMNS || COLUMNS - w < MIN_W) return out
  return resized(out, other.key, { w: COLUMNS - w })
}
