/** What the owner read or watched, added up by year and by kind within it, for the overview. */
import type { Title } from '../types'

export interface Span {
  key: string
  count: number
  /** The average of the owner's ratings, or null without any. */
  average: number | null
  audiobooks: number
}

/** A way to divide a year: the group each title is in, or null to leave it out. */
export interface Split {
  name: string
  of: (t: Title) => string | null
  /** The groups in this order; without it the largest comes first. */
  order?: readonly string[]
  /** Whether its groups are ratings, whose average says nothing. */
  ratings?: boolean
}

export interface Year extends Span {
  /** One per split that has anything to show. */
  parts: { name: string; rows: Span[] }[]
}

type Stars = (t: Title) => number | null

function add(key: string, rows: Title[], stars: Stars): Span {
  const rated = rows.map(stars).filter((r) => r !== null)
  return {
    key,
    count: rows.length,
    average: rated.length ? rated.reduce((a, b) => a + b, 0) / rated.length : null,
    audiobooks: rows.filter((t) => t.facts.read_as === 'audio').length,
  }
}

function groups(rows: Title[], keyOf: (t: Title) => string | null) {
  const by = new Map<string, Title[]>()
  for (const t of rows) {
    const key = keyOf(t)
    if (key !== null) by.set(key, [...(by.get(key) ?? []), t])
  }
  return [...by]
}

/** Newest year first; titles without a date are left out. */
export function byYear(rows: Title[], stars: Stars, splits: readonly Split[]): Year[] {
  return groups(rows, (t) => t.finished_on?.slice(0, 4) ?? null)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([year, list]) => ({
      ...add(year, list, stars),
      parts: splits
        .map(({ name, of, order, ratings }) => ({
          name,
          rows: groups(list, of)
            .map(([key, some]) => add(key, some, ratings ? () => null : stars))
            .sort((a, b) =>
              order
                ? order.indexOf(a.key) - order.indexOf(b.key)
                : b.count - a.count || a.key.localeCompare(b.key),
            ),
        }))
        .filter((p) => p.rows.length > 0),
    }))
}
