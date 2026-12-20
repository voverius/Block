import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { db } from '../data/db'
import { budget } from '../data/budget'
import { useSettings } from '../data/settings'
import {
  RATE_KEY,
  SCOPE_KEY,
  budgetCsv,
  categoryClass,
  dayIn,
  daysBetween,
  labourMonths,
  ledger,
  monthLabel,
  parseRates,
  parseScope,
  rateAt,
  relativeDue,
  renewals,
  scopeContainers,
  trackedHours,
  yearOf,
  yearTotals,
  yearsWithData,
  type LabourMonth,
  type LedgerGroup,
  type Renewal,
  type RenewalMode,
} from '../lib/budget'
import { formatDuration, formatLabourHours, formatMoney } from '../lib/format'
import { dayText, type DateFormat } from '../lib/settings'
import { toggleIn } from '../lib/persist'
import { undoStack } from '../lib/undo'
import type { Build, Expense } from '../lib/types'
import {
  Button,
  ConfirmDialog,
  IconButton,
  Menu,
  Popover,
  Select,
  StatusPill,
  type MenuItem,
} from './controls'
import { AdjustDialog, BuildDialog, ExpenseDialog } from './BudgetDialogs'
import {
  Caret,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Download,
  Ellipsis,
  Plus,
  Repeat,
} from './icons'
import { downloadCsv } from './ReportsCard'
import { PageHeader } from './PageHeader'

/** The three categories in display order; there is no Other (screens §6). */
const CATS = ['Labour', 'Software', 'Hardware'] as const
const LEDGER_CATS = ['Software', 'Hardware'] as const
const SOURCE = { recorded: 'Recorded', auto: 'Automatic', adjusted: 'Adjusted' } as const
/** Renewals due this soon (or overdue) read in the warning colour. */
const WARN_DAYS = 14
const MS_HOUR = 3_600_000
/** Phone Year comparison headers that would not fit a 64px column. */
const SHORT: Record<string, string> = { Hardware: 'HW', Software: 'SW' }

const Money = ({ cents, currency = 'EUR' }: { cents: number; currency?: string }) => (
  <>{formatMoney(cents, currency)}</>
)
const Dot = ({ c }: { c: string }) => <span className={`bd-dot ${categoryClass(c)}`} aria-hidden />
const monthYear = (month: string) => `${monthLabel(month)} ${month.slice(0, 4)}`

type Editing =
  | { kind: 'expense'; expense: Expense | null; preset?: string }
  | { kind: 'build'; build: Build | null }
  | null

