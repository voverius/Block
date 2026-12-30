import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { shortName, starsText } from '../../lib/library/text'
import { byYear, highlights, type Look, type Sum, type Year } from '../../lib/library/years'
import type { Title } from '../../lib/types'
import { usePersisted } from '../../app'
import { ChevronRight, Star } from '../icons'

const euros = (n: number) => `€${Math.round(n).toLocaleString('en-US')}`
/** Rows of each list before the rest is asked for. */
const FIRST = 3

interface Props {
  name: 'books' | 'titles'
  rows: Title[]
  look: Look
  /** The colour of a genre that `look` names. */
  color: (genre: string) => string
  today: string
}

/** Titles finished per year, closed to one line; each year opens into what stood out in it. */
export function Overview({ name, rows, look, color, today }: Props) {
  const [shown, setShown] = usePersisted(`block.library.overview.${name}`, false)
  const [open, setOpen] = useState<string | null>(null)
  const years = useMemo(() => byYear(rows, look.stars), [rows, look])
  const now = years.find((y) => y.key === today.slice(0, 4))
  const priced = years.some((y) => y.price > 0)
  if (!years.length) return null
  const most = Math.max(...years.map((y) => y.count))
  return (
    <section className={`lb-overview${shown ? ' open' : ''}`}>
      <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)}>
        <ChevronRight size={16} aria-hidden />
        <b>Overview</b>
        <span className="muted">
          {now && `${now.count} this year · `}
          {years.reduce((sum, y) => sum + y.count, 0)} in all
        </span>
      </button>
      {shown && (
        <table>
          <thead>
            <tr>
              <th>Year</th>
              <th />
              <th>{name === 'books' ? 'Books' : 'Titles'}</th>
              <th>
                <Star size={12} fill="currentColor" role="img" aria-label="Your average rating" />
              </th>
              {priced && <th>Price</th>}
            </tr>
          </thead>
          <tbody>
            {years.map((y) => (
              <Fragment key={y.key}>
                <tr>
                  <th scope="row">
                    <button
                      type="button"
                      aria-expanded={open === y.key}
                      onClick={() => setOpen(open === y.key ? null : y.key)}
                    >
                      <ChevronRight size={14} aria-hidden />
                      {y.key}
                    </button>
                  </th>
                  <td className="lb-bar">
                    <i style={{ width: `${(100 * y.count) / most}%` }} />
                  </td>
                  <td>{y.count}</td>
                  <td>{y.average === null ? '–' : y.average.toFixed(2)}</td>
                  {priced && <td>{y.price > 0 ? euros(y.price) : '–'}</td>}
                </tr>
                {open === y.key && (
                  <tr className="lb-year">
                    <td colSpan={priced ? 5 : 4}>
                      <YearDetail year={y} name={name} look={look} color={color} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** A name on the left and one number on the right, the first few until asked for all. */
function Ranked<T>({
  title,
  rows,
  first = FIRST,
  render,
}: {
  title: string
  rows: T[]
  first?: number
  render: (row: T) => { key: string; name: ReactNode; value: ReactNode }
}) {
  const [all, setAll] = useState(false)
  if (!rows.length) return null
  return (
    <div className="lb-ranked">
      <h3>{title}</h3>
      <ol>
        {(all ? rows : rows.slice(0, first)).map((row) => {
          const { key, name, value } = render(row)
          return (
            <li key={key}>
              <span>{name}</span>
              <b>{value}</b>
            </li>
          )
        })}
      </ol>
      {rows.length > first && !all && (
        <button type="button" className="muted" onClick={() => setAll(true)}>
          {rows.length - first} more
        </button>
      )}
    </div>
  )
}

function YearDetail({
  year,
  name,
  look,
  color,
}: { year: Year } & Pick<Props, 'name' | 'look' | 'color'>) {
  const { kinds, genres, liked, best } = useMemo(() => highlights(year.titles, look), [year, look])
  const audio = year.titles.filter((t) => t.facts.read_as === 'audio').length
  const priced = year.titles.filter((t) => t.facts.price !== undefined).length
  const star = <span className="lb-yellow">★</span>
  const genre = (g: Sum) => (
    <>
      <i className="cm-dot" style={{ background: color(g.key) }} /> {g.key}
    </>
  )
  return (
    <>
      <dl className="lb-tiles">
        {kinds.map((k) => (
          <div key={k.key}>
            <dt>{k.key}</dt>
            <dd>
              {k.count}
              {k.average !== null && (
                <small>
                  {k.average.toFixed(2)}
                  {star}
                </small>
              )}
            </dd>
          </div>
        ))}
        {audio > 0 && (
          <div>
            <dt>Audiobooks</dt>
            <dd>
              {audio}
              <small>of {year.count}</small>
            </dd>
          </div>
        )}
        {year.price > 0 && (
          <div>
            <dt>Price</dt>
            <dd>
              {euros(year.price / priced)}
              <small>a book</small>
            </dd>
          </div>
        )}
      </dl>
      <div className="lb-pair">
        <Ranked
          title={name === 'books' ? 'Read most' : 'Watched most'}
          rows={genres}
          render={(g) => ({ key: g.key, name: genre(g), value: g.count })}
        />
        <Ranked
          title="Liked most"
          rows={liked}
          render={(g) => ({
            key: g.key,
            name: genre(g),
            value: (
              <>
                {g.average!.toFixed(2)}
                {star}
              </>
            ),
          })}
        />
      </div>
      <Ranked
        title="Your best"
        rows={best.slice(0, 10)}
        render={(t) => ({
          key: t.id,
          name: name === 'books' ? shortName(t.name) : t.name,
          value: (
            <>
              {starsText(look.stars(t)!)}
              {star}
            </>
          ),
        })}
      />
    </>
  )
}
