import type { ReactNode } from 'react'
import { library, withUndo, type LibraryData } from '../../data/library'
import { dateText } from '../../lib/settings'
import { myStars, readsBy, type Change } from '../../lib/library/taste'
import {
  count,
  daysFrom,
  lengthText,
  NEW_DAYS,
  publicGenres,
  shelfText,
  shortName,
  splitTenths,
  starsText,
  tenth,
} from '../../lib/library/text'
import { useSettings } from '../../data/settings'
import type { Title, TitleState } from '../../lib/types'
import { IconButton } from '../controls'
import { BookOpen, Headphones, ListChecks, ListPlus, Undo2, X } from '../icons'
import { Facts, Glyph, Line, RatedList, Tags, TasteValue, TitleCard } from './TitleCard'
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

export const dayText = (day: string, format: Parameters<typeof dateText>[1]) =>
  dateText(Date.parse(`${day}T12:00`), format)

/** The day the owner finished a title. */
export function DayChip({ day }: { day: string | null }) {
  const { dateFormat } = useSettings()
  return day && <span className="lb-day">{dayText(day, dateFormat)}</span>
}

function chips(b: Title, { books, today }: LibraryData, showState: boolean) {
  const shelf = books.shelfOf(b)
  const done = b.state === 'finished' || b.state === 'dropped'
  const how = done ? b.facts.read_as : b.facts.audio ? 'audio' : undefined
  const as = how && AS[how]
  const series = b.facts.series
  const wait = books.waitsFor(b)
  const isNew = b.state === 'owned' && !!b.added_on && daysFrom(b.added_on, today) < NEW_DAYS
  const opener = series?.position != null && series.position <= 1 && b.state !== 'finished'
  const later = opener ? series.later : null
  const next = later?.rating ? ` · next ${later.rating.toFixed(2)}★` : ''
  const rest = later?.count ? ` of ${later.count + 1}${next}` : ''
  return (
    <>
      {shelf !== null && <Chip tone="genre">{shelfText(shelf)}</Chip>}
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
            ? `Book 1${rest}`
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
      {b.state === 'owned' && !b.facts.audio && !b.facts.ebook && <Chip>Format unknown</Chip>}
    </>
  )
}

/** What the rating of a book changed for its author or one genre; a tap switches that off. */
function Effect({ b, change, off }: { b: Title; change: Change; off: string[] }) {
  const { key, name, value } = change
  const label = change.off ? `${name} counts again` : `${name} no longer counts for this book`
  return (
    <button
      type="button"
      className="lb-effect"
      aria-pressed={!change.off}
      title={change.off ? 'Count it again' : 'Do not count it for this book'}
      onClick={() =>
        void withUndo(
          label,
          library.mark(b.id, {
            taste_off: change.off ? off.filter((k) => k !== key) : [...off, key],
          }),
        )
      }
    >
      <Glyph name={key === 'author' ? 'author' : 'genres'} />
      <TasteValue value={value} /> <span>{name}</span>
      {change.off ? <Undo2 size={14} aria-hidden /> : <X size={14} aria-hidden />}
    </button>
  )
}

function Detail({ b, data, onTag }: { b: Title; data: LibraryData; onTag: (tag: string) => void }) {
  const { books, marks } = data
  const { series, pages, hours, audio, source, started_on, read_as } = b.facts
  const { dateFormat } = useSettings()
  const done = b.state === 'finished' || b.state === 'dropped'
  const blind = done ? books.model.blind.get(b.id) : undefined
  const taste = tenth(blind ?? books.shownTaste(b))
  const parts = splitTenths(books.shownParts(b), taste)
  const listened = done ? read_as === 'audio' : audio
  const reads = readsBy(b, books.model, marks)
  const genres = publicGenres(b).slice(0, 6)
  const later = series?.later
  const stars = myStars(b, marks)
  const subtitle = b.name.split(/:\s/).slice(1).join(': ')
  const end = b.finished_on
  const began = started_on && end && started_on <= end ? started_on : null
  const took = began ? daysFrom(began, end!) + 1 : 0
  const why = (['author', 'genres', 'votes'] as const).filter((key) => parts[key] !== 0)
  const changed = done ? books.model.changed(b) : []
  return (
    <>
      <Facts
        rows={[
          b.year,
          listened && hours ? lengthText(hours * 60) : pages && `${pages} pages`,
          began && (
            <>
              <Glyph name="read" /> {dayText(began, dateFormat)} – {dayText(end!, dateFormat)}{' '}
              <span className="muted">{count(took, 'day')}</span>
            </>
          ),
        ]}
      />
      {(b.about || subtitle) && <p className="lb-about">{b.about || subtitle}</p>}
      {why.length > 0 && (
        <div className="lb-why">
          {done && <span className="muted">Expected</span>}
          {why.map((key) => (
            <span key={key}>
              <Glyph name={key} /> <TasteValue value={parts[key]} />
            </span>
          ))}
        </div>
      )}
      {done && books.model.fit && stars && changed.length > 0 && (
        <div className="lb-why">
          <span className="muted">Changed</span>
          {changed.map((c) => (
            <Effect key={c.key} b={b} change={c} off={marks.get(b.id)?.taste_off ?? []} />
          ))}
        </div>
      )}
      <div className="lb-lines">
        {series && (
          <Line name="series">
            {series.name}
            {series.position !== null && ` #${series.position}`}
            {!!later?.count && later.rating !== null && (
              <span className="muted">
                {' '}
                {count(later.count, 'later book')}, {later.rating.toFixed(2)}★ on average
              </span>
            )}
          </Line>
        )}
        {reads.length > 0 && (
          <Line name="author">
            <RatedList rows={reads} text={(r) => `${starsText(r)}★`} />
          </Line>
        )}
        {genres.length > 0 && (
          <Line name="genres">
            <Tags names={genres} onTag={onTag} />
          </Line>
        )}
        {source && <Line name="similar">{source}</Line>}
      </div>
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
  /** Narrows the list to one of Goodreads' genres. */
  onTag: (tag: string) => void
  pos?: number
  /** Search results mix every state, so each says which it is in. */
  showState?: boolean
  grip?: ReactNode
  open: boolean
  onToggle: () => void
}

export function BookCard({
  b,
  data,
  onTag,
  pos,
  showState = false,
  grip,
  open,
  onToggle,
}: BookCardProps) {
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
        mine: stars,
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
      detail={() => <Detail b={b} data={data} onTag={onTag} />}
    />
  )
}
