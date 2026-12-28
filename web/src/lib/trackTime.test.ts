import { beforeAll, describe, expect, it } from 'vitest'
import { setZone, wallToMs } from './zone'
import {
  crossesMidnight,
  endDayLabel,
  entryWhen,
  entryClock,
  rangeOnDay,
  rangeWithEnd,
  rangeWithStart,
  shortDuration,
  typeDraft,
  zoneAbbr,
  chipDate,
} from './trackTime'

beforeAll(() => setZone('Europe/Madrid'))

const at = (d: number, h: number, m = 0) => wallToMs(2026, 11, d, h, m)

describe('shortDuration', () => {
  it('shows "<1m" under a minute and the usual text from a minute', () => {
    expect(shortDuration(1)).toBe('<1m')
    expect(shortDuration(59_999)).toBe('<1m')
    expect(shortDuration(60_000)).toBe('1m')
    expect(shortDuration(3_660_000)).toBe('1h 1m')
  })
})

describe('shortDuration of nothing', () => {
  it('reads 0h for exactly zero, never <1m', () => {
    expect(shortDuration(0)).toBe('0h')
  })
})

describe('chipDate', () => {
  const now = at(23, 9)
  it('says Today and Yesterday, else weekday, month and day', () => {
    expect(chipDate(at(23, 1), now)).toBe('Today')
    expect(chipDate(at(22, 20), now)).toBe('Yesterday')
    expect(chipDate(at(2, 0), now)).toBe('Wed 2 Dec')
    expect(chipDate(wallToMs(2025, 0, 2, 0, 0), now)).toBe('Thu 2 Jan 2025')
  })
})

describe('zoneAbbr', () => {
  it('names the Block zone: CET in winter, CEST in summer', () => {
    expect(zoneAbbr(at(2, 10))).toBe('CET')
    expect(zoneAbbr(wallToMs(2026, 6, 2, 10, 0))).toBe('CEST')
  })
})

describe('entryWhen', () => {
  const now = at(20, 12)
  it('reads like ClickUp: day, range and zone', () => {
    expect(entryWhen(at(15, 10, 20), at(15, 11, 21), now, '24h')).toBe(
      'Tue 15 Dec, 10:20 – 11:21 CET',
    )
  })
  it('names the end day when the entry ends on another day', () => {
    expect(entryWhen(at(15, 10), at(16, 11), now, '24h')).toBe(
      'Tue 15 Dec, 10:00 – Wed 16 Dec, 11:00 CET',
    )
  })
  it('shows now for a running entry and the year outside this one', () => {
    expect(entryWhen(wallToMs(2025, 0, 2, 9, 0), null, now, '24h')).toBe(
      'Thu 2 Jan 2025, 9:00 – now CET',
    )
  })
})

describe('crossesMidnight', () => {
  it('is true when the end falls on a later day', () => {
    expect(crossesMidnight({ start: at(18, 23), end: at(19, 1) })).toBe(true)
    expect(crossesMidnight({ start: at(18, 9), end: at(18, 10) })).toBe(false)
  })
})

describe('typeDraft', () => {
  const now = at(18, 12)
  const form = { start: at(18, 16), end: at(18, 17) }
  it('a new entry ends now: a typed duration moves the start', () => {
    expect(typeDraft({ times: form, endsNow: true }, '1h 30m', now)?.times).toEqual({
      start: at(18, 10, 30),
      end: now,
    })
  })
  it('an edited entry keeps its start: a typed duration moves the end', () => {
    expect(typeDraft({ times: form, endsNow: false }, '2h', now)?.times).toEqual({
      start: at(18, 16),
      end: at(18, 18),
    })
  })
  it('a new entry on a past date keeps its start too', () => {
    const f = { start: at(10, 9), end: at(10, 9) }
    const got = typeDraft({ times: f, endsNow: false }, '1h', now)?.times
    expect(got).toEqual({ start: at(10, 9), end: at(10, 10) })
  })
  it('a range sets both ends for new and edited entries', () => {
    expect(typeDraft({ times: form, endsNow: true }, '3pm-5pm', now)?.times).toEqual({
      start: at(18, 15),
      end: at(18, 17),
    })
    expect(typeDraft({ times: form, endsNow: false }, '12:00-14:00', now)?.times).toEqual({
      start: at(18, 12),
      end: at(18, 14),
    })
  })
  it('is null for text that is neither', () => {
    expect(typeDraft({ times: form, endsNow: true }, 'soon', now)).toBeNull()
  })
})

describe('typed durations of a day or more', () => {
  const now = at(18, 12)
  const form = { start: at(18, 16), end: at(18, 17) }
  it('a new entry keeps whole days: 24h and 25h end now and start the day before', () => {
    expect(typeDraft({ times: form, endsNow: true }, '24h', now)?.times).toEqual({
      start: at(17, 12),
      end: now,
    })
    expect(typeDraft({ times: form, endsNow: true }, '25h', now)?.times).toEqual({
      start: at(17, 11),
      end: now,
    })
  })
  it('an edited entry keeps its start and ends days later', () => {
    expect(typeDraft({ times: form, endsNow: false }, '49h', now)?.times).toEqual({
      start: at(18, 16),
      end: at(20, 17),
    })
  })
  it('an overnight entry edited by duration keeps its start', () => {
    const night = { start: at(18, 23), end: at(19, 1) }
    expect(typeDraft({ times: night, endsNow: false }, '3h', now)?.times).toEqual({
      start: at(18, 23),
      end: at(19, 2),
    })
  })
})

