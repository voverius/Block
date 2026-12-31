/**
 * How much the owner will like a book, in stars added to its Goodreads rating. Finished books
 * vote for their author and genres; a ridge regression on the owner's own ratings then says how
 * much the rating, the number of ratings, the author and the genres each count.
 */
import type { Title, TitleMark } from '../types'
import type { LibrarySettings } from './settings'
import { norm, shortName, tenth } from './text'

export type Marks = ReadonlyMap<string, TitleMark>

/** Taste in stars by where it comes from. */
export interface Parts {
  votes: number
  author: number
  genres: number
}
export const NO_PARTS: Parts = { votes: 0, author: 0, genres: 0 }

export interface Lean {
  name: string
  value: number
  count: number
}

export interface Fit {
  /** Share of rating, votes, author and genres in the order; negative pulls the other way. */
  weights: [number, number, number, number]
  /** Of two finished books, how often the one rated higher also ranks higher (0 to 1). */
  accuracy: number | null
  /** The same for the Goodreads rating alone. */
  plain: number | null
}

export interface Change {
  /** "author" or "genre:<name>", as `taste_off` holds it. */
  key: string
  name: string
  value: number
  /** The owner switched it off, so it does not count. */
  off: boolean
}

export interface TasteModel {
  books: Title[]
  /** Taste of a book by its parts. */
  parts: Map<string, Parts>
  /** Rating used to rank: a series opener's includes its later books. */
  ranked: Map<string, number>
  /** Taste of a finished book guessed without its own rating. */
  blind: Map<string, number>
  /** The rating given to a book without one. */
  fill: number
  fit: Fit | null
  authors: Lean[]
  genres: Lean[]
  /**
   * What the owner's rating of a book changed, in stars on the next book by its author or in one
   * of its genres; biggest first, without the ones too small to show.
   */
  changed: (b: Title) => Change[]
}

/** Rating of a book without any Goodreads rating, before the fit knows better. */
const PRIOR_RATING = 3.9
const DISMISS_VOTE = -0.5
const RIDGE = 20
/** Fewer rated books than this say nothing. */
const MIN_ROWS = 10
const PLAIN_GENRES = new Set(['fiction', 'nonfiction', 'audiobook'])

/** The genres that say something, at most six. */
export const tellingGenres = (b: Title) =>
  b.genres.filter((g) => !PLAIN_GENRES.has(g.toLowerCase())).slice(0, 6)

const isDone = (b: Title) => b.state === 'finished' || b.state === 'dropped'

/** Another edition of a book that is already finished or dropped is no candidate. */
export function withoutDoubles(books: Title[]): Title[] {
  const key = (b: Title) => {
    const name = b.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')
    return `${name.trim()}|${(b.creators[0] ?? '').toLowerCase()}`
  }
  const done = new Set(books.filter(isDone).map(key))
  return books.filter((b) => isDone(b) || b.state === 'reading' || !done.has(key(b)))
}

/** The owner's stars for a book: Goodreads', refined by the half star kept in Block. */
export function myStars(b: Title, marks: Marks): number | null {
  if (!b.my_rating) return null
  const half = marks.get(b.id)?.my_rating
  // A half star that is a whole star off dates from an older rating.
  return half && Math.abs(half - b.my_rating) < 1 ? half : b.my_rating
}

type Tally = Map<string, { sum: number; count: number }>

function cast(tally: Tally, name: string, vote: number) {
  const e = tally.get(name) ?? { sum: 0, count: 0 }
  tally.set(name, { sum: e.sum + vote, count: e.count + 1 })
}

/** The damped average vote of an author or genre, without the book's own (`self`). */
function lean(tally: Tally, damping: number, name: string, self: number | undefined) {
  const e = tally.get(name)
  if (!e) return null
  const count = e.count - (self === undefined ? 0 : 1)
  return count > 0 ? (e.sum - (self ?? 0)) / (count + damping) : null
}

const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length

interface Weights {
  mu: number[]
  sd: number[]
  w: number[]
}

