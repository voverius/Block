import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react'
import { usePersisted } from '../../app'
import { library, withUndo, type LibraryData } from '../../data/library'
import { NO_FILTER, type BookFilter, type BookSort, type Format } from '../../lib/library/books'
import { searchQueued } from '../../lib/library/settings'
import type { Parts } from '../../lib/library/taste'
import { count, daysFrom, genreHue, NEW_DAYS, SHELVES, shortName } from '../../lib/library/text'
import { dateText } from '../../lib/settings'
import { useSettings } from '../../data/settings'
import type { Title } from '../../lib/types'
import { Button, Popover, Select } from '../controls'
import { ChevronRight, Filter, GripVertical, Search } from '../icons'
import { BookCard, type BookCardProps } from './BookCard'
import { Fold, Paged, Segments, SortButton } from './ListTools'
import { NumberRow } from './Ranking'
import { useReorder } from './useReorder'

const FORMATS = [
  ['all', 'All'],
  ['audio', 'Audio'],
  ['ebook', 'Ebook'],
] as const
const KINDS = [
  ['', 'All'],
  ['f', 'Fiction'],
  ['n', 'Non-fiction'],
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
const PARTS: readonly (readonly [keyof Parts, string])[] = [
  ['author', 'Author'],
  ['genres', 'Genres'],
  ['votes', 'Number of ratings'],
]

/** Taste parts left out of what cards show, kept on this device. */
export const useTasteOff = () => usePersisted<(keyof Parts)[]>('block.library.tasteOff', [])

/** Which card is open: one at a time per page. */
function useOpen(data: LibraryData) {
  const [open, setOpen] = useState<string | null>(null)
  return (b: Title, more: Partial<BookCardProps> = {}) => (
    <BookCard
      b={b}
      data={data}
      open={open === b.id}
      onToggle={() => setOpen(open === b.id ? null : b.id)}
      {...more}
    />
  )
}

export function BooksHome({
  data,
  onShelf,
}: {
  data: LibraryData
  onShelf: (format: Format) => void
}) {
  const card = useOpen(data)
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
    <div className="lb-home">
      <section>
        <h2>Reading now</h2>
        {books.reading.length ? (
          <ul className="lb-list">{books.reading.map((b) => row(b))}</ul>
        ) : (
          <p className="lb-empty">Nothing on your currently reading shelf.</p>
        )}
      </section>
      {books.queue.length > 0 && <Queue data={data} card={card} />}
      {picks('audio', 'Audiobooks for you')}
      {picks('ebook', 'Ebooks for you')}
    </div>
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
      <ul className="lb-list lb-queue" ref={reorder.list}>
        {queue.map((b, i) => (
          <li key={b.id} {...reorder.row(i)}>
            {card(b, {
              pos: i + 1,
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

/** Fiction or not, the genre shelf, what taste counts, and the sort. */
function BookTools({
  pool,
  data,
  filter,
  onFilter,
  sort,
  children,
}: {
  pool: Title[]
  data: LibraryData
  filter: BookFilter
  onFilter: (f: BookFilter) => void
  sort: ReactNode
  /** Extra switches in the filter menu. */
  children?: ReactNode
}) {
  const [off, setOff] = useTasteOff()
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const { books } = data
  const shelves = useMemo(() => {
    const sizes = new Map<number, number>()
    for (const b of pool.filter(books.passes({ ...filter, shelf: null }))) {
      const shelf = books.shelfOf(b)
      if (shelf !== null) sizes.set(shelf, (sizes.get(shelf) ?? 0) + 1)
    }
    return [...sizes].sort(([a], [b]) => a - b)
  }, [pool, books, filter])
  return (
    <div className="lb-tools">
      <Segments
        label="Fiction or non-fiction"
        options={KINDS}
        value={filter.kind}
        onChange={(kind) => onFilter({ kind, shelf: null })}
      />
      <Select
        label="Genre"
        hideLabel
        className="lb-genre"
        value={String(filter.shelf ?? '')}
        options={[
          { value: '', label: 'All genres' },
          ...shelves.map(([shelf, n]) => ({
            value: String(shelf),
            label: SHELVES[shelf] ?? String(shelf),
            hint: String(n),
            dot: `var(--block-${genreHue(shelf)})`,
          })),
        ]}
        onChange={(v) => onFilter({ ...filter, shelf: v ? Number(v) : null })}
      />
      <Button
        ref={btn}
        className="lb-filter"
        icon={<Filter size={16} />}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>Filter</span>
      </Button>
      {open && (
        <Popover label="Filter" anchor={btn} onClose={() => setOpen(false)}>
          <div className="lb-checks">
            {children}
            <p className="muted">Taste counts</p>
            {PARTS.map(([key, name]) => (
              <Check
                key={key}
                name={name}
                on={!off.includes(key)}
                onChange={(on) => setOff(on ? off.filter((k) => k !== key) : [...off, key])}
              />
            ))}
          </div>
        </Popover>
      )}
      {sort}
    </div>
  )
}

const Check = (p: { name: string; on: boolean; onChange: (on: boolean) => void }) => (
  <label>
    <input type="checkbox" checked={p.on} onChange={(e) => p.onChange(e.target.checked)} />
    {p.name}
  </label>
)

export function SearchField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (q: string) => void
}) {
  return (
    <input
      type="search"
      className="ui-input lb-search"
      placeholder={label}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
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
  const card = useOpen(data)
  const { books, settings, today } = data
  const [filter, setFilter] = usePersisted<BookFilter>('block.library.books.filter', NO_FILTER)
  const [sort, setSort] = usePersisted<BookSort>('block.library.books.sort', 'sum')
  const [reversed, setReversed] = usePersisted('block.library.books.reversed', false)
  const [nextOnly, setNextOnly] = usePersisted('block.library.books.nextOnly', true)
  const [query, setQuery] = useState('')
  const search = query.trim()

  if (search.length >= 2) {
    return (
      <>
        <SearchField label="Search all books" value={query} onChange={setQuery} />
        <Paged
          rows={books.search(search)}
          first={40}
          empty="No book matches that title or author."
          render={(b) => <li key={b.id}>{card(b, { showState: true })}</li>}
        />
      </>
    )
  }

  const { list: all, later, snoozed } = books.shelved(format, filter)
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
  const pool = books.shelved(format, NO_FILTER).list
  const facts = [
    count(list.length, 'book'),
    nextOnly && later ? `${count(later, 'later volume')} hidden` : '',
    snoozed.length ? `${snoozed.length} snoozed` : '',
  ]
  return (
    <>
      <SearchField label="Search all books" value={query} onChange={setQuery} />
      <div className="lb-tools">
        <Segments label="Format" options={FORMATS} value={format} onChange={onFormat} />
      </div>
      <BookTools
        pool={pool}
        data={data}
        filter={filter}
        onFilter={setFilter}
        sort={
          <SortButton
            options={SORTS}
            value={sort}
            reversed={reversed}
            onChange={(v, r) => {
              setSort(v)
              setReversed(r)
            }}
          />
        }
      >
        <Check name="Next in series only" on={nextOnly} onChange={setNextOnly} />
      </BookTools>
      <p className="lb-count muted">{facts.filter(Boolean).join(' · ')}</p>
      <Paged
        key={`${format}/${filter.kind}/${filter.shelf}/${sort}`}
        rows={[...next, ...rest]}
        first={settings.queueSize}
        empty="No unread book matches."
        render={row}
      />
      {snoozed.length > 0 && (
        <Fold title={`${snoozed.length} snoozed`}>
          <ul className="lb-list">
            {snoozed.map((b) => (
              <li key={b.id}>{card(b)}</li>
            ))}
          </ul>
        </Fold>
      )}
    </>
  )
}

export function BooksWorth({ data }: { data: LibraryData }) {
  const card = useOpen(data)
  const { books, settings } = data
  const [filter, setFilter] = usePersisted<BookFilter>('block.library.get.filter', NO_FILTER)
  const [sort, setSort] = usePersisted<BookSort>('block.library.get.sort', 'queue')
  const [reversed, setReversed] = usePersisted('block.library.get.reversed', false)
  const pool = books.getting.filter(books.passes(filter))
  const list = sort === 'queue' ? pool : books.sorted(pool, sort)
  if (reversed) list.reverse()
  const top = list.filter(books.isWorth)
  const low = list.filter((b) => !books.isWorth(b))
  const row = (b: Title) => <li key={b.id}>{card(b)}</li>
  return (
    <>
      <Discovery data={data} />
      <BookTools
        pool={books.getting}
        data={data}
        filter={filter}
        onFilter={setFilter}
        sort={
          <SortButton
            options={SORTS.filter(([v]) => v !== 'added')}
            value={sort}
            reversed={reversed}
            onChange={(v, r) => {
              setSort(v)
              setReversed(r)
            }}
          />
        }
      />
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
  const queued = searchQueued(settings, run)
  const last = run.discovered_at ? dateText(run.discovered_at, dateFormat) : null
  return (
    <section className="lb-panel">
      <div className="lb-find">
        <div>
          <b>Find new books</b>
          <p className="muted">
            {queued
              ? 'The next daily run searches for books like your best rated ones.'
              : last
                ? `Last search ${last}.`
                : 'Never searched yet.'}
          </p>
        </div>
        <Button
          icon={<Search size={16} />}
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
      <Fold title="What to look for">
        <NumberRow data={data} name="minRating" label="Lowest rating" step={0.05} unit="★" />
        <NumberRow data={data} name="minVotes" label="Fewest ratings" step={100} />
        <NumberRow data={data} name="findCount" label="Books per search" step={1} />
      </Fold>
    </section>
  )
}
