import { describe, expect, it } from 'vitest'
import { occurrenceId } from './recurrence'
import { blockMade, planRepair, type RepairInput } from './recurrenceRepair'

;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

const at = (d: number, h = 7) => new Date(2026, 11, d, h).getTime()
const S = 'series-1'
const task = (id: string, d: number, p: Partial<RepairInput['items'][number]> = {}) => ({
  id,
  name: 'Gym',
  status: 'todo' as const,
  start_at: at(d),
  due_at: at(d) + 15 * 60_000,
  deleted_at: null,
  parent_item_id: null,
  description: null,
  description_md: null,
  clickup_id: null as string | null,
  ...p,
})
const made = (d: number, p = {}) => task(occurrenceId(S, at(d)), d, p)

// A daily series: a ClickUp task on the 19th nobody finished, then one Block copy per day.
const clickup = task('cu-19', 19, { clickup_id: 'cu-test-1', due_at: at(19) + 30 * 60_000 })
const old = task('cu-18', 18, { clickup_id: 'x', status: 'cancelled' })
const d20 = made(20)
const d21 = made(21)
const d22 = made(22)
const d23 = made(23, { description_md: 'ASDASDSADASD\n' })
const series = {
  id: S,
  item_id: d23.id,
  rule: { trigger: 'schedule', action: 'create', members: ['cu-18', 'cu-19'] },
  deleted_at: null,
}
const input = (p: Partial<RepairInput> = {}): RepairInput => ({
  series,
  items: [old, clickup, d20, d21, d22, d23],
  entries: new Map(),
  withData: new Set(),
  ...p,
})

describe('planRepair', () => {
  it('recognises copies by the id the earlier engine derived', () => {
    expect(blockMade(S, d20)).toBe(true)
    expect(blockMade(S, clickup)).toBe(false)
    expect(blockMade(S, { ...d20, clickup_id: 'abc' })).toBe(false)
  })

  it('keeps the open ClickUp task and removes the four copies, merging the description', () => {
    const plan = planRepair(input({ entries: new Map([[d23.id, ['e1']]]) }))!
    expect(plan.keepId).toBe('cu-19')
    expect(plan.previousHeadId).toBe(d23.id)
    expect(plan.remove).toEqual([d20.id, d21.id, d22.id, d23.id])
    expect(plan.description).toEqual({ from: d23.id, text: 'ASDASDSADASD\n' })
    expect(plan.moveEntries).toEqual([{ id: 'e1', from: d23.id }])
    expect(plan.listed).toEqual([])
  })

  it('lists instead of removing: imported or hand-made tasks and copies with data', () => {
    const extra = task('cu-21', 21, { clickup_id: 'y' })
    const plan = planRepair(
      input({
        items: [clickup, extra, d20, d22, task('same-name', 22)],
        withData: new Set([d22.id]),
        series: { ...series, rule: { ...series.rule, members: ['cu-19', 'cu-21'] } },
      }),
    )!
    expect(plan.remove).toEqual([d20.id])
    expect(plan.listed).toEqual([
      { id: 'cu-21', reason: 'not made by Block (imported or added by hand)' },
      { id: d22.id, reason: 'has data of its own' },
    ])
  })

  it('is idempotent: nothing to do once one open task is left', () => {
    const removed = new Set([d20.id, d21.id, d22.id, d23.id])
    const after = input().items.map((i) => (removed.has(i.id) ? { ...i, deleted_at: 1 } : i))
    expect(planRepair(input({ items: after, series: { ...series, item_id: 'cu-19' } }))).toBeNull()
  })

  it('never touches a stopped series or finished tasks', () => {
    expect(planRepair(input({ series: { ...series, deleted_at: 5 } }))).toBeNull()
    const done = input().items.map((i) => ({ ...i, status: 'complete' as const }))
    expect(planRepair(input({ items: done }))).toBeNull()
  })
})

describe('planRepair after an earlier repair, when copies came back', () => {
  const text = 'ASDASDSADASD'
  const withText = (t: ReturnType<typeof task>) => ({ ...t, description_md: text })
  const keeper = withText(clickup)
  const copies = [20, 21, 22, 23, 24, 25, 26].map((d) => withText(made(d)))
  const head = withText(made(27))
  const repaired = {
    ...series,
    item_id: head.id,
    rule: {
      ...series.rule,
      repair: {
        at: 1,
        keptId: keeper.id,
        previousHeadId: copies[3]!.id,
        removed: copies.slice(0, 4).map((c) => c.id),
        movedEntries: [],
        description: null,
      },
    },
  }
  const after = (p: Partial<RepairInput> = {}) =>
    input({ series: repaired, items: [old, keeper, ...copies, head], ...p })

  it('cleans every extra copy, also those carrying the same description as the kept task', () => {
    const plan = planRepair(after())!
    expect(plan.keepId).toBe(head.id)
    expect(plan.remove).toEqual([keeper.id, ...copies.map((c) => c.id)])
    expect(plan.listed).toEqual([])
    expect(plan.description).toBeNull()
    expect(plan.previousHeadId).toBe(head.id)
  })

  it('keeps the earliest task when the series has no earlier repair (first run)', () => {
    const plan = planRepair(
      input({ items: [keeper, ...copies, head], series: { ...series, item_id: head.id } }),
    )!
    expect(plan.keepId).toBe(keeper.id)
    expect(plan.remove).toEqual([...copies.map((c) => c.id), head.id])
  })

  it('lists a copy whose description differs from the kept task', () => {
    const other = { ...copies[2]!, description_md: 'different' }
    const plan = planRepair(
      input({ items: [keeper, copies[0]!, other], series: { ...series, item_id: other.id } }),
    )!
    expect(plan.remove).toEqual([copies[0]!.id])
    expect(plan.listed).toEqual([{ id: other.id, reason: 'has its own description' }])
  })

  it('does not release the earlier keeper when it has time entries, data or children', () => {
    for (const p of [
      { entries: new Map([[keeper.id, ['e']]]) },
      { withData: new Set([keeper.id]) },
    ]) {
      const plan = planRepair(after(p))!
      expect(plan.keepId).toBe(head.id)
      expect(plan.remove).not.toContain(keeper.id)
      expect(plan.listed).toEqual([{ id: keeper.id, reason: 'has data of its own' }])
    }
  })

  it('falls back to the earliest task when the head is no longer open', () => {
    const done = { ...head, status: 'complete' as const }
    const plan = planRepair(after({ items: [old, keeper, ...copies, done] }))!
    expect(plan.keepId).toBe(keeper.id)
  })

  it('is idempotent: one open task left means nothing to do', () => {
    const gone = [keeper, ...copies].map((i) => ({ ...i, deleted_at: 9 }))
    expect(planRepair(after({ items: [old, ...gone, head] }))).toBeNull()
  })
})
