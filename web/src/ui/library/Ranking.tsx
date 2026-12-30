import { useState } from 'react'
import { library, withUndo, type LibraryData } from '../../data/library'
import { LIBRARY_DEFAULTS, webAddress, type LibraryNumber } from '../../lib/library/settings'
import { myStars, type Lean } from '../../lib/library/taste'
import { count } from '../../lib/library/text'
import { Button } from '../controls'
import { Fold } from './ListTools'
import { TasteValue } from './TitleCard'

/** One setting, saved when the field is left or Enter is pressed. */
export function NumberRow({
  data,
  name,
  label,
  hint,
  step,
  unit,
}: {
  data: LibraryData
  name: LibraryNumber
  label: string
  hint?: string
  step: number
  unit?: string
}) {
  const digits = String(step).split('.')[1]?.length ?? 0
  const stored = data.settings[name].toFixed(digits)
  const [draft, setDraft] = useState<string | null>(null)
  const save = () => {
    const value = Number(draft)
    const changed = draft?.trim() && Number.isFinite(value) && value !== data.settings[name]
    setDraft(null)
    if (changed) void withUndo(`${label} is now ${value}`, library.saveSettings({ [name]: value }))
  }
  return (
    <div className="st-row">
      <label className="st-label" htmlFor={`lb-${name}`}>
        <span>{label}</span>
        {hint && <span className="st-sub">{hint}</span>}
      </label>
      <div className="st-ctl">
        <input
          id={`lb-${name}`}
          type="number"
          inputMode="decimal"
          className="ui-input lb-number"
          step={step}
          value={draft ?? stored}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') setDraft(null)
          }}
        />
        <span className="lb-unit">{unit}</span>
      </div>
    </div>
  )
}

const INPUTS = [
  'Goodreads rating',
  'Number of ratings',
  'Your ratings of the author',
  'Your ratings of the genres',
]

