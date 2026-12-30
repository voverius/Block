import { YEAR_LIST_KEY } from '../lib/year'
import {
  DEFAULT_RATES,
  CATEGORY_KEY,
  parseCategories,
  RATE_KEY,
  SCOPE_KEY,
  planRenewal,
  type CancelPlan,
  type Rate,
  type RenewalMode,
} from '../lib/budget'
import {
  SERIES_KEY,
  UNDONE,
  dueOf,
  isExtra,
  isUndone,
  isVirtual,
  newSeries,
  occurrenceId,
  parseSeries,
  priceFor,
  seriesKey,
  withPrice,
  type ConvertPlan,
  type Series,
  type SplitPlan,
} from '../lib/budgetSeries'
import { uuidv7 } from '../lib/uuid'
import type { Build, BudgetSetting, Expense } from '../lib/types'
import { store as defaultStore, type Store } from './store'

/** A new manual expense; `date` is YYYY-MM-DD and `amount` is in cents. */
export type ExpenseDraft = Pick<Expense, 'date' | 'amount' | 'category' | 'name' | 'status'> &
  Partial<Pick<Expense, 'notes' | 'repeat' | 'parent_id' | 'currency' | 'build_id'>>

/** A new build: its own record with no amount (its total is the sum of its parts). */
export type BuildDraft = Pick<Build, 'name' | 'date' | 'notes'>

export function makeBudget(store: Store = defaultStore, now: () => number = Date.now) {
  function row(d: ExpenseDraft, extra: Partial<Expense> = {}): Expense {
    const t = now()
    return {
      id: uuidv7(),
      currency: 'EUR',
      notes: null,
      repeat: 'none',
      parent_id: null,
      kind: 'expense',
      hours: null,
      build_id: null,
      created_at: t,
      updated_at: t,
      deleted_at: null,
      ...d,
      ...extra,
    }
  }

  async function add(d: ExpenseDraft): Promise<Expense> {
    const e = row(d)
    await store.put('expenses', [e])
    return e
  }

  const edit = (id: string, patch: Partial<Expense>) => store.update('expenses', id, patch)
  const remove = (id: string) => store.remove('expenses', id)
  const restore = (id: string) => store.update('expenses', id, { deleted_at: null })

  /**
   * Cancels a repeating expense: its occurrences stop repeating and its planned future payments
   * are removed. Past payments stay. Returns the undo.
   */
  async function cancelRepeat(plan: CancelPlan): Promise<() => Promise<void>> {
    for (const x of plan.stop) await edit(x.id, { repeat: 'none' })
    for (const x of plan.drop) await remove(x.id)
    return async () => {
      for (const x of plan.stop) await edit(x.id, { repeat: x.repeat })
      for (const x of plan.drop) await restore(x.id)
    }
  }

  /** A copy of an expense as a new row (same build, same fields). */
  async function duplicate(e: Expense): Promise<Expense> {
    const t = now()
    const copy: Expense = { ...e, id: uuidv7(), created_at: t, updated_at: t, deleted_at: null }
    delete copy.rev
    await store.put('expenses', [copy])
    return copy
  }

  async function addBuild(d: BuildDraft): Promise<Build> {
    const t = now()
    const b: Build = { id: uuidv7(), ...d, created_at: t, updated_at: t, deleted_at: null }
    await store.put('builds', [b])
    return b
  }
  const editBuild = (id: string, patch: Partial<BuildDraft>) => store.update('builds', id, patch)

  /**
   * Deletes a build; its parts stay as unassigned expenses. Returns the undo, which brings the
   * build back with the same parts.
   */
  async function removeBuild(id: string): Promise<() => Promise<void>> {
    const parts = (await store.db.expenses.where('build_id').equals(id).toArray()).filter(
      (e) => e.deleted_at === null,
    )
    for (const p of parts) await edit(p.id, { build_id: null })
    await store.remove('builds', id)
    return async () => {
      await store.update('builds', id, { deleted_at: null })
      for (const p of parts) await edit(p.id, { build_id: id })
    }
  }

  /**
   * Subscription action (see `planRenewal`): "pay" records the payment, "schedule" plans the
   * next occurrence. Returns the row that was changed or added.
   */
  async function renew(
    last: Expense,
    mode: RenewalMode,
    today: string,
    due?: string,
  ): Promise<Expense | undefined> {
    const plan = planRenewal(last, mode, today, due)
    if (!plan) return undefined
    if (plan.type === 'mark-paid') {
      return (await edit(plan.id, { status: 'paid', date: plan.date, due: plan.due })) as Expense
    }
    return add({ ...plan.draft, parent_id: null })
  }

  async function setting(id: string): Promise<BudgetSetting | undefined> {
    return store.db.budget_settings.get(id)
  }

  async function saveSetting(id: string, value: unknown) {
    const t = now()
    const cur = await setting(id)
    await store.put('budget_settings', [
      { id, value, created_at: cur?.created_at ?? t, updated_at: t, deleted_at: null },
    ])
  }

  const saveRates = (rates: Rate[]) => saveSetting(RATE_KEY, rates.length ? rates : DEFAULT_RATES)
  const saveScope = (container_ids: string[]) => saveSetting(SCOPE_KEY, { container_ids })
  const saveCategories = (names: string[]) => saveSetting(CATEGORY_KEY, parseCategories(names))
  const saveYearList = (name: string) => saveSetting(YEAR_LIST_KEY, name.trim())

  /** Sets or replaces the adjustment of a month; `month` is YYYY-MM. */
  async function adjust(
    month: string,
    p: { amount: number; hours: number | null; note: string | null; status: 'planned' | 'paid' },
    existingId: string | null,
  ): Promise<string> {
    const fields = {
      date: `${month}-01`,
      amount: p.amount,
      hours: p.hours,
      notes: p.note,
      status: p.status,
      category: 'Labour',
    }
    if (existingId) {
      await edit(existingId, { ...fields, deleted_at: null })
      return existingId
    }
    const e = row({ ...fields, name: `Labour ${month}` }, { kind: 'labour_adjust' })
    await store.put('expenses', [e])
    return e.id
  }

  return {
    add,
    edit,
    remove,
    restore,
    duplicate,
    cancelRepeat,
    addBuild,
    editBuild,
    removeBuild,
    renew,
    setting,
    saveRates,
    saveScope,
    saveCategories,
    saveYearList,
    adjust,
  }
}

