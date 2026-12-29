import { uuidv5 } from './uuid5'
import { daysBetween, monthLabel, yearOf } from './budget'
import type { BudgetSetting, Expense } from './types'

/** Key prefix of a series in `budget_settings`: `sub:<series id>`. */
export const SERIES_KEY = 'sub:'
const NS = '6f1c2f6e-3b0a-5c1e-9a57-0b10c5e51e11'

/**
 * A monthly subscription (migration 0015). Its payments are expense rows with `series_id` and
 * `period`; months without a row are projected as planned, so nothing is generated in storage.
 */
export interface Series {
  id: string
  name: string
  category: string
  currency: string
  /** Current monthly amount in cents; changing one payment never changes it. */
  amount: number
  /**
   * Price history, oldest first: each step's amount holds from its month (YYYY-MM) until the
   * next step. Absent while the price never changed. A change never rewrites earlier months.
   */
  prices?: PriceStep[]
  /**
   * Months (YYYY-MM) whose payment was priced by hand: a later change of the default never
   * touches them. Absent while there are none.
   */
  held?: string[]
  /** First due date YYYY-MM-DD; its day is the due day of every month. */
  anchor: string
  /** Years whose payments were split from an annual total: later years project from there. */
  years: number[]
  /** Last day a payment may fall due; null while the subscription runs. */
  stopped: string | null
}

export interface PriceStep {
  from: string
  amount: number
}

/** The stored fields of a payment status chosen in the sheet: paid, planned or skipped. */
export function statusPatch(
  choice: 'paid' | 'planned' | 'skipped',
  paidOn: string,
): Pick<Expense, 'status' | 'state' | 'paid_on'> {
  return {
    status: choice === 'paid' ? 'paid' : 'planned',
    state: choice === 'skipped' ? 'skipped' : null,
    paid_on: choice === 'paid' ? paidOn || null : null,
  }
}

/** The price of the payment of `period`: the last step in force by then. */
export function priceFor(s: Series, period: string): number {
  const steps = s.prices
  if (!steps?.length) return s.amount
  let out = steps[0]!.amount
  for (const st of steps) if (st.from <= period) out = st.amount
  return out
}

/** The history with a new price from `period` on (an equal month is replaced, later steps drop). */
export function withPrice(s: Series, amount: number, period: string): PriceStep[] {
  const first = s.anchor.slice(0, 7)
  const old = s.prices?.length ? s.prices : [{ from: first, amount: s.amount }]
  return [...old.filter((p) => p.from < period), { from: period, amount }]
}

const isSeries = (v: unknown): v is Series => {
  const s = v as Series
  return (
    !!s &&
    typeof s.id === 'string' &&
    typeof s.name === 'string' &&
    typeof s.amount === 'number' &&
    typeof s.anchor === 'string' &&
    Array.isArray(s.years)
  )
}

export function parseSeries(settings: BudgetSetting[]): Series[] {
  return settings
    .filter((s) => s.id.startsWith(SERIES_KEY) && s.deleted_at === null && isSeries(s.value))
    .map((s) => ({ ...(s.value as Series), stopped: (s.value as Series).stopped ?? null }))
}

export const seriesKey = (s: { category: string; name: string }) =>
  `${s.category}|${s.name.toLowerCase()}`

/** The id of a series' payment for a month: the same on every device. */
export const occurrenceId = (seriesId: string, period: string) =>
  uuidv5(`${seriesId}|${period}`, NS)

export const isVirtual = (e: Expense) => e.id.startsWith('virtual:')
export const isExtra = (e: Expense) => e.provenance === 'extra'

/** A month reads "October 2026"; an extra charge is named by its note. */
export function paymentName(e: Expense): string {
  if (isExtra(e)) return e.notes ? `Extra · ${e.notes}` : 'Extra'
  const month = (e.period ?? e.date).slice(0, 7)
  return `${monthLabel(month)} ${yearOf(month)}`
}

/** A payment row's one date: when it was paid, else when it is due. */
export const shownDate = (e: Expense) => (e.status === 'paid' && e.paid_on) || e.date

export function payState(e: Expense, today: string) {
  if (e.state === 'skipped') return 'Skipped'
  if (e.status === 'paid') return 'Paid'
  return e.date < today ? 'Overdue' : 'Planned'
}
/** Marks a stored month whose first change was undone: it is projected again, not deleted. */
export const UNDONE = 'undone'
/** A month put back to its projection by Undo: ignored, so the month is projected again. */
export const isUndone = (e: Expense) => e.deleted_at !== null && e.provenance === UNDONE

