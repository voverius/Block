import type { LibraryData } from '../../data/library'
import { count, filmGenre, lengthText, seasonsText, yearsText } from '../../lib/library/text'
import type { Title } from '../../lib/types'
import { CircleUser, Tag } from '../icons'
import { Chip, DayChip } from './BookCard'
import { Fact, RatedList, TitleCard } from './TitleCard'
import { Verdict } from './Verdict'

function chips(f: Title, { films, marks }: LibraryData, showState: boolean) {
  const genre = filmGenre(f)
  const { seasons, seasons_on_drive } = f.facts
  const have = Object.keys(seasons_on_drive ?? {}).filter((n) => Number(n) > 0).length
  const partly = f.state === 'owned' && !!seasons && have > 0 && have < seasons
  const place = f.state === 'owned' ? 'On the drive' : f.state === 'want' ? 'On your watchlist' : ''
  return (
    <>
      {genre && <Chip tone="genre">{genre}</Chip>}
      {place && (showState || f.state === 'want') && <Chip>{place}</Chip>}
      {marks.get(f.id)?.got_at && f.state !== 'owned' && <Chip>Got it</Chip>}
      {f.state === 'finished' && <DayChip day={f.finished_on} />}
      {films.isNew(f) && <Chip tone="new">New</Chip>}
      {partly && (
        <Chip>
          {seasonsText(f)} of {seasons}
        </Chip>
      )}
    </>
  )
}

function Detail({ f, data }: { f: Title; data: LibraryData }) {
  const { minutes, seasons, episodes } = f.facts
  const length =
    f.kind === 'show'
      ? [seasons && count(seasons, 'season'), episodes && count(episodes, 'episode')]
      : [minutes && lengthText(minutes)]
  // The card already names the years; here they only stand before a length.
  const facts = length.some(Boolean) ? [yearsText(f), ...length].filter(Boolean) : []
  const reads = data.films.ratedBy(f)
  const similar = data.films.similarTo(f)
  return (
    <>
      <div className="lb-strip">
        {facts.map((part) => (
          <span key={part}>{part}</span>
        ))}
      </div>
      {f.about && <p className="lb-about">{f.about}</p>}
      {reads.length > 0 && (
        <Fact name="Your ratings of the same people" icon={<CircleUser size={16} />}>
          <RatedList rows={reads} text={(r) => `${r}/10`} />
        </Fact>
      )}
      {f.genres.length > 0 && (
        <Fact name="Genres" icon={<Tag size={16} />}>
          {f.genres.slice(0, 3).join(', ')}
        </Fact>
      )}
      {similar && <p className="muted">Similar to {similar}</p>}
    </>
  )
}

export function FilmCard({
  f,
  data,
  pos,
  showState = false,
  open,
  onToggle,
}: {
  f: Title
  data: LibraryData
  pos?: number
  showState?: boolean
  open: boolean
  onToggle: () => void
}) {
  const offered = (f.state === 'want' || f.state === 'found') && !data.marks.get(f.id)?.got_at
  const seen = f.state === 'finished'
  return (
    <TitleCard
      name={f.name}
      by={[yearsText(f), f.creators.slice(0, 2).join(', ')].filter(Boolean).join(' · ')}
      genre={filmGenre(f)}
      pos={pos}
      chips={chips(f, data, showState)}
      score={{
        rating: f.rating,
        source: 'IMDb',
        votes: f.votes,
        taste: seen ? null : (f.facts.taste ?? null),
        mine: f.my_rating ? `${f.my_rating}/10` : null,
      }}
      link={{ href: `https://www.imdb.com/title/${f.id}/`, site: 'IMDb' }}
      actions={offered && <Verdict id={f.id} name={f.name} />}
      open={open}
      onToggle={onToggle}
      detail={() => <Detail f={f} data={data} />}
    />
  )
}
