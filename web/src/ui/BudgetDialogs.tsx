import { useState } from 'react'
import { budget, seriesOps, type Undo } from '../data/budget'
import { BUILD_CATEGORY, buildOptions, monthLabel, parseMoney, yearOf } from '../lib/budget'
import { useCategories } from './useCategories'
import { db } from '../data/db'
import {
  isVirtual,
  parseSeries,
  planConvert,
  addMonths,
  priceFor,
  statusPatch,
  type Series,
  type SplitPlan,
} from '../lib/budgetSeries'
import { formatMoneyExact } from '../lib/format'
import { dayText, type DateFormat } from '../lib/settings'
import type { LabourMonth } from '../lib/budget'
import type { Build, Expense, ExpenseRepeat, ExpenseStatus } from '../lib/types'
import { DateInput, Dialog, Field, Select } from './controls'

const STATUS = [
  { value: 'paid', label: 'Paid' },
  { value: 'planned', label: 'Planned' },
] as const satisfies { value: ExpenseStatus; label: string }[]
const REPEAT = [
  { value: 'none', label: "Doesn't repeat" },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
] as const satisfies { value: ExpenseRepeat; label: string }[]
const NO_BUILD = '__none'
const NEW_BUILD = '__new'

/** "1234.5" for an amount in cents: what the Amount field starts with. */
const amountText = (cents: number) => String(cents / 100)

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Runs a save; failures keep the dialog open with the reason and a Retry (design-system 14). */
function useSave(run: () => Promise<void>, onDone: () => void) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setPending(true)
    setError(null)
    try {
      await run()
      onDone()
    } catch (e) {
      setError(`Could not save: ${message(e)}`)
    } finally {
      setPending(false)
    }
  }
  return { pending, error, save }
}

function MoneyInput({
  label,
  value,
  onChange,
  invalid,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  invalid: boolean
}) {
  return (
    <Field label={label} error={invalid ? 'Type an amount, e.g. 1,250' : null}>
      {({ id, errorId }) => (
        <span className="bd-money-input">
          <span className="bd-money-sign" aria-hidden>
            €
          </span>
          <input
            id={id}
            className={`ui-input${invalid ? ' invalid' : ''}`}
            inputMode="decimal"
            value={value}
            aria-invalid={invalid || undefined}
            aria-describedby={errorId}
            onChange={(e) => onChange(e.target.value)}
          />
        </span>
      )}
    </Field>
  )
}

function TextField({
  label,
  value,
  onChange,
  multiline,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  multiline?: boolean
}) {
  return (
    <Field label={label} className="bd-wide">
      {({ id }) =>
        multiline ? (
          <textarea
            id={id}
            className="ui-input bd-notes"
            rows={2}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        ) : (
          <input
            id={id}
            className="ui-input"
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        )
      }
    </Field>
  )
}

/**
 * Add and Edit share this dialog (screens §6): Name, Amount + Date, Status + Category,
 * Repeats (all but Hardware), Build (Hardware only), Notes.
 */