/** `period` (YYYY-MM) moved by `n` months. */
export function addMonths(period: string, n: number): string {
  const t = Number(period.slice(0, 4)) * 12 + Number(period.slice(5, 7)) - 1 + n
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`
}

/** The due date of `period`: the anchor's day, clamped to the month's length. */
export function dueOf(anchor: string, period: string, day = Number(anchor.slice(8, 10))): string {
  const last = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0))
  return `${period}-${String(Math.min(day, last.getUTCDate())).padStart(2, '0')}`
}

const counts = (e: Expense) => e.deleted_at === null && e.state !== 'superseded'

function projectable(s: Series, period: string, rows: Expense[]): boolean {
  if (period < s.anchor.slice(0, 7)) return false
  if (s.stopped && dueOf(s.anchor, period) > s.stopped) return false
  const y = Number(period.slice(0, 4))
  if (s.years.includes(y)) return true
  if (s.years.length && y < Math.max(...s.years)) return false
  const key = seriesKey(s)
  return !rows.some(
    (e) =>
      counts(e) &&
      e.kind === 'expense' &&
      !e.series_id &&
      seriesKey(e) === key &&
      yearOf(e.date) === y,
  )
}

/**
 * The expense rows plus, for every series, one planned virtual payment for each month up to the
 * end of `lastYear` that has no row: stored, deleted (the suppression record) or superseded rows
 * stop a month from being projected. Duplicate payments of one month collapse to one row.
 */
export function withProjections(
  expenses: Expense[],
  series: Series[],
  lastYear: number,
): Expense[] {
  const out: Expense[] = []
  const byPeriod = new Map<string, Expense>()
  for (const e of expenses) {
    if (isUndone(e)) continue
    if (!e.series_id || !e.period || isExtra(e)) {
      out.push(e)
      continue
    }
    const k = `${e.series_id}|${e.period}`
    const cur = byPeriod.get(k)
    const better =
      !cur ||
      (cur.deleted_at !== null && e.deleted_at === null) ||
      ((cur.deleted_at === null) === (e.deleted_at === null) && e.created_at < cur.created_at)
    if (better) byPeriod.set(k, e)
  }
  out.push(...byPeriod.values())
  for (const s of series) {
    const end = `${lastYear}-12`
    for (let p = s.anchor.slice(0, 7); p <= end; p = addMonths(p, 1)) {
      if (byPeriod.has(`${s.id}|${p}`) || !projectable(s, p, expenses)) continue
      out.push({
        id: `virtual:${s.id}:${p}`,
        date: dueOf(s.anchor, p),
        amount: priceFor(s, p),
        currency: s.currency,
        category: s.category,
        name: s.name,
        status: 'planned',
        parent_id: null,
        notes: null,
        repeat: 'monthly',
        kind: 'expense',
        hours: null,
        series_id: s.id,
        period: p,
        created_at: 0,
        updated_at: 0,
        deleted_at: null,
      })
    }
  }
  return out
}

// --- upcoming payments ------------------------------------------------------------------------

export interface SeriesUpcoming {
  series: Series
  name: string
  category: string
  currency: string
  /** The earliest unpaid payment: it may be an extra charge. */
  first: Expense
  /** Its amount and due date. */
  amount: number
  due: string
  overdue: number
  /** Unpaid payments that are overdue or due within the window, earliest first. */
  items: Expense[]
  /** The earliest unpaid payment is overdue or due within the window. */
  within: boolean
}

/** The month a subscription's header price is read at for the shown year. */
export function headerPeriod(year: number, today: string): string {
  const y = Number(today.slice(0, 4))
  return year === y ? today.slice(0, 7) : year > y ? `${year}-01` : `${year}-12`
}

export const WINDOW_DAYS = 30

/** Rows that still have to be paid: planned, not skipped, not deleted. */
export const unpaid = (e: Expense) =>
  counts(e) && e.status === 'planned' && e.state !== 'skipped' && e.kind === 'expense'

/** One summary per series, from rows that already include the projections. */
export function seriesUpcoming(rows: Expense[], series: Series[], today: string): SeriesUpcoming[] {
  const out: SeriesUpcoming[] = []
  for (const s of series) {
    const mine = rows
      .filter((e) => e.series_id === s.id && unpaid(e))
      .sort((a, b) => a.date.localeCompare(b.date))
    const first = mine[0]
    if (!first) continue
    const items = mine.filter((e) => daysBetween(today, e.date) <= WINDOW_DAYS)
    out.push({
      series: s,
      name: s.name,
      category: s.category,
      currency: s.currency,
      first,
      amount: first.amount,
      due: first.date,
      overdue: mine.filter((e) => e.date < today).length,
      items,
      within: items.length > 0,
    })
  }
  return out.sort((a, b) => a.due.localeCompare(b.due) || a.name.localeCompare(b.name))
}

// --- split an annual total into monthly payments ----------------------------------------------

export interface SplitRow {
  id: string
  period: string
  date: string
  amount: number
  status: 'paid' | 'planned'
}

export interface SplitPlan {
  aggregate: Expense
  series: Series
  /** The series exists already: only the year is added to it. */
  existing: boolean
  rows: SplitRow[]
  total: number
  /** The due day of every month, 1 to 28. */
  day: number
}

/**
 * The preview of "Split into monthly payments": the aggregate's year from its month to December,
 * the total shared out exactly (the last month takes the odd cents), a month still ahead of
 * `today` planned and the rest inheriting the aggregate's status. Nothing is stored here.
 */
export function planSplit(
  aggregate: Expense,
  expenses: Expense[],
  series: Series[],
  today: string,
  opts: { day?: number } = {},
): SplitPlan | { error: string } {
  if (aggregate.state === 'superseded') return { error: 'Already split into monthly payments' }
  if (aggregate.series_id || aggregate.kind !== 'expense' || aggregate.deleted_at !== null) {
    return { error: 'Only an annual total can be split' }
  }
  if (aggregate.amount <= 0) return { error: 'The total has to be above zero' }
  const first = aggregate.date.slice(0, 7)
  const year = yearOf(aggregate.date)
  const count = 13 - Number(first.slice(5, 7))
  const day = Math.min(28, Math.max(1, opts.day ?? 1))
  const key = seriesKey(aggregate)
  const found = series.find((s) => seriesKey(s) === key)
  const id = found?.id ?? uuidv5(`series|${aggregate.id}`, NS)
  const base = Math.floor(aggregate.amount / count)
  const rows: SplitRow[] = []
  for (let i = 0; i < count; i++) {
    const period = addMonths(first, i)
    const date = dueOf(`${period}-01`, period, day)
    rows.push({
      id: occurrenceId(id, period),
      period,
      date,
      amount: i === count - 1 ? aggregate.amount - base * (count - 1) : base,
      status: date > today ? 'planned' : aggregate.status,
    })
  }
  const taken = expenses.find(
    (e) =>
      e.series_id === id &&
      !!e.period &&
      !isExtra(e) &&
      counts(e) &&
      rows.some((r) => r.period === e.period),
  )
  if (taken) return { error: `${taken.period} already has a payment in this series` }
  const next: Series = found
    ? {
        ...found,
        years: [...new Set([...found.years, year])].sort((a, b) => a - b),
        anchor: found.anchor < rows[0]!.date ? found.anchor : rows[0]!.date,
      }
    : {
        id,
        name: aggregate.name,
        category: aggregate.category,
        currency: aggregate.currency,
        amount: base,
        anchor: rows[0]!.date,
        years: [year],
        stopped: null,
      }
  return { aggregate, series: next, existing: !!found, rows, total: aggregate.amount, day }
}

// --- starting a series ------------------------------------------------------------------------

/** A new monthly subscription whose first payment is due `date` (its day is the due day). */
export function newSeries(
  d: { name: string; category: string; currency: string; amount: number; date: string },
  seed: string,
): Series {
  return {
    id: uuidv5(`series|${seed}`, NS),
    name: d.name,
    category: d.category,
    currency: d.currency,
    amount: d.amount,
    anchor: d.date,
    years: [],
    stopped: null,
  }
}

export interface ConvertPlan {
  series: Series
  /** The existing rows that become payments of the series, with their months. */
  rows: { id: string; period: string }[]
}

/**
 * Turns expenses that already repeat monthly (one name and category, any number of rows) into one
 * subscription: the earliest due date anchors it, the latest amount is its default price.
 * A name that already is a subscription, or two rows in one month, is an error.
 */
export function planConvert(rows: Expense[], series: Series[]): ConvertPlan | { error: string } {
  const own = rows
    .filter((e) => e.kind === 'expense' && !e.series_id && e.deleted_at === null)
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at - b.created_at)
  const first = own[0]
  if (!first) return { error: 'Nothing to convert' }
  if (series.some((s) => seriesKey(s) === seriesKey(first))) {
    return { error: `${first.name} is already a subscription` }
  }
  const seen = new Set<string>()
  for (const e of own) {
    const period = e.date.slice(0, 7)
    if (seen.has(period)) return { error: `${first.name} has two payments in ${period}` }
    seen.add(period)
  }
  const last = own.at(-1)!
  return {
    series: newSeries(
      { ...first, currency: first.currency, amount: last.amount, date: first.date },
      first.id,
    ),
    rows: own.map((e) => ({ id: e.id, period: e.date.slice(0, 7) })),
  }
}
