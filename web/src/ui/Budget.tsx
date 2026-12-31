import { useTable } from '../lib/sharedLive'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useContainers, useEntries, useIsMobile, useItems, useNow, usePersisted } from '../app'
import { budget, seriesOps } from '../data/budget'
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
  BUILD_CATEGORY,
  parseRates,
  parseScope,
  rateAt,
  renewals,
  cancelPlan,
  cancelText,
  deleteBuildText,
  ledgerSortValue,
  pastPayments,
  buildLabel,
  yearRows,
  type YearRow,
  scopeContainers,
  trackedHours,
  yearOf,
  yearTotals,
  yearsWithData,
  type LabourMonth,
  type LedgerGroup,
  type Renewal,
  type RenewalMode,
  lastUsedCategory,
} from '../lib/budget'
import { formatDuration, formatLabourHours, formatMoney } from '../lib/format'
import {
  parseSeries,
  planConvert,
  planSplit,
  seriesKey,
  seriesUpcoming,
  unpaid,
  withProjections,
  WINDOW_DAYS,
  type Series,
} from '../lib/budgetSeries'
import { dayText, type DateFormat } from '../lib/settings'
import { toggleIn } from '../lib/persist'
import { undoStack } from '../lib/undo'
import type { Build, Expense } from '../lib/types'
import {
  Button,
  ConfirmDialog,
  DataTable,
  type DataColumn,
  IconButton,
  Menu,
  Popover,
  Select,
  StatusPill,
  TimeNav,
  showToast,
  type MenuItem,
} from './controls'
import {
  AdjustDialog,
  BuildDialog,
  ExpenseDialog,
  PaymentDialog,
  SplitDialog,
  SubscriptionDialog,
} from './BudgetDialogs'
import { SeriesRows, UpcomingRows, type SeriesActions, type UpRow } from './BudgetSeries'
import { AddExpenseMenu } from './BudgetAdd'
import { Caret, Download, Ellipsis, Plus, Repeat } from './icons'
import { downloadCsv } from './ReportsCard'
import { PageHeader } from './PageHeader'
import { SortHeader, useTableSort } from './controls/DataTable'
import { sortRows } from '../lib/table'
import { useCategories } from './useCategories'

const SOURCE = { recorded: 'Recorded', auto: 'Automatic', adjusted: 'Adjusted' } as const
const MS_HOUR = 3_600_000

const Money = ({ cents, currency = 'EUR' }: { cents: number; currency?: string }) => (
  <>{formatMoney(cents, currency)}</>
)
const Dot = ({ c }: { c: string }) => <span className={`bd-dot ${categoryClass(c)}`} aria-hidden />
/** Months of `year` without a payment in this series: what "Add payment" may pick. */
function freeMonths(s: Series, rows: Expense[], year: number): string[] {
  const have = new Set(
    rows
      .filter((e) => e.series_id === s.id && e.deleted_at === null && e.provenance !== 'extra')
      .map((e) => e.period),
  )
  const out: string[] = []
  for (let m = 1; m <= 12; m++) {
    const p = `${year}-${String(m).padStart(2, '0')}`
    if (!have.has(p) && p >= s.anchor.slice(0, 7)) out.push(p)
  }
  return out
}
const monthYear = (month: string) => `${monthLabel(month)} ${month.slice(0, 4)}`

