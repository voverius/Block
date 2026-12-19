import { describe, expect, it } from 'vitest'
import {
  describeNaturalDate,
  formatChip,
  formatDateRange,
  monthGrid,
  orderDates,
  parseNaturalDate,
  quickPicks,
  withDay,
  withTime,
} from './dates'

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
      '8 weeks',
    ])
    expect(by('today')).toEqual([2026, 12, 18, 0, 0])
    expect(by('later')).toEqual([2026, 12, 18, 18, 55])
    expect(by('tomorrow')).toEqual([2026, 12, 19, 0, 0])
    expect(by('weekend')).toEqual([2026, 12, 19, 0, 0])
    expect(by('nextweek')).toEqual([2026, 12, 21, 0, 0])
    expect(by('nextweekend')).toEqual([2026, 12, 26, 0, 0])
    expect(by('2weeks')).toEqual([2027, 1, 1, 0, 0])
    expect(by('4weeks')).toEqual([2027, 1, 15, 0, 0])
    expect(by('8weeks')).toEqual([2027, 2, 12, 0, 0])
  })
  it('drops this weekend once it has started, next week is the following Monday', () => {
    const sun = quickPicks(new Date(2026, 11, 20, 10, 0).getTime())
    // ClickUp leaves "This weekend" out once the weekend has started.
    expect(sun.find((p) => p.key === 'weekend')).toBeUndefined()
    const sat = quickPicks(new Date(2026, 11, 19, 10, 0).getTime())
    expect(sat.find((p) => p.key === 'weekend')).toBeUndefined()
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
  it('starts on Sunday when asked', () => {
    const g = monthGrid(2026, 11, 0)
    expect(ymd(g[0]!).slice(0, 3)).toEqual([2026, 11, 29])
    expect(g.length % 7).toBe(0)
  })
})

describe('formatChip', () => {
  it('says Today/Tomorrow and omits a midnight time', () => {
    expect(formatChip(new Date(2026, 11, 18, 16, 0).getTime(), NOW)).toBe('Today 16:00')
    expect(formatChip(new Date(2026, 11, 19).getTime(), NOW)).toBe('Tomorrow')
    expect(formatChip(new Date(2026, 11, 25, 9, 5).getTime(), NOW)).toBe('Fri 25 Dec 09:05')
    expect(formatChip(null, NOW)).toBe('')
  })
})

describe('formatDateRange', () => {
  const at = (d: number, h = 0, m = 0, mo = 11, y = 2026) => new Date(y, mo, d, h, m).getTime()
  it('puts a same-day block on one line with a time range', () => {
    expect(formatDateRange(at(18, 10, 30), at(18, 11, 30), NOW)).toBe('Today 10:30–11:30')
    expect(formatDateRange(at(22, 7), at(22, 7, 15), NOW)).toBe('Tue 22 Dec 07:00–07:15')
    expect(formatDateRange(at(19, 9), at(19, 10), NOW)).toBe('Tomorrow 09:00–10:00')
  })
  it('joins different days with an arrow', () => {
    expect(formatDateRange(at(15, 14, 45), at(16, 9), NOW)).toBe(
      'Tue 15 Dec 14:45 → Wed 16 Dec 09:00',
    )
    expect(formatDateRange(at(17), at(25), NOW)).toBe('Yesterday → Fri 25 Dec')
  })
  it('shows a single date, a start only, nothing, and the year when it is not this one', () => {
    expect(formatDateRange(null, at(25), NOW)).toBe('Fri 25 Dec')
    expect(formatDateRange(at(18), at(18), NOW)).toBe('Today')
    expect(formatDateRange(at(18, 9), at(18, 9), NOW)).toBe('Today 09:00')
    expect(formatDateRange(at(25, 8), null, NOW)).toBe('Starts Fri 25 Dec 08:00')
    expect(formatDateRange(null, null, NOW)).toBe('')
    expect(formatDateRange(null, at(30, 0, 0, 10, 2025), NOW)).toBe('Sun 30 Nov 2025')
  })
  it('uses a 12-hour clock when asked', () => {
    expect(formatDateRange(at(18, 0, 30), at(18, 13, 5), NOW, '12h')).toBe('Today 12:30 am–1:05 pm')
  })
})

