import { describe, expect, it } from 'vitest'
import { DEFAULT_RULE } from './recurrence'
import { compactRange, formulaText, repeatText, timerAction } from './taskModal'

const entry = (item_id: string | null, start_at: number, end_at: number | null = null) => ({
  item_id,
  start_at,
  end_at,
  deleted_at: null,
})

describe('timerAction', () => {
  it('offers Start when no timer runs', () => {
    expect(timerAction([entry('a', 0, 10)], 'a')).toEqual({ kind: 'start' })
  })

  it('offers Stop with the start time when this task runs', () => {
    expect(timerAction([entry('a', 500)], 'a')).toEqual({ kind: 'stop', since: 500 })
  })

  it('offers Switch naming the running task when another task runs', () => {
    expect(timerAction([entry('b', 700)], 'a')).toEqual({
      kind: 'switch',
      otherId: 'b',
      since: 700,
    })
  })

  it('ignores deleted running entries', () => {
    expect(timerAction([{ ...entry('b', 700), deleted_at: 1 }], 'a')).toEqual({ kind: 'start' })
  })
})

const price = {
  name: 'Price',
  type: 'formula',
  config: { formula: 'ROUND(TASK_TIME_TRACKED_HOURS * 50, 0)', format: 'currency' },
}

describe('formulaText', () => {
  it('evaluates a tracked-time formula and formats money like €2,025', () => {
    expect(formulaText(price, null, 40.5 * 3_600_000)).toBe('€2,025')
  })

  it('shows a dash when a tracked-time formula has no tracked time', () => {
    expect(formulaText(price, null, 0)).toBe('–')
  })

  it('formats a stored value of other formulas as a grouped number', () => {
    const span = { name: 'Span', type: 'formula', config: { formula: 'HOUR(TASK_DUE_DATE)' } }
    expect(formulaText(span, 1234.5, 0)).toBe('1,234.5')
    expect(formulaText(span, null, 0)).toBe('–')
  })
})

describe('formulaText formats', () => {
  it('reads a percent formula as a whole percent', () => {
    const f = { name: 'Done', type: 'formula', config: { formula: 'X', format: 'percent' } }
    expect(formulaText(f, 93.6, 0)).toBe('94%')
  })
})

describe('repeatText', () => {
  const gym = { ...DEFAULT_RULE, unit: 'week' as const, weekdays: [1, 2, 3, 4, 5, 6], timeMin: 420 }

  it('reads a weekly series as its days and time', () => {
    expect(repeatText({ rule: gym }, '24h')).toBe('Mon–Sat 7:00')
  })

  it('marks an inferred series', () => {
    expect(repeatText({ rule: gym, inferred: true }, '24h')).toBe('Mon–Sat 7:00 · inferred')
  })

  it('reads a daily series without a fixed time', () => {
    expect(repeatText({ rule: { ...DEFAULT_RULE, unit: 'day', timeMin: null } }, '24h')).toBe(
      'Daily',
    )
  })

  it('is a dash without a series', () => {
    expect(repeatText(null, '24h')).toBe('–')
  })
})

describe('compactRange', () => {
  it('drops weekday names for the phone summary', () => {
    expect(compactRange('Tue 15 Dec 14:45 → Wed 16 Dec 9:00')).toBe('15 Dec 14:45 → 16 Dec 9:00')
  })

  it('keeps relative words', () => {
    expect(compactRange('Today 10:30–11:30')).toBe('Today 10:30–11:30')
  })
})
