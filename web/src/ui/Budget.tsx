import { createContext, useContext, useMemo, useState, type KeyboardEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useContainers, useEntries, useIsMobile, useItems, useNow } from '../app'
import { db } from '../data/db'
import { budget } from '../data/budget'
import {
  RATE_KEY,
  SCOPE_KEY,
  addPeriod,
  budgetCsv,
  buildParents,
  categoriesOf,
  categoryClass,
  labourMonths,
  ledger,
  madridDay,
  monthLabel,
  otherCurrencies,
  parseMoney,
  parseRates,
  parseScope,
  rateAt,
  relativeDue,
  renewals,
  scopeContainers,
  totalOf,
  trackedHours,
  yearOf,
  yearTotals,
  yearsWithData,
  type LabourMonth,
  type LedgerGroup,
  type Renewal,
  type RenewalMode,
} from '../lib/budget'
import {
  formatDuration,
  formatHoursExact,
  formatLabourHours,
  formatMoney,
  formatMoneyExact,
} from '../lib/format'
import { dayText, type DateFormat } from '../lib/settings'
import { useSettings } from '../data/settings'
import { undoStack } from '../lib/undo'
import type { Expense, ExpenseRepeat } from '../lib/types'
import { Modal } from './Modal'
import { Popover } from './Popover'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Ellipsis,
  Pencil,
  Plus,
  Repeat,
  Trash2,
} from './icons'
import { downloadCsv } from './ReportsCard'

const SOURCE_LABEL = { recorded: 'Recorded', auto: 'Automatic', adjusted: 'Adjusted' } as const
const SHOWN = ['Labour', 'Software', 'Hardware']

/** Euro amount; the exact cents are in the tooltip when the rounded text hides them. */
function Money({ cents, currency = 'EUR' }: { cents: number; currency?: string }) {
  const exact = formatMoneyExact(cents, currency)
  const text = formatMoney(cents, currency)
  return (
    <span className="num" title={exact === text ? undefined : exact}>
      {text}
    </span>
  )
}

const DateFormatCtx = createContext<DateFormat>('iso')
/** A stored day in the date format of the settings (ISO by default). */
const Day = ({ d }: { d: string }) => <>{dayText(d, useContext(DateFormatCtx))}</>

const Dot = ({ c }: { c: string }) => <span className={`bg-dot ${categoryClass(c)}`} aria-hidden />

