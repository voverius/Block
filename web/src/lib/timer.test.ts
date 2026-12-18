import { describe, expect, it } from 'vitest'
import { planStart, remainingLabel, runningEntries, stopEntry } from './timer'
import type { Item, TimeEntry } from './types'

const e = (id: string, item: string, start: number, end: number | null): TimeEntry => ({
  id, item_id: item, start_at: start, end_at: end, duration_ms: end === null ? null : end - start,
  description: null, billable: 0, source: null, created_at: start, updated_at: start,
  deleted_at: null,
})

describe('timer', () => {
  it('finds running entries, ignoring stopped and deleted ones', () => {
    const del = { ...e('d', 'x', 1, null), deleted_at: 9 }
    expect(runningEntries([e('a', 'x', 1, null), e('b', 'x', 1, 2), del]).map((r) => r.id))
      .toEqual(['a'])
  })
  it('stops an entry with its duration', () => {
    const s = stopEntry(e('a', 'x', 1000, null), 4000)
    expect(s).toMatchObject({ end_at: 4000, duration_ms: 3000, updated_at: 4000 })
  })
  it('starts a timer and stops the running one first', () => {
    const plan = planStart([e('a', 'x', 1000, null)], 'y', 5000, 'new')
    expect(plan.stop.map((s) => [s.id, s.end_at])).toEqual([['a', 5000]])
    expect(plan.start).toMatchObject({
      id: 'new', item_id: 'y', start_at: 5000, end_at: null, duration_ms: null,
      created_at: 5000, updated_at: 5000, deleted_at: null, source: 'timer',
    })
  })
  it('stops every running entry when sync left several', () => {
    const plan = planStart([e('a', 'x', 1, null), e('b', 'z', 2, null)], 'y', 9, 'n')
    expect(plan.stop.map((s) => s.id).sort()).toEqual(['a', 'b'])
  })
  it('does nothing when the task is already running', () => {
    const plan = planStart([e('a', 'x', 1000, null)], 'x', 5000, 'new')
    expect(plan).toEqual({ stop: [], start: null })
  })
  it('labels the time left on a block', () => {
    const h = 3_600_000
    const item = { start_at: 16 * h, due_at: 18 * h } as Item
    expect(remainingLabel(item, 16 * h + 25 * 60_000)).toBe('1h 35m left')
    expect(remainingLabel(item, 10 * h)).toBe('2h left')
    expect(remainingLabel(item, 18 * h + 10 * 60_000)).toBe('10m over')
    expect(remainingLabel({ start_at: null, due_at: 5 } as Item, 1)).toBeNull()
  })
  it('shows no countdown on a completed task', () => {
    const done = { start_at: 1, due_at: 2, status: 'complete' } as Item
    expect(remainingLabel(done, 10)).toBeNull()
  })
})