export function Budget() {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const mobile = useIsMobile()
  const settings = useSettings()
  const expenses = useLiveQuery(() => db.expenses.toArray(), [], [] as Expense[])
  const builds = useLiveQuery(() => db.builds.toArray(), [], [] as Build[])
  const stored = useLiveQuery(() => db.budget_settings.toArray(), [], [])
  const now = useNow(60_000)
  const tz = settings.timeZone
  const today = dayIn(now, tz)
  const thisYear = yearOf(today)
  const [year, setYear] = useState(thisYear)
  const [category, setCategory] = useState('All')
  const [editing, setEditing] = useState<Editing>(null)
  const [adjusting, setAdjusting] = useState<LabourMonth | null>(null)

  const rates = useMemo(() => parseRates(stored.find((s) => s.id === RATE_KEY)), [stored])
  const chosen = useMemo(() => parseScope(stored.find((s) => s.id === SCOPE_KEY)), [stored])
  const scope = useMemo(() => scopeContainers(containers, chosen), [containers, chosen])
  const tracked = useMemo(
    () => trackedHours(entries, items, scope, now, rates, tz),
    [entries, items, scope, now, rates, tz],
  )
  const labour = useMemo(
    () => labourMonths(year, { expenses, tracked, rates }),
    [year, expenses, tracked, rates],
  )
  const totals = useMemo(() => yearTotals(year, expenses, labour), [year, expenses, labour])
  const years = useMemo(
    () => yearsWithData(expenses, tracked, thisYear, year),
    [expenses, tracked, thisYear, year],
  )
  const groups = useMemo(
    () => ledger(expenses, builds, year, category),
    [expenses, builds, year, category],
  )
  const due = useMemo(
    () => renewals(expenses, today).filter((r) => category === 'All' || r.category === category),
    [expenses, today, category],
  )
  const byYear = useMemo(
    () =>
      [...years].reverse().map((y) => ({
        year: y,
        totals: yearTotals(y, expenses, labourMonths(y, { expenses, tracked, rates })),
      })),
    [years, expenses, tracked, rates],
  )

  const showLabour = category === 'All' || category === 'Labour'
  const showLedger = category !== 'Labour'
  const defaultDate = year === thisYear ? today : `${year}-01-01`

  function removeExpense(e: Expense) {
    void budget.remove(e.id)
    undoStack.push(`Deleted ${e.name}`, async () => {
      await budget.restore(e.id)
    })
  }
  async function renew(r: Renewal, mode: RenewalMode) {
    const before = r.last
    const added = await budget.renew(before, mode, today, r.due)
    if (!added) return
    const label = mode === 'pay' ? 'Payment recorded' : 'Next payment planned'
    undoStack.push(label, async () => {
      if (r.unpaid) {
        await budget.edit(before.id, {
          status: 'planned',
          date: before.date,
          due: before.due ?? null,
        })
      } else await budget.remove(added.id)
    })
  }
  function stopRenewing(r: Renewal) {
    const was = r.last.repeat
    void budget.edit(r.last.id, { repeat: 'none' })
    undoStack.push(`Stopped renewing ${r.name}`, async () => {
      await budget.edit(r.last.id, { repeat: was })
    })
  }
  function resetMonth(m: LabourMonth) {
    if (!m.adjustId) return
    const id = m.adjustId
    void budget.remove(id)
    undoStack.push(`Reset ${monthYear(m.month)}`, async () => {
      await budget.restore(id)
    })
  }
  const exportCsv = () =>
    downloadCsv(`budget-${year}.csv`, budgetCsv(category, groups, showLabour ? labour : []))

  const total = CATS.reduce((s, c) => s + (totals[c] ?? 0), 0)

  // The toolbar sits in the page header on desktop (screens §6), in the sticky region on phones.
  const bar = (
    <div className="bd-bar">
      <YearStepper year={year} years={years} thisYear={thisYear} onChange={setYear} />
      {mobile ? (
        <Select
          label="Category"
          hideLabel
          value={category}
          options={['All', ...CATS].map((c) => ({ value: c, label: c }))}
          onChange={setCategory}
          className="bd-catsel"
        />
      ) : (
        <div className="bd-chips" role="group" aria-label="Category">
          {['All', ...CATS].map((c) => (
            <button
              key={c}
              type="button"
              className={`bd-chip${category === c ? ' on' : ''}`}
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
            >
              {c !== 'All' && <Dot c={c} />}
              {c}
            </button>
          ))}
        </div>
      )}
      <span className="spacer" />
      {!mobile && <RateLink rate={rateAt(rates, today)} />}
      <IconButton label="Export CSV" icon={<Download size={16} />} onClick={exportCsv} />
    </div>
  )

  return (
    <div className="bd">
      {!mobile && <PageHeader>{bar}</PageHeader>}
      <Sticky>
        {mobile && bar}
        {mobile ? (
          <div className="bd-line">
            <span>{year}</span>
            <span className="bd-num">
              <Money cents={total} />
            </span>
            <span className="spacer" />
            <RateLink rate={rateAt(rates, today)} />
          </div>
        ) : (
          <Kpis year={year} totals={totals} total={total} />
        )}
        <StackBar year={year} totals={totals} total={total} />
      </Sticky>
      {mobile && <Kpis year={year} totals={totals} total={total} />}

      {showLabour && (
        <LabourMatrix
          year={year}
          months={labour}
          today={today}
          onAdjust={setAdjusting}
          onReset={resetMonth}
        />
      )}

      <div className="bd-cols">
        {showLedger && (
          <Expenses
            year={year}
            groups={groups}
            categories={LEDGER_CATS.filter((c) => category === 'All' || category === c)}
            onAdd={(preset) => setEditing({ kind: 'expense', expense: null, preset })}
            onEdit={(expense) => setEditing({ kind: 'expense', expense })}
            onEditBuild={(build) => setEditing({ kind: 'build', build })}
            onDelete={removeExpense}
          />
        )}
        <div className="bd-right">
          {showLedger && due.length > 0 && (
            <Renewals
              list={due}
              today={today}
              format={settings.dateFormat}
              onRenew={renew}
              onEdit={(expense) => setEditing({ kind: 'expense', expense })}
              onStop={stopRenewing}
            />
          )}
          <YearComparison rows={byYear} year={year} onPick={setYear} />
        </div>
      </div>

      {editing?.kind === 'expense' && (
        <ExpenseDialog
          expense={editing.expense}
          preset={editing.preset}
          date={defaultDate}
          builds={builds}
          onClose={() => setEditing(null)}
        />
      )}
      {editing?.kind === 'build' && (
        <BuildDialog build={editing.build} date={defaultDate} onClose={() => setEditing(null)} />
      )}
      {adjusting && <AdjustDialog m={adjusting} onClose={() => setAdjusting(null)} />}
    </div>
  )
}

