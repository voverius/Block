import { Fragment, useMemo, useRef, useState } from 'react'
import { usePersisted } from '../../app'
import { library, withUndo, type LibraryData } from '../../data/library'
import { NO_FILTER, type BookFilter, type BookSort, type Format } from '../../lib/library/books'
import { searchQueued } from '../../lib/library/settings'
import { daysFrom, NEW_DAYS, shortName } from '../../lib/library/text'
import { dateText } from '../../lib/settings'
import { useSettings } from '../../data/settings'
import type { Title } from '../../lib/types'
import { Button, Popover } from '../controls'
import { ChevronRight, GripVertical, Telescope } from '../icons'
import { BookCard, type BookCardProps } from './BookCard'
import { Check, FactFilters, FilterButton, KindSegments, useGenres } from './BookTools'
import { GenreHits, GenrePicker } from './GenrePicker'
import { Fold, Paged, Segments, SortButton, Toolbar } from './ListTools'
import { NumberRow } from './Ranking'
import { useReorder } from './useReorder'

const FORMATS = [
  ['all', 'All'],
  ['audio', 'Audio'],
  ['ebook', 'Ebook'],
] as const
const SORTS: readonly (readonly [BookSort, string])[] = [
  ['queue', 'Recommended'],
  ['sum', 'Rating + taste'],
  ['rating', 'Rating'],
  ['taste', 'Taste'],
  ['votes', 'Most rated'],
  ['added', 'Newest'],
  ['genre', 'Genre'],
]
/** Where this device keeps the filter of the Library page. */
export const BOOKS_FILTER = 'block.library.books.filter'

/** Which card is open: one at a time per page. */
function useOpen(data: LibraryData, onTag: (tag: string) => void) {
  const [open, setOpen] = useState<string | null>(null)
  return (b: Title, more: Partial<BookCardProps> = {}) => (
    <BookCard
      b={b}
      data={data}
      onTag={onTag}
      open={open === b.id}
      onToggle={() => setOpen(open === b.id ? null : b.id)}
      {...more}
    />
  )
}

export function BooksHome({
  data,
  onShelf,
  onTag,
}: {
  data: LibraryData
  onShelf: (format: Format) => void
  onTag: (tag: string) => void
}) {
  const card = useOpen(data, onTag)
  const { books, settings } = data
  const row = (b: Title, i?: number) => (
    <li key={b.id}>{card(b, i === undefined ? {} : { pos: i + 1 })}</li>
  )
  const picks = (format: 'audio' | 'ebook', title: string) => (
    <section>
      <h2>
        <button type="button" className="lb-goto" onClick={() => onShelf(format)}>
          {title}
          <ChevronRight size={16} aria-hidden />
        </button>
      </h2>
      {books[format].length ? (
        <ul className="lb-list">{books[format].slice(0, settings.homeShown).map(row)}</ul>
      ) : (
        <p className="lb-empty">Nothing to pick from.</p>
      )}
    </section>
  )
  return (
    <>
      <section>
        <h2>Reading now</h2>
        {books.reading.length ? (
          <ul className="lb-list">{books.reading.map((b) => row(b))}</ul>
        ) : (
          <p className="lb-empty">Nothing on your currently reading shelf.</p>
        )}
      </section>
      {books.queue.length > 0 && <Queue data={data} card={card} />}
      <p className="lb-split">Recommendations</p>
      {picks('audio', 'Audiobooks')}
      {picks('ebook', 'Ebooks')}
    </>
  )
}

