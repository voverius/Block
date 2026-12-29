import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setZone } from './zone'
import {
  dayLabel,
  dayName,
  describeNaturalDate,
  formatChip,
  formatDateRange,
  hasTime,
  hhmm,
  monthGrid,
  orderDates,
  parseNaturalDate,
  quickPicks,
  startOfDay,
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
    expect(formatDateRange(at(22, 7), at(22, 7, 15), NOW)).toBe('Tue 22 Dec 7:00–7:15')
    expect(formatDateRange(at(19, 9), at(19, 10), NOW)).toBe('Tomorrow 9:00–10:00')
  })
  it('joins different days with an arrow', () => {
    expect(formatDateRange(at(15, 14, 45), at(16, 9), NOW)).toBe(
      'Tue 15 Dec 14:45 → Wed 16 Dec 9:00',
    )
    expect(formatDateRange(at(17), at(25), NOW)).toBe('Yesterday → Fri 25 Dec')
  })
  it('shows a single date, a start only, nothing, and the year when it is not this one', () => {
    expect(formatDateRange(null, at(25), NOW)).toBe('Fri 25 Dec')
    expect(formatDateRange(at(18), at(18), NOW)).toBe('Today')
    expect(formatDateRange(at(18, 9), at(18, 9), NOW)).toBe('Today 9:00')
    expect(formatDateRange(at(25, 8), null, NOW)).toBe('Starts Fri 25 Dec 8:00')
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

describe('dates in the Settings time zone', () => {
  // Madrid is already on Tue 29 at LATE (New York is not); at EVENING Kolkata is, not Madrid.
  const LATE = Date.UTC(2026, 11, 28, 23, 30)
  const EVENING = Date.UTC(2026, 11, 28, 20, 0)
  // Madrid midnights.
  const DEC28 = Date.UTC(2026, 11, 27, 23)
  const DEC29 = Date.UTC(2026, 11, 28, 23)
  beforeEach(() => setZone('Europe/Madrid'))
  afterEach(() => setZone(null))
  const pick = (now: number, key: string) => quickPicks(now).find((p) => p.key === key)!.at

  it('starts days and reads clocks in the zone', () => {
    expect(startOfDay(LATE)).toBe(DEC29)
    expect(startOfDay(EVENING)).toBe(DEC28)
    expect(hhmm(LATE)).toBe('00:30')
    expect(hhmm(EVENING)).toBe('21:00')
    expect(hasTime(DEC29)).toBe(false)
    expect(dayName(LATE)).toBe('Tue')
    expect(dayName(EVENING)).toBe('Mon')
  })
  it('counts the quick picks from the zone day', () => {
    expect(pick(LATE, 'today')).toBe(DEC29)
    expect(pick(EVENING, 'today')).toBe(DEC28)
    expect(pick(LATE, 'tomorrow')).toBe(Date.UTC(2026, 11, 29, 23))
    expect(pick(EVENING, 'tomorrow')).toBe(DEC29)
    expect(pick(LATE, 'weekend')).toBe(Date.UTC(2027, 0, 1, 23))
    expect(pick(EVENING, 'nextweek')).toBe(Date.UTC(2027, 0, 3, 23))
    // 02:32:50 in Madrid rounds to 02:30.
    expect(pick(LATE + 170_000, 'later')).toBe(Date.UTC(2026, 11, 29, 1, 30))
    expect(pick(EVENING, 'later')).toBe(Date.UTC(2026, 11, 28, 22, 0))
  })
  it('sets a day or a clock time on the zone calendar', () => {
    const jan5 = Date.UTC(2027, 0, 4, 23)
    expect(withDay(LATE + 45_000, jan5)).toBe(Date.UTC(2027, 0, 4, 23, 30))
    expect(withDay(EVENING, jan5)).toBe(Date.UTC(2027, 0, 5, 20))
    expect(withDay(null, jan5 + 3_600_000)).toBe(jan5)
    expect(withTime(LATE, 540)).toBe(Date.UTC(2026, 11, 29, 8))
    expect(withTime(EVENING, 540)).toBe(Date.UTC(2026, 11, 28, 8))
  })
  it('keeps the clock time on the day Madrid springs forward', () => {
    expect(withTime(Date.UTC(2027, 2, 27, 23), 540)).toBe(Date.UTC(2027, 2, 28, 7))
  })
  it('builds the month grid from zone midnights', () => {
    const december = monthGrid(2026, 11)
    expect(december).toHaveLength(35)
    expect(december[0]).toBe(Date.UTC(2026, 10, 29, 23))
    expect(december[34]).toBe(Date.UTC(2027, 0, 2, 23))
    // March 2027 starts on a Monday; the 29th comes after the DST change.
    expect(monthGrid(2027, 2)[28]).toBe(Date.UTC(2027, 2, 28, 22))
  })
  it('names a day relative to the zone today', () => {
    expect(formatChip(LATE, EVENING)).toBe('Tomorrow 00:30')
    expect(formatChip(EVENING, Date.UTC(2026, 11, 28, 8))).toBe('Today 21:00')
    expect(formatChip(Date.UTC(2027, 0, 4, 23, 30), LATE)).toBe('Tue 5 Jan 00:30')
    expect(dayLabel(LATE, EVENING)).toBe('Tomorrow')
  })
  it('leaves out the year of the zone today', () => {
    const jan5 = Date.UTC(2027, 0, 4, 23, 30)
    // New Year: Madrid is in 2027 at the first moment, still in 2026 at the second.
    expect(dayLabel(jan5, Date.UTC(2026, 11, 31, 23, 30))).toBe('Tue 5 Jan')
    expect(dayLabel(jan5, Date.UTC(2026, 11, 31, 20))).toBe('Tue 5 Jan 2027')
  })
  it('reads typed days on the zone calendar', () => {
    const at = (text: string, now: number) => parseNaturalDate(text, now)?.at
    expect(at('today', LATE)).toBe(DEC29)
    expect(at('today', EVENING)).toBe(DEC28)
    expect(at('next month', LATE)).toBe(Date.UTC(2027, 0, 28, 23))
    expect(at('in 1 month', EVENING)).toBe(Date.UTC(2027, 0, 27, 23))
    expect(at('29 dec', LATE)).toBe(DEC29)
    expect(at('28 dec', EVENING)).toBe(DEC28)
    expect(at('2027-01-05', LATE)).toBe(Date.UTC(2027, 0, 4, 23))
    expect(at('2027-02-30', LATE)).toBeUndefined()
  })
})

describe('typed dates past the calendar', () => {
  it('do not throw', () => {
    const now = Date.UTC(2026, 11, 28)
    for (const text of ['99999999999d', '999999999w', '99999999m', 'in 999999999 days'])
      expect(() => parseNaturalDate(text, now)).not.toThrow()
  })
})
