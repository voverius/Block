import { describe, expect, it } from 'vitest'
import {
  autoWeekValue,
  canAutoWeek,
  ensureWeekOptions,
  isWeekAuto,
  isWeekOverride,
  isoWeek,
  weekAutoConfig,
  weekWrites,
  withWeekOverride,
} from './weekField'

const TZ = 'Europe/Madrid'
const at = (iso: string) => Date.parse(iso)
const opts = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, name: String(i + 1), orderindex: i }))
const week = (extra: Record<string, unknown> = {}, n = 52) => ({
  id: 'w',
  name: 'Week',
  type: 'drop_down',
  config: { default: 0, options: opts(n), ...extra },
})
const auto = (manual: string[] = []) => week({ autofill: { kind: 'iso_week', manual } })
const item = (id: string, start: string | null, due: string | null = null) => ({
  id,
  start_at: start ? at(start) : null,
  due_at: due ? at(due) : null,
})

describe('isoWeek', () => {
  it('numbers weeks from Monday, ISO style', () => {
    expect(isoWeek(at('2026-12-01T15:00:00Z'), TZ)).toEqual({ year: 2026, week: 49 })
    expect(isoWeek(at('2026-11-15T10:00:00Z'), TZ)).toEqual({ year: 2026, week: 46 })
    expect(isoWeek(at('2026-12-28T09:00:00Z'), TZ)).toEqual({ year: 2026, week: 53 })
    expect(isoWeek(at('2027-01-03T09:00:00Z'), TZ)).toEqual({ year: 2026, week: 53 })
    expect(isoWeek(at('2027-01-04T09:00:00Z'), TZ)).toEqual({ year: 2027, week: 1 })
    expect(isoWeek(at('2024-12-30T09:00:00Z'), TZ)).toEqual({ year: 2025, week: 1 })
  })
  it('uses the zone, not UTC: Sunday 23:30 UTC is Monday in Madrid', () => {
    expect(isoWeek(at('2026-12-27T23:30:00Z'), TZ).week).toBe(53)
    expect(isoWeek(at('2026-12-27T23:30:00Z'), 'UTC').week).toBe(52)
  })
})

describe('canAutoWeek', () => {
  it('accepts a numeric drop down named Week only', () => {
    expect(canAutoWeek(week())).toBe(true)
    expect(canAutoWeek({ ...week(), name: 'Year' })).toBe(false)
    expect(canAutoWeek({ ...week(), type: 'labels' })).toBe(false)
    const named = { ...week(), config: { options: [{ id: 'a', name: 'High', orderindex: 0 }] } }
    expect(canAutoWeek(named)).toBe(false)
  })
})

describe('autoWeekValue', () => {
  it('encodes the option named after the start week as its orderindex', () => {
    expect(autoWeekValue(auto(), item('a', '2026-12-01T15:00:00Z'), TZ)).toBe(48)
  })
  it('falls back to the due date, and is null without dates', () => {
    expect(autoWeekValue(auto(), item('a', null, '2026-11-15T10:00:00Z'), TZ)).toBe(45)
    expect(autoWeekValue(auto(), item('a', null), TZ)).toBeNull()
  })
  it('selects by label even when orderindexes do not follow the labels', () => {
    const def = week({
      autofill: { kind: 'iso_week', manual: [] },
      options: [
        { id: 'x', name: '49', orderindex: 7 },
        { id: 'y', name: '48', orderindex: 3 },
      ],
    })
    expect(autoWeekValue(def, item('a', '2026-12-01T15:00:00Z'), TZ)).toBe(7)
  })
  it('is undefined when the week has no option yet (week 53 in a 52-option field)', () => {
    expect(autoWeekValue(auto(), item('a', '2026-12-29T09:00:00Z'), TZ)).toBeUndefined()
  })
})

describe('overrides', () => {
  it('marks and clears a manual value without touching other config', () => {
    const on = withWeekOverride(auto(), 'a', true)
    expect(isWeekOverride({ config: on }, 'a')).toBe(true)
    expect(isWeekOverride({ config: withWeekOverride({ config: on }, 'a', false) }, 'a')).toBe(
      false,
    )
    expect((on as { default: number }).default).toBe(0)
  })
  it('is never an override while automation is off', () => {
    expect(isWeekAuto(week())).toBe(false)
    expect(isWeekOverride(week(), 'a')).toBe(false)
  })
})

describe('ensureWeekOptions', () => {
  it('adds the missing weeks up to 53 after the existing ones, never reusing an orderindex', () => {
    const cfg = ensureWeekOptions(week(), () => 'new') as {
      options: { name: string; orderindex: number }[]
      next_orderindex: number
    }
    expect(cfg.options).toHaveLength(53)
    expect(cfg.options.slice(0, 52).map((o) => o.orderindex)).toEqual(
      opts(52).map((o) => o.orderindex),
    )
    expect(cfg.options[52]).toMatchObject({ name: '53', orderindex: 52 })
    expect(cfg.next_orderindex).toBe(53)
  })
  it('is null when nothing is missing', () => {
    expect(ensureWeekOptions(week({}, 53), () => 'x')).toBeNull()
  })
  it('respects next_orderindex after deleted options', () => {
    const cfg = ensureWeekOptions(week({ next_orderindex: 60 }), () => 'n') as {
      options: { name: string; orderindex: number }[]
    }
    expect(cfg.options[52]).toMatchObject({ name: '53', orderindex: 60 })
  })
})

describe('weekAutoConfig', () => {
  it('keeps differing existing values as overrides and adopts matching ones', () => {
    const items = [
      item('match', '2026-12-01T15:00:00Z'),
      item('differs', '2026-12-01T15:00:00Z'),
      item('undated', null),
      item('empty', '2026-12-01T15:00:00Z'),
    ]
    const values = new Map<string, unknown>([
      ['match', 48],
      ['differs', '30'],
      ['undated', 3],
    ])
    const cfg = weekAutoConfig(week(), items, values, TZ) as {
      autofill: { kind: string; manual: string[] }
    }
    expect(cfg.autofill.kind).toBe('iso_week')
    expect(cfg.autofill.manual.sort()).toEqual(['differs', 'undated'])
  })
})

describe('weekWrites', () => {
  const values = new Map<string, unknown>([
    ['same', '48'],
    ['moved', 10],
    ['manual', 3],
  ])
  it('writes only automatic values that differ, never overrides', () => {
    const items = [
      item('same', '2026-12-01T15:00:00Z'),
      item('moved', '2026-12-01T15:00:00Z'),
      item('manual', '2026-12-01T15:00:00Z'),
      item('new', '2026-11-15T10:00:00Z'),
    ]
    expect(weekWrites(auto(['manual']), items, values, TZ)).toEqual([
      { item_id: 'moved', value: 48 },
      { item_id: 'new', value: 45 },
    ])
  })
  it('clears an automatic value when the task loses its dates', () => {
    expect(weekWrites(auto(), [item('moved', null)], values, TZ)).toEqual([
      { item_id: 'moved', value: null },
    ])
  })
  it('does nothing while automation is off', () => {
    expect(weekWrites(week(), [item('moved', '2026-12-01T15:00:00Z')], values, TZ)).toEqual([])
  })
  it('skips weeks that have no option (the caller adds options first)', () => {
    expect(weekWrites(auto(), [item('n', '2026-12-29T09:00:00Z')], new Map(), TZ)).toEqual([])
  })
})