export function ExpenseDialog({
  expense,
  preset,
  presetBuild,
  date: initialDate,
  builds,
  onClose,
}: {
  expense: Expense | null
  /** The category to preselect: the last one used. */
  preset?: string
  /** Add part: the build the new expense goes in (Hardware is set with it). */
  presetBuild?: string
  date: string
  builds: Build[]
  onClose: () => void
}) {
  const categories = useCategories()
  const start = {
    name: expense?.name ?? '',
    amount: expense ? amountText(expense.amount) : '',
    date: expense?.date ?? initialDate,
    status: expense?.status ?? 'paid',
    category: expense?.category ?? (presetBuild ? BUILD_CATEGORY : (preset ?? categories[0]!)),
    repeat: expense?.repeat ?? 'none',
    build: expense?.build_id ?? presetBuild ?? NO_BUILD,
    notes: expense?.notes ?? '',
  }
  const [f, setF] = useState(start)
  const [newBuild, setNewBuild] = useState(false)
  const set = <K extends keyof typeof start>(k: K, v: (typeof start)[K]) =>
    setF((cur) => ({ ...cur, [k]: v }))
  const cents = parseMoney(f.amount)
  const amountBad = f.amount.trim() !== '' && cents === null
  const valid = f.name.trim() !== '' && cents !== null && !!f.date
  const dirty = (Object.keys(start) as (keyof typeof start)[]).some((k) => f[k] !== start[k])
  const hardware = f.category === BUILD_CATEGORY
  const options = [
    { value: NO_BUILD, label: 'None' },
    ...buildOptions(builds),
    { value: NEW_BUILD, label: 'New build…' },
  ]
  const { pending, error, save } = useSave(async () => {
    if (cents === null) return
    const body = {
      name: f.name.trim(),
      date: f.date,
      amount: cents,
      status: f.status,
      category: f.category,
      repeat: hardware ? ('none' as const) : f.repeat,
      build_id: hardware && f.build !== NO_BUILD ? f.build : null,
      notes: f.notes.trim() || null,
    }
    const monthly = body.repeat === 'monthly'
    if (!expense && monthly) {
      // a new monthly expense is a subscription: this payment plus the months after it
      await seriesOps.create(body)
    } else if (expense) {
      await budget.edit(expense.id, body)
      if (monthly && !expense.series_id && expense.repeat !== 'monthly') {
        const plan = planConvert(
          [{ ...expense, ...body }],
          parseSeries(await db.budget_settings.toArray()),
        )
        if ('error' in plan) throw new Error(plan.error)
        await seriesOps.convert(plan)
      }
    } else await budget.add(body)
  }, onClose)

  return (
    <>
      <Dialog
        title={expense ? 'Edit expense' : presetBuild ? 'Add part' : 'Add expense'}
        onClose={onClose}
        dirty={dirty}
        error={error}
        onRetry={() => void save()}
        primary={{ label: 'Save', onSubmit: () => void save(), pending, disabled: !valid }}
        className="bd-dialog"
      >
        <div className="bd-form">
          <TextField label="Name" value={f.name} onChange={(v) => set('name', v)} />
          <MoneyInput
            label="Amount"
            value={f.amount}
            invalid={amountBad}
            onChange={(v) => set('amount', v)}
          />
          <DateInput label="Date" value={f.date} onChange={(d) => d && set('date', d)} />
          <Select
            label="Status"
            value={f.status}
            options={[...STATUS]}
            onChange={(v) => set('status', v)}
          />
          <Select
            label="Category"
            value={f.category}
            options={categories.map((c) => ({ value: c, label: c }))}
            onChange={(v) => set('category', v)}
          />
          {!hardware && (
            <Select
              label="Repeats"
              value={f.repeat}
              options={[...REPEAT]}
              onChange={(v) => set('repeat', v)}
            />
          )}
          {hardware && (
            <Select
              label="Build"
              value={f.build}
              options={options}
              onChange={(v) => (v === NEW_BUILD ? setNewBuild(true) : set('build', v))}
            />
          )}
          <TextField label="Notes" value={f.notes} multiline onChange={(v) => set('notes', v)} />
        </div>
      </Dialog>
      {newBuild && (
        <BuildDialog
          build={null}
          date={f.date}
          onClose={() => setNewBuild(false)}
          onSaved={(b) => set('build', b.id)}
        />
      )}
    </>
  )
}

/** New and Edit build: Name, Date, Notes; a build has no amount of its own. */
export function BuildDialog({
  build,
  date,
  onClose,
  onSaved,
}: {
  build: Build | null
  date: string
  onClose: () => void
  onSaved?: (b: Build) => void
}) {
  const start = { name: build?.name ?? '', date: build?.date ?? date, notes: build?.notes ?? '' }
  const [f, setF] = useState(start)
  const dirty = f.name !== start.name || f.date !== start.date || f.notes !== start.notes
  const valid = f.name.trim() !== '' && !!f.date
  const { pending, error, save } = useSave(async () => {
    const body = { name: f.name.trim(), date: f.date, notes: f.notes.trim() || null }
    if (build) await budget.editBuild(build.id, body)
    else onSaved?.(await budget.addBuild(body))
  }, onClose)
  return (
    <Dialog
      title={build ? 'Edit build' : 'New build'}
      onClose={onClose}
      dirty={dirty}
      error={error}
      onRetry={() => void save()}
      primary={{ label: 'Save', onSubmit: () => void save(), pending, disabled: !valid }}
      className="bd-dialog"
    >
      <div className="bd-form">
        <TextField label="Name" value={f.name} onChange={(v) => setF({ ...f, name: v })} />
        <DateInput label="Date" value={f.date} onChange={(d) => d && setF({ ...f, date: d })} />
        <TextField
          label="Notes"
          value={f.notes}
          multiline
          onChange={(v) => setF({ ...f, notes: v })}
        />
      </div>
    </Dialog>
  )
}

