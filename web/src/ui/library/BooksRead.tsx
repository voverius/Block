import { Fragment, useCallback, useMemo, useState } from 'react'
import { usePersisted } from '../../app'
import type { LibraryData } from '../../data/library'
import { NO_FILTER, type BookFilter, type ReadSort } from '../../lib/library/books'
import { myStars } from '../../lib/library/taste'
import { count, SHELVES, starsText } from '../../lib/library/text'
import { type Split } from '../../lib/library/years'
import type { Title } from '../../lib/types'
import { BookCard } from './BookCard'
import { GenreSelect, KindSegments } from './BookTools'
import { Overview } from './Overview'
import { Paged, SearchField, SortButton, Toolbar } from './ListTools'

const SORTS: readonly (readonly [ReadSort, string])[] = [
  ['read', 'Recently read'],
  ['mine', 'Your rating'],
  ['rating', 'Goodreads rating'],
  ['votes', 'Most rated'],
]
const FORMATS = { audio: 'Audiobook', book: 'Book' } as const
const STARS = [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5].map((n) => `${starsText(n)}★`)
const yearOf = (b: Title) => b.finished_on?.slice(0, 4) ?? 'No date'

/** The books the owner finished, by year. */
export function BooksRead({ data }: { data: LibraryData }) {
  const { books } = data
  const [filter, setFilter] = usePersisted<BookFilter>('block.library.read.filter', NO_FILTER)
  const [sort, setSort] = usePersisted<ReadSort>('block.library.read.sort', 'read')
  const [reversed, setReversed] = usePersisted('block.library.read.reversed', false)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const pool = useMemo(() => books.read(NO_FILTER, '', 'read'), [books])
  const stars = useCallback((b: Title) => myStars(b, data.marks), [data.marks])
  const splits = useMemo<Split[]>(
    () => [
      { name: 'Type', of: (b) => (books.isFiction(b) ? 'Fiction' : 'Non-fiction') },
      { name: 'Format', of: (b) => (b.facts.read_as ? FORMATS[b.facts.read_as] : 'Unknown') },
      { name: 'Genre', of: (b) => SHELVES[books.shelfOf(b) ?? 0] ?? null },
      {
        name: 'Your rating',
        of: (b) => {
          const own = stars(b)
          return own ? `${starsText(own)}★` : null
        },
        order: STARS,
        ratings: true,
      },
    ],
    [books, stars],
  )
  const list = books.read(filter, query.trim(), sort)
  if (reversed) list.reverse()
  const years = new Map<string, number>()
  for (const b of list) years.set(yearOf(b), (years.get(yearOf(b)) ?? 0) + 1)
  const starts = (b: Title, i: number) =>
    sort === 'read' && (i === 0 || yearOf(list[i - 1]!) !== yearOf(b))
  return (
    <>
      <Overview name="books" rows={pool} stars={stars} splits={splits} today={data.today} />
      <Toolbar
        top={
          <>
            <SearchField label="Search by title or author" value={query} onChange={setQuery} />
            <KindSegments value={filter} onChange={setFilter} />
          </>
        }
      >
        <GenreSelect pool={pool} data={data} value={filter} onChange={setFilter} />
        <SortButton
          options={SORTS}
          value={sort}
          reversed={reversed}
          onChange={(v, r) => {
            setSort(v)
            setReversed(r)
          }}
        />
      </Toolbar>
      <Paged
        key={`${filter.kind}/${filter.shelf}/${filter.tag}/${sort}`}
        rows={list}
        first={50}
        empty={pool.length ? 'No book you read matches.' : 'The books you finish appear here.'}
        render={(b, i) => (
          <Fragment key={b.id}>
            {starts(b, i) && (
              <li className="lb-divider">
                {yearOf(b)} <span className="muted">{count(years.get(yearOf(b))!, 'book')}</span>
              </li>
            )}
            <li>
              <BookCard
                b={b}
                data={data}
                onTag={(tag) => setFilter({ ...NO_FILTER, tag })}
                open={open === b.id}
                onToggle={() => setOpen(open === b.id ? null : b.id)}
              />
            </li>
          </Fragment>
        )}
      />
    </>
  )
}
