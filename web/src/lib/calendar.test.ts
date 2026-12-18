import { describe, expect, it } from 'vitest'
import {
  addDays,
  applyChange,
  calendarTitle,
  dayStart,
  fmtRange,
  fmtTime,
  isClosed,
  itemSpan,
  scheduleRange,
  scrollTimeFor,
  snap,
} from './calendar'

const H = 3_600_000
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

describe('scheduleRange', () => {
  it('uses the estimate, then one hour, for unscheduled items', () => {
    const base = { start_at: null, due_at: null }
    expect(scheduleRange({ ...base, time_estimate_ms: 2 * H }, at(1, 9, 5), false)).toEqual({
      start_at: at(1, 9),
      due_at: at(1, 11),
    })
    expect(scheduleRange({ ...base, time_estimate_ms: 5 * M }, at(1, 9), false).due_at).toBe(
      at(1, 10),
    )
    expect(scheduleRange({ ...base, time_estimate_ms: null }, at(1, 9), false).due_at).toBe(
      at(1, 10),
    )
  })
  it('keeps the length of an overdue block', () => {
    const r = scheduleRange(
      { start_at: at(1, 9), due_at: at(1, 9, 30), time_estimate_ms: null },
      at(3, 14),
      false,
    )
    expect(r).toEqual({ start_at: at(3, 14), due_at: at(3, 14, 30) })
  })
  it('schedules a whole day on the all day row', () => {
    expect(
      scheduleRange({ start_at: null, due_at: null, time_estimate_ms: null }, at(4, 13), true),
    ).toEqual({ start_at: at(4, 0), due_at: at(5, 0) })
  })
})

describe('time formatting', () => {
  it('formats 24h and 12h ranges', () => {
    expect(fmtTime(at(1, 8, 5), true)).toBe('8:05')
    expect(fmtTime(at(1, 0, 0), false)).toBe('12:00am')
    expect(fmtTime(at(1, 13, 30), false)).toBe('1:30pm')
    expect(fmtRange(at(1, 16), at(1, 18), true)).toBe('16:00-18:00')
  })
})

describe('scrollTimeFor', () => {
  it('opens at 07:40, as ClickUp does, while now is visible', () => {
    expect(scrollTimeFor(17 * 60, 16 * 60)).toBe('07:40:00')
  })
  it('follows now when it would be off screen', () => {
    expect(scrollTimeFor(18 * 60 + 30, 10 * 60)).toBe('11:50:00')
    expect(scrollTimeFor(23 * 60 + 50, 10 * 60)).toBe('14:00:00')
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
    expect(calendarTitle('timeGridWeek', at(14, 0), at(21, 0))).toBe('December 14 - December 20')
    expect(calendarTitle('timeGridDay', at(18, 0), at(19, 0))).toBe('Friday, December 18')
    expect(calendarTitle('dayGridMonth', at(1, 0), new Date(2027, 0, 1).getTime())).toBe(
      'December 2026',
    )
    expect(calendarTitle('timeGridFourDay', at(30, 0), new Date(2027, 0, 3).getTime())).toBe(
      'December 30 - January 2',
    )
  })
})