/** Replaces a month's hours and cost by hand; the note says why. */
export function AdjustDialog({ m, onClose }: { m: LabourMonth; onClose: () => void }) {
  const start = {
    hours: String(m.hours),
    amount: amountText(m.amount),
    status: m.status,
    note: m.note ?? '',
  }
  const [f, setF] = useState(start)
  const cents = parseMoney(f.amount)
  const h = f.hours.trim() === '' ? null : Number(f.hours.replace(',', '.'))
  const hoursBad = h !== null && !(Number.isFinite(h) && h >= 0)
  const valid = cents !== null && !hoursBad
  const dirty = (Object.keys(start) as (keyof typeof start)[]).some((k) => f[k] !== start[k])
  const title = `Adjust ${monthLabel(m.month)} ${yearOf(m.month)}`
  const onHours = (v: string) => {
    const n = Number(v.replace(',', '.'))
    const auto = v.trim() !== '' && Number.isFinite(n) ? amountText(Math.round(n * m.rate)) : null
    setF({ ...f, hours: v, amount: auto ?? f.amount })
  }
  const { pending, error, save } = useSave(async () => {
    if (cents === null) return
    await budget.adjust(
      m.month,
      { amount: cents, hours: h, note: f.note.trim() || null, status: f.status },
      m.adjustId,
    )
  }, onClose)
  return (
    <Dialog
      title={title}
      onClose={onClose}
      dirty={dirty}
      error={error}
      onRetry={() => void save()}
      primary={{ label: 'Save', onSubmit: () => void save(), pending, disabled: !valid }}
      className="bd-dialog"
    >
      <div className="bd-form">
        <Field label="Hours" error={hoursBad ? 'Type a number of hours' : null}>
          {({ id, errorId }) => (
            <input
              id={id}
              className={`ui-input bd-num${hoursBad ? ' invalid' : ''}`}
              inputMode="decimal"
              value={f.hours}
              aria-describedby={errorId}
              onChange={(e) => onHours(e.target.value)}
            />
          )}
        </Field>
        <MoneyInput
          label="Cost"
          value={f.amount}
          invalid={f.amount.trim() !== '' && cents === null}
          onChange={(v) => setF({ ...f, amount: v })}
        />
        <Select
          label="Status"
          value={f.status}
          options={[...STATUS]}
          onChange={(v) => setF({ ...f, status: v })}
        />
        <TextField label="Note" value={f.note} onChange={(v) => setF({ ...f, note: v })} />
      </div>
    </Dialog>
  )
}

// --- monthly subscription (migration 0015) -----------------------------------------------------

const PAY_STATUS = [
  { value: 'paid', label: 'Paid' },
  { value: 'planned', label: 'Planned' },
  { value: 'skipped', label: 'Skipped' },
] as const

const monthName = (period: string) => `${monthLabel(period.slice(0, 7))} ${period.slice(0, 4)}`

/**
 * The focused payment sheet of a monthly subscription: edit one month (price, due date, status,
 * paid date, notes), add a missing month, or add a one-off extra charge. The default price of
 * the subscription never changes here.
 */
