import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setZone } from '../../lib/zone'
import {
  afterMax,
  datePattern,
  dayOfMs,
  fieldDateText,
  moveDay,
  msOfDay,
  parseDateInput,
  parseTimeInput,
  timeOptions,
  timeText,
} from './dateText'

// Saturday 19 December 2026, 10:00 local time.
const now = new Date(2026, 11, 19, 10, 0).getTime()

describe('datePattern', () => {
  it('names the expected typing pattern of each Settings format', () => {
    expect(datePattern('iso')).toBe('yyyy-mm-dd')
    expect(datePattern('dmy')).toBe('dd/mm/yyyy')
  })
})

describe('parseDateInput', () => {
  it('reads the Settings format', () => {
    expect(parseDateInput('19/12/2026', now)).toBe('2026-12-19')
  })

  it('always reads ISO, with dashes or slashes', () => {
    expect(parseDateInput('2026-12-19', now)).toBe('2026-12-19')
    expect(parseDateInput('2026/12/19', now)).toBe('2026-12-19')
  })

  it('reads today, tomorrow and yesterday', () => {
    expect(parseDateInput('today', now)).toBe('2026-12-19')
    expect(parseDateInput(' Tomorrow ', now)).toBe('2026-12-20')
    expect(parseDateInput('yesterday', now)).toBe('2026-12-18')
  })

  it('reads natural dates through lib/dates', () => {
    expect(parseDateInput('25 dec', now)).toBe('2026-12-25')
    expect(parseDateInput('mon', now)).toBe('2026-12-21')
    expect(parseDateInput('in 3 days', now)).toBe('2026-12-22')
  })

  it('reads a short day and month in the Settings order', () => {
    expect(parseDateInput('3/1', now)).toBe('2027-01-03')
    expect(parseDateInput('1/3', now)).toBe('2027-03-01')
  })

  it('rejects text that is not a date', () => {
    expect(parseDateInput('31/02/2026', now)).toBeNull()
    expect(parseDateInput('soon', now)).toBeNull()
    expect(parseDateInput('', now)).toBeNull()
  })
})

describe('parseTimeInput', () => {
  it('reads compact, clock and 12-hour forms', () => {
    expect(parseTimeInput('1430')).toBe(870)
    expect(parseTimeInput('930')).toBe(570)
    expect(parseTimeInput('14:30')).toBe(870)
    expect(parseTimeInput('14.30')).toBe(870)
    expect(parseTimeInput('2:30p')).toBe(870)
    expect(parseTimeInput('2:30 pm')).toBe(870)
    expect(parseTimeInput('7am')).toBe(420)
    expect(parseTimeInput('12am')).toBe(0)
    expect(parseTimeInput('9')).toBe(540)
  })

  it('rejects impossible times and the end of the day', () => {
    expect(parseTimeInput('2460')).toBeNull()
    expect(parseTimeInput('25:00')).toBeNull()
    expect(parseTimeInput('13pm')).toBeNull()
    expect(parseTimeInput('24:00')).toBeNull()
    expect(parseTimeInput('noonish')).toBeNull()
  })
})

describe('timeOptions', () => {
  it('lists the day in 15-minute steps', () => {
    const o = timeOptions()
    expect(o).toHaveLength(96)
    expect(o[0]).toBe(0)
    expect(o[95]).toBe(1425)
  })

  it('keeps an off-step current value in its place', () => {
    const o = timeOptions(610)
    expect(o).toContain(610)
    expect(o.indexOf(610)).toBe(o.indexOf(600) + 1)
  })
})

describe('day helpers', () => {
  it('converts between local midnight and YYYY-MM-DD', () => {
    expect(dayOfMs(now)).toBe('2026-12-19')
    expect(msOfDay('2026-12-19')).toBe(new Date(2026, 11, 19).getTime())
    expect(msOfDay('nope')).toBeNull()
  })
})

