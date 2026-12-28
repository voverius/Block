import { describe, expect, it } from 'vitest'
import {
  NO_LAYOUT,
  linesOf,
  movePeriod,
  normalizeLayout,
  placePeriods,
  resized,
  stepPeriod,
  widened,
  type ReportLayout,
} from './reportLayout'

const sections = [
  { key: 'month', year: null },
  { key: 'week', year: null },
  { key: 'lastMonth', year: null },
  { key: 'lastWeek', year: null },
  { key: '2026', year: 2026 },
  { key: '2025', year: 2025 },
]
const lines = (l: ReportLayout, s = sections) =>
  linesOf(placePeriods(s, l)).map((x) => x.map((p) => p.key))
const move = (l: ReportLayout, ...a: [string, string, 'left' | 'right' | 'top' | 'bottom']) =>
  movePeriod(l, placePeriods(sections, l), ...a)

describe('report layout', () => {
  it('starts with two periods per line and a line for each year', () => {
    expect(lines(NO_LAYOUT)).toEqual([
      ['month', 'week'],
      ['lastMonth', 'lastWeek'],
      ['2026'],
      ['2025'],
    ])
  })

  it('drops a period beside another, on its line', () => {
    expect(lines(move(NO_LAYOUT, 'week', 'month', 'left'))[0]).toEqual(['week', 'month'])
    const years = move(NO_LAYOUT, '2025', '2026', 'right')
    expect(lines(years).at(-1)).toEqual(['2026', '2025'])
    expect(placePeriods(sections, years).at(-1)!.w).toBe(6)
  })

  it('drops a period above or below a whole line, on a line of its own', () => {
    expect(lines(move(NO_LAYOUT, '2026', 'week', 'top'))).toEqual([
      ['2026'],
      ['month', 'week'],
      ['lastMonth', 'lastWeek'],
      ['2025'],
    ])
    expect(lines(move(NO_LAYOUT, 'month', 'lastMonth', 'bottom'))).toEqual([
      ['week'],
      ['lastMonth', 'lastWeek'],
      ['month'],
      ['2026'],
      ['2025'],
    ])
  })

  it('leaves the layout alone when a period is dropped on itself', () => {
    expect(move(NO_LAYOUT, 'week', 'week', 'left')).toBe(NO_LAYOUT)
  })

  it('puts a period it does not know before its usual follower', () => {
    const l = move(NO_LAYOUT, '2025', '2026', 'top')
    const next = [...sections.slice(0, 4), { key: '2027', year: 2027 }, ...sections.slice(4)]
    expect(lines(l, next).flat()).toEqual([
      'month',
      'week',
      'lastMonth',
      'lastWeek',
      '2025',
      '2027',
      '2026',
    ])
  })

  it('steps a period one place and keeps the line starts', () => {
    const l = stepPeriod(NO_LAYOUT, placePeriods(sections, NO_LAYOUT), '2026', -1)
    expect(lines(l).flat()).toEqual(['month', 'week', 'lastMonth', '2026', 'lastWeek', '2025'])
    expect(stepPeriod(NO_LAYOUT, placePeriods(sections, NO_LAYOUT), 'month', -1)).toBe(NO_LAYOUT)
  })

  it('lets the neighbour take up a width change until it gets too narrow', () => {
    const placed = placePeriods(sections, NO_LAYOUT)
    const w = (n: number) => placePeriods(sections, widened(NO_LAYOUT, placed, 'month', n))
    expect(
      w(8)
        .slice(0, 2)
        .map((p) => p.w),
    ).toEqual([8, 4])
    expect(
      w(4)
        .slice(0, 2)
        .map((p) => p.w),
    ).toEqual([4, 8])
    expect(lines(widened(NO_LAYOUT, placed, 'month', 12)).slice(0, 2)).toEqual([
      ['month'],
      ['week', 'lastMonth'],
    ])
  })

  it('keeps valid stored values only', () => {
    expect(normalizeLayout(undefined)).toEqual(NO_LAYOUT)
    expect(
      normalizeLayout({
        order: ['a', 'a', 3],
        size: { a: { w: 40, h: 10, split: 0.333, flip: true }, b: { w: 'x' }, c: null },
      }),
    ).toEqual({ order: ['a'], size: { a: { w: 12, h: 120, split: 0.33, flip: true } } })
    const l = resized(NO_LAYOUT, 'a', { h: 500 })
    expect(normalizeLayout(l)).toEqual(l)
  })
})
