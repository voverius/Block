import type { ReactNode } from 'react'
import { genreHue, tasteText, votesText } from '../../lib/library/text'
import { ExternalLink, Star, Users } from '../icons'

export interface Score {
  /** The Goodreads or IMDb rating, and where it is from. */
  rating: number | null
  source: 'Goodreads' | 'IMDb'
  votes: number
  /** Null when there is no guess to show. */
  taste: number | null
  /** The owner's rating out of 10: shown big, with the public one small under it. */
  mine?: number | null
}

export const TasteValue = ({ value }: { value: number }) => {
  const text = tasteText(value)
  const tone = text === '0.0' ? '' : value > 0 ? ' up' : ' down'
  return <span className={`lb-taste${tone}`}>{text}</span>
}

function ScoreBox({ rating, source, votes, taste, mine }: Score) {
  const digits = source === 'IMDb' ? 1 : 2
  const shown = rating === null ? '–' : rating.toFixed(digits)
  const star = rating !== null && <Star className="lb-star" fill="currentColor" aria-hidden />
  if (mine)
    return (
      <span className="lb-score">
        <span className="sr-only">
          Your rating {mine} of 10, {source} {shown}
        </span>
        <span className="lb-big" aria-hidden>
          {mine}
          <small>/10</small>
        </span>
        <span className="lb-votes" aria-hidden>
          {shown}
          {star}
        </span>
      </span>
    )
  return (
    <span className="lb-score">
      <span className="sr-only">
        {rating === null
          ? `No ${source} rating`
          : `${source} ${shown} from ${votesText(votes)} ratings`}
        {taste !== null && `, your taste ${tasteText(taste)}`}
      </span>
      <span className="lb-big" aria-hidden>
        {shown}
        {star}
      </span>
      {rating !== null && (
        <span className="lb-votes" aria-hidden>
          <Users aria-hidden />
          {votesText(votes)}
        </span>
      )}
      {taste !== null && (
        <span aria-hidden>
          <TasteValue value={taste} />
        </span>
      )}
    </span>
  )
}

export interface CardProps {
  name: string
  by: string
  /** Shelf number or film genre: it colours the card's edge. */
  genre: string | number | null
  /** The place in a numbered list. */
  pos?: number
  chips: ReactNode
  score: Score
  link: { href: string; site: string }
  /** Buttons under the link, in one column. */
  actions?: ReactNode
  /** The drag handle of a list that can be reordered. */
  grip?: ReactNode
  open: boolean
  onToggle: () => void
  detail: () => ReactNode
}

/** A book, movie or show: what it is on the left, its score on the right, details on a tap. */
export function TitleCard(p: CardProps) {
  return (
    <div className={`lb-card lb-hue-${genreHue(p.genre)}`}>
      {p.grip}
      <button type="button" className="lb-main" aria-expanded={p.open} onClick={p.onToggle}>
        {p.pos !== undefined && <span className="lb-pos">{p.pos}</span>}
        <span className="lb-text">
          <span className="lb-name">{p.name}</span>
          {p.by && <span className="lb-by">{p.by}</span>}
          <span className="lb-chips">{p.chips}</span>
        </span>
        <ScoreBox {...p.score} />
      </button>
      <div className="lb-side">
        <a
          className="btn ghost ui-icon-btn"
          href={p.link.href}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${p.name} on ${p.link.site}`}
          title={`Open on ${p.link.site}`}
        >
          <ExternalLink size={16} />
        </a>
        {p.actions}
      </div>
      {p.open && <div className="lb-detail">{p.detail()}</div>}
    </div>
  )
}

/** A line of the opened card: an icon that names it, then its text. */
export function Fact({
  icon,
  name,
  children,
}: {
  icon: ReactNode
  name: string
  children: ReactNode
}) {
  return (
    <div className="lb-fact">
      <span role="img" aria-label={name} title={name}>
        {icon}
      </span>
      <div>{children}</div>
    </div>
  )
}

/** The best rated titles by the same people, at most three. */
export function RatedList({
  rows,
  text,
}: {
  rows: { name: string; stars: number }[]
  text: (stars: number) => string
}) {
  return (
    <>
      {rows.slice(0, 3).map((r) => (
        <div key={r.name}>
          {r.name} <b>{text(r.stars)}</b>
        </div>
      ))}
      {rows.length > 3 && <span className="muted">and {rows.length - 3} more</span>}
    </>
  )
}
