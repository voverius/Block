import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RULE,
  describeRule,
  futureOccurrences,
  nextOccurrence,
  occurrenceId,
  occurrenceKey,
  afterCompletionText,
  planCompletion,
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
      /^Repeats every month on the last day/,
    )
    expect(describeRule(rule({ unit: 'month', monthDay: 'weekday' }), sat)).toMatch(
      /^Repeats every month on the third Saturday/,
    )
    expect(describeRule(rule({ unit: 'month', weekend: 'monday' }))).toMatch(
      /or the Monday after if it's a weekend/,
    )
  })
})

describe('after completion', () => {
  const r = rule({ unit: 'week', weekdays: [6], trigger: 'complete', timeMin: null })
  it('summarises without a time', () => {
    expect(afterCompletionText(r)).toBe('Repeats every week after completion')
    expect(afterCompletionText({ ...r, every: 2, unit: 'day' })).toBe(
      'Repeats every 2 days after completion',
    )
    expect(afterCompletionText({ ...r, unit: 'month' })).toBe(
      'Repeats every month after completion',
    )
  })
  it('keeps the task own time of day', () => {
    const plan = planCompletion({
      rule: r,
      generated: 0,
      anchorAt: at(2026, 12, 11, 9, 30),
      item: { start_at: at(2026, 12, 11, 9, 30), due_at: at(2026, 12, 11, 10, 30) },
      completedAt: at(2026, 12, 18, 19),
    })
    expect(plan).toMatchObject({
      start_at: at(2026, 12, 19, 9, 30),
      due_at: at(2026, 12, 19, 10, 30),
    })
  })
})

describe('planCompletion', () => {
  const gym = rule({
    unit: 'week',
    weekdays: [5],
    timeMin: 18 * 60,
    trigger: 'complete',
    action: 'reopen',
  })
  const base = { rule: gym, generated: 0, anchorAt: at(2026, 12, 11, 18) }

  it('reopens the Friday 18:00 task on the next Friday after completion', () => {
    const plan = planCompletion({
      ...base,
      item: { start_at: at(2026, 12, 11, 18), due_at: at(2026, 12, 11, 18, 15) },
      completedAt: at(2026, 12, 18, 19),
    })
    expect(plan).toEqual({
      kind: 'reopen',
      start_at: at(2026, 12, 25, 18),
      due_at: at(2026, 12, 25, 18, 15),
      generated: 1,
      status: 'todo',
    })
  })

  it('gives the next occurrence the rule duration, like the ghosts', () => {
    const plan = planCompletion({
      ...base,
      rule: { ...gym, durationMin: 15 },
      item: { start_at: at(2026, 12, 11, 18), due_at: at(2026, 12, 11, 18, 30) },
      completedAt: at(2026, 12, 18, 19),
    })
    expect(plan).toMatchObject({ start_at: at(2026, 12, 25, 18), due_at: at(2026, 12, 25, 18, 15) })
  })

  it('moves to the following week when completed on the Friday itself, earlier in the day', () => {
    const plan = planCompletion({
      ...base,
      item: { start_at: null, due_at: at(2026, 12, 18, 18) },
      completedAt: at(2026, 12, 18, 10),
    })
    expect(plan).toMatchObject({ start_at: null, due_at: at(2026, 12, 25, 18) })
  })

  it('follows the schedule rather than the completion time', () => {
    const r = rule({ unit: 'week', trigger: 'schedule' })
    const plan = planCompletion({
      rule: r,
      generated: 0,
      anchorAt: at(2026, 12, 1),
      item: { start_at: at(2026, 12, 8), due_at: null },
      completedAt: at(2026, 12, 30),
    })
    expect(plan).toMatchObject({ start_at: at(2026, 12, 15) })
  })

  it('creates a task with a deterministic id and the chosen reopen status', () => {
    const r = rule({ action: 'create', reopenStatus: 'in_progress' })
    const args = {
      rule: r,
      generated: 0,
      anchorAt: at(2026, 12, 18),
      seriesId: 's1',
      item: { start_at: at(2026, 12, 18), due_at: null },
      completedAt: at(2026, 12, 18, 12),
    }
    const a = planCompletion(args)
    expect(a).toMatchObject({ kind: 'create', start_at: at(2026, 12, 19), status: 'todo' })
    expect(a.kind === 'create' && a.id).toBe(occurrenceId('s1', at(2026, 12, 19)))
    expect(planCompletion(args)).toEqual(a)
    expect(planCompletion({ ...args, rule: { ...r, action: 'reopen' } })).toMatchObject({
      kind: 'reopen',
      status: 'in_progress',
    })
  })

  it('ends when the rule is exhausted', () => {
    const r = rule({ end: { kind: 'count', n: 1 } })
    expect(
      planCompletion({
        rule: r,
        generated: 1,
        anchorAt: at(2026, 12, 18),
        item: { start_at: at(2026, 12, 18), due_at: null },
        completedAt: at(2026, 12, 18),
      }),
    ).toEqual({ kind: 'end' })
  })
})

describe('futureOccurrences', () => {
  it('lists scheduled dates after the head task inside the window', () => {
    const r = rule({ unit: 'week' })
    expect(
      futureOccurrences({
        rule: r,
        anchorAt: at(2026, 12, 1),
        headAt: at(2026, 12, 8),
        generated: 0,
        from: at(2026, 12, 1),
        to: at(2027, 1, 5),
      }),
    ).toEqual([at(2026, 12, 15), at(2026, 12, 22), at(2026, 12, 29), at(2027, 1, 5)])
  })
  it('offers none for after-completion rules, whose dates are not known yet', () => {
    expect(
      futureOccurrences({
        rule: rule({ trigger: 'complete' }),
        anchorAt: at(2026, 12, 1),
        headAt: at(2026, 12, 8),
        generated: 0,
        from: at(2026, 12, 1),
        to: at(2027, 1, 5),
      }),
    ).toEqual([])
  })
  it('honours the repeat count', () => {
    expect(
      futureOccurrences({
        rule: rule({ end: { kind: 'count', n: 2 } }),
        anchorAt: at(2026, 12, 1),
        headAt: at(2026, 12, 1),
        generated: 0,
        from: at(2026, 12, 1),
        to: at(2027, 1, 5),
      }),
    ).toHaveLength(2)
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
    expect(
      describeRule(
        rule({
          unit: 'week',
          weekdays: [5],
          timeMin: 18 * 60,
          trigger: 'complete',
          action: 'reopen',
        }),
      ),
    ).toBe('Repeats every Friday at 18:00 after this task is completed, reopening as "to do".')
    expect(
      describeRule(
        rule({
          every: 2,
          unit: 'month',
          action: 'create',
          end: { kind: 'count', n: 3 },
        }),
      ),
    ).toBe('Repeats every 2 months on schedule, creating a new task, 3 times.')
  })
})
