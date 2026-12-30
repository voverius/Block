import { useMemo, useState } from 'react'
import { usePersisted } from '../../app'
import type { LibraryData } from '../../data/library'
import { FILM_SORTS, type FilmKind, type FilmPage, type FilmSort } from '../../lib/library/films'
import { count, filmGenre, genreColor, matches, votesText } from '../../lib/library/text'
import { type Split } from '../../lib/library/years'
import type { Title } from '../../lib/types'
import { Select } from '../controls'
import { FilmCard } from './FilmCard'
import { Overview } from './Overview'
import { Fold, Paged, SearchField, Segments, SortButton, Toolbar } from './ListTools'

const KINDS = [
  ['all', 'All'],
  ['movie', 'Movies'],
  ['show', 'Shows'],
] as const
const SORT_NAMES: Record<FilmSort, string> = {
  sum: 'Rating + taste',
  taste: 'Taste',
  rating: 'Rating',
  votes: 'Most rated',
  added: 'Newest',
  year: 'Year',
  rated: 'Recently rated',
  mine: 'Your rating',
}
const ownRating = (f: Title) => f.my_rating
const SPLITS: Split[] = [
  { name: 'Type', of: (f) => (f.kind === 'show' ? 'Shows' : 'Movies') },
  { name: 'Genre', of: filmGenre },
  {
    name: 'Your rating',
    of: (f) => (f.my_rating === null ? null : `${f.my_rating}/10`),
    order: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => `${n}/10`),
    ratings: true,
  },
]
const EMPTY: Record<FilmPage, string> = {
  tv: 'Everything on the drive is rated.',
  'tv-get': 'Nothing to recommend yet.',
  'tv-new': 'Nothing released in the last 12 months.',
  watched: 'Nothing rated on IMDb yet.',
}

export function FilmList({ page, data }: { page: FilmPage; data: LibraryData }) {
  const { films, settings } = data
  const [kind, setKind] = usePersisted<FilmKind>(`block.library.${page}.kind`, 'all')
  const [genre, setGenre] = usePersisted(`block.library.${page}.genre`, '')
  const [sort, setSort] = usePersisted<FilmSort>(`block.library.${page}.sort`, FILM_SORTS[page][0]!)
  const [reversed, setReversed] = usePersisted(`block.library.${page}.reversed`, false)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const search = page === 'tv' ? query.trim() : ''
  const words = page === 'watched' ? query.trim() : ''

  const pool = useMemo(() => films.list(page, kind), [films, page, kind])
  const genres = useMemo(() => {
    const sizes = new Map<string, number>()
    for (const g of pool.flatMap((f) => f.genres)) sizes.set(g, (sizes.get(g) ?? 0) + 1)
    return [...sizes].sort(([a], [b]) => a.localeCompare(b))
  }, [pool])
  const card = (f: Title, more: { pos?: number; showState?: boolean } = {}) => (
    <li key={f.id}>
      <FilmCard
        f={f}
        data={data}
        onTag={(g) => {
          setQuery('')
          setGenre(g)
        }}
        open={open === f.id}
        onToggle={() => setOpen(open === f.id ? null : f.id)}
        {...more}
      />
    </li>
  )
  const field = (page === 'tv' || page === 'watched') && (
    <SearchField label="Search by title or director" value={query} onChange={setQuery} />
  )
  if (search.length >= 2)
    return (
      <>
        <Toolbar top={field} />
        <Paged
          rows={films.search(search)}
          first={40}
          empty="No movie or show matches that title or name."
          render={(f) => card(f, { showState: true })}
        />
      </>
    )

  const list = films.sorted(
    pool.filter((f) => (!genre || f.genres.includes(genre)) && (!words || matches(f, words))),
    sort,
  )
  if (reversed) list.reverse()
  const top = list.filter((f) => films.isWorth(f, page))
  const low = list.filter((f) => !films.isWorth(f, page))
  const bar =
    page === 'tv-new'
      ? `${settings.filmNewMin.toFixed(1)}★ or ${votesText(settings.filmNewVotes * 1000)} ratings`
      : `${settings.filmWorthMin.toFixed(1)}★`
  return (
    <>
      {page === 'watched' && (
        <Overview
          name="titles"
          rows={films.list('watched')}
          stars={ownRating}
          splits={SPLITS}
          today={data.today}
        />
      )}
      <Toolbar
        top={
          <>
            {field}
            <Segments label="Movies or shows" options={KINDS} value={kind} onChange={setKind} />
          </>
        }
      >
        <Select
          label="Genre"
          hideLabel
          className="lb-genre"
          value={genre}
          options={[
            { value: '', label: `All genres (${pool.length})` },
            ...genres.map(([g, n]) => ({
              value: g,
              label: g,
              hint: String(n),
              dot: genreColor(g),
            })),
          ]}
          onChange={setGenre}
        />
        <SortButton
          small
          options={FILM_SORTS[page].map((v) => [v, SORT_NAMES[v]] as const)}
          value={sort}
          reversed={reversed}
          onChange={(v, r) => {
            setSort(v)
            setReversed(r)
          }}
        />
      </Toolbar>
      <p className="lb-count muted">{count(top.length, 'title')}</p>
      <Paged
        key={`${kind}/${genre}/${sort}`}
        rows={top}
        first={page === 'tv' ? 20 : 50}
        empty={
          words
            ? 'Nothing you watched matches.'
            : list.length
              ? `Nothing here reaches ${bar}.`
              : EMPTY[page]
        }
        render={(f, i) => card(f, page === 'tv' ? { pos: i + 1 } : {})}
      />
      {low.length > 0 && (
        <Fold title={`${low.length} below ${bar}`}>
          <Paged rows={low} first={50} empty="" render={(f) => card(f)} />
        </Fold>
      )}
    </>
  )
}
