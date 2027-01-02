/** The lists of the book pages: the queue, the picks per format, the shelves, worth getting. */
import type { Title } from '../types'
import type { LibrarySettings } from './settings'
import { myStars, NO_PARTS, tasteOf, type Marks, type Parts, type TasteModel } from './taste'
import { matches, norm, shortName, tenth } from './text'

export type Format = 'all' | 'audio' | 'ebook'
export type BookSort = 'queue' | 'rating' | 'sum' | 'taste' | 'votes' | 'added' | 'genre'

/** The sorts of the books read; `read` is newest first. */
export type ReadSort = 'read' | 'mine' | 'rating' | 'votes'

/** By the pages, which nearly every book has; the hours of an audiobook often are not known. */
export type BookLength = 'short' | 'medium' | 'long' | 'huge'
const PAGES: Record<BookLength, readonly [number, number]> = {
  short: [1, 299],
  medium: [300, 399],
  long: [400, 599],
  huge: [600, Infinity],
}
export const LENGTHS: readonly (readonly [BookLength, string])[] = [
  ['short', 'Under 300 pages'],
  ['medium', '300 to 399 pages'],
  ['long', '400 to 599 pages'],
  ['huge', '600 pages or more'],
]

/** By the first and last year of release, seen from `now`. */
export type BookAge = 'new' | 'recent' | 'decade' | 'older'
const yearsOf = (age: BookAge, now: number): readonly [number, number] =>
  ({
    new: [now - 1, Infinity],
    recent: [now - 4, Infinity],
    decade: [now - 9, Infinity],
    older: [-Infinity, now - 10],
  })[age] as [number, number]
export const ages = (now: number): (readonly [BookAge, string])[] => [
  ['new', `Since ${now - 1}`],
  ['recent', `Since ${now - 4}`],
  ['decade', `Since ${now - 9}`],
  ['older', `Before ${now - 9}`],
]
const isIn = (n: number | null | undefined, [low, high]: readonly [number, number]) =>
  n != null && n >= low && n <= high

export interface BookFilter {
  /** 'f' fiction, 'n' non-fiction. */
  kind: '' | 'f' | 'n'
  shelf: number | null
  /** A genre from Goodreads. */
  tag?: string
  length?: BookLength
  released?: BookAge
}
export const NO_FILTER: BookFilter = { kind: '', shelf: null }

export type BookPlan = ReturnType<typeof planBooks>

/**
 * The shelf of a book without one: where the owner keeps books of the same genres, compared
 * with how full each shelf is anyway.
 */
function shelfGuesser(books: Title[]) {
  const size = new Map<number, number>()
  const byGenre = new Map<string, Map<number, number>>()
  let total = 0
  const top = (b: Title) => b.genres.slice(0, 4).map((g, i) => [g, 4 - i] as const)
  for (const b of books) {
    const shelf = b.facts.shelf
    if (shelf === undefined) continue
    size.set(shelf, (size.get(shelf) ?? 0) + 1)
    total++
    for (const [g, weight] of top(b)) {
      const row = byGenre.get(g) ?? new Map<number, number>()
      byGenre.set(g, row.set(shelf, (row.get(shelf) ?? 0) + weight))
    }
  }
  const shelves = [...size.keys()].sort((a, b) => a - b)
  return (b: Title): number | null => {
    if (b.facts.shelf !== undefined) return b.facts.shelf
    let best: number | null = null
    let high = 0
    for (const shelf of shelves) {
      const prior = size.get(shelf)! / total
      let score = 0
      for (const [g, weight] of top(b)) {
        const row = byGenre.get(g)
        if (!row) continue
        const sum = [...row.values()].reduce((x, y) => x + y, 0)
        const lift = ((row.get(shelf) ?? 0) + 30 * prior) / (sum + 30) / prior
        score += Math.log(lift) * weight * Math.min(1, sum / 20)
      }
      if (score > high) [best, high] = [shelf, score]
    }
    return best
  }
}

/**
 * Everything the book pages list. `off` are the parts of taste the owner left out: they change
 * what cards show and lists sort by, not which books are picked.
 */