describe('parseNaturalDate (ClickUp-style typed dates)', () => {
  // NOW is Friday 18 Dec 2026, 16:56.
  const p = (t: string) => {
    const r = parseNaturalDate(t, NOW)
    return r && [...ymd(r.at), r.hasTime]
  }
  it('reads relative days with an optional time', () => {
    expect(p('tomorrow 3pm')).toEqual([2026, 12, 19, 15, 0, true])
    expect(p('Today')).toEqual([2026, 12, 18, 0, 0, false])
    expect(p('tmr')).toEqual([2026, 12, 19, 0, 0, false])
    expect(p('yesterday at 9:30')).toEqual([2026, 12, 17, 9, 30, true])
    expect(p('in 3 days 5pm')).toEqual([2026, 12, 21, 17, 0, true])
    expect(p('in 2 weeks')).toEqual([2027, 1, 1, 0, 0, false])
    expect(p('2w')).toEqual([2027, 1, 1, 0, 0, false])
    expect(p('3d')).toEqual([2026, 12, 21, 0, 0, false])
    expect(p('in 1 month')).toEqual([2027, 1, 18, 0, 0, false])
    expect(p('in 2 hours')).toEqual([2026, 12, 18, 18, 56, true])
  })
  it('reads weekdays as the next one, today included', () => {
    expect(p('fri')).toEqual([2026, 12, 18, 0, 0, false])
    expect(p('mon')).toEqual([2026, 12, 21, 0, 0, false])
    expect(p('next fri')).toEqual([2026, 12, 25, 0, 0, false])
    expect(p('Wednesday 10am')).toEqual([2026, 12, 23, 10, 0, true])
    expect(p('next week')).toEqual([2026, 12, 21, 0, 0, false])
    expect(p('next month')).toEqual([2027, 1, 18, 0, 0, false])
  })
  it('reads day and month as the next such date', () => {
    expect(p('25 dec')).toEqual([2026, 12, 25, 0, 0, false])
    expect(p('dec 25 14:30')).toEqual([2026, 12, 25, 14, 30, true])
    expect(p('10 feb')).toEqual([2027, 2, 10, 0, 0, false])
    expect(p('1 december')).toEqual([2027, 12, 1, 0, 0, false])
    expect(p('18 dec')).toEqual([2026, 12, 18, 0, 0, false])
    expect(p('3 mar 2028')).toEqual([2028, 3, 3, 0, 0, false])
    expect(p('2027-01-05')).toEqual([2027, 1, 5, 0, 0, false])
    expect(p('25/12')).toEqual([2026, 12, 25, 0, 0, false])
  })
  it('reads a time alone as today', () => {
    expect(p('3pm')).toEqual([2026, 12, 18, 15, 0, true])
    expect(p('noon')).toEqual([2026, 12, 18, 12, 0, true])
  })
  it('rejects text it cannot read', () => {
    expect(p('')).toBeNull()
    expect(p('banana')).toBeNull()
    expect(p('31 feb')).toBeNull()
    expect(p('fri 25pm')).toBeNull()
  })
})

describe('orderDates (start after due)', () => {
  const s = new Date(2027, 1, 10).getTime()
  const d = new Date(2027, 0, 19).getTime()
  it('clears the due date when the start moves past it, like ClickUp', () => {
    expect(orderDates({ start_at: null, due_at: d }, { start_at: s })).toEqual({
      start_at: s,
      due_at: null,
    })
  })
  it('clears the start when the due date moves before it', () => {
    expect(orderDates({ start_at: s, due_at: null }, { due_at: d })).toEqual({
      due_at: d,
      start_at: null,
    })
  })
  it('keeps ordered or partial changes as they are', () => {
    expect(orderDates({ start_at: d, due_at: s }, { start_at: d + 1 })).toEqual({
      start_at: d + 1,
    })
    expect(orderDates({ start_at: s, due_at: null }, { start_at: null })).toEqual({
      start_at: null,
    })
  })
})

describe('describeNaturalDate', () => {
  it('names the day and the clock like ClickUp', () => {
    expect(
      describeNaturalDate({ at: new Date(2026, 11, 19, 15).getTime(), hasTime: true }, NOW),
    ).toBe('Tomorrow at 15:00')
    expect(describeNaturalDate({ at: new Date(2026, 11, 25).getTime(), hasTime: false }, NOW)).toBe(
      'Fri 25 Dec',
    )
  })
})
