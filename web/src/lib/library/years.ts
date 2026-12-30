/** What the owner read or watched, added up by year, and what stood out in one, for the overview. */
import type { Title } from '../types'

export interface Sum {
  key: string
  count: number
  /** The average of the owner's ratings, or null without any. */
  average: number | null
}

export interface Year extends Sum {
  titles: Title[]
  /** In euros, of the titles whose price is known. */
  price: number
}

/** How the titles of a page are rated and divided. */
export interface Look {
  stars: (t: Title) => number | null
  /** Fiction or not, movie or show. */
  kind: (t: Title) => string
  /** The one genre a title counts for. */
  genre: (t: Title) => string | null
}

const total = (list: number[]) => list.reduce((a, b) => a + b, 0)

/** Titles of one key added up. */
export function sum(key: string, titles: Title[], stars: Look['stars']): Sum {
  const rated = titles.map(stars).filter((r) => r !== null)
  return {
    key,
    count: titles.length,
    average: rated.length ? total(rated) / rated.length : null,
  }
}

function groups(titles: Title[], keyOf: (t: Title) => string | null) {
  const by = new Map<string, Title[]>()
  for (const t of titles) {
    const key = keyOf(t)
    if (key !== null) by.set(key, [...(by.get(key) ?? []), t])
  }
  return [...by]
}

/** Newest year first; titles without a date are left out. */
export const byYear = (rows: Title[], stars: Look['stars']): Year[] =>
  groups(rows, (t) => t.finished_on?.slice(0, 4) ?? null)
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([year, titles]) => ({
      ...sum(year, titles, stars),
      titles,
      price: total(titles.map((t) => t.facts.price ?? 0)),
    }))

/** A genre with fewer titles says little about what the owner likes. */
const ENOUGH = 3

/** What stood out among the titles of a year. */
export function highlights(titles: Title[], { stars, kind, genre }: Look) {
  const added = (keyOf: (t: Title) => string | null) =>
    groups(titles, keyOf)
      .map(([key, some]) => sum(key, some, stars))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
  const genres = added(genre)
  const liked = genres.filter((g) => g.average !== null && g.count >= ENOUGH)
  return {
    kinds: added(kind),
    /** The most read first. */
    genres,
    /** The best rated first. */
    liked: liked.sort((a, b) => b.average! - a.average! || b.count - a.count),
    best: titles
      .filter((t) => stars(t) !== null)
      .sort((a, b) => stars(b)! - stars(a)! || (b.rating ?? 0) - (a.rating ?? 0)),
  }
}
