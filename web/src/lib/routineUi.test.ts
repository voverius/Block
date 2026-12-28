import { describe, expect, it } from 'vitest'
import type { DayState } from './routines'
import {
  taskRoutineLabel,
  checkInAction,
  dayWord,
  dotsSummary,
  effectText,
  repeatRule,
  firstRuleDay,
  targetText,
  weekdayNames,
} from './routineUi'

const today = (
  over: Partial<{ state: DayState; hasRealOccurrence: boolean; canDone: boolean }>,
) => ({
  archived: false,
  today: {
    state: 'pending' as DayState,
    hasRealOccurrence: true,
    canDone: true,
    canSkip: true,
    ...over,
  },
})

describe('check-in action', () => {
  it('completes the real task when one is due', () => {
    expect(checkInAction(today({}))).toEqual({ kind: 'done', label: 'Done today' })
  })
  it('records history only without a real occurrence today', () => {
    expect(checkInAction(today({ hasRealOccurrence: false }))).toEqual({
      kind: 'record',
      label: 'Record check-in',
    })
  })
  it('shows a finished day as checked and offers nothing on off days', () => {
    expect(checkInAction(today({ state: 'done', canDone: false })).kind).toBe('checked')
    expect(checkInAction(today({ state: 'off', canDone: false })).kind).toBe('none')
    expect(checkInAction({ ...today({}), archived: true }).kind).toBe('none')
  })
})

describe('words for colour-free reading', () => {
  it('names each state', () => {
    expect(dayWord('off')).toBe('not expected')
    expect(dayWord('missed')).toBe('missed')
  })
  it('summarises a week for screen readers', () => {
    const days = ['done', 'missed', 'pending', 'off', 'off', 'off', 'off'].map((state, i) => ({
      date: `2026-12-${21 + i}`,
      state: state as never,
    }))
    expect(dotsSummary(days)).toBe(
      'Mon done, Tue missed, Wed pending, Thu not expected, Fri not expected, Sat not expected, Sun not expected',
    )
  })
})

describe('target wording', () => {
  it('words weekly and scheduled goals', () => {
    const base = { effective_from: '2026-12-21', weekdays: 0 }
    expect(targetText({ ...base, mode: 'weekly', per_week: 3 })).toBe('3 days per week')
    expect(targetText({ ...base, mode: 'weekly', per_week: 1 })).toBe('1 day per week')
    expect(targetText({ ...base, mode: 'scheduled', per_week: null, weekdays: 0b0010101 })).toBe(
      'Scheduled days: Mon, Wed, Fri',
    )
    expect(targetText({ ...base, mode: 'scheduled', per_week: null, weekdays: 127 })).toBe(
      'Scheduled days: every day',
    )
  })
  it('names weekdays Monday first', () => {
    expect(weekdayNames(0b1100000)).toBe('Sat, Sun')
  })
  it('says when a change takes effect', () => {
    expect(effectText('2026-12-28')).toBe('Takes effect next Monday 28 Dec')
  })
})

describe('new recurring task', () => {
  it('builds a weekly rule from Sunday-first weekdays', () => {
    const r = repeatRule([1, 3, 5])
    expect(r.unit).toBe('week')
    expect(r.weekdays).toEqual([1, 3, 5])
  })
  it('turns all seven days into a daily rule', () => {
    const r = repeatRule([0, 1, 2, 3, 4, 5, 6])
    expect(r.unit).toBe('day')
    expect(r.weekdays).toEqual([])
  })
  it('finds the first repeat day from today, today included', () => {
    // 2026-12-27 is a Sunday; Monday is the next day.
    expect(firstRuleDay([1, 3], '2026-12-27')).toBe('2026-12-28')
    expect(firstRuleDay([0, 3], '2026-12-27')).toBe('2026-12-27')
  })
  it('labels the routine row of a task', () => {
    expect(taskRoutineLabel({ archived: false, weekLabel: '2 / 3 this week' })).toBe(
      'Routine · 2 / 3 this week',
    )
    expect(taskRoutineLabel({ archived: false, weekLabel: '' })).toBe('Routine · Paused')
    expect(taskRoutineLabel({ archived: true, weekLabel: '2 / 3 this week' })).toBe(
      'Archived routine',
    )
  })
})
