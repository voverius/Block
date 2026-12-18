import { describe, expect, it } from 'vitest'
import { formatChip, monthGrid, quickPicks, withDay, withTime } from './dates'

// Friday 18 Dec 2026, 16:56 local.
const NOW = new Date(2026, 11, 18, 16, 56).getTime()
const ymd = (ms: number) => {
  const d = new Date(ms)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()]
}

describe('quickPicks', () => {
  const picks = quickPicks(NOW)
  const by = (k: string) => ymd(picks.find((p) => p.key === k)!.at)
  it('matches the owner ClickUp from a Friday', () => {
    expect(picks.map((p) => p.label)).toEqual([
      'Today',
      'Later',
      'Tomorrow',
      'This weekend',
      'Next week',
      'Next weekend',
      '2 weeks',
      '4 weeks',
    ])
    expect(by('today')).toEqual([2026, 12, 18, 0, 0])
    expect(by('later')).toEqual([2026, 12, 18, 18, 55])
    expect(by('tomorrow')).toEqual([2026, 12, 19, 0, 0])
    expect(by('weekend')).toEqual([2026, 12, 19, 0, 0])
    expect(by('nextweek')).toEqual([2026, 12, 21, 0, 0])
    expect(by('nextweekend')).toEqual([2026, 12, 26, 0, 0])
    expect(by('2weeks')).toEqual([2027, 1, 1, 0, 0])
    expect(by('4weeks')).toEqual([2027, 1, 15, 0, 0])
  })
  it('this weekend is today on a Sunday, next week is the following Monday', () => {
    const sun = quickPicks(new Date(2026, 11, 20, 10, 0).getTime())
    expect(ymd(sun.find((p) => p.key === 'weekend')!.at).slice(0, 3)).toEqual([2026, 12, 20])
    expect(ymd(sun.find((p) => p.key === 'nextweek')!.at).slice(0, 3)).toEqual([2026, 12, 21])
    expect(ymd(sun.find((p) => p.key === 'nextweekend')!.at).slice(0, 3)).toEqual([2026, 12, 26])
  })
})

describe('withDay / withTime', () => {
  const day = new Date(2026, 11, 25).getTime()
  it('keeps the time of day of the existing value', () => {
    expect(ymd(withDay(NOW, day))).toEqual([2026, 12, 25, 16, 56])
    expect(ymd(withDay(null, day))).toEqual([2026, 12, 25, 0, 0])
  })
  it('sets a time on the same day', () => {
    expect(ymd(withTime(day, 9 * 60 + 15))).toEqual([2026, 12, 25, 9, 15])
  })
})

describe('monthGrid', () => {
  it('starts on Monday and always has whole weeks', () => {
    const g = monthGrid(2026, 11)
    expect(g).toHaveLength(35)
    expect(ymd(g[0]!).slice(0, 3)).toEqual([2026, 11, 30])
    expect(ymd(g[34]!).slice(0, 3)).toEqual([2027, 1, 3])
  })
})

describe('formatChip', () => {
  it('says Today/Tomorrow and omits a midnight time', () => {
    expect(formatChip(new Date(2026, 11, 18, 16, 0).getTime(), NOW)).toBe('Today, 16:00')
    expect(formatChip(new Date(2026, 11, 19).getTime(), NOW)).toBe('Tomorrow')
    expect(formatChip(new Date(2026, 11, 25, 9, 5).getTime(), NOW)).toBe('Fri, 25 Dec, 09:05')
    expect(formatChip(null, NOW)).toBe('')
  })
})
