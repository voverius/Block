import { Fragment, useMemo, useState } from 'react'
import { byYear, type Span } from '../../lib/library/years'
import type { Title } from '../../lib/types'
import { usePersisted } from '../../app'
import { ChevronRight, Star } from '../icons'

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** Titles finished per year, closed to one line; each year opens into its months. */
export function Overview({
  name,
  rows,
  stars,
  today,
}: {
  name: 'books' | 'titles'
  rows: Title[]
  stars: (t: Title) => number | null
  today: string
}) {
  const [shown, setShown] = usePersisted(`block.library.overview.${name}`, false)
  const [open, setOpen] = useState<string | null>(null)
  const years = useMemo(() => byYear(rows, stars), [rows, stars])
  const now = years.find((y) => y.key === today.slice(0, 4))
  const cells = (span: Span, most: number) => (
    <>
      <td className="lb-bar">
        <i style={{ width: `${(100 * span.count) / most}%` }} />
      </td>
      <td>{span.count}</td>
      <td>{span.average === null ? '–' : span.average.toFixed(1)}</td>
      <td>{Math.round(name === 'books' ? span.amount : span.amount / 60) || '–'}</td>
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
              <th>{name === 'books' ? 'Audio' : 'Movie hours'}</th>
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
                  y.months.map((m) => (
                    <tr key={m.key} className="lb-month">
                      <th scope="row">{MONTHS[Number(m.key.slice(5)) - 1]}</th>
                      {cells(m, Math.max(...y.months.map((o) => o.count)))}
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
