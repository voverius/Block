import { describe, expect, it } from 'vitest'
import {
  addDays,
  consistency,
  dayState,
  maskOfWeekdays,
  nextMonday,
  pausedOn,
  routineView,
  scheduledMask,
  streaks,
  targetFor,
  weekDates,
  weekStart,
  weekSummary,
  type RoutineData,
  type TargetVersion,
} from './routines'

// 2026-12-07 is a Monday; 2026-12-27 is a Sunday.
const weekly = (per: number, from = '2026-11-02'): TargetVersion => ({
  effective_from: from,
  mode: 'weekly',
  per_week: per,
  weekdays: 0,
})
const data = (over: Partial<RoutineData> = {}): RoutineData => ({
  started_on: '2026-11-02',
  pauses: [],
  targets: [weekly(3)],
  checkins: [],
  ...over,
})
const done = (...dates: string[]) => dates.map((date) => ({ date, state: 'done' as const }))

describe('week model', () => {
  it('starts weeks on Monday', () => {
    expect(weekStart('2026-12-27')).toBe('2026-12-21') // Sunday belongs to the week before
    expect(weekStart('2026-12-21')).toBe('2026-12-21')
    expect(weekStart('2026-12-23')).toBe('2026-12-21')
  })
  it('adds days across month and year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('lists Monday to Sunday', () => {
    expect(weekDates('2026-12-21')).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-24',
      '2026-12-25',
      '2026-12-26',
      '2026-12-27',
    ])
  })
  it('next Monday is strictly after the date', () => {
    expect(nextMonday('2026-12-23')).toBe('2026-12-28')
    expect(nextMonday('2026-12-28')).toBe('2027-01-04')
    expect(nextMonday('2026-12-27')).toBe('2026-12-28')
  })
  it('has no fixed days for every 2 days or every 2 weeks', () => {
    const r = { unit: 'day' as const, every: 2, weekdays: [] as number[], skipWeekends: false }
    expect(scheduledMask(r)).toBeNull()
    expect(scheduledMask({ ...r, unit: 'week', every: 2, weekdays: [1] })).toBeNull()
    expect(scheduledMask({ ...r, every: 1 })).toBe(0b1111111)
  })
  it('converts Sunday-first weekdays to a Monday-first mask', () => {
    expect(maskOfWeekdays([1, 3, 5])).toBe(0b0010101)
    expect(maskOfWeekdays([0])).toBe(0b1000000)
  })
})

describe('target versions', () => {
  const v1 = weekly(3, '2026-11-02')
  const v2 = weekly(5, '2026-12-14')
  it('uses the version in effect on the week Monday and keeps history', () => {
    expect(targetFor([v2, v1], '2026-12-07')).toEqual(v1)
    expect(targetFor([v2, v1], '2026-12-14')).toEqual(v2)
    expect(targetFor([v1], '2026-10-26')).toBeNull()
  })
})

describe('pauses', () => {
  it('covers from and to inclusive, open ended while paused', () => {
    const pauses = [
      { from: '2026-12-02', to: '2026-12-04' },
      { from: '2026-12-20', to: null },
    ]
    expect(pausedOn(pauses, '2026-12-01')).toBe(false)
    expect(pausedOn(pauses, '2026-12-02')).toBe(true)
    expect(pausedOn(pauses, '2026-12-04')).toBe(true)
    expect(pausedOn(pauses, '2026-12-05')).toBe(false)
    expect(pausedOn(pauses, '2027-01-30')).toBe(true)
  })
})

describe('day states', () => {
  const today = '2026-12-23' // Wednesday
  const r = data({
    checkins: [
      { date: '2026-12-21', state: 'done' },
      { date: '2026-12-22', state: 'skipped' },
    ],
    started_on: '2026-12-14',
  })
  it('shows recorded outcomes', () => {
    expect(dayState(r, '2026-12-21', today)).toBe('done')
    expect(dayState(r, '2026-12-22', today)).toBe('skipped')
  })
  it('an elapsed day without a check-in is missed, today and the future are pending', () => {
    expect(dayState(r, '2026-12-16', today)).toBe('missed')
    expect(dayState(r, '2026-12-23', today)).toBe('pending')
    expect(dayState(r, '2026-12-27', today)).toBe('pending')
  })
  it('days before tracking started and paused days are off', () => {
    expect(dayState(r, '2026-12-10', today)).toBe('off')
    const p = data({ ...r, pauses: [{ from: '2026-12-15', to: '2026-12-16' }] })
    expect(dayState(p, '2026-12-15', today)).toBe('off')
    expect(dayState(p, '2026-12-17', today)).toBe('missed')
  })
  it('a scheduled routine is off on days it does not require', () => {
    const s = data({
      started_on: '2026-12-14',
      targets: [
        { effective_from: '2026-12-14', mode: 'scheduled', per_week: null, weekdays: 0b0000101 },
      ],
    })
    expect(dayState(s, '2026-12-15', today)).toBe('off') // Tue
    expect(dayState(s, '2026-12-16', today)).toBe('missed') // Wed
    expect(dayState(s, '2026-12-14', today)).toBe('missed') // Mon
    expect(dayState(s, '2026-12-25', today)).toBe('off') // Fri, future
    expect(dayState(s, '2026-12-28', today)).toBe('pending') // Mon, future
  })
})