function Queue({ data, card }: { data: LibraryData; card: ReturnType<typeof useOpen> }) {
  const { queue } = data.books
  const ids = queue.map((b) => b.id)
  const reorder = useReorder(ids, (id, to) => {
    const rest = ids.filter((x) => x !== id)
    void withUndo(`Moved to #${to + 1} in your queue`, library.move(id, rest[to - 1], rest[to]))
  })
  return (
    <section>
      <h2>
        Your queue <span className="muted">{queue.length}</span>
      </h2>
      <ul className="lb-list" ref={reorder.list}>
        {queue.map((b, i) => (
          <li key={b.id} {...reorder.row(i)}>
            {card(b, {
              grip: (
                <button
                  type="button"
                  className="lb-grip"
                  aria-label={`Move ${shortName(b.name)}: drag, or use the arrow keys`}
                  {...reorder.handle(b.id)}
                >
                  <GripVertical size={16} />
                </button>
              ),
            })}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** What the words in the header find among all books, whatever their state. */
export function BookSearch({
  data,
  query,
  onTag,
  onFilter,
}: {
  data: LibraryData
  query: string
  onTag: (tag: string) => void
  onFilter: (f: BookFilter) => void
}) {
  const { books } = data
  const card = useOpen(data, onTag)
  const pool = useMemo(() => books.shelved('all', NO_FILTER), [books])
  const { genres, filterOf } = useGenres(pool, data, NO_FILTER)
  return (
    <>
      <GenreHits genres={genres} query={query} onPick={(v) => onFilter(filterOf(v))} />
      <Paged
        key={query}
        rows={books.search(query)}
        first={40}
        empty="No book matches that title, author or genre."
        render={(b) => <li key={b.id}>{card(b, { showState: true })}</li>}
      />
    </>
  )
}

export function BookShelves({
  data,
  format,
  onFormat,
}: {
  data: LibraryData
  format: Format
  onFormat: (f: Format) => void
}) {
  const { books, settings, today } = data
  const [filter, setFilter] = usePersisted<BookFilter>(BOOKS_FILTER, NO_FILTER)
  const [sort, setSort] = usePersisted<BookSort>('block.library.books.sort', 'sum')
  const [reversed, setReversed] = usePersisted('block.library.books.reversed', false)
  const [nextOnly, setNextOnly] = usePersisted('block.library.books.nextOnly', true)
  const card = useOpen(data, (tag) => setFilter({ ...NO_FILTER, tag }))
  const everything = useMemo(() => books.shelved(format, NO_FILTER), [books, format])
  const { length, released } = filter
  const pool = useMemo(
    () => everything.filter(books.passes({ ...NO_FILTER, length, released })),
    [books, everything, length, released],
  )
  const { genres, value, filterOf } = useGenres(pool, data, filter)
  const all = books.shelved(format, filter)
  const list = nextOnly ? all.filter((b) => !books.isLater(b)) : all
  // Recommended in one format starts with the numbered picks of the first page.
  const picks = sort === 'queue' && format !== 'all' ? books[format] : []
  const next = picks.filter((b) => list.includes(b))
  let rest = list.filter((b) => !next.includes(b))
  rest = sort === 'queue' ? books.recommended(rest, next) : books.sorted(rest, sort)
  if (reversed) rest.reverse()
  const isNew = (b: Title) => !!b.added_on && daysFrom(b.added_on, today) < NEW_DAYS
  const older = sort === 'added' && !reversed ? rest.findIndex((b) => !isNew(b)) : -1
  const row = (b: Title, i: number) => {
    const divider =
      i === 0 && next.length > 0
        ? 'Next up'
        : i === next.length && next.length > 0
          ? 'Everything else'
          : i === older && older > 0
            ? 'Older'
            : null
    return (
      <Fragment key={b.id}>
        {divider && <li className="lb-divider">{divider}</li>}
        <li>{card(b, i < next.length ? { pos: i + 1 } : {})}</li>
      </Fragment>
    )
  }
  return (
    <>
      <Toolbar
        top={
          <>
            <Segments label="Format" options={FORMATS} value={format} onChange={onFormat} />
            <KindSegments value={filter} onChange={setFilter} />
          </>
        }
      >
        <GenrePicker genres={genres} value={value} onChange={(v) => setFilter(filterOf(v))} />
        <FilterButton on={!!length || !!released}>
          <FactFilters
            pool={everything}
            year={Number(today.slice(0, 4))}
            value={filter}
            onChange={setFilter}
          />
          <Check name="Next in series only" on={nextOnly} onChange={setNextOnly} />
        </FilterButton>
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
        key={`${format}/${filter.kind}/${filter.shelf}/${filter.tag}/${length}/${released}/${sort}`}
        rows={[...next, ...rest]}
        first={settings.queueSize}
        empty="No unread book matches."
        render={row}
      />
    </>
  )
}

export function BooksWorth({ data }: { data: LibraryData }) {
  const { books, settings } = data
  const [filter, setFilter] = usePersisted<BookFilter>('block.library.get.filter', NO_FILTER)
  const [sort, setSort] = usePersisted<BookSort>('block.library.get.sort', 'queue')
  const [reversed, setReversed] = usePersisted('block.library.get.reversed', false)
  const card = useOpen(data, (tag) => setFilter({ ...NO_FILTER, tag }))
  const { genres, value, filterOf } = useGenres(books.getting, data, filter)
  const pool = books.getting.filter(books.passes(filter))
  const list = sort === 'queue' ? pool : books.sorted(pool, sort)
  if (reversed) list.reverse()
  const top = list.filter(books.isWorth)
  const low = list.filter((b) => !books.isWorth(b))
  const row = (b: Title) => <li key={b.id}>{card(b)}</li>
  return (
    <>
      <Toolbar
        top={
          <>
            <Discovery data={data} />
            <KindSegments value={filter} onChange={setFilter} />
          </>
        }
      >
        <GenrePicker genres={genres} value={value} onChange={(v) => setFilter(filterOf(v))} />
        <FilterButton />
        <SortButton
          options={SORTS.filter(([v]) => v !== 'added')}
          value={sort}
          reversed={reversed}
          onChange={(v, r) => {
            setSort(v)
            setReversed(r)
          }}
        />
      </Toolbar>
      <Paged
        rows={top}
        first={50}
        empty={
          books.getting.length
            ? `Nothing here reaches ${settings.worthMinStars.toFixed(2)}★.`
            : 'You have answered every book found so far. The next search brings new ones.'
        }
        render={row}
      />
      {low.length > 0 && (
        <Fold title={`${low.length} below ${settings.worthMinStars.toFixed(2)}★`}>
          <ul className="lb-list">{low.map(row)}</ul>
        </Fold>
      )}
    </>
  )
}

/** Asks the daily run to look for new books, and says what it should look for. */
function Discovery({ data }: { data: LibraryData }) {
  const { settings, run } = data
  const { dateFormat } = useSettings()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const queued = searchQueued(settings, run)
  const last = run.discovered_at
    ? `Last search ${dateText(run.discovered_at, dateFormat)}.`
    : 'Never searched yet.'
  return (
    <>
      <Button
        ref={btn}
        className="lb-find"
        icon={<Telescope size={16} />}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Find new books"
        onClick={() => setOpen(!open)}
      >
        <span>Find new books</span>
      </Button>
      {open && (
        <Popover label="Find new books" anchor={btn} onClose={() => setOpen(false)}>
          <div className="lb-finder">
            <p className="muted">
              {queued
                ? 'The next daily run searches for books like your best rated ones.'
                : `Searches for books like your best rated ones. ${last}`}
            </p>
            <NumberRow data={data} name="minRating" label="Lowest rating" step={0.05} unit="★" />
            <NumberRow data={data} name="minVotes" label="Fewest ratings" step={100} />
            <NumberRow data={data} name="findCount" label="Books per search" step={1} />
            <Button
              variant="primary"
              disabled={queued}
              onClick={() =>
                void withUndo(
                  'Search asked for',
                  library.saveSettings({ discoverRequested: Date.now() }),
                )
              }
            >
              {queued ? 'Search asked for' : 'Search on the next run'}
            </Button>
          </div>
        </Popover>
      )}
    </>
  )
}
