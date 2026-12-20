import { describe, expect, it } from 'vitest'
import { planStart, remainingLabel, runningEntries, stopEntry } from './timer'
import type { Item, TimeEntry } from './types'

const e = (id: string, item: string, start: number, end: number | null): TimeEntry => ({
  id,
  item_id: item,
  start_at: start,
  end_at: end,
  duration_ms: end === null ? null : end - start,
  description: null,
  billable: 0,
  source: null,
  created_at: start,
  updated_at: start,
  deleted_at: null,
})

describe('timer', () => {
  it('finds running entries, ignoring stopped and deleted ones', () => {
    const del = { ...e('d', 'x', 1, null), deleted_at: 9 }
    expect(runningEntries([e('a', 'x', 1, null), e('b', 'x', 1, 2), del]).map((r) => r.id)).toEqual(
      ['a'],
    )
  })
  it('stops an entry with its duration', () => {
    const s = stopEntry(e('a', 'x', 1000, null), 4000)
    expect(s).toMatchObject({ end_at: 4000, duration_ms: 3000, updated_at: 4000 })
  })
  it('starts a timer and stops the running one first', () => {
    const plan = planStart([e('a', 'x', 1000, null)], 'y', 5000, 'new')
    expect(plan.stop.map((s) => [s.id, s.end_at])).toEqual([['a', 5000]])
    expect(plan.start).toMatchObject({
      id: 'new',
      item_id: 'y',
      start_at: 5000,
      end_at: null,
      duration_ms: null,
      created_at: 5000,
      updated_at: 5000,
      deleted_at: null,
      source: 'timer',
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

import { applyEntryText, groupByDay, planResume, planToggle, trackedMs } from './timer'

const H = 3_600_000
const at2 = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()

describe('taskless and resumed timers', () => {
  it('starts a taskless timer with notes and billable carried over', () => {
    const plan = planStart([], null, 100, 'n', { description: 'plan', billable: 1 })
    expect(plan.start).toMatchObject({ item_id: null, description: 'plan', billable: 1 })
  })
  it('does nothing when a taskless timer is already running', () => {
    expect(planStart([e('a', null as never, 1, null)], null, 9, 'n')).toEqual({
      stop: [],
      start: null,
    })
  })
  it('resumes the most recently finished entry on its task', () => {
    const old = { ...e('old', 'a', 100, 200), description: 'n1' }
    const last = { ...e('last', 'b', 300, 900), description: 'n2', billable: 1 as const }
    const deleted = { ...e('del', 'c', 950, 990), deleted_at: 1 }
    const plan = planResume([old, last, deleted], 2000, 'new')
    expect(plan.start).toMatchObject({
      item_id: 'b',
      description: 'n2',
      billable: 1,
      start_at: 2000,
    })
  })
  it('has nothing to resume without finished entries', () => {
    expect(planResume([e('r', 'a', 1, null)], 5, 'n')).toEqual({ stop: [], start: null })
  })
  it('toggles: stops when running, otherwise starts without a task', () => {
    expect(planToggle([e('a', 'x', 1000, null)], 5000, 'n').stop[0]).toMatchObject({ end_at: 5000 })
    expect(planToggle([e('a', 'x', 1000, null)], 5000, 'n').start).toBeNull()
    expect(planToggle([], 5000, 'n').start).toMatchObject({ item_id: null, start_at: 5000 })
  })
})

describe('trackedMs', () => {
  it('sums finished entries and counts a running one up to now, ignoring deleted', () => {
    const list = [
      e('a', 'x', 0, H),
      e('b', 'x', 2 * H, null),
      { ...e('c', 'x', 0, H), deleted_at: 1 },
    ]
    expect(trackedMs(list, 3 * H)).toBe(2 * H)
  })
})

describe('groupByDay', () => {
  it('groups newest first by local start day with totals', () => {
    const list = [
      e('a', 'x', at2(9, 16, 58), at2(9, 18, 28)),
      e('b', 'x', at2(9, 9), at2(9, 10)),
      e('c', 'y', at2(18, 8), at2(18, 8, 30)),
    ]
    const g = groupByDay(list, at2(18, 12))
    expect(g.map((d) => [d.key, d.totalMs, d.entries.map((x) => x.id)])).toEqual([
      ['2026-12-18', 30 * 60_000, ['c']],
      ['2026-12-09', 2.5 * H, ['a', 'b']],
    ])
  })
  it('adds the running entry so far to its day and skips deleted rows', () => {
    const g = groupByDay(
      [e('r', 'x', at2(18, 8), null), { ...e('d', 'x', at2(18, 1), at2(18, 2)), deleted_at: 3 }],
      at2(18, 9),
    )
    expect(g).toHaveLength(1)
    expect(g[0]).toMatchObject({ totalMs: H, entries: [{ id: 'r' }] })
  })
})

describe('applyEntryText', () => {
  const day = at2(18, 0)
  const form = { start: at2(18, 16), end: at2(18, 17) }
  it('a duration keeps the start and moves the end', () => {
    expect(applyEntryText('1h 30m', form, day)).toEqual({
      start: at2(18, 16),
      end: at2(18, 17, 30),
    })
  })
  it('a duration on a new entry ends at the given time', () => {
    expect(applyEntryText('1h 30m', form, day, undefined, at2(18, 12))).toEqual({
      start: at2(18, 10, 30),
      end: at2(18, 12),
    })
  })
  it('a bare number is hours, as in ClickUp', () => {
    expect(applyEntryText('45', form, day, undefined, at2(18, 12))).toEqual({
      start: at2(18, 12) - 45 * H,
      end: at2(18, 12),
    })
    expect(applyEntryText('1.5', form, day)).toEqual({ start: at2(18, 16), end: at2(18, 17, 30) })
  })
  it('an edited duration keeps the end and moves the start', () => {
    expect(applyEntryText('2h', form, day, undefined, form.end)).toEqual({
      start: at2(18, 15),
      end: at2(18, 17),
    })
  })
  it('a range sets both ends, across midnight too', () => {
    expect(applyEntryText('3:30pm-5pm', form, day)).toEqual({
      start: at2(18, 15, 30),
      end: at2(18, 17),
    })
    expect(applyEntryText('23:00-01:00', form, day)).toEqual({
      start: at2(18, 23),
      end: at2(19, 1),
    })
  })
  it('is null for text that is neither', () => {
    expect(applyEntryText('later', form, day)).toBeNull()
  })
})

import { subtaskIds, trackedWithSubtasks } from './timer'

describe('subtask roll-up', () => {
  const it2 = (id: string, parent: string | null) => ({
    id,
    parent_item_id: parent,
    deleted_at: null,
  })
  const items = [it2('a', null), it2('b', 'a'), it2('c', 'b'), it2('x', null)]
  it('finds all nested subtasks', () => {
    expect([...subtaskIds(items, 'a')].sort()).toEqual(['b', 'c'])
  })
  it('splits tracked time into own and rolled-up subtask time', () => {
    const list = [
      e('1', 'a', 0, H),
      e('2', 'b', 0, 2 * H),
      e('3', 'c', 0, H),
      e('4', 'x', 0, 9 * H),
    ]
    expect(trackedWithSubtasks(list, items, 'a', 99 * H)).toEqual({ own: H, subtasks: 3 * H })
  })
})

import { entriesOnDay, entryDayLabel, timerColor, trackedOnDay } from './timer'
import type { Container } from './types'

const box = (id: string, parent: string | null, color: string | null): Container =>
  ({ id, parent_id: parent, color, name: id }) as Container

describe('timerColor', () => {
  const tree = [box('s', null, '#aa0000'), box('f', 's', null), box('l', 'f', '#00bb00')]
  it('uses the list colour, else the nearest coloured parent, else the space', () => {
    expect(timerColor(tree, 'l')).toBe('#00bb00')
    expect(
      timerColor([box('s', null, '#aa0000'), box('f', 's', null), box('l', 'f', null)], 'l'),
    ).toBe('#aa0000')
    expect(timerColor(tree, 'missing')).toBeNull()
    expect(timerColor([box('s', null, null)], 's')).toBeNull()
  })
})

describe('entriesOnDay', () => {
  it('keeps the entries on the day of `now`, newest first, running included', () => {
    const list = [
      e('old', 'x', at2(17, 23), at2(17, 23, 30)),
      e('late', 'x', at2(17, 23, 50), null),
      e('a', 'x', at2(18, 8), at2(18, 9)),
      e('r', 'x', at2(18, 11), null),
      { ...e('d', 'x', at2(18, 10), at2(18, 10, 5)), deleted_at: 1 },
      e('next', 'x', at2(19, 1), at2(19, 2)),
    ]
    expect(entriesOnDay(list, at2(18, 12)).map((x) => x.id)).toEqual(['r', 'a', 'late'])
    // A timer started before midnight counts only its part of today.
    const run = [e('late', 'x', at2(17, 23, 50), null)]
    expect(trackedOnDay(run, at2(18, 0, 17))).toBe(17 * 60_000)
  })
})

describe('entryDayLabel', () => {
  const now = at2(18, 12)
  it('says Today, Yesterday and Tomorrow, else weekday day month, year when not this one', () => {
    expect(entryDayLabel(at2(18, 1), now)).toBe('Today')
    expect(entryDayLabel(at2(17, 23), now)).toBe('Yesterday')
    expect(entryDayLabel(at2(19, 9), now)).toBe('Tomorrow')
    expect(entryDayLabel(at2(15, 9), now)).toBe('Tue 15 Dec')
    expect(entryDayLabel(new Date(2025, 11, 15, 9).getTime(), now)).toBe('Mon 15 Dec 2025')
  })
})
