import { useMemo, useState } from 'react'
import { usePersisted } from '../../app'
import type { LibraryData } from '../../data/library'
import { FILM_SORTS, type FilmKind, type FilmPage, type FilmSort } from '../../lib/library/films'
import { count, genreHue, votesText } from '../../lib/library/text'
import type { Title } from '../../lib/types'
import { Select } from '../controls'
import { SearchField } from './BookPages'
import { FilmCard } from './FilmCard'
import { Fold, Paged, Segments, SortButton } from './ListTools'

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
        open={open === f.id}
        onToggle={() => setOpen(open === f.id ? null : f.id)}
        {...more}
      />
    </li>
  )
  const field = page === 'tv' && (
    <SearchField label="Search all movies and shows" value={query} onChange={setQuery} />
  )
  if (search.length >= 2)
    return (
      <>
        {field}
        <Paged
          rows={films.search(search)}
          first={40}
          empty="No movie or show matches that title or name."
          render={(f) => card(f, { showState: true })}
        />
      </>
    )

  const list = films.sorted(
    pool.filter((f) => !genre || f.genres.includes(genre)),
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
      {field}
      <div className="lb-tools">
        <Segments label="Movies or shows" options={KINDS} value={kind} onChange={setKind} />
        <Select
          label="Genre"
          hideLabel
          className="lb-genre"
          value={genre}
          options={[
            { value: '', label: 'All genres' },
            ...genres.map(([g, n]) => ({
              value: g,
              label: g,
              hint: String(n),
              dot: `var(--block-${genreHue(g)})`,
            })),
          ]}
          onChange={setGenre}
        />
        <SortButton
          options={FILM_SORTS[page].map((v) => [v, SORT_NAMES[v]] as const)}
          value={sort}
          reversed={reversed}
          onChange={(v, r) => {
            setSort(v)
            setReversed(r)
          }}
        />
      </div>
      <p className="lb-count muted">{count(top.length, 'title')}</p>
      <Paged
        key={`${kind}/${genre}/${sort}`}
        rows={top}
        first={page === 'tv' ? 20 : 50}
        empty={list.length ? `Nothing here reaches ${bar}.` : EMPTY[page]}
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
