import { describe, expect, it } from 'vitest'
import { parseDuration, parseTimeRange, rangeToTimes } from './duration'

const H = 3_600_000
const M = 60_000
const S = 1000

describe('parseDuration', () => {
  it.each([
    ['3h 20m', 3 * H + 20 * M],
    ['90m', 90 * M],
    ['2h, 10m, 30s', 2 * H + 10 * M + 30 * S],
    ['2:10:30', 2 * H + 10 * M + 30 * S],
    ['2:10', 2 * H + 10 * M],
    ['2 hours 10 minutes', 2 * H + 10 * M],
    ['2 hours, 10 minutes, 30 seconds', 2 * H + 10 * M + 30 * S],
    ['1.5h', 90 * M],
    ['45', 45 * M],
    ['  1H 5M ', H + 5 * M],
    ['1hr 5min', H + 5 * M],
    ['0:00:45', 45 * S],
    ['1h30', 90 * M],
    ['1h 30', 90 * M],
    ['2h05', 2 * H + 5 * M],
    ['3m20', 3 * M + 20 * S],
    ['1,5h', 90 * M],
    ['0,5h', 30 * M],
    ['30s', 30 * S],
  ])('parses %s', (text, ms) => expect(parseDuration(text)).toBe(ms))

  it('counts a day as 8h by default and as configured otherwise', () => {
    expect(parseDuration('1d 4h')).toBe(12 * H)
    expect(parseDuration('1d', 24 * H)).toBe(24 * H)
  })

  it.each([
    '',
    '   ',
    'abc',
    'h',
    '3x',
    '1h abc',
    '1:2:3:4',
    '-5m',
    '3:30pm-5pm',
    '1:75',
    '1h30x',
    '1h30m5',
    '30s5',
    '1,5,5h',
  ])('rejects %j', (text) => expect(parseDuration(text)).toBeNull())
})

describe('parseTimeRange', () => {
  it.each([
    ['3:30pm-5pm', 15 * 60 + 30, 17 * 60],
    ['15:30-17:00', 15 * 60 + 30, 17 * 60],
    ['3:30pm - 5pm', 15 * 60 + 30, 17 * 60],
    ['9 to 11', 9 * 60, 11 * 60],
    ['11-1pm', 11 * 60, 13 * 60],
    ['9-5pm', 9 * 60, 17 * 60],
    ['12am-1am', 0, 60],
    ['12pm-1pm', 12 * 60, 13 * 60],
    ['9:00–10:15', 9 * 60, 10 * 60 + 15],
  ])('parses %s', (text, start, end) =>
    expect(parseTimeRange(text)).toEqual({ startMin: start, endMin: end }),
  )

  it('runs past midnight when the end is not after the start', () => {
    expect(parseTimeRange('22:00-02:00')).toEqual({ startMin: 22 * 60, endMin: 26 * 60 })
    expect(parseTimeRange('10pm-1am')).toEqual({ startMin: 22 * 60, endMin: 25 * 60 })
    expect(parseTimeRange('9:00-9:00')).toEqual({ startMin: 9 * 60, endMin: 33 * 60 })
  })

  it.each(['', '25:00-26:00', '9-', '13pm-2pm', '9:75-10', 'abc', '3h 20m', '9:00'])(
    'rejects %j',
    (text) => expect(parseTimeRange(text)).toBeNull(),
  )
})

describe('rangeToTimes', () => {
  it('anchors minutes to the local day, across midnight', () => {
    const day = new Date(2026, 11, 18).getTime()
    const r = rangeToTimes({ startMin: 22 * 60, endMin: 26 * 60 }, day)
    expect(new Date(r.start)).toEqual(new Date(2026, 11, 18, 22, 0))
    expect(new Date(r.end)).toEqual(new Date(2026, 11, 19, 2, 0))
  })
})
