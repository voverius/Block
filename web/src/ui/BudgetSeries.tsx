import { useState } from 'react'
import { monthLabel, shortDay, whenLabel, type LedgerGroup, type Renewal } from '../lib/budget'
import {
  headerPeriod,
  isExtra,
  isVirtual,
  priceFor,
  type Series,
  type SeriesUpcoming,
} from '../lib/budgetSeries'
import { formatMoneyExact } from '../lib/format'
import { dayText, type DateFormat } from '../lib/settings'
import type { Expense } from '../lib/types'
import { Button, IconButton, StatusPill } from './controls'
import { Caret, Ellipsis } from './icons'

/** An extra charge is named by its note; its date is shown beside it. */
const extraLabel = (e: Expense) => (e.notes ? `Extra · ${e.notes}` : 'Extra')

/** What the Budget page does with one monthly payment or subscription. */
export interface SeriesActions {
  edit: (s: Series, e: Expense) => void
  pay: (s: Series, e: Expense) => void
  skip: (s: Series, e: Expense, on: boolean) => void
  remove: (s: Series, e: Expense) => void
  add: (s: Series) => void
  menu: (s: Series, e: Expense, el: HTMLElement) => void
  groupMenu: (s: Series, rows: Expense[], el: HTMLElement) => void
}

const Money = ({ cents, currency = 'EUR' }: { cents: number; currency?: string }) => (
  <>{formatMoneyExact(cents, currency)}</>
)
const monthOf = (e: Expense) => monthLabel((e.period ?? e.date).slice(0, 7))

/** The payment's state as a pill: Paid, Planned, Overdue (planned and past) or Skipped. */
export function PayStatus({ e, today }: { e: Expense; today: string }) {
  if (e.state === 'skipped') return <StatusPill status="todo" color="#6b7280" label="Skipped" />
  if (e.status === 'paid') return <StatusPill status="complete" label="Paid" />
  if (e.date < today) return <StatusPill status="in_progress" color="#d4922a" label="Overdue" />
  return <StatusPill status="todo" label="Planned" />
}

/**
 * A subscription in the ledger: collapsed `ChatGPT  €20/month  12 payments  €240`, expanded
 * into its months (Month / Due date, Status, Amount, Paid date, Actions).
 */