/** Ridge regression on standardised inputs, solved by Gauss-Jordan elimination. */
function ridge(rows: number[][], stars: number[]): Weights | null {
  if (rows.length < MIN_ROWS) return null
  const dims = rows[0]!.map((_, j) => j)
  const mu = dims.map((j) => mean(rows.map((r) => r[j]!)))
  const sd = dims.map((j) => Math.sqrt(mean(rows.map((r) => (r[j]! - mu[j]!) ** 2))) || 1)
  const middle = mean(stars)
  const z = rows.map((r) => r.map((v, j) => (v - mu[j]!) / sd[j]!))
  const m = dims.map((i) => [
    ...dims.map((j) => z.reduce((s, r) => s + r[i]! * r[j]!, 0) + (i === j ? RIDGE : 0)),
    z.reduce((s, r, k) => s + r[i]! * (stars[k]! - middle), 0),
  ])
  for (const k of dims) {
    let best = k
    for (let r = k + 1; r < m.length; r++)
      if (Math.abs(m[r]![k]!) > Math.abs(m[best]![k]!)) best = r
    ;[m[k], m[best]] = [m[best]!, m[k]!]
    for (const r of dims) {
      if (r === k) continue
      const f = m[r]![k]! / m[k]![k]!
      m[r] = m[r]!.map((v, j) => v - f * m[k]![j]!)
    }
  }
  return { mu, sd, w: dims.map((i) => m[i]!.at(-1)! / m[i]![i]!) }
}

/** What one input adds to the predicted stars. */
const adds = (fit: Weights, x: number[], j: number) =>
  (fit.w[j]! * (x[j]! - fit.mu[j]!)) / fit.sd[j]!

/** Of all pairs with different stars, the share that `score` puts in the right order. */
function pairsRight(stars: number[], score: number[]): number | null {
  let [right, pairs] = [0, 0]
  for (let i = 0; i < stars.length; i++)
    for (let j = i + 1; j < stars.length; j++) {
      const wanted = stars[i]! - stars[j]!
      if (!wanted) continue
      const got = score[i]! - score[j]!
      pairs++
      right += got === 0 ? 0.5 : got * wanted > 0 ? 1 : 0
    }
  return pairs ? right / pairs : null
}

