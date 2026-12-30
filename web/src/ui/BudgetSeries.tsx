import { useState } from 'react'
import { shortDay, whenLabel, type LedgerGroup, type Renewal } from '../lib/budget'
import {
  headerPeriod,
  isExtra,
  isVirtual,
  paymentName,
  payState,
  priceFor,
  shownDate,
  type Series,
  type SeriesUpcoming,
} from '../lib/budgetSeries'
import { formatMoneyExact } from '../lib/format'
import { dayText, type DateFormat } from '../lib/settings'
import type { Expense } from '../lib/types'
import { Button, IconButton, StatusPill } from './controls'
import { Caret, Ellipsis } from './icons'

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
const PILL = {
  Skipped: { status: 'todo', color: '#6b7280' },
  Paid: { status: 'complete' },
  Overdue: { status: 'in_progress', color: '#d4922a' },
  Planned: { status: 'todo' },
} as const

/** The payment's state as a pill: Paid, Planned, Overdue (planned and past) or Skipped. */
export function PayStatus({ e, today }: { e: Expense; today: string }) {
  const state = payState(e, today)
  return <StatusPill {...PILL[state]} label={state} />
}

/** One month (or extra charge) of an opened subscription: a ledger row like a build's part. */
function PaymentRow({
  e,
  series,
  today,
  format,
  compact,
  actions,
}: {
  e: Expense
  series: Series
  today: string
  format: DateFormat
  compact: boolean
  actions: SeriesActions
}) {
  const state = payState(e, today)
  const name = paymentName(e)
  return (
    <tr
      className={`bd-row bd-part bd-pay${state === 'Skipped' ? ' skipped' : ''}`}
      onClick={() => actions.edit(series, e)}
    >
      <td>
        <div className="bd-cell">
          <button
            type="button"
            className={`bd-open${compact ? ' bd-stack2' : ''}`}
            onClick={(ev) => {
              ev.stopPropagation()
              actions.edit(series, e)
            }}
          >
            {compact ? (
              <>
                <span className="bd-trunc">{name}</span>
                <span className="bd-sub">
                  {dayText(shownDate(e), format)} ·{' '}
                  <span className={state === 'Overdue' ? 'bd-overdue' : undefined}>{state}</span>
                </span>
              </>
            ) : (
              name
            )}
          </button>
        </div>
      </td>
      {!compact && <td className="bd-num">{dayText(shownDate(e), format)}</td>}
      {!compact && (
        <td className="c bd-state">
          <PayStatus e={e} today={today} />
          {e.status === 'planned' && state !== 'Skipped' && (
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
        </td>
      )}
      <td className="r bd-num">
        {state === 'Skipped' ? (
          <span title={`Skipped: counts €0, intended ${formatMoneyExact(e.amount)}`}>
            {/* phones say Skipped under the name, so the figure stands alone */}
            €0 {!compact && <span className="bd-sub">counted</span>}
          </span>
        ) : (
          <Money cents={e.amount} currency={e.currency} />
        )}
      </td>
      <td className="bd-act">
        <IconButton
          label={`Actions for ${isExtra(e) ? `extra ${e.date}` : name}`}
          icon={<Ellipsis size={16} />}
          className="bd-more"
          aria-haspopup="menu"
          onClick={(ev) => {
            ev.stopPropagation()
            actions.menu(series, e, ev.currentTarget)
          }}
        />
      </td>
    </tr>
  )
}

/**
 * A subscription in the ledger: collapsed `ChatGPT  €20/month  12 payments  €240`, expanded
 * into its months, rows of the same table.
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
      {open && g.rows.length === 0 && (
        <tr className="bd-row bd-part" onClick={() => actions.add(series)}>
          <td colSpan={compact ? 3 : 5}>
            <div className="bd-cell">
              <span className="bd-sub">No payments this year.</span>
              <Button
                variant="ghost"
                onClick={(ev) => {
                  ev.stopPropagation()
                  actions.add(series)
                }}
              >
                Add payment
              </Button>
            </div>
          </td>
        </tr>
      )}
      {open &&
        g.rows.map((e) => (
          <PaymentRow
            key={e.id}
            e={e}
            series={series}
            today={today}
            format={format}
            compact={compact}
            actions={actions}
          />
        ))}
      {open &&
        evidence.map((a) => (
          <tr key={a.id} className="bd-part bd-evidence">
            <td colSpan={compact ? 3 : 5}>
              Annual total {formatMoneyExact(a.amount)} ({a.date.slice(0, 4)}) replaced by these
              payments: kept as evidence, not counted.
            </td>
          </tr>
        ))}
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
                    <span className="bd-trunc">{paymentName(e)}</span>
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
