import type { ReactNode } from 'react'
import { library, withUndo, type LibraryData } from '../../data/library'
import { dateText } from '../../lib/settings'
import { myStars, readsBy, tellingGenres } from '../../lib/library/taste'
import {
  count,
  daysFrom,
  lengthText,
  NEW_DAYS,
  norm,
  SHELVES,
  shortName,
  splitTenths,
  starsText,
  tenth,
} from '../../lib/library/text'
import { useSettings } from '../../data/settings'
import type { Title, TitleState } from '../../lib/types'
import { Button, IconButton } from '../controls'
import {
  BookOpen,
  CalendarCheck,
  CircleUser,
  Headphones,
  Hourglass,
  ListChecks,
  ListPlus,
  Tag,
  Users,
} from '../icons'
import { Fact, RatedList, TasteValue, TitleCard } from './TitleCard'
import { Verdict } from './Verdict'

const STATE: Record<TitleState, string> = {
  owned: 'Owned',
  reading: 'Reading',
  want: 'Want to read',
  unavailable: 'Not available yet',
  found: 'Found for you',
  finished: 'Read',
  dropped: 'Did not finish',
}

export const Chip = ({
  children,
  tone,
}: {
  children: ReactNode
  tone?: 'genre' | 'new' | 'warn'
}) => <span className={`lb-chip${tone ? ` ${tone}` : ''}`}>{children}</span>

const AS = {
  audio: ['Audiobook', <Headphones key="a" size={14} />],
  book: ['Read as a book', <BookOpen key="b" size={14} />],
} as const

const dayText = (day: string, format: Parameters<typeof dateText>[1]) =>
  dateText(Date.parse(`${day}T12:00`), format)

/** The day the owner finished a title. */
export function DayChip({ day }: { day: string | null }) {
  const { dateFormat } = useSettings()
  return day && <Chip>{dayText(day, dateFormat)}</Chip>
}