export function PaymentDialog({
  series,
  payment,
  mode,
  year,
  free,
  today,
  onDone,
  onClose,
}: {
  series: Series
  payment: Expense | null
  mode: 'edit' | 'add' | 'extra'
  year: number
  /** Months of `year` (YYYY-MM) that have no payment: what "Add payment" may pick. */
  free: string[]
  today: string
  onDone: (label: string, undo: Undo | null) => void
  onClose: () => void
}) {
  const state = payment?.state === 'skipped' ? 'skipped' : (payment?.status ?? 'planned')
  const period = payment?.period ?? free[0] ?? `${year}-01`
  const start = {
    period,
    amount: amountText(payment?.amount ?? priceFor(series, period)),
    date: payment?.date ?? (mode === 'extra' ? today : ''),
    status: state as 'paid' | 'planned' | 'skipped',
    paid: payment?.paid_on ?? '',
    notes: payment?.notes ?? '',
  }
  const [f, setF] = useState(start)
  const set = <K extends keyof typeof start>(k: K, v: (typeof start)[K]) =>
    setF((cur) => ({ ...cur, [k]: v }))
  const cents = parseMoney(f.amount)
  const amountBad = f.amount.trim() !== '' && cents === null
  const due = f.date || `${f.period}-${series.anchor.slice(8, 10)}`
  const dueError =
    mode === 'edit' && f.date && f.date.slice(0, 7) !== f.period
      ? `Keep the due date inside ${monthName(f.period)}`
      : null
  const valid = cents !== null && !dueError && (mode !== 'add' || free.length > 0)
  const dirty = (Object.keys(start) as (keyof typeof start)[]).some((k) => f[k] !== start[k])
  const title =
    mode === 'extra'
      ? `Extra charge · ${series.name}`
      : mode === 'add'
        ? `Add payment · ${series.name}`
        : `${monthName(f.period)} · ${series.name}`
  const { pending, error, save } = useSave(async () => {
    if (cents === null) return
    const notes = f.notes.trim() || null
    if (mode === 'edit' && payment) {
      // One write: skip state, status, paid date and amount together, so one Undo restores all.
      const undo = await seriesOps.edit(series, payment, {
        amount: cents,
        date: due,
        notes,
        ...statusPatch(f.status, f.paid),
      })
      onDone(`Edited ${monthName(f.period)}`, undo)
      return
    }
    const row = await seriesOps.add(series, {
      period: mode === 'extra' ? due.slice(0, 7) : f.period,
      amount: cents,
      date: mode === 'extra' ? due : undefined,
      notes,
      extra: mode === 'extra',
    })
    if (mode === 'add' && f.status !== 'planned') {
      await seriesOps.edit(series, row, statusPatch(f.status, f.paid))
    }
    onDone(mode === 'extra' ? 'Extra charge added' : `Added ${monthName(f.period)}`, async () => {
      await seriesOps.remove(series, row)
    })
  }, onClose)
  return (
    <Dialog
      title={title}
      onClose={onClose}
      dirty={dirty}
      error={error}
      onRetry={() => void save()}
      primary={{
        label: mode === 'edit' ? 'Save' : 'Add',
        onSubmit: () => void save(),
        pending,
        disabled: !valid,
      }}
      className="bd-dialog"
    >
      <div className="bd-form">
        {mode === 'add' && (
          <Select
            label="Month"
            value={f.period}
            options={free.map((p) => ({ value: p, label: monthName(p) }))}
            onChange={(v) => set('period', v)}
          />
        )}
        <MoneyInput
          label="Amount"
          value={f.amount}
          invalid={amountBad}
          onChange={(v) => set('amount', v)}
        />
        {mode !== 'add' && (
          <DateInput
            label={mode === 'extra' ? 'Date' : 'Due date'}
            value={f.date || null}
            error={dueError}
            onChange={(d) => d && set('date', d)}
          />
        )}
        {mode !== 'extra' && (
          <Select
            label="Status"
            value={f.status}
            options={[...PAY_STATUS]}
            onChange={(v) => {
              set('status', v)
              if (v === 'paid' && !f.paid) set('paid', today)
            }}
          />
        )}
        {mode !== 'extra' && f.status === 'paid' && (
          <DateInput
            label="Paid date"
            value={f.paid || null}
            optional
            onChange={(d) => set('paid', d ?? '')}
          />
        )}
        {mode !== 'extra' && f.status === 'skipped' && (
          <p className="bd-hint bd-wide">
            Skipped counts €0. The price stays here so you can restore it.
          </p>
        )}
        <TextField label="Notes" value={f.notes} multiline onChange={(v) => set('notes', v)} />
        {payment && isVirtual(payment) && mode === 'edit' && (
          <p className="bd-hint bd-wide">This month was projected; saving records it.</p>
        )}
      </div>
    </Dialog>
  )
}