export function tasteModel(titles: Title[], marks: Marks, s: LibrarySettings): TasteModel {
  const books = withoutDoubles(titles)
  const starVote = (r: number) => {
    const at = (n: number) => s[`star${Math.min(5, Math.max(1, n))}` as 'star1']
    const [lo, hi] = [at(Math.floor(r)), at(Math.ceil(r))]
    return lo + (r % 1) * (hi - lo)
  }
  const voteOf = (b: Title): number | undefined => {
    if (b.state === 'dropped') return s.dnfWeight
    if (b.state === 'finished') {
      const r = myStars(b, marks)
      return r ? starVote(r) : undefined
    }
    const offered = ['want', 'unavailable', 'found'].includes(b.state)
    return offered && marks.get(b.id)?.dismissed_at ? DISMISS_VOTE : undefined
  }

  const off = (b: Title, key: string) => !!marks.get(b.id)?.taste_off?.includes(key)
  const authors: Tally = new Map()
  const genres: Tally = new Map()
  const own = new Map<string, number>()
  const names = new Map<string, string>()
  const authorOf = (b: Title) => norm(b.creators[0])
  for (const b of books) {
    if (!names.has(authorOf(b))) names.set(authorOf(b), b.creators[0] ?? '')
    const vote = voteOf(b)
    if (vote === undefined) continue
    own.set(b.id, vote)
    if (!off(b, 'author')) cast(authors, authorOf(b), vote)
    for (const g of tellingGenres(b)) if (!off(b, `genre:${g}`)) cast(genres, g, vote)
  }

  const later = s.seriesLater / 100
  const ranked = new Map<string, number>()
  const inputs = new Map<string, number[]>()
  for (const b of books) {
    const series = b.facts.series
    const opener = series && series.position !== null && series.position <= 1 ? series.later : null
    let rating = b.rating
    if (rating !== null && opener?.count && opener.rating !== null)
      rating = (1 - later) * rating + later * opener.rating
    if (rating !== null) ranked.set(b.id, rating)
    const self = own.get(b.id)
    const liked = tellingGenres(b)
      .map((g) => lean(genres, s.kGenre, g, off(b, `genre:${g}`) ? undefined : self))
      .filter((v) => v !== null)
    inputs.set(b.id, [
      rating ?? PRIOR_RATING,
      Math.log10(b.votes + 1),
      lean(authors, s.kAuthor, authorOf(b), off(b, 'author') ? undefined : self) ?? 0,
      liked.length ? mean(liked) : 0,
    ])
  }

  const rated = books
    .filter((b) => b.state === 'finished' && b.rating !== null && myStars(b, marks))
    .sort((a, b) => a.id.localeCompare(b.id))
  const xs = rated.map((b) => inputs.get(b.id)!)
  const ys = rated.map((b) => myStars(b, marks)!)
  const fit = ridge(xs, ys)

  const parts = new Map<string, Parts>()
  for (const b of books) {
    const x = inputs.get(b.id)!
    parts.set(
      b.id,
      fit ? { votes: adds(fit, x, 1), author: adds(fit, x, 2), genres: adds(fit, x, 3) } : NO_PARTS,
    )
  }

  // Five folds: each finished book is judged by weights that never saw its rating.
  const blind = new Map<string, number>()
  if (fit)
    for (let fold = 0; fold < 5; fold++) {
      const seen = <T>(list: T[]) => list.filter((_, i) => i % 5 !== fold)
      const w = ridge(seen(xs), seen(ys))
      rated.forEach((b, i) => {
        if (i % 5 !== fold) return
        const x = xs[i]!
        blind.set(b.id, w ? adds(w, x, 1) + adds(w, x, 2) + adds(w, x, 3) : 0)
      })
    }

  const changed = (b: Title) => {
    const self = own.get(b.id)
    if (!fit || self === undefined) return []
    const change = (
      key: string,
      name: string,
      tally: Tally,
      id: string,
      k: number,
      input: number,
    ) => {
      const isOff = off(b, key)
      const e = tally.get(id) ?? { sum: 0, count: 0 }
      // The others' votes, whether or not this one is among them.
      const others = isOff ? e : { sum: e.sum - self, count: e.count - 1 }
      const before = others.count > 0 ? others.sum / (others.count + k) : 0
      const after = (others.sum + self) / (others.count + 1 + k)
      return { key, name, off: isOff, value: (fit.w[input]! * (after - before)) / fit.sd[input]! }
    }
    return [
      change('author', b.creators[0] ?? '', authors, authorOf(b), s.kAuthor, 2),
      ...tellingGenres(b).map((g) => change(`genre:${g}`, g, genres, g, s.kGenre, 3)),
    ]
      .filter((c) => c.name && (c.off || tenth(c.value) !== 0))
      .sort((x, y) => Math.abs(y.value) - Math.abs(x.value))
  }

  const leans = (tally: Tally, damping: number, label = (k: string) => k): Lean[] =>
    [...tally]
      .map(([k, e]) => ({ name: label(k), value: e.sum / (e.count + damping), count: e.count }))
      .sort((a, b) => b.value - a.value)
  return {
    books,
    parts,
    ranked,
    blind,
    fill: fit ? fit.mu[0]! : PRIOR_RATING,
    fit: fit && {
      weights: fit.w as Fit['weights'],
      accuracy: pairsRight(
        ys,
        rated.map((b) => ranked.get(b.id)! + blind.get(b.id)!),
      ),
      plain: pairsRight(
        ys,
        rated.map((b) => b.rating!),
      ),
    },
    authors: leans(authors, s.kAuthor, (k) => names.get(k) || k),
    genres: leans(genres, s.kGenre),
    changed,
  }
}

/** The books the owner rated by the same author, best first. */
export function readsBy(b: Title, model: TasteModel, marks: Marks) {
  return model.books
    .filter((o) => o.id !== b.id && o.state === 'finished' && o.creators[0] === b.creators[0])
    .flatMap((o) => {
      const stars = myStars(o, marks)
      return stars && b.creators[0] ? [{ name: shortName(o.name), stars }] : []
    })
    .sort((x, y) => y.stars - x.stars)
}

export const tasteOf = (p: Parts) => p.votes + p.author + p.genres
export const roundTaste = (p: Parts) => tenth(tasteOf(p))
