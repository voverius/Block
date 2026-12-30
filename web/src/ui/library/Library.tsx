import { useLayoutEffect, useRef } from 'react'
import { usePersisted } from '../../app'
import { useLibrary } from '../../data/library'
import { useSettings } from '../../data/settings'
import { NO_FILTER, type BookFilter, type Format } from '../../lib/library/books'
import { count } from '../../lib/library/text'
import { router, type LibraryPage } from '../../lib/route'
import { dateTimeText } from '../../lib/settings'
import { IconButton } from '../controls'
import { SlidersHorizontal } from '../icons'
import { PageHeader } from '../PageHeader'
import { BOOKS_FILTER, BooksHome, BookShelves, BooksWorth } from './BookPages'
import { BooksRead } from './BooksRead'
import { useTasteOff } from './BookTools'
import { FilmList } from './FilmPages'
import { Segments } from './ListTools'
import { Ranking } from './Ranking'

const PAGES = {
  books: [
    ['home', 'Home'],
    ['books', 'Library'],
    ['get', 'Worth getting'],
    ['read', 'Read'],
  ],
  tv: [
    ['tv', 'Library'],
    ['tv-get', 'Worth getting'],
    ['tv-new', 'New releases'],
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
  const part = partOf(page)
  const { run } = data
  const at = part === 'tv' ? run.films_at : run.books_at
  // Every page starts at its top, also when the last one was scrolled.
  const root = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (root.current?.parentElement) root.current.parentElement.scrollTop = 0
  }, [page])
  return (
    <div className="lb-page" ref={root}>
      <PageHeader
        filters={
          <Segments
            label="Books or movies and shows"
            options={[
              ['books', 'Books'],
              ['tv', 'TV'],
            ]}
            value={part ?? ('' as Part)}
            onChange={(p) => open(p === 'tv' ? 'tv' : 'home')}
          />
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
        sub={
          part && (
            <nav className="view-tabs lb-tabs" aria-label="Library pages">
              {PAGES[part].map(([p, name]) => (
                <button
                  key={p}
                  type="button"
                  className={p === page ? 'on' : undefined}
                  aria-current={p === page ? 'page' : undefined}
                  onClick={() => open(p)}
                >
                  {name}
                </button>
              ))}
            </nav>
          )
        }
      />
      {run.alert && (
        <p className="lb-alert" role="status">
          The last run could not finish: {run.alert}
        </p>
      )}
      {data.empty ? (
        <p className="lb-empty">Your books, movies and shows appear here after the first run.</p>
      ) : page === 'home' ? (
        <BooksHome
          data={data}
          onShelf={(f) => {
            setFormat(f)
            open('books')
          }}
          onTag={(tag) => {
            setFormat('all')
            setFilter({ ...NO_FILTER, tag })
            open('books')
          }}
        />
      ) : page === 'books' ? (
        <BookShelves data={data} format={format} onFormat={setFormat} />
      ) : page === 'get' ? (
        <BooksWorth data={data} />
      ) : page === 'read' ? (
        <BooksRead data={data} />
      ) : page === 'ranking' ? (
        <Ranking data={data} />
      ) : (
        <FilmList key={page} page={page} data={data} />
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
