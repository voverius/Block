import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RULE,
  describeRule,
  futureOccurrences,
  nextOccurrence,
  occurrenceId,
  occurrenceKey,
  normalizeRule,
  planCompletion,
  upcoming,
  fires,
  ruleTime,
  type RecurrenceRule,
} from './recurrence'

// Node re-reads TZ when it is assigned, so the tests run in Madrid wherever they start.
;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'

const rule = (p: Partial<RecurrenceRule>): RecurrenceRule => ({ ...DEFAULT_RULE, ...p })
const at = (y: number, m: number, d: number, h = 10, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime()
const next = (r: RecurrenceRule, anchor: number, after = anchor, generated = 0) =>
  nextOccurrence(r, anchor, after, generated)

describe('nextOccurrence', () => {
  it('adds N days at the anchor time', () => {
    expect(next(rule({ every: 3 }), at(2026, 12, 18))).toBe(at(2026, 12, 21))
  })

  it('keeps the wall clock across the spring and autumn DST changes', () => {
    const spring = next(rule({}), at(2027, 3, 27))!
    expect(new Date(spring).getHours()).toBe(10)
    expect(spring - at(2027, 3, 27)).toBe(23 * 3_600_000)
    const autumn = next(rule({}), at(2027, 10, 30))!
    expect(autumn - at(2027, 10, 30)).toBe(25 * 3_600_000)
  })

  it('walks selected weekdays inside a week, then jumps N weeks', () => {
    const r = rule({ unit: 'week', every: 2, weekdays: [1, 3] })
    const wed = at(2026, 12, 16)
    expect(next(r, wed)).toBe(at(2026, 12, 28))
    expect(next(r, wed, at(2026, 12, 28))).toBe(at(2026, 12, 30))
    expect(next(r, at(2026, 12, 14))).toBe(wed)
  })

  it('clamps month ends from the anchor day, never drifting', () => {
    const r = rule({ unit: 'month' })
    const jan = at(2026, 1, 31)
    const feb = next(r, jan)!
    expect(feb).toBe(at(2026, 2, 28))
    expect(next(r, jan, feb)).toBe(at(2026, 3, 31))
    expect(next(r, at(2027, 1, 31), at(2028, 1, 31))).toBe(at(2028, 2, 29))
  })

  it('handles quarters and leap years', () => {
    expect(next(rule({ unit: 'quarter' }), at(2026, 11, 30))).toBe(at(2027, 2, 28))
    expect(next(rule({ unit: 'year' }), at(2028, 2, 29))).toBe(at(2029, 2, 28))
    expect(next(rule({ unit: 'year' }), at(2028, 2, 29), at(2031, 6, 1))).toBe(at(2032, 2, 29))
  })

  it('applies the rule time of day', () => {
    expect(next(rule({ timeMin: 18 * 60 }), at(2026, 12, 18, 7, 15))).toBe(at(2026, 12, 18, 18))
  })

  it('skips weekends', () => {
    expect(next(rule({ skipWeekends: true }), at(2026, 12, 18))).toBe(at(2026, 12, 21))
  })

  it('stops after the end date or count', () => {
    const r = rule({ end: { kind: 'date', at: at(2026, 12, 20) } })
    expect(next(r, at(2026, 12, 18))).toBe(at(2026, 12, 19))
    expect(next(r, at(2026, 12, 20))).toBeNull()
    expect(
      next(rule({ end: { kind: 'count', n: 2 } }), at(2026, 12, 18), at(2026, 12, 18), 2),
    ).toBeNull()
    expect(
      next(rule({ end: { kind: 'count', n: 2 } }), at(2026, 12, 18), at(2026, 12, 18), 1),
    ).toBe(at(2026, 12, 19))
  })
})

describe('monthly options and weekends (ClickUp)', () => {
  // Sat 19 Dec 2026 is the third Saturday of December.
  const sat = at(2026, 12, 19)
  it('repeats on the same weekday of the month', () => {
    const r = rule({ unit: 'month', monthDay: 'weekday' })
    expect(next(r, sat)).toBe(at(2027, 1, 16))
    expect(next(r, sat, at(2027, 1, 16))).toBe(at(2027, 2, 20))
  })
  it('a fifth weekday becomes the last one', () => {
    const r = rule({ unit: 'month', monthDay: 'weekday' })
    expect(next(r, at(2026, 12, 29))).toBe(at(2027, 1, 26))
  })
  it('repeats on the first, last, first business and last business day', () => {
    expect(next(rule({ unit: 'month', monthDay: 'first' }), sat)).toBe(at(2027, 1, 1))
    expect(next(rule({ unit: 'month', monthDay: 'last' }), sat)).toBe(at(2026, 12, 31))
    expect(next(rule({ unit: 'month', monthDay: 'first_business' }), sat)).toBe(at(2027, 1, 1))
    const fb = rule({ unit: 'month', monthDay: 'first_business' })
    expect(next(fb, sat, at(2027, 1, 1))).toBe(at(2027, 2, 1))
    expect(next(fb, sat, at(2027, 4, 30))).toBe(at(2027, 5, 3))
    expect(next(rule({ unit: 'month', monthDay: 'last_business' }), at(2027, 1, 5))).toBe(
      at(2027, 1, 29),
    )
  })
  it('moves a weekend date to the Friday before or the Monday after', () => {
    const r = rule({ unit: 'month' })
    // 19 Jan 2027 is a Tuesday; 19 Jun 2027 is a Saturday.
    expect(next({ ...r, weekend: 'monday' }, at(2027, 5, 19))).toBe(at(2027, 6, 21))
    expect(next({ ...r, weekend: 'friday' }, at(2027, 5, 19))).toBe(at(2027, 6, 18))
    expect(next({ ...r, weekend: 'keep' }, at(2027, 5, 19))).toBe(at(2027, 6, 19))
  })
  it('describes the monthly options', () => {
    expect(describeRule(rule({ unit: 'month', monthDay: 'last' }))).toMatch(
      /^Repeats on the last day of every month/,
    )
    expect(describeRule(rule({ unit: 'month', monthDay: 'weekday' }), { anchorAt: sat })).toMatch(
      /^Repeats on the third Saturday of every month/,
    )
    expect(describeRule(rule({ unit: 'month', weekend: 'monday' }))).toMatch(
      /or the Monday after if it's a weekend/,
    )
  })
})

// The cases ClickUp was observed doing (clickup-behaviour.md rules 1-11), Wed 23 Dec 2026.
const DEC23 = at(2026, 12, 23, 10)
const plan = (
  r: RecurrenceRule,
  item: { start_at: number | null; due_at: number | null },
  done = DEC23,
  generated = 0,
) =>
  planCompletion({
    rule: r,
    generated,
    anchorAt: item.due_at ?? item.start_at!,
    item,
    completedAt: done,
    seriesId: 's1',
  })

describe('planCompletion (ClickUp rules)', () => {
  const daily = rule({})
  const gym = { start_at: at(2026, 12, 23, 7), due_at: at(2026, 12, 23, 7, 15) }

  it('rule 1: reopens the same task as to do, next day, time and span kept', () => {
    expect(plan(daily, gym)).toEqual({
      kind: 'reopen',
      start_at: at(2026, 12, 24, 7),
      due_at: at(2026, 12, 24, 7, 15),
      generated: 1,
      status: 'todo',
      last: false,
    })
  })

  it('rule 2: three days late, the next date is the first after now, not the missed days', () => {
    const late = { start_at: at(2026, 12, 20, 7), due_at: at(2026, 12, 20, 7, 15) }
    expect(plan(daily, late)).toMatchObject({
      start_at: at(2026, 12, 24, 7),
      due_at: at(2026, 12, 24, 7, 15),
    })
    // Same for the other triggers.
    expect(plan({ ...daily, trigger: 'schedule' }, late)).toMatchObject({
      due_at: at(2026, 12, 24, 7, 15),
    })
    // Finished before today's time: today's occurrence is still ahead.
    expect(plan(daily, late, at(2026, 12, 23, 6))).toMatchObject({
      due_at: at(2026, 12, 23, 7, 15),
    })
  })

  it('rule 2: with a future due date, the next is due + interval', () => {
    const ahead = { start_at: null, due_at: at(2026, 12, 26, 9) }
    expect(plan(daily, ahead)).toMatchObject({ due_at: at(2026, 12, 27, 9) })
  })

  it('rule 3: weekly Mon/Wed/Fri due Wed 30 Dec, finished on the 23rd, next is Fri 1 Jan', () => {
    const r = rule({ unit: 'week', weekdays: [1, 3, 5] })
    expect(plan(r, { start_at: null, due_at: at(2026, 12, 30, 9) })).toMatchObject({
      due_at: at(2027, 1, 1, 9),
    })
  })

  it('rule 4: every 2 days on schedule due 20 Dec, next on the grid (24 Dec)', () => {
    const r = rule({ every: 2, trigger: 'schedule' })
    expect(plan(r, { start_at: null, due_at: at(2026, 12, 20, 9) })).toMatchObject({
      due_at: at(2026, 12, 24, 9),
    })
  })

  it('rule 6: monthly on the 21st at the due time', () => {
    const r = rule({ unit: 'month' })
    expect(plan(r, { start_at: null, due_at: at(2026, 12, 21, 7, 15) })).toMatchObject({
      due_at: at(2027, 1, 21, 7, 15),
    })
  })

  it('rule 8: create leaves the task and makes one with a deterministic id', () => {
    const r = rule({ action: 'create', reopenStatus: 'in_progress' })
    const a = plan(r, gym)
    expect(a).toMatchObject({ kind: 'create', status: 'todo', start_at: at(2026, 12, 24, 7) })
    expect(a.kind === 'create' && a.id).toBe(occurrenceId('s1', at(2026, 12, 24, 7, 15)))
    expect(plan(r, gym)).toEqual(a)
    expect(plan({ ...r, action: 'reopen' }, gym)).toMatchObject({ status: 'in_progress' })
  })

  it('rule 9: after 1 more time, the next occurrence is the last (a plain task)', () => {
    const r = rule({ end: { kind: 'count', n: 1 } })
    expect(plan(r, gym)).toMatchObject({ kind: 'reopen', last: true, generated: 1 })
    expect(plan(r, gym, DEC23, 1)).toEqual({ kind: 'end' })
    expect(plan(rule({ end: { kind: 'count', n: 3 } }), gym)).toMatchObject({ last: false })
  })

  it('rule 9: ends on a date; the occurrence on the end date is the last', () => {
    const r = rule({ end: { kind: 'date', at: at(2026, 12, 25, 23, 59) } })
    expect(plan(r, gym)).toMatchObject({ due_at: at(2026, 12, 24, 7, 15), last: false })
    const day24 = { start_at: at(2026, 12, 24, 7), due_at: at(2026, 12, 24, 7, 15) }
    expect(plan(r, day24, at(2026, 12, 24, 10))).toMatchObject({ last: true })
    const day25 = { start_at: at(2026, 12, 25, 7), due_at: at(2026, 12, 25, 7, 15) }
    expect(plan(r, day25, at(2026, 12, 25, 10))).toEqual({ kind: 'end' })
  })

  it('rule 10: due only moves the due; start only moves the start to the "at" time', () => {
    expect(plan(daily, { start_at: null, due_at: at(2026, 12, 23, 9) })).toMatchObject({
      start_at: null,
      due_at: at(2026, 12, 24, 9),
    })
    expect(
      plan(rule({ timeMin: 18 * 60 }), { start_at: at(2026, 12, 23, 9), due_at: null }),
    ).toMatchObject({
      start_at: at(2026, 12, 24, 18),
      due_at: null,
    })
  })

  it('rule 10: the "at" time is the due time; the start keeps its distance', () => {
    // Night shift: Thu 22:00 -> Fri 6:00, every Friday at 6:00.
    const r = rule({ unit: 'week', weekdays: [5], timeMin: 6 * 60 })
    const night = { start_at: at(2026, 12, 24, 22), due_at: at(2026, 12, 25, 6) }
    expect(plan(r, night)).toMatchObject({
      start_at: at(2026, 12, 31, 22),
      due_at: at(2027, 1, 1, 6),
    })
  })

  it('days after counts from the finishing day at the task time', () => {
    const r = rule({ unit: 'days_after', every: 2 })
    expect(plan(r, { start_at: null, due_at: at(2026, 12, 10, 9) })).toMatchObject({
      due_at: at(2026, 12, 25, 9),
    })
  })
})

describe('triggers', () => {
  it('Task is complete fires on a Closed status only; done and schedule on Done too', () => {
    expect(fires(rule({ trigger: 'complete' }), 'closed')).toBe(true)
    expect(fires(rule({ trigger: 'complete' }), 'done')).toBe(false)
    expect(fires(rule({ trigger: 'done' }), 'done')).toBe(true)
    expect(fires(rule({ trigger: 'schedule' }), 'done')).toBe(true)
    expect(fires(rule({}), null)).toBe(false)
  })
})

describe('upcoming (previews, same calculation as saving)', () => {
  it('lists the dates the task will take after now, never past days', () => {
    const late = { start_at: at(2026, 12, 19, 7), due_at: at(2026, 12, 19, 7, 30) }
    expect(
      upcoming({
        rule: rule({}),
        anchorAt: late.due_at,
        item: late,
        now: DEC23,
        generated: 0,
        count: 3,
      }),
    ).toEqual([at(2026, 12, 24, 7, 30), at(2026, 12, 25, 7, 30), at(2026, 12, 26, 7, 30)])
  })
  it('stops at the repeat count and the end date', () => {
    const item = { start_at: null, due_at: at(2026, 12, 23, 9) }
    const base = { anchorAt: item.due_at, item, now: DEC23, generated: 0 }
    expect(upcoming({ ...base, rule: rule({ end: { kind: 'count', n: 2 } }) })).toHaveLength(2)
    expect(
      upcoming({ ...base, rule: rule({ end: { kind: 'date', at: at(2026, 12, 26, 23) } }) }),
    ).toHaveLength(3)
  })
  it('the first preview is what finishing now gives', () => {
    const r = rule({ unit: 'week', weekdays: [1, 3, 5] })
    const item = { start_at: null, due_at: at(2026, 12, 30, 9) }
    const [first] = upcoming({ rule: r, anchorAt: item.due_at, item, now: DEC23, generated: 0 })
    expect(first).toBe(at(2027, 1, 1, 9))
  })
})

describe('normalizeRule', () => {
  it('reads an older rule: its time follows the task, days after becomes a unit', () => {
    const old = normalizeRule(
      JSON.stringify({
        every: 1,
        unit: 'day',
        timeMin: 420,
        trigger: 'schedule',
        action: 'create',
        inferred: true,
        durationMin: 15,
      }),
    )
    expect(old).toMatchObject({ timeMin: null, unit: 'day', trigger: 'schedule', action: 'create' })
    expect(old).not.toHaveProperty('inferred')
    expect(old).not.toHaveProperty('durationMin')
    expect(normalizeRule({ unit: 'day', trigger: 'complete' })).toMatchObject({
      unit: 'days_after',
    })
    expect(normalizeRule({ v: 2, unit: 'day', trigger: 'complete', timeMin: 60 })).toMatchObject({
      unit: 'day',
      timeMin: 60,
    })
  })
})

describe('futureOccurrences', () => {
  it('lists calendar dates after the head inside the window', () => {
    expect(
      futureOccurrences({
        rule: rule({ unit: 'week' }),
        anchorAt: at(2026, 12, 1),
        headAt: at(2026, 12, 8),
        generated: 0,
        from: at(2026, 12, 1),
        to: at(2027, 1, 5),
      }),
    ).toEqual([at(2026, 12, 15), at(2026, 12, 22), at(2026, 12, 29), at(2027, 1, 5)])
  })
})

describe('ids and keys', () => {
  it('derives one id per series and local day', () => {
    expect(occurrenceKey(at(2026, 12, 18, 23, 59))).toBe('2026-12-18')
    expect(occurrenceId('s1', at(2026, 12, 18, 1))).toBe(occurrenceId('s1', at(2026, 12, 18, 22)))
    expect(occurrenceId('s1', at(2026, 12, 18))).not.toBe(occurrenceId('s2', at(2026, 12, 18)))
  })
})

describe('describeRule', () => {
  it('reads like ClickUp', () => {
    expect(describeRule(rule({ unit: 'week', weekdays: [5] }), { timeMin: 6 * 60 })).toBe(
      'Repeats every Friday at 6:00 after this task is completed, reopening as "to do".',
    )
    expect(
      describeRule(rule({ unit: 'month', trigger: 'done', action: 'create' }), {
        anchorAt: at(2027, 1, 1, 7),
        timeMin: 7 * 60,
        next: at(2027, 2, 1, 7),
      }),
    ).toBe(
      'Repeats on the 1st of every month at 7:00 after this task is done, creating a new task due Mon 1 Feb 2027.',
    )
    expect(
      describeRule(
        rule({ every: 2, unit: 'month', trigger: 'schedule', end: { kind: 'count', n: 3 } }),
      ),
    ).toBe(
      'Repeats on the same date of every 2 months on schedule, reopening as "to do", 3 more times.',
    )
    expect(describeRule(rule({ unit: 'days_after', every: 2 }), { timeMin: 9 * 60 })).toBe(
      'Repeats 2 days after this task is completed at 9:00, reopening as "to do".',
    )
  })
})

describe('ruleTime', () => {
  const task = (h: number, m = 0) => ({ start_at: null, due_at: at(2026, 12, 23, h, m) })
  it('is the task time without an "at", else the "at"', () => {
    expect(ruleTime(rule({}), task(9, 30))).toBe(9 * 60 + 30)
    expect(ruleTime(rule({ timeMin: 18 * 60 }), task(9))).toBe(18 * 60)
  })
})
