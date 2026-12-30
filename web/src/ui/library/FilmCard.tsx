import type { LibraryData } from '../../data/library'
import jellyseerr from '../../assets/jellyseerr.svg'
import { jellyseerrLink } from '../../lib/library/settings'
import { count, filmGenre, lengthText, seasonsText, yearsText } from '../../lib/library/text'
import type { Title } from '../../lib/types'
import { Chip, DayChip } from './BookCard'
import { Facts, Line, RatedList, Tags, TasteValue, TitleCard } from './TitleCard'
import { NotForMe } from './Verdict'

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

function Detail({
  f,
  data,
  onTag,
}: {
  f: Title
  data: LibraryData
  onTag: (genre: string) => void
}) {
  const { minutes, seasons, episodes } = f.facts
  const show = f.kind === 'show'
  const reads = data.films.ratedBy(f)
  const similar = data.films.similarTo(f)
  return (
    <>
      <Facts
        rows={[
          !show && minutes && lengthText(minutes),
          show && seasons && count(seasons, 'season'),
          show && episodes && count(episodes, 'episode'),
          f.my_rating !== null && f.rating !== null && f.my_rating !== f.rating && (
            <>
              <TasteValue value={f.my_rating - f.rating} />{' '}
              <span className="muted">against IMDb</span>
            </>
          ),
        ]}
      />
      {f.about && <p className="lb-about">{f.about}</p>}
      <div className="lb-lines">
        {reads.length > 0 && (
          <Line name={show ? 'creator' : 'director'}>
            <RatedList rows={reads} names={f.creators.length > 1} text={(r) => `${r}/10`} />
          </Line>
        )}
        {f.genres.length > 0 && (
          <Line name="genres">
            <Tags names={f.genres} onTag={onTag} />
          </Line>
        )}
        {similar && <Line name="similar">Similar to {similar}</Line>}
      </div>
    </>
  )
}

export function FilmCard({
  f,
  data,
  onTag,
  pos,
  showState = false,
  open,
  onToggle,
}: {
  f: Title
  data: LibraryData
  /** Narrows the list to one genre. */
  onTag: (genre: string) => void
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
        mine: f.my_rating,
      }}
      link={{ href: `https://www.imdb.com/title/${f.id}/`, site: 'IMDb' }}
      extra={
        data.settings.jellyseerr
          ? {
              href: jellyseerrLink(data.settings.jellyseerr, f.id),
              site: 'Jellyseerr',
              icon: jellyseerr,
            }
          : undefined
      }
      actions={offered && <NotForMe id={f.id} name={f.name} />}
      open={open}
      onToggle={onToggle}
      detail={() => <Detail f={f} data={data} onTag={onTag} />}
    />
  )
}
