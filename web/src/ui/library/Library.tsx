import { useLayoutEffect, useRef } from 'react'
import { usePersisted } from '../../app'
import { useLibrary } from '../../data/library'
import { useSettings } from '../../data/settings'
import { NO_FILTER, type BookFilter, type Format } from '../../lib/library/books'
import { count } from '../../lib/library/text'
import { router, type LibraryPage } from '../../lib/route'
import { dateTimeText } from '../../lib/settings'
import { usePageSearch } from '../../lib/pageSearch'
import { IconButton } from '../controls'
import { House, SlidersHorizontal } from '../icons'
import { PageHeader } from '../PageHeader'
import { BOOKS_FILTER, BookSearch, BooksHome, BookShelves, BooksWorth } from './BookPages'
import { BooksRead } from './BooksRead'
import { useTasteOff } from './BookTools'
import { FilmList } from './FilmPages'
import { Segments } from './ListTools'
import { Ranking } from './Ranking'

/** Each page with its name, the same on every screen; Home shows its icon. */
const PAGES = {
  books: [
    ['home', 'Home'],
    ['books', 'Library'],
    ['get', 'Get'],
    ['read', 'Read'],
  ],
  tv: [
    ['tv', 'Library'],
    ['tv-get', 'Get'],
    ['tv-new', 'New'],
    ['watched', 'Watched'],
  ],
} as const
type Part = keyof typeof PAGES
const partOf = (page: LibraryPage): Part | null =>
  page === 'ranking' ? null : PAGES.tv.some(([p]) => p === page) ? 'tv' : 'books'

/** Books, movies and shows: what to read, watch and get next. */
export function Library({ page }: { page: LibraryPage }) {
  const [off] = useTasteOff()
  const data = useLibrary(off)
  const formats = useSettings()
  const [format, setFormat] = usePersisted<Format>('block.library.format', 'all')
  const [, setFilter] = usePersisted<BookFilter>(BOOKS_FILTER, NO_FILTER)
  const open = (to: LibraryPage) => router.go({ dest: 'library', libraryAt: to })
  const shelf = (filter: BookFilter) => {
    setQuery('')
    setFormat('all')
    setFilter(filter)
    open('books')
  }
  const onTag = (tag: string) => shelf({ ...NO_FILTER, tag })
  const part = partOf(page)
  const [query, setQuery] = usePageSearch(
    page,
    part && !data.empty ? (part === 'tv' ? 'Search movies and shows' : 'Search books') : null,
  )
  const words = query.trim()
  const searching = part === 'books' && page !== 'read' && words.length >= 2
  const { run } = data
  const at = part === 'tv' ? run.films_at : run.books_at
  // Every page starts at its top, also when the last one was scrolled.
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (root.current?.parentElement) root.current.parentElement.scrollTop = 0
  }, [page, searching])
  return (
    <div className="lb-page" ref={root}>
      <PageHeader
        filters={
          <>
            <Segments
              label="Books or movies and shows"
              options={[
                ['books', 'Books'],
                ['tv', 'TV'],
              ]}
              value={part ?? ('' as Part)}
              onChange={(p) => open(p === 'tv' ? 'tv' : 'home')}
            />
            {part && (
              <nav className="view-tabs lb-tabs" aria-label="Library pages">
                {PAGES[part].map(([p, name]) => (
                  <button
                    key={p}
                    type="button"
                    className={p === page ? 'on' : undefined}
                    aria-current={p === page ? 'page' : undefined}
                    aria-label={name}
                    title={p === 'home' ? name : undefined}
                    onClick={() => open(p)}
                  >
                    {p === 'home' ? <House size={18} aria-hidden /> : name}
                  </button>
                ))}
              </nav>
            )}
          </>
        }
        actions={
          <IconButton
            label="Ranking"
            icon={<SlidersHorizontal size={16} />}
            className={page === 'ranking' ? 'lb-on' : undefined}
            aria-current={page === 'ranking' ? 'page' : undefined}
            onClick={() => open('ranking')}
          />
        }
      />
      {run.alert && (
        <p className="lb-alert" role="status">
          The last run could not finish: {run.alert}
        </p>
      )}
      {data.empty ? (
        <p className="lb-empty">Your books, movies and shows appear here after the first run.</p>
      ) : searching ? (
        <BookSearch data={data} query={words} onTag={onTag} onFilter={shelf} />
      ) : page === 'home' ? (
        <BooksHome
          data={data}
          onShelf={(f) => {
            setFormat(f)
            open('books')
          }}
          onTag={onTag}
        />
      ) : page === 'books' ? (
        <BookShelves data={data} format={format} onFormat={setFormat} />
      ) : page === 'get' ? (
        <BooksWorth data={data} />
      ) : page === 'read' ? (
        <BooksRead data={data} query={query} onQuery={setQuery} />
      ) : page === 'ranking' ? (
        <Ranking data={data} />
      ) : (
        <FilmList key={page} page={page} data={data} query={query} onQuery={setQuery} />
      )}
      {at !== null && (
        <p className="lb-updated muted">
          Updated {dateTimeText(at, formats)} ·{' '}
          {part === 'tv'
            ? `${data.films.list('watched').length} watched`
            : `${count(data.books.finished, 'book')} read`}
        </p>
      )}
    </div>
  )
}