/** A subscription about to be cancelled: a repeating expense or a monthly series. */
type Cancelling = { kind: 'expense'; expense: Expense } | { kind: 'series'; series: Series }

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
  const expenses = useTable('expenses')
  const builds = useTable('builds')
  const stored = useTable('budget_settings')
  const now = useNow(60_000)
  const tz = settings.timeZone
  const today = dayIn(now, tz)
  const thisYear = yearOf(today)
  const [year, setYear] = useState(thisYear)
  const categories = useCategories()
  // Labour first, as computed; then the chosen categories. There is no Other (screens §6).
  const cats = useMemo(() => ['Labour', ...categories], [categories])
  const [category, setCategory] = useState('All')
  const [editing, setEditing] = useState<Editing>(null)
  const [adjusting, setAdjusting] = useState<LabourMonth | null>(null)
  const [cancelling, setCancelling] = useState<Cancelling | null>(null)
  const [past, setPast] = useState<Expense | null>(null)
  const [partOf, setPartOf] = useState<string | null>(null)

  const rates = useMemo(() => parseRates(stored.find((s) => s.id === RATE_KEY)), [stored])
  const chosen = useMemo(() => parseScope(stored.find((s) => s.id === SCOPE_KEY)), [stored])
  const scope = useMemo(() => scopeContainers(containers, chosen), [containers, chosen])
  const tracked = useMemo(
    () => trackedHours(entries, items, scope, now, rates, tz),
    [entries, items, scope, now, rates, tz],
  )
  // Monthly subscriptions: stored payments plus projected planned months (never persisted).
  const series = useMemo(() => parseSeries(stored), [stored])
  const all = useMemo(
    () => withProjections(expenses, series, Math.max(thisYear + 1, year)),
    [expenses, series, thisYear, year],
  )
  const labour = useMemo(
    () => labourMonths(year, { expenses: all, tracked, rates }),
    [year, all, tracked, rates],
  )
  const totals = useMemo(() => yearTotals(year, all, labour), [year, all, labour])
  const years = useMemo(
    () => yearsWithData(all, tracked, thisYear, year),
    [all, tracked, thisYear, year],
  )
  const groups = useMemo(
    () => ledger(all, builds, year, category, series),
    [all, builds, year, category, series],
  )
  const upcoming = useMemo(() => {
    const keys = new Set(series.map(seriesKey))
    const rows: UpRow[] = [
      ...seriesUpcoming(all, series, today).map((up) => ({
        kind: 'series' as const,
        key: `s:${up.series.id}`,
        due: up.due,
        within: up.within,
        up,
      })),
      ...renewals(all, today, keys).map((r) => ({
        kind: 'renewal' as const,
        key: `r:${r.last.id}`,
        due: r.due,
        within: daysBetween(today, r.due) <= WINDOW_DAYS,
        r,
      })),
    ]
    return rows
      .filter(
        (r) =>
          category === 'All' || (r.kind === 'series' ? r.up.category : r.r.category) === category,
      )
      .sort((a, b) => a.due.localeCompare(b.due))
  }, [all, series, today, category])
  const byYear = useMemo(
    () =>
      [...years]
        .reverse()
        .map((y) => ({
          year: y,
          totals: yearTotals(y, all, labourMonths(y, { expenses: all, tracked, rates }), 'paid'),
        }))
        // a future year that only holds planned projections has nothing recorded to compare yet
        .filter(
          (r) => r.year <= thisYear || r.year === year || cats.some((c) => (r.totals[c] ?? 0) > 0),
        ),
    [years, all, tracked, rates, thisYear, year, cats],
  )
  const [pay, setPay] = useState<{
    series: Series
    payment: Expense | null
    mode: 'edit' | 'add' | 'extra'
  } | null>(null)
  const [sub, setSub] = useState<Series | null>(null)
  const [splitting, setSplitting] = useState<{ aggregate: Expense; day: number } | null>(null)
  const plan = useMemo(() => {
    if (!splitting) return null
    const p = planSplit(splitting.aggregate, all, series, today, { day: splitting.day })
    return 'error' in p ? null : p
  }, [splitting, all, series, today])

  const showLabour = category === 'All' || category === 'Labour'
  const showLedger = category !== 'Labour'
  const defaultDate = year === thisYear ? today : `${year}-01-01`

  function removeExpense(e: Expense) {
    void budget.remove(e.id)
    undoStack.push(
      `Deleted ${e.name}`,
      async () => {
        await budget.restore(e.id)
      },
      true,
    )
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
  const pushUndo = (label: string, undo: (() => Promise<void>) | null) => {
    if (undo) undoStack.push(label, undo)
  }
  /** What the Cancel subscription dialog says and does for the row that was picked. */
  const cancel = useMemo(() => {
    if (!cancelling) return null
    if (cancelling.kind === 'expense') {
      const plan = cancelPlan(expenses, cancelling.expense, today)
      return {
        name: plan.name,
        dates: plan.nextDue ? [plan.nextDue] : [],
        apply: async () => await budget.cancelRepeat(plan),
      }
    }
    const s = cancelling.series
    const future = all
      .filter((e) => e.series_id === s.id && unpaid(e) && e.date > today)
      .map((e) => e.date)
      .sort()
    return {
      name: s.name,
      dates: future,
      apply: async () => await seriesOps.stop(s, today),
    }
  }, [cancelling, expenses, all, today])
  const seriesActions: SeriesActions = {
    edit: (s, e) => setPay({ series: s, payment: e, mode: 'edit' }),
    pay: (s, e) =>
      void seriesOps.markPaid(s, e, today).then((u) => pushUndo('Payment recorded', u)),
    skip: (s, e, on) =>
      void seriesOps.skip(s, e, on).then((u) => pushUndo(on ? 'Payment skipped' : 'Restored', u)),
    remove: (s, e) =>
      void seriesOps
        .remove(s, e)
        .then((u) => pushUndo(`Deleted ${monthYear((e.period ?? e.date).slice(0, 7))}`, u)),
    add: (s) => setPay({ series: s, payment: null, mode: 'add' }),
    menu: () => undefined,
    groupMenu: () => undefined,
  }
  function startSplit(e: Expense) {
    const p = planSplit(e, all, series, today)
    if ('error' in p) showToast({ text: p.error, tone: 'error' })
    else setSplitting({ aggregate: e, day: 1 })
  }
  /** Expenses that already repeat monthly become one subscription (owner-triggered). */
  function startConvert(e: Expense) {
    const key = `${e.category}|${e.name}`.toLowerCase()
    const same = expenses.filter(
      (x) =>
        x.deleted_at === null &&
        !x.series_id &&
        x.repeat === 'monthly' &&
        `${x.category}|${x.name}`.toLowerCase() === key,
    )
    const plan = planConvert(same, series)
    if ('error' in plan) {
      showToast({ text: plan.error, tone: 'error' })
      return
    }
    void seriesOps.convert(plan).then((u) => pushUndo(`Made ${e.name} a subscription`, u))
  }
  function resetMonth(m: LabourMonth) {
    if (!m.adjustId) return
    const id = m.adjustId
    void budget.remove(id)
    undoStack.push(
      `Reset ${monthYear(m.month)}`,
      async () => {
        await budget.restore(id)
      },
      true,
    )
  }
  const exportCsv = () =>
    downloadCsv(`budget-${year}.csv`, budgetCsv(category, groups, showLabour ? labour : []))

  const total = cats.reduce((s, c) => s + (totals[c] ?? 0), 0)

  // The page toolbar (design-r8 B): the year's TimeNav and the category filter left; the
  // labour rate and Export right. The same frame on phones.
  const first = years[0] ?? thisYear
  const last = Math.max(thisYear, years.at(-1) ?? thisYear)
  const timeNav = (
    <TimeNav
      label={String(year)}
      todayLabel="This year"
      isCurrent={year === thisYear}
      onPrev={() => setYear(Math.max(first, year - 1))}
      onNext={() => setYear(Math.min(last, year + 1))}
      onToday={() => setYear(thisYear)}
      prevLabel="Previous year"
      nextLabel="Next year"
      canPrev={year > first}
      canNext={year < last}
      picker={(close) => (
        <div className="bd-years" role="listbox" aria-label="Year">
          {Array.from({ length: last - first + 1 }, (_, i) => last - i).map((y) => (
            <button
              key={y}
              type="button"
              role="option"
              aria-selected={y === year}
              className={`cm-item${y === year ? ' cur' : ''}`}
              onClick={() => {
                close()
                setYear(y)
              }}
            >
              <span className="cm-label">{y}</span>
            </button>
          ))}
        </div>
      )}
    />
  )
  const filters = mobile ? (
    <Select
      label="Category"
      hideLabel
      value={category}
      options={['All', ...cats].map((c) => ({ value: c, label: c === 'All' ? 'All costs' : c }))}
      onChange={setCategory}
      className="bd-catsel"
    />
  ) : (
    <div className="bd-chips" role="group" aria-label="Category">
      {['All', ...cats].map((c) => (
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
  )
  const barActions = (
    <>
      {!mobile && <RateLink rate={rateAt(rates, today)} />}
      {!mobile && (
        <IconButton label="Export CSV" icon={<Download size={16} />} onClick={exportCsv} />
      )}
      {showLedger && (
        <AddExpenseMenu
          onExpense={() =>
            setEditing({ kind: 'expense', expense: null, preset: lastUsedCategory(expenses) })
          }
          onBuild={
            categories.includes(BUILD_CATEGORY)
              ? () => setEditing({ kind: 'build', build: null })
              : undefined
          }
        />
      )}
    </>
  )

  return (
    <div className="bd">
      <PageHeader time={timeNav} filters={filters} actions={barActions} />
      <Sticky>
        {mobile ? (
          <div className="bd-line">
            <span>{year} total</span>
            <span className="bd-num">
              <Money cents={total} />
            </span>
            <span className="spacer" />
            <RateLink rate={rateAt(rates, today)} />
          </div>
        ) : (
          <Kpis cats={cats} year={year} totals={totals} total={total} />
        )}
        <StackBar cats={cats} year={year} totals={totals} total={total} />
      </Sticky>
      {mobile && <Kpis cats={cats} year={year} totals={totals} total={total} noTotal />}

      {showLabour && (
        <LabourMatrix months={labour} today={today} onAdjust={setAdjusting} onReset={resetMonth} />
      )}

      {showLedger && (
        <Upcoming
          rows={upcoming}
          today={today}
          format={settings.dateFormat}
          actions={seriesActions}
          onRenew={renew}
          onEdit={(expense) => setEditing({ kind: 'expense', expense })}
          onStop={(r) => setCancelling({ kind: 'expense', expense: r.last })}
          onSubscription={setSub}
          onStopSeries={(series) => setCancelling({ kind: 'series', series })}
        />
      )}

      <div className="bd-cols">
        {showLedger && (
          <Expenses
            year={year}
            groups={groups}
            today={today}
            all={all}
            actions={seriesActions}
            onPayment={(series, mode) => setPay({ series, payment: null, mode })}
            onSubscription={setSub}
            onSplit={startSplit}
            onConvert={startConvert}
            categories={categories.filter((c) => category === 'All' || category === c)}
            onEdit={(expense) => setEditing({ kind: 'expense', expense })}
            onEditBuild={(build) => setEditing({ kind: 'build', build })}
            onDelete={removeExpense}
            onCancel={(expense) => setCancelling({ kind: 'expense', expense })}
            onCancelSeries={(series) => setCancelling({ kind: 'series', series })}
            expenses={expenses}
            past={past}
            onPast={setPast}
            onAddPart={setPartOf}
          />
        )}
        <div className="bd-right">
          <YearComparison
            categories={categories}
            rows={byYear}
            thisYear={thisYear}
            onPick={setYear}
          />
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
        <BuildDialog
          build={editing.build}
          date={defaultDate}
          onClose={() => setEditing(null)}
          onSaved={(b) => setPartOf(b.id)}
        />
      )}
      {partOf && (
        <ExpenseDialog
          expense={null}
          presetBuild={partOf}
          date={defaultDate}
          builds={builds}
          onClose={() => setPartOf(null)}
        />
      )}
      {cancelling && cancel && (
        <ConfirmDialog
          title={`Cancel ${cancel.name}?`}
          message={cancelText(cancel.name, cancel.dates)}
          confirmLabel="Cancel subscription"
          cancelLabel="Keep"
          danger
          onCancel={() => setCancelling(null)}
          onConfirm={() => {
            const name = cancel.name
            setCancelling(null)
            void cancel.apply().then((u) => undoStack.push(`Cancelled ${name}`, u, true))
          }}
        />
      )}
      {adjusting && <AdjustDialog m={adjusting} onClose={() => setAdjusting(null)} />}
      {pay && (
        <PaymentDialog
          series={pay.series}
          payment={pay.payment}
          mode={pay.mode}
          year={year}
          today={today}
          free={freeMonths(pay.series, all, year)}
          onDone={pushUndo}
          onClose={() => setPay(null)}
        />
      )}
      {sub && (
        <SubscriptionDialog
          series={sub}
          fromPeriod={today.slice(0, 7)}
          onDone={(label, undo) => {
            pushUndo(label, undo)
            setSub(null)
          }}
          onClose={() => setSub(null)}
        />
      )}
      {splitting && plan && (
        <SplitDialog
          plan={plan}
          day={splitting.day}
          format={settings.dateFormat}
          onDay={(day) => setSplitting({ ...splitting, day })}
          onClose={() => setSplitting(null)}
          onConfirm={async () => {
            const undo = await seriesOps.split(plan)
            pushUndo('Split into monthly payments', undo)
          }}
        />
      )}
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
      Labour rate · {formatMoney(rate)}/h
    </button>
  )
}

const share = (v: number, total: number) => (total > 0 ? `${Math.round((v / total) * 100)}%` : '')

function Kpis({
  cats,
  year,
  totals,
  total,
  noTotal = false,
}: {
  cats: string[]
  year: number
  totals: Record<string, number>
  total: number
  /** Phones already show the year total in the sticky line above. */
  noTotal?: boolean
}) {
  return (
    <div className="bd-kpis">
      {!noTotal && (
        <div className="bd-kpi bd-kpi-total">
          <span className="bd-kl">{year} total</span>
          <span className="bd-kv">
            <Money cents={total} />
          </span>
        </div>
      )}
      {cats.map((c) => (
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
  cats,
  year,
  totals,
  total,
}: {
  cats: string[]
  year: number
  totals: Record<string, number>
  total: number
}) {
  const parts = cats.map((c) => [c, totals[c] ?? 0] as const).filter(([, v]) => v > 0)
  const pct = (c: string) => share(totals[c] ?? 0, total) || '0%'
  return (
    <div
      className="bd-stack"
      role="img"
      aria-label={`${year} by category: ${cats.map((c) => `${c} ${pct(c)}`).join(', ')}`}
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
  months,
  today,
  onAdjust,
  onReset,
}: {
  months: LabourMonth[]
  today: string
  onAdjust: (m: LabourMonth) => void
  onReset: (m: LabourMonth) => void
}) {
  const mobile = useIsMobile()
  const [open, setOpen] = useState<{ month: string; el: HTMLElement } | null>(null)
  const current = today.slice(0, 7)
  const hours = months.reduce((s, m) => s + m.hours, 0)
  const cost = months.reduce((s, m) => s + m.amount, 0)
  const shown = open ? months.find((m) => m.month === open.month) : undefined

  const pick = (m: LabourMonth, el: HTMLElement) =>
    setOpen(open?.month === m.month ? null : { month: m.month, el })
  return (
    <section className="bd-card bd-labour" aria-label="Labour by month">
      <h2 className="bd-h">
        <Dot c="Labour" /> Labour by month
      </h2>
      {mobile ? (
        <LabourRows
          months={months.filter((m) => m.month <= current || !empty(m))}
          current={current}
          open={open?.month}
          onPick={pick}
        />
      ) : (
        <div className="bd-scroll">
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
                    className={`r${m.month === current ? ' now cur' : ''}`}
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
                    className={`r bd-num${open?.month === m.month ? ' on' : ''}${m.month === current ? ' cur' : ''}`}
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
                    className={`r bd-num${open?.month === m.month ? ' on' : ''}${m.month === current ? ' cur' : ''}`}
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
      )}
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

const empty = (m: LabourMonth) => m.hours === 0 && m.amount === 0

/** Phones: a month per row, hours and cost beside it, the year's total last. */
function LabourRows({
  months,
  current,
  open,
  onPick,
}: {
  months: LabourMonth[]
  current: string
  open: string | undefined
  onPick: (m: LabourMonth, el: HTMLElement) => void
}) {
  return (
    <table className="bd-lrows">
      <thead>
        <tr>
          <th scope="col">Month</th>
          <th scope="col" className="r">
            Hours
          </th>
          <th scope="col" className="r">
            Cost
          </th>
        </tr>
      </thead>
      <tbody>
        {months.map((m) => (
          <tr
            key={m.month}
            className={m.month === current ? 'cur' : undefined}
            aria-current={m.month === current ? 'date' : undefined}
            onClick={(e) => onPick(m, e.currentTarget)}
          >
            <th scope="row">
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={open === m.month}
                aria-label={`${monthYear(m.month)} details`}
              >
                {monthYear(m.month).split(' ')[0]}
              </button>
            </th>
            <td className="r bd-num">{empty(m) ? '–' : formatLabourHours(m.hours)}</td>
            <td className="r bd-num">
              {empty(m) ? '–' : <Money cents={m.amount} />}
              {m.source === 'adjusted' && (
                <span className="bd-adj" title="Adjusted by hand" aria-label="Adjusted" />
              )}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td className="r bd-num">{formatLabourHours(months.reduce((s, m) => s + m.hours, 0))}</td>
          <td className="r bd-num">
            <Money cents={months.reduce((s, m) => s + m.amount, 0)} />
          </td>
        </tr>
      </tfoot>
    </table>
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
  today,
  all,
  actions,
  onPayment,
  onSubscription,
  onSplit,
  onConvert,
  groups,
  categories,
  onEdit,
  onEditBuild,
  onDelete,
  onCancel,
  onCancelSeries,
  expenses,
  past,
  onPast,
  onAddPart,
}: {
  year: number
  today: string
  all: Expense[]
  actions: SeriesActions
  onPayment: (s: Series, mode: 'add' | 'extra') => void
  onSubscription: (s: Series) => void
  onSplit: (e: Expense) => void
  onConvert: (e: Expense) => void
  groups: LedgerGroup[]
  categories: readonly string[]
  onEdit: (e: Expense) => void
  onEditBuild: (b: Build) => void
  onDelete: (e: Expense) => void
  onCancel: (e: Expense) => void
  onCancelSeries: (s: Series) => void
  expenses: Expense[]
  past: Expense | null
  onPast: (e: Expense | null) => void
  onAddPart: (buildId: string) => void
}) {
  const format = useDateFormat()
  const [sort, setSort] = useTableSort('budget-ledger')
  // Phones keep Name and Amount; date and status are in the Edit dialog.
  const compact = useIsMobile()
  const [open, setOpen] = usePersisted<string[]>('block.budget.builds.open', [])
  const [menu, setMenu] = useState<{ items: MenuItem[]; el: HTMLElement; label: string } | null>(
    null,
  )
  const [deleting, setDeleting] = useState<Build | null>(null)
  const catOf = (g: LedgerGroup) =>
    g.build ? BUILD_CATEGORY : (g.series?.category ?? g.rows[0]!.category)
  // A category without rows that year shows no group shell; the heading's Add expense adds.
  const shown = categories.filter((c) => groups.some((g) => catOf(g) === c))

  const rowMenu = (e: Expense, el: HTMLElement) =>
    setMenu({
      el,
      label: `Actions for ${e.name}`,
      items: [
        { label: 'Edit', onClick: () => onEdit(e) },
        { label: 'Duplicate', onClick: () => void budget.duplicate(e) },
        ...(e.repeat === 'yearly' && !e.series_id
          ? [{ label: 'Split into monthly payments…', onClick: () => onSplit(e) }]
          : []),
        ...(e.repeat === 'monthly' && !e.series_id
          ? [{ label: 'Make a monthly subscription', onClick: () => onConvert(e) }]
          : []),
        ...(e.repeat !== 'none'
          ? [{ label: 'Cancel subscription', onClick: () => onCancel(e) }]
          : []),
        ...(pastPayments(expenses, e).length > 1
          ? [{ label: 'Edit past payments', onClick: () => onPast(e) }]
          : []),
        { label: 'Delete', danger: true, onClick: () => onDelete(e) },
      ],
    })
  const occMenu = (s: Series, e: Expense, el: HTMLElement) =>
    setMenu({
      el,
      label: `Actions for ${monthLabel((e.period ?? e.date).slice(0, 7))}`,
      items: [
        { label: 'Edit payment', onClick: () => actions.edit(s, e) },
        ...(e.status === 'planned' && e.state !== 'skipped'
          ? [{ label: 'Mark paid', onClick: () => actions.pay(s, e) }]
          : []),
        e.state === 'skipped'
          ? { label: 'Restore payment', onClick: () => actions.skip(s, e, false) }
          : { label: 'Skip this month', onClick: () => actions.skip(s, e, true) },
        { label: 'Delete payment', danger: true, onClick: () => actions.remove(s, e) },
      ],
    })
  const groupMenu = (s: Series, rows: Expense[], el: HTMLElement) =>
    setMenu({
      el,
      label: `Actions for ${s.name}`,
      items: [
        { label: 'Edit subscription', onClick: () => onSubscription(s) },
        { label: 'Add payment', onClick: () => onPayment(s, 'add') },
        { label: 'Add extra charge', onClick: () => onPayment(s, 'extra') },
        ...(rows[0] && pastPayments(expenses, rows[0]).length > 1
          ? [{ label: 'Edit past payments', onClick: () => onPast(rows[0]!) }]
          : []),
        { label: 'Cancel subscription', onClick: () => onCancelSeries(s) },
      ],
    })
  const withMenus: SeriesActions = {
    ...actions,
    menu: occMenu,
    groupMenu: (s, rows, el) => groupMenu(s, rows, el),
  }
  const buildMenu = (b: Build, el: HTMLElement) =>
    setMenu({
      el,
      label: `Actions for ${b.name}`,
      items: [
        { label: 'Add part', onClick: () => onAddPart(b.id) },
        { label: 'Edit build', onClick: () => onEditBuild(b) },
        { label: 'Delete build', danger: true, onClick: () => setDeleting(b) },
      ],
    })

  return (
    <section className="bd-card bd-expenses" aria-label="Expenses">
      <div className="bd-hrow">
        <h2 className="bd-h">{past ? `${past.name} · all years` : 'Expenses'}</h2>
        {past && <Button onClick={() => onPast(null)}>Back to expenses</Button>}
      </div>
      {past && <PastPayments rows={pastPayments(expenses, past)} format={format} onEdit={onEdit} />}
      {!past && shown.length === 0 && <p className="bd-empty">No expenses in {year}</p>}
      <div className="bd-tscroll" hidden={!!past || shown.length === 0}>
        <table className="bd-table bd-ledger">
          <colgroup>
            <col />
            {!compact && <col className="w-112" />}
            {!compact && <col className="w-96" />}
            {/* phones give the name the room short amounts leave */}
            <col className={compact ? 'w-72' : 'w-104'} />
            <col className="w-40" />
          </colgroup>
          <thead>
            <tr>
              <SortHeader label="Name" field="name" kind="text" sort={sort} onSort={setSort} />
              {!compact && (
                <SortHeader label="Date" field="date" kind="date" sort={sort} onSort={setSort} />
              )}
              {!compact && (
                <SortHeader
                  label="Status"
                  field="status"
                  kind="text"
                  sort={sort}
                  onSort={setSort}
                  className="c"
                />
              )}
              <SortHeader
                label="Amount"
                field="amount"
                kind="number"
                sort={sort}
                onSort={setSort}
              />
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          {shown.map((c) => {
            const gs = sortRows(
              groups.filter((g) => catOf(g) === c),
              sort,
              ledgerSortValue,
            )
            const count = gs.reduce((s, g) => s + g.rows.length, 0)
            const sum = gs.reduce(
              (s, g) =>
                s +
                (g.build || (g.series?.currency ?? g.rows[0]!.currency) === 'EUR' ? g.subtotal : 0),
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
                      onAddPart={onAddPart}
                      onRowMenu={rowMenu}
                      onBuildMenu={buildMenu}
                    />
                  ) : g.series ? (
                    <SeriesRows
                      key={g.series.id}
                      g={g}
                      series={g.series}
                      today={today}
                      year={year}
                      format={format}
                      compact={compact}
                      open={open.includes(g.series.id)}
                      onToggle={() => setOpen(toggleIn(open, g.series!.id))}
                      actions={withMenus}
                      evidence={all.filter(
                        (e) =>
                          e.state === 'superseded' &&
                          e.deleted_at === null &&
                          seriesKey(e) === seriesKey(g.series!) &&
                          e.date.slice(0, 4) === String(year),
                      )}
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
          message={deleteBuildText(
            expenses.filter((e) => e.build_id === deleting.id && e.deleted_at === null).length,
          )}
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
  onAddPart,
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
  onAddPart: (buildId: string) => void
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
                  <span className="bd-sub">
                    {dayText(b.date, format)} · {buildLabel(g.rows.length)}
                  </span>
                </>
              ) : (
                b.name
              )}
            </button>
            {!compact && (
              <span className="bd-count bd-buildlabel">{buildLabel(g.rows.length)}</span>
            )}
            {!compact && (
              <Button
                variant="ghost"
                icon={<Plus size={14} />}
                className="bd-addpart"
                onClick={(ev) => {
                  ev.stopPropagation()
                  onAddPart(b.id)
                }}
              >
                Add part
              </Button>
            )}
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

const upSortValue = (r: UpRow, key: string): string | number =>
  key === 'name'
    ? r.kind === 'series'
      ? r.up.name
      : r.r.name
    : key === 'due'
      ? r.due
      : r.kind === 'series'
        ? r.up.amount
        : r.r.amount

function Upcoming({
  rows,
  today,
  format,
  actions,
  onRenew,
  onEdit,
  onStop,
  onSubscription,
  onStopSeries,
}: {
  rows: UpRow[]
  today: string
  format: DateFormat
  actions: SeriesActions
  onRenew: (r: Renewal, mode: RenewalMode) => void
  onEdit: (e: Expense) => void
  onStop: (r: Renewal) => void
  onSubscription: (s: Series) => void
  onStopSeries: (s: Series) => void
}) {
  // Phones show Name | Due | Amount; the rest of the columns and Mark paid move to the menu.
  const compact = useIsMobile()
  const [all, setAll] = useState(false)
  const [menu, setMenu] = useState<{ row: UpRow; el: HTMLElement } | null>(null)
  const [sort, setSort] = useTableSort('budget-upcoming')
  const shown = sortRows(
    rows.filter((r) => all || r.within),
    sort,
    upSortValue,
  )
  const hidden = rows.length - rows.filter((r) => r.within).length
  const items = (row: UpRow): MenuItem[] => {
    if (row.kind === 'series') {
      const first = row.up.first
      return [
        ...(first
          ? [
              { label: 'Mark paid', onClick: () => actions.pay(row.up.series, first) },
              { label: 'Edit payment', onClick: () => actions.edit(row.up.series, first) },
              { label: 'Skip this month', onClick: () => actions.skip(row.up.series, first, true) },
            ]
          : []),
        { label: 'Edit subscription', onClick: () => onSubscription(row.up.series) },
        { label: 'Cancel subscription', onClick: () => onStopSeries(row.up.series) },
      ]
    }
    const r = row.r
    return [
      // Phones have no room for the Mark paid button; it leads the row menu there.
      ...(compact ? [{ label: 'Mark paid', onClick: () => onRenew(r, 'pay') }] : []),
      { label: 'Edit', onClick: () => onEdit(r.last) },
      ...(r.unpaid
        ? []
        : [{ label: 'Plan the next payment', onClick: () => onRenew(r, 'schedule') }]),
      { label: 'Cancel subscription', onClick: () => onStop(r) },
    ]
  }
  return (
    <section className="bd-card bd-renewals" aria-label="Upcoming payments">
      <h2 className="bd-h">Upcoming payments</h2>
      {shown.length === 0 && <p className="bd-empty">Nothing due in the next 30 days</p>}
      {shown.length > 0 && (
        <table className="bd-table bd-upt">
          <colgroup>
            <col className="up-name" />
            <col className="up-due" />
            {!compact && <col className="up-when" />}
            <col className="up-amount" />
            {!compact && <col className="up-freq" />}
            <col className={compact ? 'w-44' : 'w-136'} />
          </colgroup>
          <thead>
            <tr>
              <SortHeader label="Name" field="name" kind="text" sort={sort} onSort={setSort} />
              <SortHeader
                label={compact ? 'Due' : 'Due date'}
                field="due"
                kind="date"
                sort={sort}
                onSort={setSort}
              />
              {!compact && <th scope="col">When</th>}
              <SortHeader
                label="Amount"
                field="amount"
                kind="number"
                sort={sort}
                onSort={setSort}
              />
              {!compact && <th scope="col">Frequency</th>}
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <UpcomingRows
              rows={shown}
              today={today}
              format={format}
              compact={compact}
              onPay={actions.pay}
              onRenewal={(r) => onRenew(r, 'pay')}
              onMenu={(row, el) => setMenu({ row, el })}
              actions={actions}
            />
          </tbody>
        </table>
      )}
      {(hidden > 0 || all) && (
        <Button variant="ghost" onClick={() => setAll(!all)}>
          {all ? 'Show only the next 30 days' : 'Show all subscriptions'}
        </Button>
      )}
      {menu && (
        <Menu
          label={`Actions for ${menu.row.kind === 'series' ? menu.row.up.name : menu.row.r.name}`}
          items={items(menu.row)}
          anchor={{ current: menu.el }}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  )
}

const SHORT: Record<string, string> = { Hardware: 'HW', Software: 'SW' }

function YearComparison({
  rows,
  categories,
  thisYear,
  onPick,
}: {
  categories: string[]
  rows: { year: number; totals: Record<string, number> }[]
  thisYear: number
  onPick: (y: number) => void
}) {
  const data = useMemo(() => yearRows(rows, categories), [rows, categories])
  // Phones narrow the headers to fit 375px.
  const compact = useIsMobile()
  const col = (key: string, label: string, value: (r: YearRow) => number): DataColumn<YearRow> => ({
    key,
    label: compact ? (SHORT[label] ?? label) : label,
    kind: 'number',
    value,
    render: (r) => <Money cents={value(r)} />,
  })
  const columns: DataColumn<YearRow>[] = [
    {
      key: 'year',
      label: 'Year',
      kind: 'number',
      value: (r) => r.year,
      render: (r) => (r.year === null ? r.label : <span className="bd-yearcell">{r.label}</span>),
    },
    ...[...categories]
      .reverse()
      .concat('Labour')
      .map((c) => {
        const lower = c.toLowerCase()
        const twin = categories.some((o) => o < c && o.toLowerCase() === lower)
        return col(twin ? c : lower, c, (r) => r.amounts[c]!)
      }),
    col('total', 'Total', (r) => r.total),
  ]
  return (
    <section className="bd-card bd-yoy" aria-label="By year">
      <h2 className="bd-h">By year</h2>
      <DataTable
        id="budget-years"
        label="By year"
        columns={columns}
        rows={data}
        rowKey={(r) => r.key}
        isTotal={(r) => r.year === null}
        isCurrent={(r) => r.year === thisYear}
        defaultSort={{ key: 'year', dir: 'desc' }}
        onRowClick={(r) => r.year !== null && onPick(r.year)}
      />
    </section>
  )
}

/** All payments of one subscription, every year: editing one updates that year's totals. */
function PastPayments({
  rows,
  format,
  onEdit,
}: {
  rows: Expense[]
  format: DateFormat
  onEdit: (e: Expense) => void
}) {
  type Row = Expense | { id: 'total'; total: number }
  const isTotal = (r: Row): r is { id: 'total'; total: number } => r.id === 'total'
  const sum = rows.filter((e) => e.currency === 'EUR').reduce((s, e) => s + e.amount, 0)
  const data: Row[] = [...rows, { id: 'total', total: sum }]
  const columns: DataColumn<Row>[] = [
    {
      key: 'date',
      label: 'Date',
      kind: 'date',
      value: (r) => (isTotal(r) ? '' : r.date),
      render: (r) => (isTotal(r) ? 'All years' : dayText(r.date, format)),
    },
    {
      key: 'status',
      label: 'Status',
      kind: 'text',
      value: (r) => (isTotal(r) ? '' : r.status),
      render: (r) =>
        isTotal(r) ? null : r.status === 'paid' ? (
          <StatusPill status="complete" label="Paid" />
        ) : (
          <StatusPill status="todo" label="Planned" />
        ),
    },
    {
      key: 'amount',
      label: 'Amount',
      kind: 'number',
      value: (r) => (isTotal(r) ? r.total : r.amount),
      render: (r) =>
        isTotal(r) ? <Money cents={r.total} /> : <Money cents={r.amount} currency={r.currency} />,
    },
  ]
  return (
    <DataTable
      id="budget-past"
      label="Past payments"
      columns={columns}
      rows={data}
      rowKey={(r) => r.id}
      isTotal={isTotal}
      defaultSort={{ key: 'date', dir: 'desc' }}
      onRowClick={(r) => !isTotal(r) && onEdit(r)}
    />
  )
}
