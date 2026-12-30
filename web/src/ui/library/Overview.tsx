import { Fragment, useMemo, useState } from 'react'
import { byYear, type Span, type Split } from '../../lib/library/years'
import type { Title } from '../../lib/types'
import { usePersisted } from '../../app'
import { ChevronRight, Star } from '../icons'

/** Titles finished per year, closed to one line; each year opens into its parts. */
export function Overview({
  name,
  rows,
  stars,
  splits,
  today,
}: {
  name: 'books' | 'titles'
  rows: Title[]
  stars: (t: Title) => number | null
  /** What a year is divided by. */
  splits: readonly Split[]
  today: string
}) {
  const [shown, setShown] = usePersisted(`block.library.overview.${name}`, false)
  const [open, setOpen] = useState<string | null>(null)
  const years = useMemo(() => byYear(rows, stars, splits), [rows, stars, splits])
  const now = years.find((y) => y.key === today.slice(0, 4))
  const cells = (span: Span, most: number) => (
    <>
      <td className="lb-bar">
        <i style={{ width: `${(100 * span.count) / most}%` }} />
      </td>
      <td>{span.count}</td>
      <td>{span.average === null ? '–' : span.average.toFixed(1)}</td>
      {name === 'books' && <td>{span.audiobooks || '–'}</td>}
    </>
  )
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
              {name === 'books' && <th>Audio</th>}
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
                  {cells(y, most)}
                </tr>
                {open === y.key &&
                  y.parts.map((p) => (
                    <Fragment key={p.name}>
                      <tr className="lb-part-name">
                        <th scope="colgroup" colSpan={name === 'books' ? 5 : 4}>
                          {p.name}
                        </th>
                      </tr>
                      {p.rows.map((r) => (
                        <tr key={r.key} className="lb-part-row">
                          <th scope="row">{r.key}</th>
                          {cells(r, y.count)}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
