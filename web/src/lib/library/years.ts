/** What the owner read or watched, added up by year and month for the overview. */
import type { Title } from '../types'

export interface Span {
  /** "2026", or "2026-03" for a month. */
  key: string
  count: number
  /** The average of the owner's ratings, or null without any. */
  average: number | null
  /** Audiobooks among the books, or minutes of the movies. */
  amount: number
}

export interface Year extends Span {
  /** From January to December, without the empty ones. */
  months: Span[]
}

const amountOf = (t: Title) => {
  if (t.kind === 'book') return t.facts.read_as === 'audio' ? 1 : 0
  return t.kind === 'movie' ? (t.facts.minutes ?? 0) : 0
}

function add(key: string, rows: Title[], stars: (t: Title) => number | null): Span {
  const rated = rows.map(stars).filter((r) => r !== null)
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
  return {
    key,
    count: rows.length,
    average: rated.length ? sum(rated) / rated.length : null,
    amount: sum(rows.map(amountOf)),
  }
}

const groups = (rows: Title[], length: number) => {
  const by = new Map<string, Title[]>()
  for (const t of rows) {
    const key = t.finished_on!.slice(0, length)
    by.set(key, [...(by.get(key) ?? []), t])
  }
  return [...by]
}

/** Newest year first; titles without a date are left out. */
export function byYear(rows: Title[], stars: (t: Title) => number | null): Year[] {
  return groups(
    rows.filter((t) => t.finished_on),
    4,
  )
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([year, list]) => ({
      ...add(year, list, stars),
      months: groups(list, 7)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, some]) => add(month, some, stars)),
    }))
}