export function SeriesRows({
  g,
  series,
  today,
  year,
  format,
  compact,
  open,
  onToggle,
  actions,
  evidence,
}: {
  g: LedgerGroup
  series: Series
  today: string
  /** The year shown: the header price is the one in force in it. */
  year: number
  format: DateFormat
  compact: boolean
  open: boolean
  onToggle: () => void
  actions: SeriesActions
  /** Annual totals this subscription replaced, kept as evidence (not counted). */
  evidence: Expense[]
}) {
  const n = g.rows.length
  const plural = `${n} payment${n === 1 ? '' : 's'}`
  const price = `${formatMoneyExact(priceFor(series, headerPeriod(year, today)), series.currency)}/month${series.stopped ? ' (stopped)' : ''}`
  return (
    <>
      <tr className="bd-row bd-build bd-series" onClick={onToggle}>
        <td>
          <div className="bd-cell">
            <button
              type="button"
              className="bd-caret"
              aria-expanded={open}
              aria-label={`${open ? 'Collapse' : 'Expand'} ${series.name}`}
              onClick={(ev) => {
                ev.stopPropagation()
                onToggle()
              }}
            >
              <Caret open={open} size={9} />
            </button>
            <span className={`bd-open${compact ? ' bd-stack2' : ''}`}>
              <span className="bd-trunc">{series.name}</span>
              {compact && (
                <span className="bd-sub">
                  {price} · {plural}
                </span>
              )}
            </span>
          </div>
        </td>
        {!compact && (
          <td colSpan={2} className="bd-sub-line">
            {price} · {plural}
          </td>
        )}
        <td className="r bd-num bd-sum">
          <Money cents={g.subtotal} currency={series.currency} />
        </td>
        <td className="bd-act">
          <IconButton
            label={`Actions for ${series.name}`}
            icon={<Ellipsis size={16} />}
            className="bd-more"
            aria-haspopup="menu"
            onClick={(ev) => {
              ev.stopPropagation()
              actions.groupMenu(series, g.rows, ev.currentTarget)
            }}
          />
        </td>
      </tr>
      {open && (
        <tr className="bd-occ-row">
          <td colSpan={compact ? 3 : 5}>
            <table className="bd-occ" aria-label={`${series.name} payments`}>
              <thead>
                <tr>
                  <th scope="col">Month / Due date</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="r">
                    Amount
                  </th>
                  {!compact && <th scope="col">Paid date</th>}
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {g.rows.length === 0 && (
                  <tr className="bd-empty-pay">
                    <td colSpan={compact ? 3 : 5}>
                      <span className="bd-sub">No payments this year.</span>{' '}
                      <Button variant="ghost" onClick={() => actions.add(series)}>
                        Add payment
                      </Button>
                    </td>
                  </tr>
                )}
                {g.rows.map((e) => (
                  <tr
                    key={e.id}
                    className={`bd-row bd-pay${e.state === 'skipped' ? ' skipped' : ''}`}
                    onClick={() => actions.edit(series, e)}
                  >
                    <td>
                      <span>{isExtra(e) ? extraLabel(e) : monthOf(e)}</span>
                      <span className="bd-sub">
                        <span className="bd-sep"> · </span>due {dayText(e.date, format)}
                      </span>
                    </td>
                    <td>
                      <PayStatus e={e} today={today} />
                    </td>
                    <td className="r bd-num">
                      {e.state === 'skipped' ? (
                        <span title={`Skipped: counts €0, intended ${formatMoneyExact(e.amount)}`}>
                          €0 <span className="bd-sub">counted</span>
                        </span>
                      ) : (
                        <Money cents={e.amount} currency={e.currency} />
                      )}
                    </td>
                    {!compact && (
                      <td className="bd-num">{e.paid_on ? dayText(e.paid_on, format) : '–'}</td>
                    )}
                    <td className="bd-act">
                      <div className="bd-acts">
                        {e.status === 'planned' && e.state !== 'skipped' && (
                          <Button
                            variant="ghost"
                            className="bd-pay-btn"
                            onClick={(ev) => {
                              ev.stopPropagation()
                              actions.pay(series, e)
                            }}
                          >
                            Mark paid
                          </Button>
                        )}
                        <IconButton
                          label={`Actions for ${isExtra(e) ? `extra ${e.date}` : monthOf(e)}`}
                          icon={<Ellipsis size={16} />}
                          className="bd-more"
                          aria-haspopup="menu"
                          onClick={(ev) => {
                            ev.stopPropagation()
                            actions.menu(series, e, ev.currentTarget)
                          }}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
                {evidence.map((a) => (
                  <tr key={a.id} className="bd-evidence">
                    <td colSpan={compact ? 3 : 5}>
                      Annual total {formatMoneyExact(a.amount)} ({a.date.slice(0, 4)}) replaced by
                      these payments: kept as evidence, not counted.
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </td>
        </tr>
      )}
    </>
  )
}

// --- upcoming payments ---------------------------------------------------------------------

/** One line of the Upcoming payments card: a monthly series or a yearly renewal. */
export type UpRow =
  | { kind: 'series'; key: string; due: string; within: boolean; up: SeriesUpcoming }
  | { kind: 'renewal'; key: string; due: string; within: boolean; r: Renewal }

export function UpcomingRows({
  rows,
  today,
  format,
  compact,
  onPay,
  onRenewal,
  onMenu,
  actions,
}: {
  rows: UpRow[]
  today: string
  format: DateFormat
  compact: boolean
  onPay: (s: Series, e: Expense) => void
  onRenewal: (r: Renewal) => void
  onMenu: (row: UpRow, el: HTMLElement) => void
  actions: SeriesActions
}) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  return (
    <>
      {rows.map((row) => {
        const overdue = row.kind === 'series' ? row.up.overdue : row.r.overdue ? 1 : 0
        const name = row.kind === 'series' ? row.up.name : row.r.name
        const cat = row.kind === 'series' ? row.up.category : row.r.category
        const amount = row.kind === 'series' ? row.up.amount : row.r.amount
        const cur = row.kind === 'series' ? row.up.currency : row.r.currency
        const extra = row.kind === 'series' && isExtra(row.up.first)
        const cadence = row.kind === 'series' ? (extra ? 'extra' : 'monthly') : row.r.repeat
        const many = row.kind === 'series' && row.up.items.length > 1
        const expanded = openKey === row.key
        const dueCell = (day: string) => (
          <td className={`bd-num bd-up-due${compact && day < today ? ' late' : ''}`}>
            {compact ? shortDay(day) : dayText(day, format)}
          </td>
        )
        const whenCell = (day: string) => {
          const w = whenLabel(day, today)
          return <td className={`bd-up-when${w.overdue ? ' late' : ''}`}>{w.text}</td>
        }
        return (
          <FragmentRow key={row.key}>
            <tr
              className="bd-row bd-up"
              onClick={() => (many ? setOpenKey(expanded ? null : row.key) : undefined)}
            >
              <td>
                <div className="bd-cell">
                  {many ? (
                    <button
                      type="button"
                      className="bd-caret"
                      aria-expanded={expanded}
                      aria-label={`${expanded ? 'Hide' : 'Show'} payments of ${name}`}
                      onClick={(ev) => {
                        ev.stopPropagation()
                        setOpenKey(expanded ? null : row.key)
                      }}
                    >
                      <Caret open={expanded} size={9} />
                    </button>
                  ) : (
                    <span className={`bd-dot c-${cat.toLowerCase()}`} aria-hidden />
                  )}
                  <span className="bd-trunc" title={name}>
                    {name}
                    {overdue > 1 && <span className="bd-overdue"> · {overdue} overdue</span>}
                  </span>
                </div>
              </td>
              {dueCell(row.due)}
              {!compact && whenCell(row.due)}
              <td className="r bd-num">
                <Money cents={amount} currency={cur} />
              </td>
              {!compact && <td className="bd-up-freq">{cadence}</td>}
              <td className="bd-act">
                <div className="bd-acts">
                  {!compact && !many && (
                    <Button
                      variant="ghost"
                      className="bd-pay-btn"
                      onClick={(ev) => {
                        ev.stopPropagation()
                        if (row.kind === 'series') onPay(row.up.series, row.up.first)
                        else onRenewal(row.r)
                      }}
                    >
                      Mark paid
                    </Button>
                  )}
                  <IconButton
                    label={`Actions for ${name}`}
                    icon={<Ellipsis size={16} />}
                    className="bd-more"
                    aria-haspopup="menu"
                    onClick={(ev) => {
                      ev.stopPropagation()
                      onMenu(row, ev.currentTarget)
                    }}
                  />
                </div>
              </td>
            </tr>
            {expanded &&
              row.kind === 'series' &&
              row.up.items.map((e) => (
                <tr
                  key={e.id}
                  className="bd-row bd-up bd-up-sub"
                  onClick={() => actions.edit(row.up.series, e)}
                >
                  <td>
                    <span className="bd-trunc">
                      {isExtra(e)
                        ? extraLabel(e)
                        : `${monthOf(e)} ${(e.period ?? e.date).slice(0, 4)}`}
                    </span>
                  </td>
                  {dueCell(e.date)}
                  {!compact && whenCell(e.date)}
                  <td className="r bd-num">
                    <Money cents={e.amount} currency={e.currency} />
                  </td>
                  {!compact && <td className="bd-up-freq">{isExtra(e) ? 'extra' : 'monthly'}</td>}
                  <td className="bd-act">
                    {!compact && (
                      <Button
                        variant="ghost"
                        className="bd-pay-btn"
                        onClick={(ev) => {
                          ev.stopPropagation()
                          onPay(row.up.series, e)
                        }}
                      >
                        Mark paid
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
          </FragmentRow>
        )
      })}
    </>
  )
}

const FragmentRow = ({ children }: { children: React.ReactNode }) => <>{children}</>
export { isVirtual }