describe('weekly progress', () => {
  const today = '2026-12-23'
  it('counts one successful day once however many check-ins land on it', () => {
    const r = data({ checkins: done('2026-12-21', '2026-12-21', '2026-12-22') })
    const w = weekSummary(r, '2026-12-21', today)
    expect(w.done).toBe(2)
    expect(w.label).toBe('2 / 3 this week')
  })
  it('reaches 3 / 3 on three distinct days', () => {
    const r = data({ checkins: done('2026-12-21', '2026-12-22', '2026-12-23') })
    const w = weekSummary(r, '2026-12-21', today)
    expect(w.label).toBe('3 / 3 this week')
    expect(w.met).toBe(true)
  })
  it('skipped, cancelled and missed earn nothing', () => {
    const r = data({
      checkins: [
        { date: '2026-12-21', state: 'skipped' },
        { date: '2026-12-22', state: 'cancelled' },
      ],
    })
    expect(weekSummary(r, '2026-12-21', today).done).toBe(0)
  })
  it('returns seven day cells Monday to Sunday', () => {
    const w = weekSummary(data({ checkins: done('2026-12-22') }), '2026-12-21', today)
    expect(w.days.map((d) => [d.date.slice(8), d.state])).toEqual([
      ['21', 'missed'],
      ['22', 'done'],
      ['23', 'pending'],
      ['24', 'pending'],
      ['25', 'pending'],
      ['26', 'pending'],
      ['27', 'pending'],
    ])
  })
  it('scheduled days count only required days', () => {
    const s = data({
      targets: [
        { effective_from: '2026-11-02', mode: 'scheduled', per_week: null, weekdays: 0b0000101 },
      ],
      checkins: done('2026-12-21', '2026-12-22'), // Mon is required, Tue is not
    })
    const w = weekSummary(s, '2026-12-21', today)
    expect([w.done, w.target]).toEqual([1, 2])
  })
  it('a week that is fully paused has no target and no label count', () => {
    const r = data({ pauses: [{ from: '2026-12-21', to: null }] })
    const w = weekSummary(r, '2026-12-21', today)
    expect(w.target).toBe(0)
    expect(w.label).toBe('Paused')
  })
  it('caps the target at the remaining available days of a partly paused week', () => {
    const r = data({ targets: [weekly(5)], pauses: [{ from: '2026-12-23', to: null }] })
    expect(weekSummary(r, '2026-12-21', today).target).toBe(2)
  })
  it('a week before any target exists has none', () => {
    expect(weekSummary(data(), '2026-10-26', today).target).toBe(0)
  })
})

describe('consistency', () => {
  const today = '2026-12-23' // week of 21 Dec is current
  it('has no value until a full week has passed', () => {
    const r = data({ started_on: '2026-12-14' })
    // week of 14 Dec is the first, full week and complete: eligible.
    expect(consistency(r, today).pct).toBe(0)
    const fresh = data({ started_on: '2026-12-16' })
    expect(consistency(fresh, today)).toEqual({
      pct: null,
      weeks: 0,
      label: 'After your first full week',
    })
  })
  it('excludes the incomplete first week and the current week', () => {
    // started Wed 9 Dec: week of 7 Dec is incomplete; 14 Dec complete; 21 Dec current.
    const r = data({
      started_on: '2026-12-09',
      checkins: done('2026-12-14', '2026-12-15', '2026-12-21', '2026-12-22', '2026-12-23'),
    })
    expect(consistency(r, today)).toMatchObject({ pct: 67, weeks: 1 })
  })
  it('uses the last four completed eligible weeks of capped days', () => {
    const r = data({
      started_on: '2026-10-05',
      checkins: [
        // oldest (outside the four): none; then 1, 3, 4 (capped to 3) and 0 done
        ...done('2026-11-09'),
        ...done('2026-11-16', '2026-11-17', '2026-11-18'),
        ...done('2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'),
        // week of 30 Nov: nothing
        ...done('2026-12-07'),
      ],
    })
    // last four completed weeks: 16 Nov (3), 23 Nov (4 -> 3), 30 Nov (0), 7 Dec (1), 14 Dec(0)
    // -> four weeks 23 Nov, 30 Nov, 7 Dec, 14 Dec = 3 + 0 + 1 + 0 over 12
    expect(consistency(r, today)).toMatchObject({ pct: 33, weeks: 4 })
  })
  it('skipped and cancelled days earn nothing but stay in the denominator', () => {
    const r = data({
      started_on: '2026-12-07',
      checkins: [
        ...done('2026-12-07'),
        { date: '2026-12-08', state: 'skipped' },
        { date: '2026-12-09', state: 'cancelled' },
      ],
    })
    expect(consistency(r, '2026-12-14').pct).toBe(33)
  })
  it('weeks of explicit pause are excluded, partial pauses cap the target', () => {
    const r = data({
      started_on: '2026-11-30',
      pauses: [
        { from: '2026-12-07', to: '2026-12-13' }, // whole week
        { from: '2026-12-17', to: '2026-12-18' }, // Thu, Fri of 14 Dec: 5 days available
      ],
      targets: [weekly(5)],
      checkins: [...done('2026-12-01', '2026-12-02'), ...done('2026-12-14', '2026-12-15')],
    })
    // week 30 Nov: 2/5; week 7 Dec excluded; week 14 Dec target min(5, 5 available days)=5, 2 done
    expect(consistency(r, '2026-12-21')).toMatchObject({ pct: 40, weeks: 2 })
  })
  it('scheduled days: completed required days over required days', () => {
    const s = data({
      started_on: '2026-12-07',
      targets: [
        { effective_from: '2026-12-07', mode: 'scheduled', per_week: null, weekdays: 0b0010101 },
      ],
      checkins: done('2026-12-07', '2026-12-09', '2026-12-10'), // Mon Wed done, Thu not required
    })
    expect(consistency(s, '2026-12-14').pct).toBe(67)
  })
  it('a target change applies from its Monday, earlier weeks keep theirs', () => {
    const r = data({
      started_on: '2026-12-07',
      targets: [weekly(2, '2026-12-07'), weekly(4, '2026-12-14')],
      checkins: done('2026-12-07', '2026-12-08', '2026-12-14', '2026-12-15'),
    })
    expect(consistency(r, '2026-12-21')).toMatchObject({ pct: 67, weeks: 2 })
  })
})