export function Budget({ onSettings }: { onSettings?: () => void }) {
  const containers = useContainers()
  const items = useItems()
  const entries = useEntries()
  const mobile = useIsMobile()
  const dateFormat = useSettings().dateFormat
  const expenses = useLiveQuery(() => db.expenses.toArray(), [], [] as Expense[])
  const settings = useLiveQuery(() => db.budget_settings.toArray(), [], [])
  const now = useNow(60_000)
  const today = madridDay(now)
  const thisYear = yearOf(today)
  const [year, setYear] = useState(thisYear)
  const [category, setCategory] = useState('All')
  const [editing, setEditing] = useState<Expense | { category: string } | null>(null)
  const [adjusting, setAdjusting] = useState<LabourMonth | null>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [adding, setAdding] = useState<string | null>(null)
  const [menu, setMenu] = useState(false)

  const rates = useMemo(() => parseRates(settings.find((s) => s.id === RATE_KEY)), [settings])
  const chosen = useMemo(() => parseScope(settings.find((s) => s.id === SCOPE_KEY)), [settings])
  const scope = useMemo(() => scopeContainers(containers, chosen), [containers, chosen])
  const tracked = useMemo(
    () => trackedHours(entries, items, scope, now, rates),
    [entries, items, scope, now, rates],
  )
  const labour = useMemo(
    () => labourMonths(year, { expenses, tracked, rates }),
    [year, expenses, tracked, rates],
  )
  const totals = useMemo(() => yearTotals(year, expenses, labour), [year, expenses, labour])
  const foreign = useMemo(() => otherCurrencies(year, expenses), [year, expenses])
  const years = useMemo(
    () => yearsWithData(expenses, tracked, thisYear, year),
    [expenses, tracked, thisYear, year],
  )
  const categories = useMemo(() => categoriesOf(expenses), [expenses])
  const groups = useMemo(() => ledger(expenses, year, category), [expenses, year, category])
  const due = useMemo(() => renewals(expenses, today), [expenses, today])
  const byYear = useMemo(
    () =>
      years.map((y) => ({
        year: y,
        totals: yearTotals(y, expenses, labourMonths(y, { expenses, tracked, rates })),
      })),
    [years, expenses, tracked, rates],
  )
  const columns = useMemo(() => {
    const seen = new Set(byYear.flatMap((r) => Object.keys(r.totals)))
    return categories.filter((c) => seen.has(c) || SHOWN.includes(c))
  }, [byYear, categories])

  const showLabour = category === 'All' || category === 'Labour'
  const showLedger = category !== 'Labour'
  const rate = rateAt(rates, today)

  function remove(e: Expense) {
    void budget.remove(e.id)
    undoStack.push(`Deleted ${e.name}`, async () => {
      await budget.restore(e.id)
    })
  }
  function toggle(id: string) {
    const next = new Set(open)
    if (!next.delete(id)) next.add(id)
    setOpen(next)
  }
  function exportCsv() {
    downloadCsv(`budget-${year}.csv`, budgetCsv(year, category, groups, showLabour ? labour : []))
  }
  async function renew(r: Renewal, mode: RenewalMode) {
    const before = r.last
    const added = await budget.renew(before, mode)
    if (!added) return
    undoStack.push(r.unpaid ? 'Recorded payment' : 'Added renewal', async () => {
      if (r.unpaid) await budget.edit(before.id, { status: 'planned' })
      else await budget.remove(added.id)
    })
  }
  function openSettings() {
    if (onSettings) onSettings()
    else window.dispatchEvent(new CustomEvent('block:go-settings', { detail: 'labour' }))
  }
  /** Inline add on the desktop, a bottom sheet on the phone. */
  function startAdd(c: string) {
    if (mobile) setEditing({ category: c })
    else setAdding(c)
  }

  // Expense groups by category: the three main ones always, others when they have rows.
  const byCategory = categories
    .filter((c) => c !== 'Labour' && (category === 'All' || category === c))
    .map((c) => ({
      category: c,
      groups: groups.filter((g) => (g.parent ?? g.rows[0]!).category === c),
    }))
    .filter((x) => x.groups.length || SHOWN.includes(x.category))
  const labourLedger = groups.filter((g) => (g.parent ?? g.rows[0]!).category === 'Labour')
  if (labourLedger.length) byCategory.unshift({ category: 'Labour', groups: labourLedger })

  return (
    <DateFormatCtx.Provider value={dateFormat}>
      <div className="reports budget">
        <div className="bg-wrap">
          <div className="bg-bar">
            <select
              className="bg-year"
              aria-label="Year"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
            {mobile ? (
              <select
                className="bg-year bg-catsel"
                aria-label="Category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {['All', ...categories].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            ) : (
              <div className="bg-cats" role="group" aria-label="Category">
                {['All', ...categories].map((c) => (
                  <button
                    key={c}
                    className={`rc-chip bg-chip${category === c ? ' on' : ''}`}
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
            {mobile ? (
              <span className="bg-more">
                <button
                  className="btn bg-quiet"
                  aria-label="More"
                  aria-haspopup="menu"
                  aria-expanded={menu}
                  onClick={() => setMenu(!menu)}
                >
                  <Ellipsis size={16} />
                </button>
                {menu && (
                  <Popover
                    label="Budget actions"
                    className="tp-menu"
                    onClose={() => setMenu(false)}
                  >
                    <div role="menu">
                      <button
                        className="pop-row"
                        role="menuitem"
                        onClick={() => {
                          setMenu(false)
                          exportCsv()
                        }}
                      >
                        <Download size={15} /> Export CSV
                      </button>
                    </div>
                  </Popover>
                )}
              </span>
            ) : (
              <button className="btn bg-quiet bg-csv" onClick={exportCsv} aria-label="Export CSV">
                <Download size={14} /> CSV
              </button>
            )}
            <span className="bg-rate-link">
              Rate {formatMoneyExact(rate)}/h ·{' '}
              <button className="link" onClick={openSettings}>
                Settings
              </button>
            </span>
          </div>

          <Overview year={year} totals={totals} foreign={foreign} />

          {due.length > 0 && <Renewals list={due} today={today} onRenew={renew} />}

          {showLabour && (
            <section className="bg-sec">
              <h3 className="bg-h">
                <Dot c="Labour" /> Labour {year}
              </h3>
              <div className="bg-table bg-labour" role="table" aria-label="Labour by month">
                <div className="bg-tr bg-th" role="row">
                  <span>Month</span>
                  <span className="num">Hours</span>
                  <span className="num">Cost</span>
                  <span>Source</span>
                  <span />
                </div>
                {labour.map((m) => (
                  <LabourRow
                    key={m.month}
                    m={m}
                    open={open.has(m.month)}
                    onToggle={() => toggle(m.month)}
                    onAdjust={() => setAdjusting(m)}
                  />
                ))}
                <div className="bg-tr bg-total" role="row">
                  <span>Total</span>
                  <span className="num">
                    {formatLabourHours(labour.reduce((s, m) => s + m.hours, 0))}
                  </span>
                  <Money cents={totals.Labour ?? 0} />
                  <span />
                  <span />
                </div>
              </div>
            </section>
          )}

          {showLedger && (
            <section className="bg-sec">
              <div className="bg-hrow">
                <h3 className="bg-h">Expenses {year}</h3>
                <button className="bg-addlink" onClick={() => setEditing({ category: 'Software' })}>
                  Add expense
                </button>
              </div>
              {byCategory.map(({ category: c, groups: gs }) => (
                <section key={c} className={`bg-group ${categoryClass(c)}`} aria-label={c}>
                  <div className="bg-tr bg-gh" role="row">
                    <span className="bg-name">
                      <Dot c={c} />
                      <span>{c}</span>
                      <span className="bg-count">{countRows(gs)}</span>
                    </span>
                    <span />
                    <span />
                    <Money
                      cents={gs.reduce(
                        (s, g) =>
                          s + ((g.parent ?? g.rows[0]!).currency === 'EUR' ? g.subtotal : 0),
                        0,
                      )}
                    />
                    <span />
                  </div>
                  <div className="bg-tr bg-th" role="row">
                    <span>Name</span>
                    <span>Date</span>
                    <span>Status</span>
                    <span className="num">Amount</span>
                    <span />
                  </div>
                  {gs.map((g) => (
                    <Group
                      key={g.parent?.id ?? g.rows[0]!.id}
                      g={g}
                      open={g.parent ? open.has(g.parent.id) : false}
                      onToggle={toggle}
                      onEdit={setEditing}
                      onDelete={remove}
                    />
                  ))}
                  {adding === c ? (
                    <InlineAdd
                      category={c}
                      date={year === thisYear ? today : `${year}-01-01`}
                      onDone={() => setAdding(null)}
                    />
                  ) : (
                    <button className="bg-tr bg-addrow" onClick={() => startAdd(c)}>
                      <span className="bg-name">
                        <Plus size={14} /> <span>Add expense</span>
                      </span>
                    </button>
                  )}
                </section>
              ))}
              {groups.length === 0 && <p className="bg-empty">Nothing in {year} yet.</p>}
            </section>
          )}

          <section className="bg-sec">
            <h3 className="bg-h">Year comparison</h3>
            <div
              className="bg-table bg-yoy"
              style={{ ['--ycols' as string]: columns.length }}
              role="table"
              aria-label="Year comparison"
            >
              <div className="bg-tr bg-th" role="row">
                <span>Year</span>
                {columns.map((c) => (
                  <span className="num bg-yh" key={c}>
                    <Dot c={c} />
                    {c}
                  </span>
                ))}
                <span className="num">Total</span>
              </div>
              {byYear.map((r) => (
                <button
                  key={r.year}
                  role="row"
                  className={`bg-tr bg-yrow${r.year === year ? ' on' : ''}`}
                  aria-label={`Show ${r.year}`}
                  onClick={() => setYear(r.year)}
                >
                  <span>{r.year}</span>
                  {columns.map((c) => (
                    <Money key={c} cents={r.totals[c] ?? 0} />
                  ))}
                  <Money cents={totalOf(r.totals)} />
                </button>
              ))}
              <div className="bg-tr bg-total" role="row">
                <span>All</span>
                {columns.map((c) => (
                  <Money key={c} cents={byYear.reduce((s, r) => s + (r.totals[c] ?? 0), 0)} />
                ))}
                <Money cents={byYear.reduce((s, r) => s + totalOf(r.totals), 0)} />
              </div>
            </div>
          </section>
        </div>

        {editing && (
          <ExpenseForm
            expense={'id' in editing ? editing : null}
            presetCategory={'id' in editing ? undefined : editing.category}
            year={year}
            today={today}
            sheet={mobile}
            categories={categories}
            expenses={expenses}
            onClose={() => setEditing(null)}
          />
        )}
        {adjusting && <AdjustForm m={adjusting} onClose={() => setAdjusting(null)} />}
      </div>
    </DateFormatCtx.Provider>
  )
}

function countRows(gs: LedgerGroup[]) {
  return gs.reduce((s, g) => s + (g.parent ? 1 : 0) + Math.max(g.rows.length, g.parent ? 0 : 1), 0)
}

/** KPI cards by category and the stacked bar of the year. */
function Overview({
  year,
  totals,
  foreign,
}: {
  year: number
  totals: Record<string, number>
  foreign: Record<string, number>
}) {
  const total = totalOf(totals)
  const main = ['Labour', 'Software', 'Hardware']
  const other = total - main.reduce((s, c) => s + (totals[c] ?? 0), 0)
  const share = (v: number) => (total > 0 ? `${Math.round((v / total) * 100)}%` : '0%')
  const parts = [...main.map((c) => [c, totals[c] ?? 0] as const), ['Other', other] as const]
  return (
    <>
      <div className="bg-kpis">
        <div className="bg-kpi strong">
          <span className="bg-kl">{year} total</span>
          <span className="bg-kv" title={formatMoneyExact(total)}>
            {formatMoney(total)}
          </span>
          <span className="bg-ks">All categories, EUR</span>
        </div>
        {parts
          .filter(([c, v]) => c !== 'Other' || v > 0)
          .map(([c, v]) => (
            <div className={`bg-kpi ${categoryClass(c)}`} key={c}>
              <span className="bg-kl">
                <Dot c={c} />
                {c}
              </span>
              <span className="bg-kv" title={formatMoneyExact(v)}>
                {formatMoney(v)}
              </span>
              <span className="bg-ks">{share(v)} of total</span>
            </div>
          ))}
      </div>
      <div
        className="bg-stack"
        role="img"
        aria-label={`${year} by category: ${parts.map(([c, v]) => `${c} ${share(v)}`).join(', ')}`}
      >
        {total > 0 ? (
          parts
            .filter(([, v]) => v > 0)
            .map(([c, v]) => (
              <span
                key={c}
                className={`bg-seg ${categoryClass(c)}`}
                style={{ flexGrow: v }}
                title={`${c} ${formatMoney(v)} (${share(v)})`}
              />
            ))
        ) : (
          <span className="bg-seg empty" style={{ flexGrow: 1 }} />
        )}
      </div>
      {Object.keys(foreign).length > 0 && (
        <p className="bg-foreign">
          Not in the euro totals:{' '}
          {Object.entries(foreign)
            .map(([cur, v]) => formatMoney(v, cur))
            .join(', ')}
        </p>
      )}
    </>
  )
}

function Renewals({
  list,
  today,
  onRenew,
}: {
  list: Renewal[]
  today: string
  onRenew: (r: Renewal, mode: RenewalMode) => void
}) {
  return (
    <section className="bg-sec">
      <h3 className="bg-h">Renewals due</h3>
      <div className="bg-table bg-renewals" role="table" aria-label="Renewals due">
        <div className="bg-tr bg-th" role="row">
          <span>Name</span>
          <span>Due</span>
          <span className="num">Amount</span>
          <span />
        </div>
        {list.map((r) => (
          <div className={`bg-tr bg-ren ${categoryClass(r.category)}`} role="row" key={r.last.id}>
            <span className="bg-name">
              <Dot c={r.category} />
              <span>{r.name}</span>
              <Repeat size={13} aria-label={`Repeats ${r.repeat}`} />
            </span>
            <span className={`bg-due${r.overdue ? ' late' : ''}`}>
              <Day d={r.due} /> <span className="bg-rel">{relativeDue(r.due, today)}</span>
            </span>
            <Money cents={r.amount} currency={r.currency} />
            <RenewalActions r={r} onRenew={onRenew} />
          </div>
        ))}
      </div>
    </section>
  )
}

/** What each renewal action does, spelled out for tooltips and the phone menu. */
function useRenewalHelp(r: Renewal) {
  const next = dayText(addPeriod(r.last.date, r.repeat), useContext(DateFormatCtx))
  return {
    pay: r.unpaid
      ? 'Mark this renewal as paid'
      : `Mark paid: add the next renewal (${next}) as already paid, on its due date`,
    plan: `Plan next: add the next renewal as planned for ${next}, not paid yet`,
  }
}

function RenewalActions({
  r,
  onRenew,
}: {
  r: Renewal
  onRenew: (r: Renewal, mode: RenewalMode) => void
}) {
  const mobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const help = useRenewalHelp(r)
  if (!mobile) {
    return (
      <span className="bg-ren-acts">
        <button className="btn" title={help.pay} onClick={() => onRenew(r, 'pay')}>
          Mark paid
        </button>
        {!r.unpaid && (
          <button className="btn" title={help.plan} onClick={() => onRenew(r, 'schedule')}>
            Plan next
          </button>
        )}
      </span>
    )
  }
  const act = (mode: RenewalMode) => {
    setOpen(false)
    onRenew(r, mode)
  }
  return (
    <span className="bg-ren-acts">
      <button
        className="btn bg-quiet"
        aria-label={`Actions for ${r.name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis size={16} />
      </button>
      {open && (
        <Popover label={`Actions for ${r.name}`} className="tp-menu" onClose={() => setOpen(false)}>
          <div role="menu">
            <button className="pop-row bg-act-row" role="menuitem" onClick={() => act('pay')}>
              <Check size={15} />
              <span>
                <b>Mark paid</b>
                <small>{r.unpaid ? 'This renewal is paid' : 'Adds the next one, paid today'}</small>
              </span>
            </button>
            {!r.unpaid && (
              <button
                className="pop-row bg-act-row"
                role="menuitem"
                onClick={() => act('schedule')}
              >
                <Repeat size={15} />
                <span>
                  <b>Plan next</b>
                  <small>Adds the next one as planned, unpaid</small>
                </span>
              </button>
            )}
          </div>
        </Popover>
      )}
    </span>
  )
}

function LabourRow({
  m,
  open,
  onToggle,
  onAdjust,
}: {
  m: LabourMonth
  open: boolean
  onToggle: () => void
  onAdjust: () => void
}) {
  const quiet = m.hours === 0 && m.amount === 0
  return (
    <>
      <div className={`bg-tr bg-lm${quiet ? ' quiet' : ''}`} role="row">
        <button
          className="bg-name bg-fold"
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} details of ${monthLabel(m.month)}`}
          onClick={onToggle}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>{monthLabel(m.month)}</span>
        </button>
        <span
          className="num"
          title={
            m.source === 'recorded' && !m.estimated
              ? 'As recorded'
              : `Tracked ${formatHoursExact(m.tracked)}`
          }
        >
          {formatLabourHours(m.hours)}
        </span>
        <Money cents={m.amount} />
        <span>
          <span className={`bg-src ${m.source}`} title={m.note ?? undefined}>
            {SOURCE_LABEL[m.source]}
          </span>
        </span>
        <button
          className="bg-act"
          aria-label={`Adjust ${monthLabel(m.month)}`}
          title="Adjust"
          onClick={onAdjust}
        >
          <Pencil size={14} />
        </button>
      </div>
      {open && <LabourDetail m={m} />}
    </>
  )
}

function LabourDetail({ m }: { m: LabourMonth }) {
  const tracked = m.tracked > 0 ? formatHoursExact(m.tracked) : 'none'
  return (
    <div className="bg-detail">
      <p>
        Tracked time: <b>{tracked}</b>
        {m.source === 'auto' && m.hours > 0 && (
          <>
            {' '}
            · billed <b>{formatLabourHours(m.hours)}</b> (each started hour counts)
          </>
        )}
      </p>
      {m.rates.length > 0 && (
        <ul>
          {m.rates.map((r) => (
            <li key={r.valid_from}>
              {formatDuration(r.hours * 3_600_000, true)} at {formatMoneyExact(r.rate)}/h
              <span className="bg-rel"> from {r.valid_from}</span>
            </li>
          ))}
        </ul>
      )}
      {m.rates.length === 0 && <p>Rate in force: {formatMoneyExact(m.rate)}/h</p>}
      {m.source === 'recorded' && (
        <p>
          Recorded in ClickUp: {formatLabourHours(m.hours)}, {formatMoneyExact(m.amount)}
          {m.estimated && ' (hours estimated from the amount and the rate)'}. Tracked time is not
          used for this month.
        </p>
      )}
      {m.source === 'adjusted' && (
        <p>
          Adjusted: {formatLabourHours(m.hours)}, {formatMoneyExact(m.amount)}
          {m.note ? ` · ${m.note}` : ''}
        </p>
      )}
      {m.source === 'auto' && m.amount > 0 && <p>Cost {formatMoneyExact(m.amount)}</p>}
    </div>
  )
}

function Group({
  g,
  open,
  onToggle,
  onEdit,
  onDelete,
}: {
  g: LedgerGroup
  open: boolean
  onToggle: (id: string) => void
  onEdit: (e: Expense) => void
  onDelete: (e: Expense) => void
}) {
  if (!g.parent) return <Line e={g.rows[0]!} onEdit={onEdit} onDelete={onDelete} />
  const p = g.parent
  return (
    <>
      <div className="bg-tr bg-build">
        <button
          className="bg-name bg-fold"
          aria-expanded={open}
          onClick={() => onToggle(p.id)}
          aria-label={`${open ? 'Collapse' : 'Expand'} ${p.name}`}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span>{p.name}</span>
          <span className="bg-count">{g.rows.length}</span>
        </button>
        <span className="bg-date">
          <Day d={p.date} />
        </span>
        <span />
        <Money cents={g.subtotal} currency={p.currency} />
        <Actions e={p} onEdit={onEdit} onDelete={onDelete} />
      </div>
      {open &&
        g.rows.map((e) => <Line key={e.id} e={e} child onEdit={onEdit} onDelete={onDelete} />)}
    </>
  )
}

function Actions({
  e,
  onEdit,
  onDelete,
}: {
  e: Expense
  onEdit: (e: Expense) => void
  onDelete: (e: Expense) => void
}) {
  return (
    <span className="bg-acts">
      <button className="bg-act" aria-label={`Edit ${e.name}`} onClick={() => onEdit(e)}>
        <Pencil size={14} />
      </button>
      <button className="bg-act" aria-label={`Delete ${e.name}`} onClick={() => onDelete(e)}>
        <Trash2 size={14} />
      </button>
    </span>
  )
}

function Line({
  e,
  child,
  onEdit,
  onDelete,
}: {
  e: Expense
  child?: boolean
  onEdit: (e: Expense) => void
  onDelete: (e: Expense) => void
}) {
  return (
    <div className={`bg-tr${child ? ' bg-child' : ''}`}>
      <span className="bg-name">
        <span>{e.name}</span>
        {e.repeat !== 'none' && <Repeat size={13} aria-label={`Repeats ${e.repeat}`} />}
      </span>
      <span className="bg-date">
        <Day d={e.date} />
      </span>
      <span>
        <span className={`bg-status ${e.status}`}>{e.status === 'paid' ? 'Paid' : 'Planned'}</span>
      </span>
      <Money cents={e.amount} currency={e.currency} />
      <Actions e={e} onEdit={onEdit} onDelete={onDelete} />
    </div>
  )
}

/** The last row of a category group: name, date, status and amount; Enter saves, Escape cancels. */
function InlineAdd({
  category,
  date: initial,
  onDone,
}: {
  category: string
  date: string
  onDone: () => void
}) {
  const [name, setName] = useState('')
  const [date, setDate] = useState(initial)
  const [amount, setAmount] = useState('')
  const [status, setStatus] = useState<'paid' | 'planned'>('paid')
  const cents = parseMoney(amount)
  const valid = name.trim() !== '' && /^\d{4}-\d{2}-\d{2}$/.test(date) && cents !== null

  async function save() {
    if (!valid || cents === null) return
    await budget.add({ name: name.trim(), date, amount: cents, category, status })
    onDone()
  }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      void save()
    } else if (e.key === 'Escape') {
      e.stopPropagation()
      onDone()
    }
  }
  return (
    <div className="bg-tr bg-inline" onKeyDown={keys}>
      <input
        aria-label="Name"
        placeholder="Name"
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
      />
      <input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} />
      <select
        aria-label="Status"
        value={status}
        onChange={(e) => setStatus(e.target.value as 'paid')}
      >
        <option value="paid">Paid</option>
        <option value="planned">Planned</option>
      </select>
      <input
        className="num"
        aria-label="Amount in euro"
        placeholder="Amount"
        inputMode="decimal"
        aria-invalid={amount !== '' && cents === null}
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <span className="bg-acts">
        <button
          className="bg-act"
          aria-label="Save expense"
          disabled={!valid}
          onClick={() => void save()}
        >
          <Check size={14} />
        </button>
        <button className="bg-act" aria-label="Cancel" onClick={onDone}>
          ×
        </button>
      </span>
    </div>
  )
}

function ExpenseForm({
  expense,
  presetCategory,
  year,
  today,
  sheet,
  categories,
  expenses,
  onClose,
}: {
  expense: Expense | null
  presetCategory?: string
  year: number
  today: string
  sheet: boolean
  categories: string[]
  expenses: Expense[]
  onClose: () => void
}) {
  const [name, setName] = useState(expense?.name ?? '')
  const [date, setDate] = useState(
    expense?.date ?? (yearOf(today) === year ? today : `${year}-01-01`),
  )
  const [amount, setAmount] = useState(
    expense ? String(expense.amount / 100).replace(/\.0+$/, '') : '',
  )
  const [category, setCategory] = useState(expense?.category ?? presetCategory ?? 'Software')
  const [status, setStatus] = useState(expense?.status ?? 'paid')
  const [repeat, setRepeat] = useState<ExpenseRepeat>(expense?.repeat ?? 'none')
  const [parent, setParent] = useState(expense?.parent_id ?? '')
  const [notes, setNotes] = useState(expense?.notes ?? '')
  const cents = parseMoney(amount)
  const valid = name.trim() !== '' && /^\d{4}-\d{2}-\d{2}$/.test(date) && cents !== null
  // A build is one level deep and its parts share its category.
  const parents = buildParents(expenses, expense, category)
  const hasParts = !!expense && expenses.some((e) => e.parent_id === expense.id && !e.deleted_at)

  async function save() {
    if (!valid || cents === null) return
    const into = parents.find((p) => p.id === parent)
    const body = {
      name: name.trim(),
      date,
      amount: cents,
      category: into?.category ?? category,
      status,
      repeat,
      parent_id: into?.id ?? null,
      notes: notes.trim() || null,
    }
    if (expense) {
      await budget.edit(expense.id, body)
      if (hasParts && body.category !== expense.category) {
        const parts = expenses.filter((e) => e.parent_id === expense.id && !e.deleted_at)
        for (const part of parts) await budget.edit(part.id, { category: body.category })
      }
    } else await budget.add(body)
    onClose()
  }

  return (
    <Modal title={expense ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      <form
        className={`bg-form${sheet ? ' bg-sheet' : ''}`}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h2>{expense ? 'Edit expense' : 'Add expense'}</h2>
        <div className="bg-two">
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          <label>
            Amount (EUR)
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={amount !== '' && cents === null}
            />
          </label>
        </div>
        <div className="bg-two">
          <label>
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Status
            <select value={status} onChange={(e) => setStatus(e.target.value as 'paid')}>
              <option value="paid">Paid</option>
              <option value="planned">Planned</option>
            </select>
          </label>
        </div>
        <div className="bg-two">
          <label>
            Category
            <input list="bg-cats" value={category} onChange={(e) => setCategory(e.target.value)} />
            <datalist id="bg-cats">
              {categories
                .filter((c) => c !== 'Labour')
                .map((c) => (
                  <option key={c} value={c} />
                ))}
            </datalist>
          </label>
          <label>
            Repeats
            <select value={repeat} onChange={(e) => setRepeat(e.target.value as ExpenseRepeat)}>
              <option value="none">Never</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </label>
        </div>
        <label>
          Part of build
          <select
            value={parents.some((p) => p.id === parent) ? parent : ''}
            disabled={hasParts}
            title={hasParts ? 'A build with parts cannot be part of another build' : undefined}
            onChange={(e) => setParent(e.target.value)}
          >
            <option value="">None</option>
            {parents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Notes
          <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="bg-btns">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!valid}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  )
}

function AdjustForm({ m, onClose }: { m: LabourMonth; onClose: () => void }) {
  const [hours, setHours] = useState(String(Math.round(m.hours * 100) / 100))
  const [amount, setAmount] = useState(String(m.amount / 100))
  const [note, setNote] = useState(m.note ?? '')
  const [status, setStatus] = useState(m.status)
  const cents = parseMoney(amount)
  const h = hours.trim() === '' ? null : Number(hours.replace(',', '.'))
  const valid = cents !== null && (h === null || Number.isFinite(h))

  function onHours(v: string) {
    setHours(v)
    const n = Number(v.replace(',', '.'))
    if (v.trim() !== '' && Number.isFinite(n)) setAmount(String(Math.round(n * m.rate) / 100))
  }
  async function save() {
    if (!valid || cents === null) return
    await budget.adjust(
      m.month,
      { amount: cents, hours: h, note: note.trim() || null, status },
      m.adjustId,
    )
    onClose()
  }
  async function clear() {
    if (m.adjustId) await budget.remove(m.adjustId)
    onClose()
  }

  return (
    <Modal title={`Adjust ${monthLabel(m.month)}`} onClose={onClose}>
      <form
        className="bg-form"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h2>Adjust {monthLabel(m.month)}</h2>
        <p className="bg-hint">
          Tracked {formatHoursExact(m.tracked)}, rate {formatMoneyExact(m.rate)}/h. An adjustment
          replaces the recorded and the automatic cost of this month.
        </p>
        <div className="bg-two">
          <label>
            Hours
            <input inputMode="decimal" value={hours} onChange={(e) => onHours(e.target.value)} />
          </label>
          <label>
            Cost (EUR)
            <input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={cents === null}
            />
          </label>
        </div>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value as 'paid')}>
            <option value="paid">Paid</option>
            <option value="planned">Planned</option>
          </select>
        </label>
        <label>
          Note
          <input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="bg-btns">
          {m.adjustId && (
            <button type="button" className="btn" onClick={() => void clear()}>
              Remove adjustment
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!valid}>
            Save
          </button>
        </div>
      </form>
    </Modal>
  )
}
