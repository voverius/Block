import {
  DEFAULT_RATES,
  RATE_KEY,
  SCOPE_KEY,
  planRenewal,
  type Rate,
  type RenewalMode,
} from '../lib/budget'
import { uuidv7 } from '../lib/uuid'
import type { BudgetSetting, Expense } from '../lib/types'
import { store as defaultStore, type Store } from './store'

/** A new manual expense; `date` is YYYY-MM-DD and `amount` is in cents. */
export type ExpenseDraft = Pick<Expense, 'date' | 'amount' | 'category' | 'name' | 'status'> &
  Partial<Pick<Expense, 'notes' | 'repeat' | 'parent_id' | 'currency'>>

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
   * Subscription action (see `planRenewal`): "pay" records the payment, "schedule" plans the
   * next occurrence. Returns the row that was changed or added.
   */
  async function renew(last: Expense, mode: RenewalMode): Promise<Expense | undefined> {
    const plan = planRenewal(last, mode)
    if (!plan) return undefined
    if (plan.type === 'mark-paid') return (await edit(plan.id, { status: 'paid' })) as Expense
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

  return { add, edit, remove, restore, renew, setting, saveRates, saveScope, adjust }
}

export const budget = makeBudget()
