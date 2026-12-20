import { useState } from 'react'
import { budget } from '../data/budget'
import { BUILD_CATEGORY, buildOptions, monthLabel, parseMoney, yearOf } from '../lib/budget'
import type { LabourMonth } from '../lib/budget'
import type { Build, Expense, ExpenseRepeat, ExpenseStatus } from '../lib/types'
import { DateInput, Dialog, Field, Select } from './controls'

const STATUS = [
  { value: 'paid', label: 'Paid' },
  { value: 'planned', label: 'Planned' },
] as const satisfies { value: ExpenseStatus; label: string }[]
const CATEGORY = [
  { value: 'Software', label: 'Software' },
  { value: 'Hardware', label: 'Hardware' },
]
const REPEAT = [
  { value: 'none', label: 'None' },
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
 * Repeats (Software only), Build (Hardware only), Notes.
 */
export function ExpenseDialog({
  expense,
  preset,
  date: initialDate,
  builds,
  onClose,
}: {
  expense: Expense | null
  /** The category of a group's "+ Add expense". */
  preset?: string
  date: string
  builds: Build[]
  onClose: () => void
}) {
  const start = {
    name: expense?.name ?? '',
    amount: expense ? amountText(expense.amount) : '',
    date: expense?.date ?? initialDate,
    status: expense?.status ?? 'paid',
    category: expense?.category ?? preset ?? 'Software',
    repeat: expense?.repeat ?? 'none',
    build: expense?.build_id ?? NO_BUILD,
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
    if (expense) await budget.edit(expense.id, body)
    else await budget.add(body)
  }, onClose)

  return (
    <>
      <Dialog
        title={expense ? 'Edit expense' : 'Add expense'}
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
            options={CATEGORY}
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