/** Edit subscription: a new monthly price from a chosen month on; earlier months keep theirs. */
export function SubscriptionDialog({
  series,
  fromPeriod,
  onDone,
  onClose,
}: {
  series: Series
  /** The month the new price starts in by default: the current month. */
  fromPeriod: string
  onDone: (label: string, undo: Undo) => void
  onClose: () => void
}) {
  const [from, setFrom] = useState(fromPeriod)
  const [amount, setAmount] = useState(amountText(priceFor(series, fromPeriod)))
  const cents = parseMoney(amount)
  const bad = amount.trim() !== '' && cents === null
  const months = Array.from({ length: 13 }, (_, i) => addMonths(fromPeriod, i))
  const earlier = priceFor(series, addMonths(from, -1))
  const { pending, error, save } = useSave(async () => {
    if (cents === null) return
    const undo = await seriesOps.setDefault(series, cents, from)
    onDone(`Changed price of ${series.name}`, undo)
  }, onClose)
  return (
    <Dialog
      title={`Edit ${series.name}`}
      onClose={onClose}
      dirty={amount !== amountText(priceFor(series, fromPeriod)) || from !== fromPeriod}
      error={error}
      onRetry={() => void save()}
      primary={{
        label: 'Save',
        onSubmit: () => void save(),
        pending,
        disabled: cents === null || cents === priceFor(series, from),
      }}
      className="bd-dialog"
    >
      <div className="bd-form">
        <MoneyInput label="Monthly price" value={amount} invalid={bad} onChange={setAmount} />
        <Select
          label="New price applies from"
          value={from}
          options={months.map((p) => ({
            value: p,
            label: p === fromPeriod ? `${monthName(p)} (this month)` : monthName(p),
          }))}
          onChange={setFrom}
        />
        <p className="bd-hint bd-wide">
          {cents === null
            ? 'Type the new monthly price.'
            : `${formatMoneyExact(cents, series.currency)} from ${monthName(from)} on. Earlier months, paid or planned, stay at ${formatMoneyExact(earlier, series.currency)}. Payments you edited by hand stay as they are.`}
        </p>
      </div>
    </Dialog>
  )
}

/**
 * "Split into monthly payments…": the preview of replacing an annual total by monthly payments.
 * Nothing is written until Confirm; the due day can be changed here, per month later.
 */
export function SplitDialog({
  plan,
  day,
  format,
  onDay,
  onConfirm,
  onClose,
}: {
  plan: SplitPlan
  day: number
  format: DateFormat
  onDay: (d: number) => void
  onConfirm: () => Promise<void>
  onClose: () => void
}) {
  const { pending, error, save } = useSave(onConfirm, onClose)
  const sum = plan.rows.reduce((s, r) => s + r.amount, 0)
  const paid = plan.rows.filter((r) => r.status === 'paid').length
  return (
    <Dialog
      title={`Split ${plan.aggregate.name} ${yearOf(plan.aggregate.date)} into monthly payments`}
      onClose={onClose}
      error={error}
      onRetry={() => void save()}
      primary={{
        label: `Split into ${plan.rows.length} payments`,
        onSubmit: () => void save(),
        pending,
        disabled: sum !== plan.total,
      }}
      className="bd-dialog bd-split"
    >
      <p className="bd-hint">
        The annual total of {formatMoneyExact(plan.total)} becomes {plan.rows.length} monthly
        payments, so the year still adds up to {formatMoneyExact(sum)}. The annual row is kept as
        evidence and no longer counted. Paid months are marked reconstructed from the annual total;
        their paid dates stay empty.
      </p>
      <div className="bd-form">
        <Field label="Due day of every month (1 to 28)">
          {({ id }) => (
            <input
              id={id}
              className="ui-input bd-num"
              inputMode="numeric"
              value={day}
              onChange={(e) => {
                const n = Number(e.target.value.replace(/\D/g, ''))
                onDay(Math.min(28, Math.max(1, n || 1)))
              }}
            />
          )}
        </Field>
      </div>
      <table className="bd-table bd-preview">
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">Due</th>
            <th scope="col" className="r">
              Amount
            </th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {plan.rows.map((r) => (
            <tr key={r.id}>
              <td>{monthLabel(r.period.slice(0, 7))}</td>
              <td className="bd-num">{dayText(r.date, format)}</td>
              <td className="r bd-num">{formatMoneyExact(r.amount)}</td>
              <td>{r.status === 'paid' ? 'Paid' : 'Planned'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>
              Total · {paid} paid, {plan.rows.length - paid} planned
            </td>
            <td className="r bd-num">{formatMoneyExact(sum)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </Dialog>
  )
}