/** The summary region: sticks to the top of the page, with a bottom line once scrolled. */
function Sticky({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(false)
  useEffect(() => {
    let box = ref.current?.parentElement ?? null
    while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement
    if (!box) return
    const scroller = box
    const onScroll = () => setStuck(scroller.scrollTop > 0)
    onScroll()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [])
  return (
    <div ref={ref} className={`bd-top${stuck ? ' stuck' : ''}`}>
      {children}
    </div>
  )
}

function YearStepper({
  year,
  years,
  thisYear,
  onChange,
}: {
  year: number
  years: number[]
  thisYear: number
  onChange: (y: number) => void
}) {
  const first = years[0] ?? thisYear
  const last = Math.max(thisYear, years.at(-1) ?? thisYear)
  return (
    <div className="bd-year" role="group" aria-label="Year">
      <IconButton
        label="Previous year"
        icon={<ChevronLeft size={16} />}
        disabled={year <= first}
        onClick={() => onChange(year - 1)}
      />
      <span className="bd-year-val" aria-live="polite">
        {year}
      </span>
      <IconButton
        label="Next year"
        icon={<ChevronRight size={16} />}
        disabled={year >= last}
        onClick={() => onChange(year + 1)}
      />
    </div>
  )
}

function RateLink({ rate }: { rate: number }) {
  return (
    <button
      type="button"
      className="bd-rate"
      title="Edit rate and labour scope in Settings"
      onClick={() =>
        window.dispatchEvent(new CustomEvent('block:go-settings', { detail: 'labour' }))
      }
    >
      Rate {formatMoney(rate)}/h
    </button>
  )
}

const share = (v: number, total: number) => (total > 0 ? `${Math.round((v / total) * 100)}%` : '')

function Kpis({
  year,
  totals,
  total,
}: {
  year: number
  totals: Record<string, number>
  total: number
}) {
  return (
    <div className="bd-kpis">
      <div className="bd-kpi">
        <span className="bd-kl">{year} total</span>
        <span className="bd-kv">
          <Money cents={total} />
        </span>
      </div>
      {CATS.map((c) => (
        <div className="bd-kpi" key={c}>
          <span className="bd-kl">
            <Dot c={c} />
            <span>{c}</span>
            <span className="bd-share">{share(totals[c] ?? 0, total)}</span>
          </span>
          <span className="bd-kv">
            <Money cents={totals[c] ?? 0} />
          </span>
        </div>
      ))}
    </div>
  )
}

function StackBar({
  year,
  totals,
  total,
}: {
  year: number
  totals: Record<string, number>
  total: number
}) {
  const parts = CATS.map((c) => [c, totals[c] ?? 0] as const).filter(([, v]) => v > 0)
  const pct = (c: string) => share(totals[c] ?? 0, total) || '0%'
  return (
    <div
      className="bd-stack"
      role="img"
      aria-label={`${year} by category: ${CATS.map((c) => `${c} ${pct(c)}`).join(', ')}`}
    >
      {parts.map(([c, v]) => (
        <span
          key={c}
          className={`bd-seg ${categoryClass(c)}`}
          style={{ flexGrow: v }}
          title={`${c} ${formatMoney(v)} (${share(v, total)})`}
        />
      ))}
    </div>
  )
}

// --- labour by month ----------------------------------------------------------------------------

function LabourMatrix({
  year,
  months,
  today,
  onAdjust,
  onReset,
}: {
  year: number
  months: LabourMonth[]
  today: string
  onAdjust: (m: LabourMonth) => void
  onReset: (m: LabourMonth) => void
}) {
  const [open, setOpen] = useState<{ month: string; el: HTMLElement } | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const current = today.slice(0, 7)
  const empty = (m: LabourMonth) => m.hours === 0 && m.amount === 0
  const hours = months.reduce((s, m) => s + m.hours, 0)
  const cost = months.reduce((s, m) => s + m.amount, 0)
  const shown = open ? months.find((m) => m.month === open.month) : undefined

  // Phones: the current month is scrolled into view on load.
  useEffect(() => {
    const box = scroller.current
    const cell = box?.querySelector<HTMLElement>('th.now')
    if (!box || !cell || box.scrollWidth <= box.clientWidth) return
    box.scrollLeft = cell.offsetLeft - box.clientWidth / 2 + cell.offsetWidth / 2
  }, [year])

  const pick = (m: LabourMonth, el: HTMLElement) =>
    setOpen(open?.month === m.month ? null : { month: m.month, el })
  return (
    <section className="bd-card bd-labour" aria-label="Labour by month">
      <h2 className="bd-h">
        <Dot c="Labour" /> Labour by month
      </h2>
      <div className="bd-scroll" ref={scroller}>
        <table className="bd-matrix">
          <colgroup>
            <col className="bd-c-label" />
            {months.map((m) => (
              <col key={m.month} />
            ))}
            <col className="bd-c-total" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="bd-label">
                <span className="sr-only">Row</span>
              </th>
              {months.map((m) => (
                <th
                  key={m.month}
                  scope="col"
                  className={`r${m.month === current ? ' now' : ''}`}
                  aria-current={m.month === current ? 'date' : undefined}
                >
                  <button
                    type="button"
                    className="bd-mbtn"
                    aria-haspopup="dialog"
                    aria-expanded={open?.month === m.month}
                    aria-label={`${monthYear(m.month)} details`}
                    onClick={(e) => pick(m, e.currentTarget)}
                  >
                    {monthLabel(m.month).slice(0, 3)}
                  </button>
                </th>
              ))}
              <th scope="col" className="r bd-total">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="bd-label">
                Hours
              </th>
              {months.map((m) => (
                <td
                  key={m.month}
                  className={`r bd-num${open?.month === m.month ? ' on' : ''}`}
                  onClick={(e) => pick(m, columnButton(e.currentTarget))}
                >
                  {empty(m) ? '–' : formatLabourHours(m.hours)}
                </td>
              ))}
              <td className="r bd-num bd-total">{formatLabourHours(hours)}</td>
            </tr>
            <tr>
              <th scope="row" className="bd-label">
                Cost
              </th>
              {months.map((m) => (
                <td
                  key={m.month}
                  className={`r bd-num${open?.month === m.month ? ' on' : ''}`}
                  onClick={(e) => pick(m, columnButton(e.currentTarget))}
                >
                  {empty(m) ? '–' : <Money cents={m.amount} />}
                  {m.source === 'adjusted' && (
                    <span className="bd-adj" title="Adjusted by hand" aria-label="Adjusted" />
                  )}
                </td>
              ))}
              <td className="r bd-num bd-total">
                <Money cents={cost} />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {open && shown && (
        <Popover
          label={monthYear(shown.month)}
          anchor={{ current: open.el }}
          onClose={() => setOpen(null)}
          className="bd-pop"
        >
          <MonthDetail
            m={shown}
            onAdjust={() => {
              setOpen(null)
              onAdjust(shown)
            }}
            onReset={() => {
              setOpen(null)
              onReset(shown)
            }}
          />
        </Popover>
      )}
    </section>
  )
}

/** The month header button of the column a cell is in: the popover opens beside it. */
function columnButton(cell: HTMLTableCellElement): HTMLElement {
  const table = cell.closest('table')
  const th = table?.tHead?.rows[0]?.cells[cell.cellIndex]
  return th?.querySelector('button') ?? cell
}

/** Label/value grid whose lines add up exactly to the month's cells (screens §6). */
function MonthDetail({
  m,
  onAdjust,
  onReset,
}: {
  m: LabourMonth
  onAdjust: () => void
  onReset: () => void
}) {
  const mobile = useIsMobile()
  const segs = m.segments
  const split = m.source === 'auto' && segs.length > 1
  return (
    <div className="bd-month">
      {!mobile && <h3 className="bd-month-title">{monthYear(m.month)}</h3>}
      <dl className="bd-kvs">
        <dt>Tracked</dt>
        <dd className="bd-num">
          {m.tracked > 0 ? formatDuration(Math.round(m.tracked * MS_HOUR)) : '–'}
        </dd>
        {split ? (
          segs.map((s, i) => (
            <Row key={s.valid_from} label={i === 0 ? 'Billed' : ''}>
              {formatLabourHours(s.billed)} × {formatMoney(s.rate)} = {formatMoney(s.amount)}
            </Row>
          ))
        ) : (
          <Row label="Billed">{formatLabourHours(m.hours)}</Row>
        )}
        <Row label="Cost">
          <Money cents={m.amount} />
        </Row>
        <dt>Source</dt>
        <dd>{SOURCE[m.source]}</dd>
        {m.note && (
          <>
            <dt>Note</dt>
            <dd className="bd-note">{m.note}</dd>
          </>
        )}
      </dl>
      <div className="bd-month-acts">
        <Button onClick={onAdjust}>Adjust…</Button>
        {m.source === 'adjusted' && (
          <Button variant="ghost" onClick={onReset}>
            Reset to automatic
          </Button>
        )}
      </div>
    </div>
  )
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <dt>{label}</dt>
    <dd className="bd-num">{children}</dd>
  </>
)

// --- expenses -----------------------------------------------------------------------------------

function useDateFormat(): DateFormat {
  return useSettings().dateFormat
}

function Expenses({
  year,
  groups,
  categories,
  onAdd,
  onEdit,
  onEditBuild,
  onDelete,
}: {
  year: number
  groups: LedgerGroup[]
  categories: readonly string[]
  onAdd: (category?: string) => void
  onEdit: (e: Expense) => void
  onEditBuild: (b: Build) => void
  onDelete: (e: Expense) => void
}) {
  const format = useDateFormat()
  // Phones keep Name and Amount; date and status are in the Edit dialog.
  const compact = useIsMobile()
  const [open, setOpen] = usePersisted<string[]>('block.budget.builds.open', [])
  const [menu, setMenu] = useState<{ items: MenuItem[]; el: HTMLElement; label: string } | null>(
    null,
  )
  const [deleting, setDeleting] = useState<Build | null>(null)
  const catOf = (g: LedgerGroup) => (g.build ? 'Hardware' : g.rows[0]!.category)
  // A category without rows that year shows no group shell; the heading's Add expense adds.
  const shown = categories.filter((c) => groups.some((g) => catOf(g) === c))

  const rowMenu = (e: Expense, el: HTMLElement) =>
    setMenu({
      el,
      label: `Actions for ${e.name}`,
      items: [
        { label: 'Edit', onClick: () => onEdit(e) },
        { label: 'Duplicate', onClick: () => void budget.duplicate(e) },
        { label: 'Delete', danger: true, onClick: () => onDelete(e) },
      ],
    })
  const buildMenu = (b: Build, el: HTMLElement) =>
    setMenu({
      el,
      label: `Actions for ${b.name}`,
      items: [
        { label: 'Edit build', onClick: () => onEditBuild(b) },
        { label: 'Delete build', danger: true, onClick: () => setDeleting(b) },
      ],
    })

  return (
    <section className="bd-card bd-expenses" aria-label="Expenses">
      <div className="bd-hrow">
        <h2 className="bd-h">Expenses</h2>
        <Button icon={<Plus size={14} />} onClick={() => onAdd()}>
          Add expense
        </Button>
      </div>
      {shown.length === 0 && <p className="bd-empty">No expenses in {year}</p>}
      <div className="bd-tscroll" hidden={shown.length === 0}>
        <table className="bd-table bd-ledger">
          <colgroup>
            <col />
            {!compact && <col className="w-112" />}
            {!compact && <col className="w-96" />}
            <col className="w-104" />
            <col className="w-40" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Name</th>
              {!compact && <th scope="col">Date</th>}
              {!compact && (
                <th scope="col" className="c">
                  Status
                </th>
              )}
              <th scope="col" className="r">
                Amount
              </th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {shown.map((c) => {
            const gs = groups.filter((g) => catOf(g) === c)
            const count = gs.reduce((s, g) => s + g.rows.length, 0)
            const sum = gs.reduce(
              (s, g) => s + (g.build || g.rows[0]!.currency === 'EUR' ? g.subtotal : 0),
              0,
            )
            return (
              <tbody key={c} aria-label={c}>
                <tr className="bd-gh">
                  <th scope="rowgroup" colSpan={compact ? 1 : 3}>
                    <span className="bd-ghname">
                      <Dot c={c} />
                      <span>{c}</span>
                      <span className="bd-count">{count}</span>
                    </span>
                  </th>
                  <td className="r bd-num">
                    <Money cents={sum} />
                  </td>
                  <td />
                </tr>
                {gs.map((g) =>
                  g.build ? (
                    <BuildRows
                      key={g.build.id}
                      g={g as LedgerGroup & { build: Build }}
                      format={format}
                      compact={compact}
                      open={open.includes(g.build.id)}
                      onToggle={() => setOpen(toggleIn(open, g.build!.id))}
                      onEdit={onEdit}
                      onEditBuild={onEditBuild}
                      onRowMenu={rowMenu}
                      onBuildMenu={buildMenu}
                    />
                  ) : (
                    <Line
                      key={g.rows[0]!.id}
                      e={g.rows[0]!}
                      format={format}
                      compact={compact}
                      onEdit={onEdit}
                      onMenu={rowMenu}
                    />
                  ),
                )}
                <tr className="bd-add">
                  <td colSpan={compact ? 3 : 5}>
                    <button type="button" className="bd-addbtn" onClick={() => onAdd(c)}>
                      <Plus size={14} />
                      Add expense
                    </button>
                  </td>
                </tr>
              </tbody>
            )
          })}
        </table>
      </div>
      {menu && (
        <Menu
          label={menu.label}
          items={menu.items}
          anchor={{ current: menu.el }}
          onClose={() => setMenu(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          message="Its parts stay in Hardware as expenses without a build."
          confirmLabel="Delete build"
          danger
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            const b = deleting
            setDeleting(null)
            void budget.removeBuild(b.id).then((undo) => undoStack.push(`Deleted ${b.name}`, undo))
          }}
        />
      )}
    </section>
  )
}

/** The `…` of a row: shown on hover or focus (always on touch), opens the row menu. */
function MoreButton({ label, onOpen }: { label: string; onOpen: (el: HTMLElement) => void }) {
  return (
    <IconButton
      label={label}
      icon={<Ellipsis size={16} />}
      className="bd-more"
      aria-haspopup="menu"
      onClick={(ev) => {
        ev.stopPropagation()
        onOpen(ev.currentTarget)
      }}
    />
  )
}

function Line({
  e,
  child,
  format,
  compact,
  onEdit,
  onMenu,
}: {
  e: Expense
  child?: boolean
  format: DateFormat
  compact: boolean
  onEdit: (e: Expense) => void
  onMenu: (e: Expense, el: HTMLElement) => void
}) {
  return (
    <tr className={`bd-row${child ? ' bd-part' : ''}`} onClick={() => onEdit(e)}>
      <td>
        <div className="bd-cell">
          <button
            type="button"
            className={`bd-open${compact ? ' bd-stack2' : ''}`}
            onClick={(ev) => {
              ev.stopPropagation()
              onEdit(e)
            }}
          >
            {compact ? (
              <>
                <span className="bd-trunc">{e.name}</span>
                <span className="bd-sub">
                  {dayText(e.date, format)} · {e.status === 'paid' ? 'Paid' : 'Planned'}
                </span>
              </>
            ) : (
              e.name
            )}
          </button>
          {e.repeat !== 'none' && (
            <Repeat size={13} className="bd-rep" aria-label={`Repeats ${e.repeat}`} />
          )}
        </div>
      </td>
      {!compact && <td className="bd-num">{dayText(e.date, format)}</td>}
      {!compact && (
        <td className="c">
          {e.status === 'paid' ? (
            <StatusPill status="complete" label="Paid" />
          ) : (
            <StatusPill status="todo" label="Planned" />
          )}
        </td>
      )}
      <td className="r bd-num">
        <Money cents={e.amount} currency={e.currency} />
      </td>
      <td className="bd-act">
        <MoreButton label={`Actions for ${e.name}`} onOpen={(el) => onMenu(e, el)} />
      </td>
    </tr>
  )
}

function BuildRows({
  g,
  format,
  compact,
  open,
  onToggle,
  onEdit,
  onEditBuild,
  onRowMenu,
  onBuildMenu,
}: {
  g: LedgerGroup & { build: Build }
  format: DateFormat
  compact: boolean
  open: boolean
  onToggle: () => void
  onEdit: (e: Expense) => void
  onEditBuild: (b: Build) => void
  onRowMenu: (e: Expense, el: HTMLElement) => void
  onBuildMenu: (b: Build, el: HTMLElement) => void
}) {
  const b = g.build
  return (
    <>
      <tr className="bd-row bd-build" onClick={() => onEditBuild(b)}>
        <td>
          <div className="bd-cell">
            <button
              type="button"
              className="bd-caret"
              aria-expanded={open}
              aria-label={`${open ? 'Collapse' : 'Expand'} ${b.name}`}
              title={`${open ? 'Collapse' : 'Expand'} ${b.name}`}
              onClick={(ev) => {
                ev.stopPropagation()
                onToggle()
              }}
            >
              <Caret open={open} size={9} />
            </button>
            <button
              type="button"
              className={`bd-open${compact ? ' bd-stack2' : ''}`}
              onClick={(ev) => {
                ev.stopPropagation()
                onEditBuild(b)
              }}
            >
              {compact ? (
                <>
                  <span className="bd-trunc">{b.name}</span>
                  <span className="bd-sub">{dayText(b.date, format)}</span>
                </>
              ) : (
                b.name
              )}
            </button>
            <span className="bd-count">{g.rows.length}</span>
          </div>
        </td>
        {!compact && <td className="bd-num">{dayText(b.date, format)}</td>}
        {!compact && <td />}
        <td className="r bd-num bd-sum">
          <Money cents={g.subtotal} />
        </td>
        <td className="bd-act">
          <MoreButton label={`Actions for ${b.name}`} onOpen={(el) => onBuildMenu(b, el)} />
        </td>
      </tr>
      {open &&
        g.rows.map((e) => (
          <Line
            key={e.id}
            e={e}
            child
            format={format}
            compact={compact}
            onEdit={onEdit}
            onMenu={onRowMenu}
          />
        ))}
    </>
  )
}

// --- renewals and year comparison --------------------------------------------------------------

function Renewals({
  list,
  today,
  format,
  onRenew,
  onEdit,
  onStop,
}: {
  list: Renewal[]
  today: string
  format: DateFormat
  onRenew: (r: Renewal, mode: RenewalMode) => void
  onEdit: (e: Expense) => void
  onStop: (r: Renewal) => void
}) {
  // Phones put the due date under the name so the amount and actions stay in view.
  const compact = useIsMobile()
  const [menu, setMenu] = useState<{ r: Renewal; el: HTMLElement } | null>(null)
  const items = (r: Renewal): MenuItem[] => [
    // Phones have no room for the Record payment icon; it leads the row menu there.
    ...(compact ? [{ label: 'Record payment', onClick: () => onRenew(r, 'pay') }] : []),
    { label: 'Edit', onClick: () => onEdit(r.last) },
    ...(r.unpaid
      ? []
      : [{ label: 'Plan the next payment', onClick: () => onRenew(r, 'schedule') }]),
    { label: 'Stop renewing', danger: true, onClick: () => onStop(r) },
  ]
  return (
    <section className="bd-card bd-renewals" aria-label="Renewals due">
      <h2 className="bd-h">Renewals due</h2>
      <table className="bd-table">
        <colgroup>
          <col />
          {!compact && <col className="w-168" />}
          <col className={compact ? 'w-72' : 'w-88'} />
          <col className={compact ? 'w-44' : 'w-72'} />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Name</th>
            {!compact && <th scope="col">Due</th>}
            <th scope="col" className="r">
              Amount
            </th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => {
            const soon = daysBetween(today, r.due) <= WARN_DAYS
            const due = (
              <span className={`bd-num bd-due${soon ? ' warn' : ''}`}>
                {dayText(r.due, format)} · {relativeDue(r.due, today)}
              </span>
            )
            return (
              <tr key={r.last.id} className="bd-row" onClick={() => onEdit(r.last)}>
                <td>
                  <div className="bd-cell">
                    <Dot c={r.category} />
                    <button
                      type="button"
                      className={`bd-open${compact ? ' bd-stack2' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        onEdit(r.last)
                      }}
                    >
                      <span className="bd-trunc">{r.name}</span>
                      {compact && due}
                    </button>
                  </div>
                </td>
                {!compact && <td>{due}</td>}
                <td className="r bd-num">
                  <Money cents={r.amount} currency={r.currency} />
                </td>
                <td className="bd-act">
                  <div className="bd-acts">
                    {!compact && (
                      <IconButton
                        label="Record payment"
                        icon={<CircleCheck size={16} />}
                        onClick={(e) => {
                          e.stopPropagation()
                          onRenew(r, 'pay')
                        }}
                      />
                    )}
                    <MoreButton
                      label={`Actions for ${r.name}`}
                      onOpen={(el) => setMenu({ r, el })}
                    />
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {menu && (
        <Menu
          label={`Actions for ${menu.r.name}`}
          items={items(menu.r)}
          anchor={{ current: menu.el }}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  )
}

function YearComparison({
  rows,
  year,
  onPick,
}: {
  rows: { year: number; totals: Record<string, number> }[]
  year: number
  onPick: (y: number) => void
}) {
  const cols = ['Hardware', 'Software', 'Labour'] as const
  // Phones drop the reserved action column and narrow the money columns to fit 375px.
  const compact = useIsMobile()
  const w = (desk: string) => (compact ? 'w-64' : desk)
  return (
    <section className="bd-card bd-yoy" aria-label="Year comparison">
      <h2 className="bd-h">Year comparison</h2>
      <div className="bd-tscroll">
        <table className="bd-table">
          <colgroup>
            <col />
            <col className={w('w-88')} />
            <col className={w('w-88')} />
            <col className={w('w-104')} />
            <col className={w('w-104')} />
            {!compact && <col className="w-72" />}
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Year</th>
              {cols.map((c) =>
                compact && SHORT[c] ? (
                  <th scope="col" className="r" key={c} title={c}>
                    <span aria-hidden>{SHORT[c]}</span>
                    <span className="sr-only">{c}</span>
                  </th>
                ) : (
                  <th scope="col" className="r" key={c}>
                    {c}
                  </th>
                ),
              )}
              <th scope="col" className="r">
                Total
              </th>
              {!compact && (
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.year}
                className={`bd-row${r.year === year ? ' bd-cur' : ''}`}
                onClick={() => onPick(r.year)}
              >
                <td className="bd-num">
                  <button
                    type="button"
                    className="bd-open"
                    aria-current={r.year === year ? 'true' : undefined}
                    onClick={(e) => {
                      e.stopPropagation()
                      onPick(r.year)
                    }}
                  >
                    {r.year}
                  </button>
                </td>
                {cols.map((c) => (
                  <td className="r bd-num" key={c}>
                    <Money cents={r.totals[c] ?? 0} />
                  </td>
                ))}
                <td className="r bd-num">
                  <Money cents={cols.reduce((s, c) => s + (r.totals[c] ?? 0), 0)} />
                </td>
                {!compact && <td />}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
