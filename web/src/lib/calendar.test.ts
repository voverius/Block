import { describe, expect, it } from 'vitest'
import {
  blockTimes,
  hourHeight,
  workWindow,
  addDays,
  applyChange,
  calendarTitle,
  dayStart,
  defaultCalendarView,
  fmtRange,
  fmtTime,
  isClosed,
  itemSpan,
  blockMode,
  scrollTimeFor,
  snap,
  weekNumber,
} from './calendar'

const M = 60_000
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime()

describe('snap', () => {
  it('rounds to the nearest quarter hour', () => {
    expect(snap(at(1, 9, 7))).toBe(at(1, 9, 0))
    expect(snap(at(1, 9, 8))).toBe(at(1, 9, 15))
    expect(snap(at(1, 9, 53))).toBe(at(1, 10, 0))
  })
})

describe('itemSpan', () => {
  it('is null without dates', () => {
    expect(itemSpan({ start_at: null, due_at: null })).toBeNull()
  })
  it('keeps timed blocks in the grid, including overnight ones', () => {
    expect(itemSpan({ start_at: at(1, 9), due_at: at(1, 10) })).toEqual({
      start: at(1, 9),
      end: at(1, 10),
      allDay: false,
    })
    expect(itemSpan({ start_at: at(1, 22), due_at: at(2, 6) })?.allDay).toBe(false)
  })
  it('puts multi-day and midnight aligned items in the all day row', () => {
    expect(itemSpan({ start_at: at(1, 10), due_at: at(3, 12) })).toEqual({
      start: at(1, 0),
      end: at(4, 0),
      allDay: true,
    })
    expect(itemSpan({ start_at: at(1, 0), due_at: at(2, 0) })).toEqual({
      start: at(1, 0),
      end: at(2, 0),
      allDay: true,
    })
  })
  it('shows an item with a single date on that day', () => {
    expect(itemSpan({ start_at: null, due_at: at(5, 15) })).toEqual({
      start: at(5, 0),
      end: at(6, 0),
      allDay: true,
    })
    expect(itemSpan({ start_at: at(5, 15), due_at: null })?.start).toBe(at(5, 0))
    expect(itemSpan({ start_at: at(5, 15), due_at: at(5, 15) })?.allDay).toBe(true)
  })
})

describe('applyChange', () => {
  const item = { start_at: at(1, 9), due_at: at(1, 10), time_estimate_ms: null }
  const span = { start: at(1, 9), end: at(1, 10), allDay: false }
  it('moves both edges by the same delta, snapped', () => {
    const r = applyChange(item, { start: at(2, 9, 20), end: at(2, 10, 20), allDay: false }, span)
    expect(r).toEqual({ start_at: at(2, 9, 15), due_at: at(2, 10, 15) })
  })
  it('resizes one edge', () => {
    const r = applyChange(item, { start: at(1, 9), end: at(1, 11, 30), allDay: false }, span)
    expect(r).toEqual({ start_at: at(1, 9), due_at: at(1, 11, 30) })
  })
  it('keeps clock times of a multi-day item when dragged by days', () => {
    const multi = { start_at: at(1, 10), due_at: at(3, 12), time_estimate_ms: null }
    const old = { start: at(1, 0), end: at(4, 0), allDay: true }
    const r = applyChange(multi, { start: at(2, 0), end: at(5, 0), allDay: true }, old)
    expect(r).toEqual({ start_at: at(2, 10), due_at: at(4, 12) })
  })
  it('turns a timed block into a midnight aligned day when dropped on the all day row', () => {
    const r = applyChange(item, { start: at(2, 0), end: null, allDay: true }, span)
    expect(r).toEqual({ start_at: at(2, 0), due_at: at(3, 0) })
  })
  it('gives an all day item an hour (or its estimate) when dropped on the grid', () => {
    const day = { start_at: at(1, 0), due_at: at(2, 0), time_estimate_ms: null }
    const old = { start: at(1, 0), end: at(2, 0), allDay: true }
    expect(applyChange(day, { start: at(3, 14), end: null, allDay: false }, old)).toEqual({
      start_at: at(3, 14),
      due_at: at(3, 15),
    })
    expect(
      applyChange(
        { ...day, time_estimate_ms: 90 * M },
        { start: at(3, 14), end: null, allDay: false },
        old,
      ),
    ).toEqual({ start_at: at(3, 14), due_at: at(3, 15, 30) })
  })
  it('moves a due only item without inventing a start', () => {
    const due = { start_at: null, due_at: at(5, 15), time_estimate_ms: null }
    const old = { start: at(5, 0), end: at(6, 0), allDay: true }
    expect(applyChange(due, { start: at(7, 0), end: at(8, 0), allDay: true }, old)).toEqual({
      start_at: null,
      due_at: at(7, 15),
    })
  })
})

describe('time formatting', () => {
  it('formats 24h and 12h ranges', () => {
    expect(fmtTime(at(1, 8, 5), true)).toBe('8:05')
    expect(fmtTime(at(1, 0, 0), false)).toBe('12:00 am')
    expect(fmtTime(at(1, 13, 30), false)).toBe('1:30 pm')
    expect(fmtRange(at(1, 16), at(1, 18), true)).toBe('16:00–18:00')
  })
})