describe('chip edits keep absolute times', () => {
  const long = { start: at(17, 11), end: at(18, 12) }
  it('the date chip moves both ends and keeps the duration', () => {
    expect(rangeOnDay(long, at(10, 0))).toEqual({ start: at(10, 11), end: at(11, 12) })
    expect(rangeOnDay({ start: at(18, 23), end: at(19, 1) }, at(20, 0))).toEqual({
      start: at(20, 23),
      end: at(21, 1),
    })
  })
  it('the start chip pulls the end along (ClickUp)', () => {
    expect(rangeWithStart(long, 9 * 60)).toEqual({ start: at(17, 9), end: at(18, 10) })
    expect(rangeWithStart({ start: at(18, 10), end: at(18, 11) }, 12 * 60)).toEqual({
      start: at(18, 12),
      end: at(18, 13),
    })
  })
  it('the end chip of a short entry ends within a day of the start', () => {
    const night = { start: at(18, 23), end: at(19, 1) }
    expect(rangeWithEnd(night, 23 * 60 + 30)).toEqual({ start: at(18, 23), end: at(18, 23, 30) })
    expect(rangeWithEnd(night, 2 * 60)).toEqual({ start: at(18, 23), end: at(19, 2) })
    expect(rangeWithEnd({ start: at(18, 9), end: at(18, 10) }, 8 * 60)).toEqual({
      start: at(18, 9),
      end: at(19, 8),
    })
  })
  it('the end chip of a multi-day entry keeps its day', () => {
    expect(rangeWithEnd(long, 15 * 60)).toEqual({ start: at(17, 11), end: at(18, 15) })
    // At or before the start on that day it falls back to the next moment after the start.
    expect(rangeWithEnd({ start: at(17, 11), end: at(18, 11) }, 10 * 60)).toEqual({
      start: at(17, 11),
      end: at(18, 10),
    })
  })
  it("works in whole minutes: a timer entry's seconds go with the first chip edit", () => {
    const timed = { start: at(17, 17) + 1_500, end: at(18, 17) + 1_500 }
    expect(rangeWithEnd(timed, 18 * 60)).toEqual({ start: at(17, 17), end: at(18, 18) })
    expect(rangeWithStart(timed, 9 * 60)).toEqual({ start: at(17, 9), end: at(18, 9) })
    expect(rangeOnDay(timed, at(10, 0))).toEqual({ start: at(10, 17), end: at(11, 17) })
  })
  it('labels the end day: none, Next day, or its date', () => {
    const now = at(23, 9)
    expect(endDayLabel({ start: at(18, 9), end: at(18, 10) }, now)).toBeNull()
    expect(endDayLabel({ start: at(18, 23), end: at(19, 1) }, now)).toBe('Next day')
    expect(endDayLabel({ start: at(17, 11), end: at(19, 12) }, now)).toBe('Ends Sat 19 Dec')
  })
})

describe('a new entry keeps ending now while only its duration is typed', () => {
  const noon = at(23, 12)
  const fresh = { times: { start: noon, end: noon }, endsNow: true }
  it('25h replaced by 1h ends now today, not yesterday', () => {
    const a = typeDraft(fresh, '25h', noon)!
    expect(a.times).toEqual({ start: at(22, 11), end: noon })
    expect(typeDraft(a, '1h', noon)!.times).toEqual({ start: at(23, 11), end: noon })
  })
  it('a typed range lands on today while the entry still ends now', () => {
    const a = typeDraft(fresh, '25h', noon)!
    expect(typeDraft(a, '9:00-10:00', noon)!.times).toEqual({ start: at(23, 9), end: at(23, 10) })
  })
  it('after a chip edit (endsNow off) a duration keeps the start', () => {
    const d = { times: { start: at(10, 9), end: at(10, 9) }, endsNow: false }
    expect(typeDraft(d, '1h', noon)!.times).toEqual({ start: at(10, 9), end: at(10, 10) })
  })
  it('is null for text that is not a time', () => {
    expect(typeDraft(fresh, 'soon', noon)).toBeNull()
  })
})

describe('entryClock (the Timer panel row)', () => {
  const now = at(23, 21)
  it('reads start–end on one day, "now" while running', () => {
    expect(entryClock(at(23, 9), at(23, 10, 30), now, '24h')).toBe('9:00–10:30')
    expect(entryClock(at(23, 9), null, now, '24h')).toBe('9:00–now')
  })
  it('names both dates when the entry crosses midnight, as the task entries do', () => {
    expect(entryClock(at(22, 20), at(23, 22), now, '24h')).toBe(
      'Tue 22 Dec, 20:00 – Wed 23 Dec, 22:00 CET',
    )
  })
})