/** Puts things back as they were: pushed on the undo stack by the caller. */
export type Undo = () => Promise<void>

/** What the payment sheet may change on one monthly payment. */
export type OccurrencePatch = Partial<
  Pick<Expense, 'amount' | 'date' | 'status' | 'state' | 'paid_on' | 'notes'>
>

export function makeSeriesOps(store: Store = defaultStore, now: () => number = Date.now) {
  const base = (s: Series, period: string): Expense => {
    const t = now()
    return {
      id: occurrenceId(s.id, period),
      date: dueOf(s.anchor, period),
      amount: priceFor(s, period),
      currency: s.currency,
      category: s.category,
      name: s.name,
      status: 'planned',
      parent_id: null,
      notes: null,
      repeat: 'monthly',
      kind: 'expense',
      hours: null,
      build_id: null,
      series_id: s.id,
      period,
      state: null,
      paid_on: null,
      provenance: null,
      created_at: t,
      updated_at: t,
      deleted_at: null,
    }
  }
  const stored = (id: string) => store.db.expenses.get(id)

  /** Writes a payment of a series: a projected one is stored with `patch` on top. */
  async function write(s: Series, e: Expense, patch: Partial<Expense>): Promise<Expense> {
    const cur = await stored(isVirtual(e) ? occurrenceId(s.id, e.period!) : e.id)
    // A month an Undo put back to its projection starts again from the projection.
    const row =
      cur && !isUndone(cur)
        ? { ...cur, ...patch, updated_at: now() }
        : { ...base(s, e.period!), ...(cur ? { created_at: cur.created_at } : {}), ...patch }
    await store.put('expenses', [row as Expense])
    return row as Expense
  }
  const restoreRow =
    (row: Expense | undefined, id: string): Undo =>
    async () => {
      if (row) await store.put('expenses', [{ ...row, updated_at: now() }])
      // It was only projected: back to the projection. A plain delete would suppress the month.
      else await store.update('expenses', id, { deleted_at: now(), provenance: UNDONE })
    }

  /** Edit price, due date, status, paid date or notes of one month; the default stays. */
  async function edit(s: Series, e: Expense, patch: OccurrencePatch): Promise<Undo> {
    const before = isVirtual(e) ? undefined : await stored(e.id)
    const row = await write(s, e, patch)
    const undoRow = restoreRow(before, row.id)
    const period = e.period
    if (patch.amount === undefined || !period || isExtra(e)) return undoRow
    // A price that differs from the default is an explicit override, kept with the series.
    const cur = await store.db.budget_settings.get(SERIES_KEY + s.id)
    if (!cur) return undoRow
    const latest = cur.value as Series
    const was = (latest.held ?? []).includes(period)
    // Saving the sheet without touching the price (notes, status) keeps the override as it was.
    const same = patch.amount === (before?.amount ?? e.amount)
    const is = same ? was : patch.amount !== priceFor(latest, period)
    if (was === is) return undoRow
    await setHeld(cur, latest, period, is)
    return async () => {
      await undoRow()
      const again = await store.db.budget_settings.get(SERIES_KEY + s.id)
      if (again) await setHeld(again, again.value as Series, period, was)
    }
  }
  async function setHeld(cur: BudgetSetting, s: Series, period: string, on: boolean) {
    const rest = (s.held ?? []).filter((p) => p !== period)
    const held = on ? [...rest, period].sort() : rest
    const bare: Series = { ...s }
    delete bare.held
    await store.put('budget_settings', [
      { ...cur, value: held.length ? { ...bare, held } : bare, updated_at: now() },
    ])
  }
  const markPaid = (s: Series, e: Expense, today: string) =>
    edit(s, e, { status: 'paid', paid_on: today })
  async function skip(s: Series, e: Expense, on: boolean): Promise<Undo> {
    const before = isVirtual(e) ? undefined : await stored(e.id)
    const row = await write(s, e, { state: on ? 'skipped' : null, status: 'planned' })
    return restoreRow(before, row.id)
  }
  /** Soft delete: the row stays with series and period, so the month is never projected again. */
  async function remove(s: Series, e: Expense): Promise<Undo> {
    const before = isVirtual(e) ? undefined : await stored(e.id)
    const row = await write(s, e, { deleted_at: now() })
    return restoreRow(before, row.id)
  }
  /** Adds a regular month (clearing a deletion of it) or, with `extra`, a one-off charge. */
  async function add(
    s: Series,
    p: { period: string; amount: number; date?: string; notes?: string | null; extra?: boolean },
  ): Promise<Expense> {
    if (p.extra) {
      const t = now()
      const row: Expense = {
        ...base(s, p.period),
        id: uuidv7(),
        date: p.date ?? dueOf(s.anchor, p.period),
        amount: p.amount,
        repeat: 'none',
        notes: p.notes ?? null,
        provenance: 'extra',
        created_at: t,
        updated_at: t,
      }
      await store.put('expenses', [row])
      return row
    }
    const cur = await stored(occurrenceId(s.id, p.period))
    if (cur && cur.deleted_at === null) throw new Error(`${p.period} already has a payment`)
    const row: Expense = {
      ...(cur && !isUndone(cur) ? cur : base(s, p.period)),
      amount: p.amount,
      notes: p.notes ?? null,
      status: 'planned',
      state: null,
      paid_on: null,
      deleted_at: null,
      updated_at: now(),
    }
    await store.put('expenses', [row])
    // A custom price is an override a later default change must not touch.
    const set = await store.db.budget_settings.get(SERIES_KEY + s.id)
    const latest = set?.value as Series | undefined
    if (set && latest) {
      const is = p.amount !== priceFor(latest, p.period)
      if ((latest.held ?? []).includes(p.period) !== is) await setHeld(set, latest, p.period, is)
    }
    return row
  }

  async function saveSeries(s: Series, cur?: BudgetSetting) {
    const t = now()
    await store.put('budget_settings', [
      {
        id: SERIES_KEY + s.id,
        value: s,
        created_at: cur?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      },
    ])
  }

  /**
   * Splits an annual total into its monthly payments in one transaction: the payments (same ids
   * on a repeat), the series and the aggregate marked superseded. Returns the undo.
   */
  async function split(plan: SplitPlan): Promise<Undo> {
    const agg = await stored(plan.aggregate.id)
    if (!agg || agg.state === 'superseded') throw new Error('Already split into monthly payments')
    const curSetting = await store.db.budget_settings.get(SERIES_KEY + plan.series.id)
    const t = now()
    const rows: Expense[] = plan.rows.map((r) => ({
      ...base(plan.series, r.period),
      id: r.id,
      date: r.date,
      amount: r.amount,
      status: r.status,
      provenance: 'annual_split',
      notes: r.status === 'paid' ? 'Reconstructed from annual total' : null,
      created_at: t,
      updated_at: t,
    }))
    await store.putAll({
      expenses: [...rows, { ...agg, state: 'superseded', updated_at: t }],
      budget_settings: [
        {
          id: SERIES_KEY + plan.series.id,
          value: plan.series,
          created_at: curSetting?.created_at ?? t,
          updated_at: t,
          deleted_at: null,
        },
      ],
    })
    return async () => {
      const u = now()
      const back = await Promise.all(rows.map((r) => stored(r.id)))
      await store.putAll({
        expenses: [
          ...back
            .filter((r): r is Expense => !!r)
            .map((r) => ({ ...r, deleted_at: u, updated_at: u })),
          { ...agg, updated_at: u },
        ],
        budget_settings: [
          {
            id: SERIES_KEY + plan.series.id,
            value: curSetting?.value ?? plan.series,
            created_at: curSetting?.created_at ?? t,
            updated_at: u,
            deleted_at: curSetting ? curSetting.deleted_at : u,
          },
        ],
      })
    }
  }

  /**
   * A new price from `fromPeriod` (YYYY-MM) on: earlier months keep their price. Unpaid stored
   * payments from then on that still carry the old price follow; payments edited by hand stay.
   * The price history is a synced setting, so every device shows the same months.
   */
  async function setDefault(s: Series, amount: number, fromPeriod: string): Promise<Undo> {
    const cur = await store.db.budget_settings.get(SERIES_KEY + s.id)
    const t = now()
    const held = (cur?.value as Series | undefined)?.held ?? s.held ?? []
    const before = (await store.db.expenses.toArray()).filter(
      (e) =>
        e.series_id === s.id &&
        e.deleted_at === null &&
        e.status === 'planned' &&
        !isExtra(e) &&
        !!e.period &&
        e.period >= fromPeriod &&
        !held.includes(e.period) &&
        e.amount === priceFor(s, e.period),
    )
    const next: Series = {
      ...s,
      held: held.length ? held : undefined,
      prices: withPrice(s, amount, fromPeriod),
      amount,
    }
    await store.putAll({
      expenses: before.map((e) => ({ ...e, amount, updated_at: t })),
      budget_settings: [
        {
          id: SERIES_KEY + s.id,
          value: next,
          created_at: cur?.created_at ?? t,
          updated_at: t,
          deleted_at: null,
        },
      ],
    })
    return async () => {
      const u = now()
      await store.putAll({
        expenses: before.map((e) => ({ ...e, updated_at: u })),
        budget_settings: [
          {
            id: SERIES_KEY + s.id,
            value: s,
            created_at: cur?.created_at ?? t,
            updated_at: u,
            deleted_at: null,
          },
        ],
      })
    }
  }

  /** Stops a subscription after `today`: paid history stays, unpaid payments after it go. */
  async function stop(s: Series, today: string): Promise<Undo> {
    const gone = (await store.db.expenses.where('date').above(today).toArray()).filter(
      (e) => e.series_id === s.id && e.deleted_at === null && e.status === 'planned',
    )
    const cur = await store.db.budget_settings.get(SERIES_KEY + s.id)
    const t = now()
    await store.putAll({
      expenses: gone.map((e) => ({ ...e, deleted_at: t, updated_at: t })),
      budget_settings: [
        {
          id: SERIES_KEY + s.id,
          value: { ...s, stopped: today },
          created_at: cur?.created_at ?? t,
          updated_at: t,
          deleted_at: null,
        },
      ],
    })
    return async () => {
      const u = now()
      await store.putAll({
        expenses: gone.map((e) => ({ ...e, updated_at: u })),
        budget_settings: [
          {
            id: SERIES_KEY + s.id,
            value: { ...s, stopped: s.stopped },
            created_at: cur?.created_at ?? t,
            updated_at: u,
            deleted_at: null,
          },
        ],
      })
    }
  }

  /**
   * Starts a monthly subscription: its first payment and the series in one write. Later months
   * are projected. A name that is already a subscription is refused.
   */
  async function create(d: {
    name: string
    category: string
    amount: number
    date: string
    status: Expense['status']
    notes: string | null
    currency?: string
  }): Promise<Undo> {
    const all = parseSeries(await store.db.budget_settings.toArray())
    const s = newSeries({ ...d, currency: d.currency ?? 'EUR' }, uuidv7())
    if (all.some((x) => seriesKey(x) === seriesKey(s))) {
      throw new Error(`${d.name} is already a subscription: add a payment to it instead`)
    }
    const row: Expense = {
      ...base(s, d.date.slice(0, 7)),
      date: d.date,
      status: d.status,
      paid_on: d.status === 'paid' ? d.date : null,
      notes: d.notes,
    }
    const t = now()
    await store.putAll({
      expenses: [row],
      budget_settings: [
        { id: SERIES_KEY + s.id, value: s, created_at: t, updated_at: t, deleted_at: null },
      ],
    })
    return async () => {
      const u = now()
      await store.putAll({
        expenses: [{ ...row, deleted_at: u, updated_at: u }],
        budget_settings: [
          { id: SERIES_KEY + s.id, value: s, created_at: t, updated_at: u, deleted_at: u },
        ],
      })
    }
  }

  /** Makes expenses that already repeat monthly into one subscription (rows keep their ids). */
  async function convert(plan: ConvertPlan): Promise<Undo> {
    const before = (await Promise.all(plan.rows.map((r) => stored(r.id)))).filter(
      (r): r is Expense => !!r,
    )
    const t = now()
    const rows = before.map((r) => ({
      ...r,
      repeat: 'monthly' as const,
      series_id: plan.series.id,
      period: plan.rows.find((x) => x.id === r.id)!.period,
      paid_on: r.status === 'paid' ? r.date : null,
      updated_at: t,
    }))
    await store.putAll({
      expenses: rows,
      budget_settings: [
        {
          id: SERIES_KEY + plan.series.id,
          value: plan.series,
          created_at: t,
          updated_at: t,
          deleted_at: null,
        },
      ],
    })
    return async () => {
      const u = now()
      await store.putAll({
        expenses: before.map((r) => ({ ...r, updated_at: u })),
        budget_settings: [
          {
            id: SERIES_KEY + plan.series.id,
            value: plan.series,
            created_at: t,
            updated_at: u,
            deleted_at: u,
          },
        ],
      })
    }
  }

  return { edit, markPaid, skip, remove, add, split, setDefault, stop, saveSeries, create, convert }
}

export const budget = makeBudget()
export const seriesOps = makeSeriesOps()