function chips(b: Title, { books, today }: LibraryData, showState: boolean) {
  const shelf = books.shelfOf(b)
  const done = b.state === 'finished' || b.state === 'dropped'
  const how = done ? b.facts.read_as : b.facts.audio ? 'audio' : undefined
  const as = how && AS[how]
  const series = b.facts.series
  const wait = books.waitsFor(b)
  const back = books.snoozeLeft(b)
  const isNew = b.state === 'owned' && !!b.added_on && daysFrom(b.added_on, today) < NEW_DAYS
  const opener = series?.position != null && series.position <= 1 && b.state !== 'finished'
  const later = opener ? series.later : null
  return (
    <>
      {shelf !== null && <Chip tone="genre">{SHELVES[shelf] ?? shelf}</Chip>}
      {as && (
        <span className="lb-audio" role="img" aria-label={as[0]} title={as[0]}>
          {as[1]}
        </span>
      )}
      {done && <DayChip day={b.finished_on} />}
      {isNew && <Chip tone="new">New</Chip>}
      {series && (
        <Chip>
          {opener
            ? `Book 1${later?.count ? ` of ${later.count + 1}` : ''}`
            : `${series.name}${series.position === null ? '' : ` #${series.position}`}`}
        </Chip>
      )}
      {b.state === 'owned' && wait && (
        <Chip tone="warn">
          {wait.state === 'reading' ? 'Finish' : 'Read'} #{wait.facts.series?.position} first
        </Chip>
      )}
      {b.state === 'owned' && books.untracked(b) && books.isFiction(b) && (
        <Chip>Earlier books not tracked</Chip>
      )}
      {(showState || b.state === 'dropped') && <Chip>{STATE[b.state]}</Chip>}
      {back > 0 && <Chip>Back in {count(back, 'book')}</Chip>}
      {b.state === 'owned' && !b.facts.audio && !b.facts.ebook && <Chip>No files</Chip>}
    </>
  )
}

/** Genres that say more than the shelf on the chip does. */
function otherGenres(b: Title, shelf: number | null) {
  const stems = (s: string | undefined) =>
    norm(s)
      .split(' ')
      .filter((w) => w && w !== 'fiction')
      .map((w) => w.slice(0, 5))
  const said = new Set([...stems(shelf === null ? '' : SHELVES[shelf]), ...stems('adult novels')])
  return tellingGenres(b)
    .filter((g) => g !== b.creators[0] && !stems(g).some((w) => said.has(w)))
    .slice(0, 3)
}

function Detail({ b, data }: { b: Title; data: LibraryData }) {
  const { books, marks, settings } = data
  const { series, pages, hours, audio, source, started_on, read_as } = b.facts
  const { dateFormat } = useSettings()
  const done = b.state === 'finished' || b.state === 'dropped'
  const blind = done ? books.model.blind.get(b.id) : undefined
  const taste = tenth(blind ?? books.shownTaste(b))
  const parts = splitTenths(books.shownParts(b), taste)
  const length = audio && hours ? lengthText(hours * 60) : pages ? `${pages} pages` : null
  const reads = readsBy(b, books.model, marks)
  const genres = otherGenres(b, books.shelfOf(b))
  const later = series?.later
  const subtitle = b.name.split(/:\s/).slice(1).join(': ')
  const why = (
    [
      ['Author', 'author', CircleUser],
      ['Genres', 'genres', Tag],
      ['Number of ratings', 'votes', Users],
    ] as const
  ).filter(([, key]) => parts[key] !== 0)
  return (
    <>
      {done && b.finished_on && (
        <Fact name="When and how you read it" icon={<CalendarCheck size={16} />}>
          {started_on && started_on <= b.finished_on && `${dayText(started_on, dateFormat)} to `}
          {dayText(b.finished_on, dateFormat)}
          {read_as && `, ${read_as === 'audio' ? 'audiobook' : 'read as a book'}`}
        </Fact>
      )}
      <div className="lb-strip">
        {b.year && <span>{b.year}</span>}
        {length && <span>{length}</span>}
        {series && (
          <span>
            {series.name}
            {series.position !== null && ` #${series.position}`}
            {!!later?.count && later.rating !== null && (
              <span className="muted">
                {' '}
                {count(later.count, 'later book')}, {later.rating.toFixed(2)}★ on average
              </span>
            )}
          </span>
        )}
      </div>
      {(b.about || subtitle) && <p className="lb-about">{b.about || subtitle}</p>}
      {why.length > 0 && (
        <div className="lb-why" aria-label="Why this taste">
          {why.map(([name, key, Icon]) => (
            <span key={key} title={name}>
              <Icon size={14} aria-label={name} role="img" /> <TasteValue value={parts[key]} />
            </span>
          ))}
        </div>
      )}
      {reads.length > 0 && (
        <Fact name="Your ratings of this author" icon={<CircleUser size={16} />}>
          <RatedList rows={reads} text={(r) => `${starsText(r)}★`} />
        </Fact>
      )}
      {genres.length > 0 && (
        <Fact name="Genres" icon={<Tag size={16} />}>
          {genres.join(', ')}
        </Fact>
      )}
      {source && <p className="muted">{source}</p>}
      {b.state === 'owned' && books.queuePos(b) === null && (
        <Button
          variant="ghost"
          icon={<Hourglass size={16} />}
          onClick={() =>
            void (books.snoozeLeft(b)
              ? withUndo('Back in the picks', library.mark(b.id, { snoozed_at: null }))
              : withUndo(
                  `Snoozed for ${count(settings.snoozeAfter, 'book')}`,
                  library.mark(b.id, { snoozed_at: books.finished }),
                ))
          }
        >
          {books.snoozeLeft(b) ? 'Wake now' : `Snooze for ${count(settings.snoozeAfter, 'book')}`}
        </Button>
      )}
    </>
  )
}

function QueueButton({ b, data }: { b: Title; data: LibraryData }) {
  const name = shortName(b.name)
  const queued = data.books.queuePos(b) !== null
  return (
    <IconButton
      label={queued ? `Remove ${name} from your queue` : `Add ${name} to your queue`}
      icon={queued ? <ListChecks size={16} /> : <ListPlus size={16} />}
      className={queued ? 'lb-queued' : 'lb-add'}
      aria-pressed={queued}
      onClick={() =>
        void (queued
          ? withUndo('Removed from your queue', library.mark(b.id, { queue_pos: null }))
          : withUndo(
              `Added to your queue as #${data.books.queue.length + 1}`,
              library.enqueue(b.id),
            ))
      }
    />
  )
}

export interface BookCardProps {
  b: Title
  data: LibraryData
  pos?: number
  /** Search results mix every state, so each says which it is in. */
  showState?: boolean
  grip?: ReactNode
  open: boolean
  onToggle: () => void
}

export function BookCard({ b, data, pos, showState = false, grip, open, onToggle }: BookCardProps) {
  const name = shortName(b.name)
  const mark = data.marks.get(b.id)
  const done = b.state === 'finished' || b.state === 'dropped'
  const stars = done ? myStars(b, data.marks) : null
  const offered = ['want', 'unavailable', 'found'].includes(b.state)
  return (
    <TitleCard
      name={name}
      by={b.creators[0]}
      genre={data.books.shelfOf(b)}
      pos={pos}
      chips={chips(b, data, showState)}
      score={{
        rating: b.rating,
        source: 'Goodreads',
        votes: b.votes,
        taste: done ? null : data.books.shownTaste(b),
        mine: stars ? `${starsText(stars)}★` : null,
      }}
      link={{ href: `https://www.goodreads.com/book/show/${b.id}`, site: 'Goodreads' }}
      actions={
        b.state === 'owned' ? (
          <QueueButton b={b} data={data} />
        ) : offered && !mark?.got_at ? (
          <Verdict id={b.id} name={name} />
        ) : null
      }
      grip={grip}
      open={open}
      onToggle={onToggle}
      detail={() => <Detail b={b} data={data} />}
    />
  )
}
