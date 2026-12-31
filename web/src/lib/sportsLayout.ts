/** The owner's arrangement of the Sports home: one layout per number of columns. */

/** `1`, `2`, `3`: the cards of each column, top to bottom; missing while at its default. */
export interface SportsLayout {
  1?: string[][]
  2?: string[][]
  3?: string[][]
  hidden: string[]
}

export const NO_SPORTS_LAYOUT: SportsLayout = { hidden: [] }

const ids = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

/** A stored layout; a column count that does not validate falls back to its default. */
export function normalizeSportsLayout(raw: unknown): SportsLayout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: SportsLayout = { hidden: [...new Set(ids(r.hidden))] }
  for (const n of [1, 2, 3] as const) {
    const stored = r[n]
    if (!Array.isArray(stored) || stored.length !== n || !stored.every(Array.isArray)) continue
    const seen = new Set<string>()
    out[n] = stored.map((column) => ids(column).filter((id) => !seen.has(id) && !!seen.add(id)))
  }
  return out
}

type Columns = 1 | 2 | 3

/** The cards of the home screen, and where each stands until moved. */
const DEFAULTS: Record<Columns, string[][]> = {
  1: [['next', 'food', 'burnt', 'week', 'weight', 'history', 'lifts']],
  2: [
    ['next', 'food', 'burnt', 'week'],
    ['weight', 'history', 'lifts'],
  ],
  3: [
    ['next', 'food', 'burnt'],
    ['week', 'history'],
    ['weight', 'lifts'],
  ],
}

/** What to do now stays on the screen. */
export const canHide = (id: string) => id !== 'next'

export const hiddenCards = (layout: SportsLayout): string[] =>
  layout.hidden.filter((id) => canHide(id) && DEFAULTS[1][0]!.includes(id))

/**
 * The cards to draw in `n` columns: as stored, without the hidden and the unknown; a card the
 * stored layout does not have goes to the end of its usual column.
 */
export function sportsColumns(layout: SportsLayout, n: Columns): string[][] {
  const hidden = new Set(hiddenCards(layout))
  const known = DEFAULTS[n].flat()
  const shown = (id: string) => known.includes(id) && !hidden.has(id)
  const columns = (layout[n] ?? DEFAULTS[n]).map((column) => column.filter(shown))
  const placed = new Set(columns.flat())
  DEFAULTS[n].forEach((column, i) =>
    columns[i]!.push(...column.filter((id) => shown(id) && !placed.has(id))),
  )
  return columns
}

export const hideCard = (layout: SportsLayout, id: string): SportsLayout =>
  canHide(id) ? { ...layout, hidden: [...new Set([...layout.hidden, id])] } : layout

/** A card brought back returns to the end of its usual column, on every width. */
export function showCard(layout: SportsLayout, id: string): SportsLayout {
  const out: SportsLayout = { ...layout, hidden: layout.hidden.filter((h) => h !== id) }
  for (const n of [1, 2, 3] as const) {
    if (out[n]) out[n] = out[n].map((column) => column.filter((c) => c !== id))
  }
  return out
}