describe('moveDay', () => {
  const d = (y: number, m: number, day: number) => new Date(y, m, day).getTime()
  it('moves by day and week with the arrows', () => {
    expect(moveDay(d(2026, 11, 19), 'ArrowLeft', 1)).toBe(d(2026, 11, 18))
    expect(moveDay(d(2026, 11, 19), 'ArrowRight', 1)).toBe(d(2026, 11, 20))
    expect(moveDay(d(2026, 11, 19), 'ArrowUp', 1)).toBe(d(2026, 11, 12))
    expect(moveDay(d(2026, 11, 31), 'ArrowDown', 1)).toBe(d(2027, 0, 7))
  })

  it('moves by month with Page keys, keeping the day inside the month', () => {
    expect(moveDay(d(2026, 11, 19), 'PageUp', 1)).toBe(d(2026, 10, 19))
    expect(moveDay(d(2027, 0, 31), 'PageDown', 1)).toBe(d(2027, 1, 28))
  })

  it('goes to the start and end of the week per the week start', () => {
    // 19 Dec 2026 is a Saturday.
    expect(moveDay(d(2026, 11, 19), 'Home', 1)).toBe(d(2026, 11, 14))
    expect(moveDay(d(2026, 11, 19), 'End', 1)).toBe(d(2026, 11, 20))
    expect(moveDay(d(2026, 11, 19), 'Home', 0)).toBe(d(2026, 11, 13))
    expect(moveDay(d(2026, 11, 19), 'End', 0)).toBe(d(2026, 11, 19))
  })

  it('returns null for other keys', () => {
    expect(moveDay(d(2026, 11, 19), 'x', 1)).toBeNull()
  })
})

describe('timeText', () => {
  it('shows 24-hour times without a leading zero (design-system 5)', () => {
    expect(timeText(420, '24h')).toBe('7:00')
    expect(timeText(870, '24h')).toBe('14:30')
    expect(timeText(5, '24h')).toBe('0:05')
  })

  it('shows 12-hour times with am and pm', () => {
    expect(timeText(420, '12h')).toBe('7:00 am')
    expect(timeText(870, '12h')).toBe('2:30 pm')
    expect(timeText(0, '12h')).toBe('12:00 am')
  })
})

describe('fieldDateText', () => {
  it('reads a day the way the date field shows it at rest', () => {
    expect(fieldDateText('2026-12-27')).toBe('Sun 27 Dec 2026')
    expect(fieldDateText('2027-01-01')).toBe('Fri 1 Jan 2027')
  })

  it('is read back by parseDateInput', () => {
    expect(parseDateInput('Sun, 27 Dec 2026', now)).toBe('2026-12-27')
    expect(parseDateInput('Sun 27 Dec 2026', now)).toBe('2026-12-27')
    expect(parseDateInput('27 Dec 2026', now)).toBe('2026-12-27')
  })
})

describe('afterMax', () => {
  it('refuses days after the latest allowed one and allows that day itself', () => {
    expect(afterMax('2026-12-28', '2026-12-27')).toBe(true)
    expect(afterMax('2026-12-27', '2026-12-27')).toBe(false)
    expect(afterMax('2026-12-26', '2026-12-27')).toBe(false)
    expect(afterMax('2030-01-01', undefined)).toBe(false)
  })
})

describe('calendar days in the Settings time zone', () => {
  // Madrid is already on the 29th at LATE (New York is not); at EVENING Kolkata is, not Madrid.
  const LATE = Date.UTC(2026, 11, 28, 23, 30)
  const EVENING = Date.UTC(2026, 11, 28, 20, 0)
  // Madrid midnights.
  const DEC28 = Date.UTC(2026, 11, 27, 23)
  const DEC29 = Date.UTC(2026, 11, 28, 23)
  beforeEach(() => setZone('Europe/Madrid'))
  afterEach(() => setZone(null))

  it('takes the day of a moment from the zone', () => {
    expect(dayOfMs(LATE)).toBe('2026-12-29')
    expect(dayOfMs(EVENING)).toBe('2026-12-28')
  })
  it('gives the zone midnight of a day', () => {
    expect(msOfDay('2026-12-29')).toBe(DEC29)
    expect(msOfDay('2026-12-28')).toBe(DEC28)
    expect(msOfDay('2026-02-30')).toBeNull()
  })
  it('words the day of the field', () => {
    expect(fieldDateText('2026-12-29')).toBe('Tue 29 Dec 2026')
  })
  it('moves between zone midnights with the keys', () => {
    expect(moveDay(DEC29, 'ArrowLeft', 1)).toBe(DEC28)
    expect(moveDay(DEC29, 'ArrowDown', 1)).toBe(Date.UTC(2027, 0, 4, 23))
    expect(moveDay(DEC29, 'PageDown', 1)).toBe(Date.UTC(2027, 0, 28, 23))
    expect(moveDay(DEC29, 'PageUp', 1)).toBe(Date.UTC(2026, 10, 28, 23))
    expect(moveDay(DEC29, 'Home', 1)).toBe(DEC28)
    expect(moveDay(DEC29, 'End', 1)).toBe(Date.UTC(2027, 0, 2, 23))
    // Across the day Madrid springs forward.
    expect(moveDay(Date.UTC(2027, 2, 27, 23), 'ArrowRight', 1)).toBe(Date.UTC(2027, 2, 28, 22))
  })
})