describe('scrollTimeFor', () => {
  it('leaves half an hour above the working start so its label shows in full', () => {
    expect(scrollTimeFor(7 * 60 + 20, 7 * 60, 18 * 60, 600)).toBe('06:30:00')
    expect(scrollTimeFor(13 * 60, 7 * 60, 18 * 60, 600)).toBe('06:30:00')
    expect(scrollTimeFor(5 * 60, 7 * 60, 18 * 60, 600)).toBe('06:30:00')
    expect(scrollTimeFor(9 * 60, 0, 18 * 60, 600)).toBe('00:00:00')
  })
  it('follows now, an hour above, once now is later than the window', () => {
    expect(scrollTimeFor(20 * 60, 7 * 60, 18 * 60, 540)).toBe('19:00:00')
    expect(scrollTimeFor(14 * 60, 7 * 60, 18 * 60, 360)).toBe('13:00:00')
  })
})

describe('blockMode', () => {
  it('shows only a title under 28px, a title with time up to 44px, then two lines', () => {
    expect(blockMode(13)).toBe('tiny')
    expect(blockMode(27)).toBe('tiny')
    expect(blockMode(28)).toBe('one')
    expect(blockMode(44)).toBe('one')
    expect(blockMode(45)).toBe('two')
    expect(blockMode(120)).toBe('two')
  })
})

describe('helpers', () => {
  it('knows closed statuses', () => {
    expect(isClosed('complete')).toBe(true)
    expect(isClosed('cancelled')).toBe(true)
    expect(isClosed('todo')).toBe(false)
  })
  it('adds days across DST', () => {
    expect(dayStart(addDays(at(27, 15), 1))).toBe(at(28, 0))
  })
})

describe('calendarTitle', () => {
  it('names the range as ClickUp does', () => {
    expect(calendarTitle('timeGridWeek', at(14, 0), at(21, 0), at(19, 12))).toBe('December 14 – 20')
    expect(calendarTitle('timeGridDay', at(18, 0), at(19, 0), at(19, 12))).toBe(
      'Friday, December 18',
    )
    expect(calendarTitle('dayGridMonth', at(1, 0), new Date(2027, 0, 1).getTime())).toBe(
      'December 2026',
    )
    expect(
      calendarTitle('timeGridFourDay', at(30, 0), new Date(2027, 0, 3).getTime(), at(19, 12)),
    ).toBe('December 30, 2026 – January 2, 2027')
    const jan = (d: number) => new Date(2027, 0, d).getTime()
    expect(calendarTitle('timeGridWeek', jan(11), jan(18), at(19, 12))).toBe(
      'January 11 – 17, 2027',
    )
  })
})

describe('defaultCalendarView', () => {
  it('opens a single day on phones and a week elsewhere', () => {
    expect(defaultCalendarView(true)).toBe('timeGridDay')
    expect(defaultCalendarView(false)).toBe('timeGridWeek')
  })
})

describe('weekNumber', () => {
  const wn = (y: number, m: number, d: number) => weekNumber(new Date(y, m - 1, d, 12))
  it('makes the Monday-start week containing 1 January week 1', () => {
    // 2026: 1 Jan is a Thursday, week 1 starts Mon 29 Dec 2025
    expect(wn(2025, 12, 29)).toBe(1)
    expect(wn(2026, 1, 1)).toBe(1)
    expect(wn(2026, 1, 4)).toBe(1)
    expect(wn(2026, 1, 5)).toBe(2)
    expect(wn(2026, 12, 27)).toBe(52)
    // 2027: 1 Jan is a Friday, week 1 starts Mon 28 Dec 2026
    expect(wn(2026, 12, 28)).toBe(1)
    expect(wn(2026, 12, 31)).toBe(1)
    expect(wn(2027, 1, 3)).toBe(1)
    expect(wn(2027, 1, 4)).toBe(2)
    expect(wn(2027, 12, 26)).toBe(52)
    // 2028: 1 Jan is a Saturday, week 1 starts Mon 27 Dec 2027; the year has 53 weeks
    expect(wn(2027, 12, 27)).toBe(1)
    expect(wn(2027, 12, 31)).toBe(1)
    expect(wn(2028, 1, 2)).toBe(1)
    expect(wn(2028, 1, 3)).toBe(2)
    expect(wn(2028, 12, 31)).toBe(53)
    // 2029: 1 Jan is a Monday
    expect(wn(2029, 1, 1)).toBe(1)
    expect(wn(2029, 1, 8)).toBe(2)
  })
  it('is not shifted by daylight saving changes', () => {
    expect(wn(2026, 3, 29)).toBe(13)
    expect(wn(2026, 3, 30)).toBe(14)
    expect(wn(2026, 10, 25)).toBe(43)
    expect(wn(2026, 10, 26)).toBe(44)
  })
})

describe('hour scale', () => {
  it('fits working start − 1h to end + 1h, clamped to 40–64px an hour', () => {
    expect(workWindow(420, 1080)).toEqual({ from: 360, to: 1140 })
    expect(hourHeight(780, 780)).toBe(60)
    expect(hourHeight(2000, 780)).toBe(64)
    expect(hourHeight(400, 780)).toBe(40)
  })
})

describe('block times', () => {
  it('reads a same-day range, an overnight one and its next-day part', () => {
    expect(blockTimes(at(15, 8, 30), at(15, 9, 30), true, true).full).toBe('8:30–9:30')
    const night = blockTimes(at(15, 14, 45), at(16, 9), true, true)
    expect(night).toMatchObject({ start: '14:45', end: ' → next day 9:00' })
    expect(blockTimes(at(15, 14, 45), at(16, 9), false, true)).toMatchObject({ start: '→ 9:00' })
    expect(blockTimes(at(15, 8), at(16, 0), true, true).end).toBe('–0:00')
  })
})
