/** The lists of the movie and show pages. The run ships each title's taste; here it is ranked. */
import type { Title } from '../types'
import type { LibrarySettings } from './settings'
import type { Marks } from './taste'
import { daysFrom, matches, NEW_DAYS } from './text'

export type FilmPage = 'tv' | 'tv-get' | 'tv-new' | 'watched'
export type FilmKind = 'all' | 'movie' | 'show'
export type FilmSort = 'sum' | 'taste' | 'rating' | 'votes' | 'added' | 'year' | 'rated' | 'mine'

/** The sorts of each page; the first is its default. */
export const FILM_SORTS: Record<FilmPage, FilmSort[]> = {
  tv: ['rating', 'sum', 'taste', 'votes', 'added', 'year'],
  'tv-get': ['sum', 'taste', 'rating', 'votes', 'year'],
  'tv-new': ['sum', 'taste', 'rating', 'votes', 'year'],
  watched: ['rated', 'mine', 'rating', 'year'],
}

export type FilmPlan = ReturnType<typeof planFilms>

export function planFilms(all: Title[], marks: Marks, s: LibrarySettings, today: string) {
  const byId = new Map(all.map((f) => [f.id, f]))
  const rated = all.filter((f) => f.my_rating && f.rating !== null)
  /** The rating given to a title without one. */
  const fill = rated.length ? rated.reduce((n, f) => n + f.rating!, 0) / rated.length : 7
  const seen = (f: Title) => f.state === 'finished'
  const taste = (f: Title) => (seen(f) ? 0 : (f.facts.taste ?? 0))
  const sum = (f: Title) => (f.rating ?? fill) + taste(f)
  /** When it, or a new episode of it, came to the drive. */
  const arrived = (f: Title) => (f.kind === 'show' && f.facts.new_episodes_on) || f.added_on
  const isNew = (f: Title) => {
    const day = arrived(f)
    return !seen(f) && !!day && daysFrom(day, today) < NEW_DAYS
  }

  const offered = (f: Title) => {
    const mark = marks.get(f.id)
    return (f.state === 'want' || f.state === 'found') && !mark?.dismissed_at && !mark?.got_at
  }
  const recent = (f: Title) => {
    const day = f.facts.released_on
    return !!day && daysFrom(day, today) <= 365
  }
  const on: Record<FilmPage, (f: Title) => boolean> = {
    tv: (f) => f.state === 'owned',
    'tv-get': (f) => offered(f) && (f.state === 'want' || !!f.facts.similar_to?.length),
    'tv-new': (f) => offered(f) && recent(f),
    watched: seen,
  }
  const list = (page: FilmPage, kind: FilmKind = 'all') =>
    all.filter((f) => (kind === 'all' || f.kind === kind) && on[page](f))
  /** Good enough for the top of Worth getting or New; the rest is folded away. */
  const isWorth = (f: Title, page: FilmPage) => {
    if (page === 'tv-get') return f.state === 'want' || sum(f) >= s.filmWorthMin - 1e-9
    if (page !== 'tv-new') return true
    return sum(f) >= s.filmNewMin - 1e-9 && f.votes >= s.filmNewVotes * 1000
  }

  const sorted = (films: Title[], sort: FilmSort) => {
    const day = (d: string | null | undefined) => (d ? Date.parse(d) : 0)
    const by = {
      sum: () => [],
      rating: (f: Title) => [f.rating ?? 0],
      taste: (f: Title) => [taste(f)],
      votes: (f: Title) => [f.votes],
      added: (f: Title) => [day(arrived(f))],
      year: (f: Title) => [f.year ?? 0],
      rated: (f: Title) => [day(f.finished_on), f.my_rating ?? 0],
      mine: (f: Title) => [f.my_rating ?? 0, day(f.finished_on)],
    }[sort]
    const keyed = films.map((f) => ({ f, k: [...by(f), sum(f), f.votes] }))
    keyed.sort((x, y) => {
      const i = x.k.findIndex((v, j) => v !== y.k[j])
      return i < 0 ? 0 : y.k[i]! - x.k[i]!
    })
    return keyed.map((x) => x.f)
  }

  const FOUND_ORDER = ['owned', 'want', 'finished', 'found']
  const search = (query: string) =>
    all
      .filter((f) => !marks.get(f.id)?.dismissed_at && matches(f, query))
      .sort(
        (a, b) => FOUND_ORDER.indexOf(a.state) - FOUND_ORDER.indexOf(b.state) || sum(b) - sum(a),
      )

  /** Titles the owner rated by one of the same directors or creators, and by whom, best first. */
  const ratedBy = (f: Title) =>
    rated
      .filter((o) => o.id !== f.id && o.creators.some((c) => f.creators.includes(c)))
      .map((o) => ({
        name: o.name,
        stars: o.my_rating!,
        by: o.creators.filter((c) => f.creators.includes(c)).join(', '),
      }))
      .sort((a, b) => b.stars - a.stars)
  /** The rated title that led to this one. */
  const similarTo = (f: Title) =>
    offered(f) ? (byId.get(f.facts.similar_to?.[0] ?? '')?.name ?? null) : null

  return { all, rated, list, isWorth, sorted, search, taste, sum, isNew, ratedBy, similarTo }
}