function Weights({ data }: { data: LibraryData }) {
  const { fit } = data.books.model
  if (!fit)
    return <p className="muted">Rate at least 10 books to see what your taste depends on.</p>
  const total = fit.weights.reduce((sum, w) => sum + Math.abs(w), 0) || 1
  const rows = INPUTS.map((name, i) => ({ name, share: (fit.weights[i]! / total) * 100 }))
  rows.sort((a, b) => Math.abs(b.share) - Math.abs(a.share))
  const percent = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)}`)
  return (
    <>
      <ul className="lb-weights">
        {rows.map(({ name, share }) => (
          <li key={name}>
            <span>
              {name}
              {share < 0 && <span className="muted"> (pulls the other way)</span>}
            </span>
            <b>{Math.round(Math.abs(share))}%</b>
            <i style={{ width: `${Math.abs(share)}%` }} />
          </li>
        ))}
      </ul>
      <p className="muted">
        Of two books you read, this ranking picks the one you rated higher {percent(fit.accuracy)}{' '}
        times in 100. The Goodreads rating alone does so {percent(fit.plain)} times. Each book is
        judged without its own rating.
      </p>
    </>
  )
}

function Leans({ title, rows }: { title: string; rows: Lean[] }) {
  const shown = [
    ...rows.slice(0, 8),
    ...rows
      .slice(8)
      .filter((r) => r.value < 0)
      .slice(-4),
  ]
  return (
    <div>
      <h3>{title}</h3>
      <ul>
        {shown.map((r) => (
          <li key={r.name}>
            <span>
              {r.name} <span className="muted">{count(r.count, 'book')}</span>
            </span>
            <TasteValue value={r.value} />
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Finished books by star, with the taste each group was given without its own rating. */
function ByStars({ data }: { data: LibraryData }) {
  const { model } = data.books
  const rows = [5, 4, 3, 2, 1].flatMap((star) => {
    const tastes = model.books.flatMap((b) => {
      const blind = model.blind.get(b.id)
      const mine = myStars(b, data.marks)
      return blind !== undefined && mine && Math.floor(mine) === star ? [blind] : []
    })
    const sum = tastes.reduce((a, b) => a + b, 0)
    return tastes.length ? [{ star, count: tastes.length, taste: sum / tastes.length }] : []
  })
  if (!rows.length) return null
  return (
    <table className="lb-stars">
      <thead>
        <tr>
          <th>Your rating</th>
          <th>Books</th>
          <th>Average taste</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.star}>
            <td>{r.star}★</td>
            <td>{r.count}</td>
            <td>
              <TasteValue value={r.taste} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Where the cards of movies and shows find the owner's Jellyseerr. */
function JellyseerrRow({ data }: { data: LibraryData }) {
  const stored = data.settings.jellyseerr
  const [draft, setDraft] = useState<string | null>(null)
  const address = webAddress(draft ?? stored)
  const save = () => {
    if (address === null) return
    setDraft(null)
    if (address !== stored)
      void withUndo('Jellyseerr address saved', library.saveSettings({ jellyseerr: address }))
  }
  return (
    <div className="st-row">
      <label className="st-label" htmlFor="lb-jellyseerr">
        <span>Jellyseerr address</span>
        <span className="st-sub">
          {address === null
            ? 'This is not a web address.'
            : 'Adds a link to each movie and show. Empty shows none.'}
        </span>
      </label>
      <div className="st-ctl">
        <input
          id="lb-jellyseerr"
          type="url"
          className={`ui-input lb-address${address === null ? ' invalid' : ''}`}
          aria-invalid={address === null}
          placeholder="http://"
          value={draft ?? stored}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape') setDraft(null)
          }}
        />
      </div>
    </div>
  )
}

/** How titles are ranked, and every number the owner can change. */
export function Ranking({ data }: { data: LibraryData }) {
  const { books, films } = data
  const row = (
    name: LibraryNumber,
    label: string,
    step: number,
    more: { unit?: string; hint?: string } = {},
  ) => <NumberRow data={data} name={name} label={label} step={step} {...more} />
  const worth = (page: 'tv-get' | 'tv-new') =>
    count(films.list(page).filter((f) => films.isWorth(f, page)).length, 'title')
  return (
    <div className="lb-ranking">
      <section className="lb-panel">
        <h2>Books</h2>
        <p className="muted">
          A book ranks by its Goodreads rating plus your taste, in stars. Your taste is learned from
          the books you rated.
        </p>
        <Weights data={data} />
        <ByStars data={data} />
        {row('seriesLater', 'Later books in the rating of a first book', 10, {
          unit: '%',
          hint: 'A series that falls off scores lower from the start.',
        })}
      </section>
      <section className="lb-panel">
        <h2>Taste</h2>
        <p className="muted">
          Each rating is a vote for the book’s author and genres. Half stars vote halfway between.
        </p>
        {row('star5', '5★ votes', 0.5)}
        {row('star4', '4★ votes', 0.5)}
        {row('star3', '3★ votes', 0.5)}
        {row('star2', '2★ votes', 0.5)}
        {row('star1', '1★ votes', 0.5)}
        {row('dnfWeight', 'A book you did not finish votes', 0.5)}
        {row('kAuthor', 'Author damping', 1, {
          hint: 'Higher needs more rated books before an author counts.',
        })}
        {row('kGenre', 'Genre damping', 1)}
        <Fold title="Strongest likes and dislikes">
          <div className="lb-leans">
            <Leans title="Authors" rows={books.model.authors} />
            <Leans title="Genres" rows={books.model.genres} />
          </div>
        </Fold>
      </section>
      <section className="lb-panel">
        <h2>Picks</h2>
        {row('ebookMinGr', 'Ebook picks: rating at least', 0.05, { unit: '★' })}
        {row('ebookMinTaste', 'Ebook picks: taste at least', 0.1, {
          unit: '★',
          hint: `${count(books.forEbook, 'book')} now. Other books are picked as audiobooks.`,
        })}
        {row('maxFic', 'Fiction or non-fiction in a row, at most', 1)}
        {row('maxGenre', 'Same genre in a row, at most', 1)}
        {row('window', 'Look ahead for variety', 1, {
          unit: 'books',
          hint: '1 turns the two limits off.',
        })}
        {row('seriesBonus', 'Bonus for a series you started', 0.1, { unit: '★' })}
        {row('queueSize', 'Picks per format', 1)}
        {row('homeShown', 'Picks shown on the first page', 1)}
        {row('snoozeAfter', 'Snooze length', 1, { unit: 'books' })}
        {row('worthMinStars', 'Worth getting: rating plus taste at least', 0.05, {
          unit: '★',
          hint: `${count(books.getting.filter(books.isWorth).length, 'book')} now.`,
        })}
      </section>
      <section className="lb-panel">
        <h2>Movies and shows</h2>
        <p className="muted">
          They rank by IMDb rating plus your taste. The daily run works that taste out from your{' '}
          {films.rated.length} IMDb ratings and sends it along.
        </p>
        {row('filmWorthMin', 'Worth getting: rating plus taste at least', 0.1, {
          unit: '★',
          hint: `${worth('tv-get')} now, with everything on your watchlist.`,
        })}
        {row('filmNewMin', 'New releases: rating plus taste at least', 0.1, {
          unit: '★',
          hint: `${worth('tv-new')} now.`,
        })}
        {row('filmNewVotes', 'New releases: IMDb ratings at least', 1, { unit: 'k' })}
        <JellyseerrRow data={data} />
      </section>
      <Button
        onClick={() =>
          void withUndo('Ranking set to its defaults', library.saveSettings(LIBRARY_DEFAULTS))
        }
      >
        Reset to defaults
      </Button>
    </div>
  )
}
