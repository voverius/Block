import type { LibraryData } from '../../data/library'
import { useSettings } from '../../data/settings'
import { jellyseerrLink } from '../../lib/library/settings'
import { filmGenre, lengthText, seasonsText, yearsText } from '../../lib/library/text'
import type { Title } from '../../lib/types'
import { Chip, DayChip, dayText } from './BookCard'
import { Facts, Line, RatedList, TasteValue, TitleCard } from './TitleCard'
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
  const { dateFormat } = useSettings()
  const { minutes, seasons, episodes } = f.facts
  const show = f.kind === 'show'
  const reads = data.films.ratedBy(f)
  const similar = data.films.similarTo(f)
  return (
    <>
      <Facts
        rows={[
          ['Rated', f.state === 'finished' && f.finished_on && dayText(f.finished_on, dateFormat)],
          [
            'You against IMDb',
            f.my_rating !== null && f.rating !== null && (
              <TasteValue value={f.my_rating - f.rating} />
            ),
          ],
          [show ? 'Years' : 'Released', yearsText(f)],
          ['Seasons', show && seasons],
          ['Episodes', show && episodes],
          ['Length', !show && minutes && lengthText(minutes)],
        ]}
      />
      {f.about && <p className="lb-about">{f.about}</p>}
      <dl className="lb-lines">
        {reads.length > 0 && (
          <Line name={show ? 'Same creator' : 'Same director'}>
            <RatedList rows={reads} text={(r) => `${r}/10`} />
          </Line>
        )}
        {f.genres.length > 0 && <Line name="Genres">{f.genres.slice(0, 3).join(', ')}</Line>}
        {similar && <Line name="Similar to">{similar}</Line>}
      </dl>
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
        mine: f.my_rating,
      }}
      link={{ href: `https://www.imdb.com/title/${f.id}/`, site: 'IMDb' }}
      extra={
        data.settings.jellyseerr
          ? { href: jellyseerrLink(data.settings.jellyseerr, f.id), site: 'Jellyseerr' }
          : undefined
      }
      actions={offered && <Verdict id={f.id} name={f.name} />}
      open={open}
      onToggle={onToggle}
      detail={() => <Detail f={f} data={data} />}
    />
  )
}