describe('weeks on target', () => {
  const base = { started_on: '2026-11-02' }
  const wk = (monday: string, n: number) =>
    done(...Array.from({ length: n }, (_, i) => addDays(monday, i)))
  it('counts consecutive met completed weeks, and the current week once it is met', () => {
    const r = data({
      ...base,
      checkins: [...wk('2026-11-30', 3), ...wk('2026-12-07', 3), ...wk('2026-12-14', 3)],
    })
    expect(streaks(r, '2026-12-21')).toEqual({ run: 3, previous: null })
    const cur = data({ ...base, checkins: [...r.checkins, ...wk('2026-12-21', 3)] })
    expect(streaks(cur, '2026-12-23')).toEqual({ run: 4, previous: null })
  })
  it('a shortfall ends the run and is remembered as the previous run, not a zero', () => {
    const r = data({
      ...base,
      checkins: [...wk('2026-11-23', 3), ...wk('2026-11-30', 3), ...wk('2026-12-07', 3)],
    })
    // week of 14 Dec missed: run ended
    expect(streaks(r, '2026-12-21')).toEqual({ run: 0, previous: 3 })
    expect(streaks(r, '2026-12-21').run).toBe(0)
  })
  it('an unfinished current week is not a shortfall', () => {
    const r = data({ ...base, checkins: [...wk('2026-12-07', 3), ...wk('2026-12-14', 3)] })
    expect(streaks(r, '2026-12-23').run).toBe(2)
  })
  it('paused weeks neither break nor extend a run', () => {
    const r = data({
      ...base,
      pauses: [{ from: '2026-12-07', to: '2026-12-13' }],
      checkins: [...wk('2026-11-30', 3), ...wk('2026-12-14', 3)],
    })
    expect(streaks(r, '2026-12-21').run).toBe(2)
  })
  it('the incomplete first week never counts', () => {
    const r = data({ started_on: '2026-12-09', checkins: wk('2026-12-09', 3) })
    expect(streaks(r, '2026-12-16').run).toBe(0)
  })
})

describe('routine view', () => {
  it('bundles this week, consistency and streaks', () => {
    const r = data({ started_on: '2026-12-14', checkins: done('2026-12-21') })
    const v = routineView(r, '2026-12-23')
    expect(v.week.label).toBe('1 / 3 this week')
    expect(v.consistency.pct).toBe(0)
    expect(v.run).toBe(0)
    expect(v.previousRun).toBeNull()
    expect(v.runLabel).toBeNull()
  })
  it('labels runs and previous runs without a red zero', () => {
    const wk = (m: string) => done(m, addDays(m, 1), addDays(m, 2))
    const r = data({ checkins: [...wk('2026-11-30'), ...wk('2026-12-07'), ...wk('2026-12-14')] })
    expect(routineView(r, '2026-12-21').runLabel).toBe('3 weeks on target')
    const lost = data({ checkins: [...wk('2026-11-23'), ...wk('2026-11-30'), ...wk('2026-12-07')] })
    expect(routineView(lost, '2026-12-21').runLabel).toBe('Previous run: 3 weeks')
    expect(routineView(data({ checkins: wk('2026-12-14') }), '2026-12-21').runLabel).toBe(
      '1 week on target',
    )
  })
})
