import { useState, type CSSProperties, type ReactNode } from 'react'
import { genreColor, starsText, tasteText, votesText } from '../../lib/library/text'
import {
  CalendarCheck,
  Clapperboard,
  ExternalLink,
  Feather,
  LibraryBig,
  Link,
  Star,
  Tag,
  Users,
} from '../icons'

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
  extra?: { href: string; site: string; icon: string }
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
        {p.extra && (
          <a
            className="btn ghost ui-icon-btn"
            href={p.extra.href}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${p.name} in ${p.extra.site}`}
            title={`Open in ${p.extra.site}`}
          >
            <img src={p.extra.icon} width={18} height={18} alt="" />
          </a>
        )}
        {p.actions}
      </div>
      {p.open && <div className="lb-detail">{p.detail()}</div>}
    </div>
  )
}

/** The numbers and dates of the opened card, each clear without a name; empty ones left out. */
export function Facts({ rows }: { rows: ReactNode[] }) {
  const known = rows.filter(Boolean)
  return (
    known.length > 0 && (
      <p className="lb-facts">
        {known.map((value, i) => (
          <span key={i}>{value}</span>
        ))}
      </p>
    )
  )
}

const GLYPHS = {
  author: ['Author', Feather],
  director: ['Director', Clapperboard],
  creator: ['Creator', Clapperboard],
  genres: ['Genres', Tag],
  votes: ['Number of ratings', Users],
  series: ['Series', LibraryBig],
  read: ['When you read it', CalendarCheck],
  similar: ['Similar to', Link],
} as const
export type GlyphName = keyof typeof GLYPHS

/** The small picture that says what stands after it. */
export function Glyph({ name }: { name: GlyphName }) {
  const [label, Icon] = GLYPHS[name]
  return (
    <span className="lb-glyph" role="img" aria-label={label} title={label}>
      <Icon size={16} aria-hidden />
    </span>
  )
}

/** A line of the opened card after its picture. */
export function Line({ name, children }: { name: GlyphName; children: ReactNode }) {
  return (
    <div className="lb-line">
      <Glyph name={name} />
      <div>{children}</div>
    </div>
  )
}

/** Back to the start of the list: its toolbar, or the page's top without one. */
function toListTop(page: HTMLElement | null) {
  const view = page?.parentElement
  if (!page || !view) return
  // On a phone the toolbar is no box of its own; its first part is.
  const bar = [...page.querySelectorAll('.lb-toolbar, .lb-top')].find(
    (e) => e.getClientRects().length,
  )
  const above = bar ? bar.getBoundingClientRect().top - page.getBoundingClientRect().top : 0
  view.scrollTop = Math.max(0, above - 16)
}

/** Genres that narrow the list to one when tapped. */
export function Tags({ names, onTag }: { names: string[]; onTag: (tag: string) => void }) {
  return names.map((name) => (
    <button
      key={name}
      type="button"
      className="lb-tag"
      onClick={(e) => {
        const page = e.currentTarget.closest<HTMLElement>('.lb-page')
        onTag(name)
        requestAnimationFrame(() => toListTop(page))
      }}
    >
      {name}
    </button>
  ))
}

/** The best rated titles by the same people, three until asked for all. */
export function RatedList({
  rows,
  names = false,
  text,
}: {
  rows: { name: string; stars: number; by?: string }[]
  /** Says whose each one is, when the title has several people. */
  names?: boolean
  text: (stars: number) => string
}) {
  const [all, setAll] = useState(false)
  return (
    <>
      {(all ? rows : rows.slice(0, 3)).map((r) => (
        <div key={r.name}>
          {r.name} <b>{text(r.stars)}</b>
          {names && r.by && <span className="muted"> {r.by}</span>}
        </div>
      ))}
      {rows.length > 3 && !all && (
        <button type="button" className="lb-tag muted" onClick={() => setAll(true)}>
          and {rows.length - 3} more
        </button>
      )}
    </>
  )
}