export function planBooks(
  model: TasteModel,
  marks: Marks,
  s: LibrarySettings,
  off: readonly (keyof Parts)[] = [],
  year = new Date().getFullYear(),
) {
  const all = model.books
  const mark = (b: Title) => marks.get(b.id)
  const finished = all.filter((b) => b.state === 'finished').length
  const guess = shelfGuesser(all)
  const shelf = new Map(all.map((b) => [b.id, guess(b)]))
  const shelfOf = (b: Title) => shelf.get(b.id) ?? null

  const partsOf = (b: Title) => model.parts.get(b.id) ?? NO_PARTS
  const isDone = (b: Title) => b.state === 'finished' || b.state === 'dropped'
  /** Taste as the card shows it. */
  const shownParts = (b: Title): Parts => {
    const parts = { ...partsOf(b) }
    if (!isDone(b)) for (const key of off) parts[key] = 0
    return parts
  }
  const shownTaste = (b: Title) => tasteOf(shownParts(b))
  /** Goodreads plus taste, rounded as the card shows them. */
  const sum = (b: Title) => Math.round((b.rating ?? model.fill) * 100) / 100 + tenth(shownTaste(b))
  const score = (b: Title) => (model.ranked.get(b.id) ?? model.fill) + tasteOf(partsOf(b))

  // Series: only whole volumes count as earlier ones, and the first unfinished one comes first.
  const series = new Map<string, Title[]>()
  const position = (b: Title) => b.facts.series?.position ?? null
  for (const b of all) {
    const name = b.facts.series?.name
    if (name && position(b) !== null) series.set(name, [...(series.get(name) ?? []), b])
  }
  const volumes = (b: Title) => series.get(b.facts.series?.name ?? '') ?? []
  const before = (b: Title) =>
    volumes(b).filter((o) => {
      const [mine, theirs] = [position(b), position(o)]
      return o.id !== b.id && mine !== null && Number.isInteger(theirs) && theirs! < mine
    })
  /** The volume to read before this one, or null. */
  const waitsFor = (b: Title): Title | null =>
    before(b)
      .filter((o) => !isDone(o))
      .reduce<Title | null>((m, o) => (m && position(m)! <= position(o)! ? m : o), null)
  /** A later volume with no earlier one in the library, so nothing says what to read first. */
  const untracked = (b: Title) => {
    const at = position(b)
    return at !== null && Number.isInteger(at) && at > 1 && !before(b).length
  }
  const started = (b: Title) =>
    volumes(b).some((o) => o.state === 'finished' || o.state === 'reading')
  const bonus = (b: Title) => (b.state !== 'finished' && started(b) ? s.seriesBonus : 0)
  const rank = (b: Title) => score(b) + bonus(b)

  const isFiction = (b: Title) => {
    if (b.facts.shelf === undefined) {
      if (b.genres.includes('Nonfiction')) return false
      if (b.genres.includes('Fiction')) return true
    }
    return (shelfOf(b) ?? 200) >= 200
  }
  const passes = (f: BookFilter) => (b: Title) =>
    (!f.kind || isFiction(b) === (f.kind === 'f')) &&
    (f.shelf === null || shelfOf(b) === f.shelf) &&
    (!f.tag || b.genres.includes(f.tag)) &&
    (!f.length || isIn(b.facts.pages, PAGES[f.length])) &&
    (!f.released || isIn(b.year, yearsOf(f.released, year)))

  const queuePos = (b: Title) => mark(b)?.queue_pos ?? null

  const unread = all.filter((b) => b.state === 'owned')
  const queue = unread
    .filter((b) => queuePos(b) !== null)
    .sort((a, b) => queuePos(a)! - queuePos(b)!)
  const free = unread.filter((b) => !waitsFor(b) && queuePos(b) === null)
  /** Ebooks are kept for the best books; the rest is listened to. */
  const forEbook = (b: Title) =>
    !!b.facts.ebook &&
    (b.rating ?? 0) >= s.ebookMinGr &&
    tenth(tasteOf(partsOf(b))) >= s.ebookMinTaste

  /** The best books, with a limit on how many alike follow each other. */
  const varied = (pool: Title[]): Title[] => {
    const rest = [...pool].sort((a, b) => rank(b) - rank(a))
    const out: Title[] = []
    const run = (same: (b: Title) => boolean) => {
      let n = 0
      while (n < out.length && same(out[out.length - 1 - n]!)) n++
      return n
    }
    while (rest.length && out.length < s.queueSize) {
      const near = rest.slice(0, Math.max(1, s.window))
      const last = out.at(-1)
      let pick = near[0]!
      if (last) {
        const kindRun = run((b) => isFiction(b) === isFiction(last))
        const shelfRun = run((b) => shelfOf(b) === shelfOf(last))
        const kindOk = (b: Title) => isFiction(b) !== isFiction(last) || kindRun < s.maxFic
        const shelfOk = (b: Title) => shelfOf(b) !== shelfOf(last) || shelfRun < s.maxGenre
        pick = near.find((b) => kindOk(b) && shelfOk(b)) ?? near.find(shelfOk) ?? pick
      }
      out.push(pick)
      rest.splice(rest.indexOf(pick), 1)
    }
    return out
  }
  const ebook = varied(free.filter(forEbook))
  const picked = new Set(ebook)
  const audio = varied(free.filter((b) => b.facts.audio && !picked.has(b)))

  // A fiction book that waits for an earlier volume; one in the queue always shows.
  const isLater = (b: Title) => isFiction(b) && !!waitsFor(b) && queuePos(b) === null
  const inFormat = (format: Format) => (b: Title) =>
    format === 'all' || !!(format === 'audio' ? b.facts.audio : b.facts.ebook)
  const shelved = (format: Format, filter: BookFilter) =>
    unread
      .filter(inFormat(format))
      .filter(passes(filter))
      .sort((a, b) => rank(b) - rank(a))

  // Worth getting: only found books, not another edition of one the library has.
  const key = (b: Title) =>
    `${norm(shortName(b.name))}|${norm(b.creators[0]).split(' ').at(-1) ?? ''}`
  const known = new Set(all.filter((b) => b.state !== 'found').map(key))
  const getting = all
    .filter((b) => {
      const at = position(b)
      return (
        b.state === 'found' &&
        (b.rating ?? 0) >= s.minRating &&
        b.votes >= s.minVotes &&
        !known.has(key(b)) &&
        (at === null || at <= 1 || started(b)) &&
        !mark(b)?.dismissed_at &&
        !mark(b)?.got_at
      )
    })
    .sort((a, b) => score(b) - score(a))
  const isWorth = (b: Title) => sum(b) >= s.worthMinStars - 1e-9

  const FOUND_ORDER = ['owned', 'reading', 'want', 'unavailable', 'found', 'finished', 'dropped']
  const search = (query: string) =>
    all
      .filter((b) => !mark(b)?.dismissed_at && matches(b, query))
      .sort(
        (a, b) => FOUND_ORDER.indexOf(a.state) - FOUND_ORDER.indexOf(b.state) || rank(b) - rank(a),
      )

  const sorted = (list: Title[], sort: Exclude<BookSort, 'queue'>) => {
    const by = {
      rating: (b: Title) => [b.rating ?? 0],
      sum: (b: Title) => [sum(b), b.rating ?? 0, b.votes],
      taste: (b: Title) => [tenth(shownTaste(b)), b.rating ?? 0, b.votes],
      votes: (b: Title) => [b.votes],
      added: (b: Title) => [b.added_on ? Date.parse(b.added_on) : 0, rank(b)],
      genre: (b: Title) => [-(shelfOf(b) ?? 999), rank(b)],
    }[sort]
    const keyed = list.map((b) => ({ b, k: by(b) }))
    keyed.sort((x, y) => {
      const i = x.k.findIndex((v, j) => v !== y.k[j])
      return i < 0 ? 0 : y.k[i]! - x.k[i]!
    })
    return keyed.map((x) => x.b)
  }

  /** The finished and dropped books that pass the filter and match the words, if any. */
  const read = (filter: BookFilter, query: string, sort: ReadSort) => {
    const day = (b: Title) => b.finished_on ?? ''
    const by: Record<ReadSort, (b: Title) => number> = {
      read: () => 0,
      mine: (b) => myStars(b, marks) ?? 0,
      rating: (b) => b.rating ?? 0,
      votes: (b) => b.votes,
    }
    return all
      .filter((b) => isDone(b) && passes(filter)(b) && (!query || matches(b, query)))
      .sort((a, b) => by[sort](b) - by[sort](a) || day(b).localeCompare(day(a)))
  }

  /**
   * The best first, with each waiting volume right after the one it waits for. `above` are the
   * books already shown over this list; a volume that waits for one of them comes first here. One
   * whose earlier volume is in neither cannot be read next, so it goes last.
   */
  const recommended = (list: Title[], above: Title[] = []) => {
    const here = new Set(list)
    const followers = new Map<Title, Title[]>()
    const first: Title[] = []
    const free: Title[] = []
    const stuck = new Map<string, Title[]>()
    for (const b of list) {
      const wait = waitsFor(b)
      if (!wait) free.push(b)
      else if (above.includes(wait)) first.push(b)
      else if (here.has(wait)) followers.set(wait, [...(followers.get(wait) ?? []), b])
      else {
        const name = b.facts.series!.name
        stuck.set(name, [...(stuck.get(name) ?? []), b])
      }
    }
    const out: Title[] = []
    const bySeries = (a: Title, b: Title) => position(a)! - position(b)!
    const place = (b: Title) => {
      out.push(b)
      followers.get(b)?.sort(bySeries).forEach(place)
    }
    const waitAt = (b: Title) => above.indexOf(waitsFor(b)!)
    first.sort((a, b) => waitAt(a) - waitAt(b) || bySeries(a, b)).forEach(place)
    free.sort((a, b) => rank(b) - rank(a)).forEach(place)
    // A waiting volume gets no bonus for its series.
    const groups = [...stuck.values()].map((g) => ({
      list: g.sort(bySeries),
      top: Math.max(...g.map(score)),
    }))
    groups.sort((a, b) => b.top - a.top).forEach((g) => out.push(...g.list))
    return out
  }

  return {
    model,
    all,
    finished,
    reading: all.filter((b) => b.state === 'reading'),
    queue,
    audio,
    ebook,
    forEbook: unread.filter(forEbook).length,
    shelved,
    isLater,
    getting,
    isWorth,
    search,
    sorted,
    read,
    recommended,
    passes,
    shelfOf,
    isFiction,
    waitsFor,
    untracked,
    started,
    bonus,
    queuePos,
    shownParts,
    shownTaste,
    sum,
    score,
    rank,
  }
}
