import type { CSSProperties, ReactNode } from 'react'
import { genreColor, starsText, tasteText, votesText } from '../../lib/library/text'
import { CloudDownload, ExternalLink, Star, Users } from '../icons'

export interface Score {
  /** The Goodreads or IMDb rating, and where it is from. */
  rating: number | null
  source: 'Goodreads' | 'IMDb'
  votes: number
  /** Null when there is no guess to show. */
  taste: number | null
  /** The owner's own rating, in the place of the guess: of 5 for a book, else of 10. */
  mine?: number | null
}

export const TasteValue = ({ value }: { value: number }) => {
  const text = tasteText(value)
  const tone = text === '0.0' ? '' : value > 0 ? ' up' : ' down'
  return <span className={`lb-taste${tone}`}>{text}</span>
}

/** Five stars, as many filled as the owner gave; the last one can be half. */
function Stars({ value }: { value: number }) {
  return [1, 2, 3, 4, 5].map((n) => (
    <span key={n} className="lb-fifth">
      <Star />
      {value > n - 1 && (
        <Star fill="currentColor" className={value < n ? 'half' : 'full'} aria-hidden />
      )}
    </span>
  ))
}

function ScoreBox({ rating, source, votes, taste, mine }: Score) {
  const digits = source === 'IMDb' ? 1 : 2
  const shown = rating === null ? '–' : rating.toFixed(digits)
  const star = rating !== null && <Star className="lb-star" fill="currentColor" aria-hidden />
  return (
    <span className="lb-score">
      <span className="sr-only">
        {rating === null
          ? `No ${source} rating`
          : `${source} ${shown} from ${votesText(votes)} ratings`}
        {mine
          ? `, your rating ${starsText(mine)} of ${source === 'IMDb' ? 10 : 5}`
          : taste !== null && `, your taste ${tasteText(taste)}`}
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
      {mine ? (
        <span className={`lb-mine ${source === 'IMDb' ? 'imdb' : ''}`} aria-hidden>
          {source === 'IMDb' ? (
            <>
              {mine}
              <Star className="lb-star" fill="currentColor" />
            </>
          ) : (
            <Stars value={mine} />
          )}
        </span>
      ) : (
        taste !== null && (
          <span aria-hidden>
            <TasteValue value={taste} />
          </span>
        )
      )}
    </span>
  )
}

export interface CardProps {
  name: string
  by: ReactNode
  /** Shelf number or film genre: it colours the card's edge. */
  genre: string | number | null
  /** The place in a numbered list. */
  pos?: number
  chips: ReactNode
  score: Score
  link: { href: string; site: string }
  /** A second link, after the first. */
  extra?: { href: string; site: string }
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
    <div className="lb-card" style={{ '--lb': genreColor(p.genre) } as CSSProperties}>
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
      <div className={`lb-side${p.extra && p.actions ? ' two' : ''}`}>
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
        {p.extra && (
          <a
            className="btn ghost ui-icon-btn"
            href={p.extra.href}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${p.name} in ${p.extra.site}`}
            title={`Open in ${p.extra.site}`}
          >
            <CloudDownload size={16} />
          </a>
        )}
        {p.actions}
      </div>
      {p.open && <div className="lb-detail">{p.detail()}</div>}
    </div>
  )
}

/** The numbers and dates of the opened card: each under its name, empty ones left out. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const known = rows.filter(([, value]) => value)
  return (
    known.length > 0 && (
      <dl className="lb-facts">
        {known.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    )
  )
}

/** A line of the opened card: its name on the left. Several stand in a `lb-lines` list. */
export function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}

/** The best rated titles by the same people, at most three. */
export function RatedList({
  rows,
  text,
}: {
  rows: { name: string; stars: number; by?: string }[]
  text: (stars: number) => string
}) {
  return (
    <>
      {rows.slice(0, 3).map((r) => (
        <div key={r.name}>
          {r.name} <b>{text(r.stars)}</b>
          {r.by && <span className="muted"> {r.by}</span>}
        </div>
      ))}
      {rows.length > 3 && <span className="muted">and {rows.length - 3} more</span>}
    </>
  )
}
