import { describe, expect, it } from 'vitest'
import {
  blockTimes,
  blockLayout,
  fitHourPx,
  foldOf,
  foldTarget,
  hourHeight,
  parseZoom,
  dayKind,
  dayTurned,
  pickedDay,
  reopenDate,
  stepZoom,
  zoomLevel,
  zoomLevels,
  slotRange,
  zoomPercent,
  workWindow,
  addDays,
  applyChange,
  calendarTitle,
  periodLabel,
  dayStart,
  defaultCalendarView,
  fmtRange,
  fmtTime,
  isClosed,
  itemSpan,
  markerEnd,
  markerTimes,
  timeFlags,
  dateHasClock,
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
  it('shows an item with a single date only on that day in the all day row', () => {
    expect(itemSpan({ start_at: null, due_at: at(5, 0) })).toEqual({
      start: at(5, 0),
      end: at(6, 0),
      allDay: true,
    })
    expect(itemSpan({ start_at: at(5, 0), due_at: null })?.allDay).toBe(true)
  })
  it('puts a single timed date on the grid at its time as a marker (ClickUp)', () => {
    expect(itemSpan({ start_at: null, due_at: at(5, 15) })).toEqual({
      start: at(5, 15),
      end: at(5, 15),
      allDay: false,
      point: 'due',
    })
    expect(itemSpan({ start_at: at(5, 9, 30), due_at: null })).toEqual({
      start: at(5, 9, 30),
      end: at(5, 9, 30),
      allDay: false,
      point: 'start',
    })
    expect(itemSpan({ start_at: at(5, 15), due_at: at(5, 15) })).toMatchObject({
      start: at(5, 15),
      allDay: false,
      point: 'due',
    })
  })
})

describe('ClickUp dates without a time', () => {
  it('an imported date flagged without a time stays all day whatever its clock', () => {
    const d = { start_at: null, due_at: at(5, 4), due_has_time: 0 as const }
    expect(itemSpan(d)).toEqual({ start: at(5, 0), end: at(6, 0), allDay: true })
    const s = {
      start_at: at(5, 4),
      due_at: at(5, 4),
      start_has_time: 0 as const,
      due_has_time: 0 as const,
    }
    expect(itemSpan(s)?.allDay).toBe(true)
    expect(itemSpan({ ...d, due_has_time: 1 as const })).toMatchObject({
      allDay: false,
      point: 'due',
    })
    // A task made in Block carries only the database default: its clock decides.
    expect(itemSpan({ ...d, clickup_id: null })).toMatchObject({ allDay: false, point: 'due' })
    expect(itemSpan({ ...d, clickup_id: 'abc' })?.allDay).toBe(true)
  })
  it('an explicit time at midnight is a time: the task shows at 0:00 on the grid', () => {
    const d = { start_at: null, due_at: at(5, 0), due_has_time: 1 as const }
    expect(itemSpan(d)).toMatchObject({ start: at(5, 0), allDay: false, point: 'due' })
    expect(itemSpan({ ...d, clickup_id: null })).toMatchObject({ allDay: false, point: 'due' })
    expect(dateHasClock(d, 'due')).toBe(true)
    expect(dateHasClock({ ...d, due_has_time: 0, clickup_id: 'x' }, 'due')).toBe(false)
  })
  it('a new clock time on a date marks it timed; a day shift keeps the flag', () => {
    const cur = {
      start_at: null,
      due_at: at(5, 4),
      start_has_time: 0 as const,
      due_has_time: 0 as const,
    }
    expect(timeFlags(cur, { due_at: at(5, 15) })).toEqual({ due_has_time: 1 })
    expect(timeFlags(cur, { due_at: at(7, 4) })).toEqual({})
    // A move onto midnight is still a time: only the picker or the All day row says otherwise.
    expect(timeFlags({ ...cur, due_has_time: 1 }, { due_at: at(5, 0) })).toEqual({})
    expect(timeFlags(cur, { start_at: at(5, 9), due_at: at(5, 10) })).toEqual({
      start_has_time: 1,
      due_has_time: 1,
    })
    // Rows without the flags (made in Block) get none.
    expect(timeFlags({ start_at: null, due_at: at(5, 4) }, { due_at: at(5, 15) })).toEqual({})
  })
})

describe('markerTimes', () => {
  it('shows one time and says whether it is the due or the start', () => {
    expect(markerTimes(at(5, 15), 'due', true)).toEqual({
      start: '15:00',
      end: '',
      full: 'Due 15:00',
    })
    expect(markerTimes(at(5, 9, 30), 'start', false).full).toBe('Starts 9:30 am')
  })
})

describe('applyChange', () => {
  const item = { start_at: at(1, 9), due_at: at(1, 10), time_estimate_ms: null }
  const span = { start: at(1, 9), end: at(1, 10), allDay: false }
  it('moves both edges by the same delta, snapped', () => {
    const r = applyChange(item, { start: at(2, 9, 20), end: at(2, 10, 20), allDay: false }, span)
    expect(r).toEqual({
      start_at: at(2, 9, 15),
      due_at: at(2, 10, 15),
      start_has_time: 1,
      due_has_time: 1,
    })
  })
  it('resizes one edge', () => {
    const r = applyChange(item, { start: at(1, 9), end: at(1, 11, 30), allDay: false }, span)
    expect(r).toEqual({
      start_at: at(1, 9),
      due_at: at(1, 11, 30),
      start_has_time: 1,
      due_has_time: 1,
    })
  })
  it('keeps clock times of a multi-day item when dragged by days', () => {
    const multi = { start_at: at(1, 10), due_at: at(3, 12), time_estimate_ms: null }
    const old = { start: at(1, 0), end: at(4, 0), allDay: true }
    const r = applyChange(multi, { start: at(2, 0), end: at(5, 0), allDay: true }, old)
    expect(r).toEqual({ start_at: at(2, 10), due_at: at(4, 12) })
  })
  it('turns a timed block into a midnight aligned day when dropped on the all day row', () => {
    const r = applyChange(item, { start: at(2, 0), end: null, allDay: true }, span)
    expect(r).toEqual({ start_at: at(2, 0), due_at: at(3, 0), start_has_time: 0, due_has_time: 0 })
  })
  it('gives an all day item an hour (or its estimate) when dropped on the grid', () => {
    const day = { start_at: at(1, 0), due_at: at(2, 0), time_estimate_ms: null }
    const old = { start: at(1, 0), end: at(2, 0), allDay: true }
    expect(applyChange(day, { start: at(3, 14), end: null, allDay: false }, old)).toMatchObject({
      start_at: at(3, 14),
      due_at: at(3, 15),
      start_has_time: 1,
      due_has_time: 1,
    })
    expect(
      applyChange(
        { ...day, time_estimate_ms: 90 * M },
        { start: at(3, 14), end: null, allDay: false },
        old,
      ),
    ).toMatchObject({ start_at: at(3, 14), due_at: at(3, 15, 30) })
  })
  it('drags a timed marker: only its own date moves, the other stays unset', () => {
    const due = { start_at: null, due_at: at(5, 15), time_estimate_ms: null }
    const old = itemSpan(due)!
    const ev = { start: at(6, 9, 5), end: at(6, 9, 20), allDay: false }
    expect(applyChange(due, ev, old)).toEqual({ start_at: null, due_at: at(6, 9), due_has_time: 1 })
    const start = { start_at: at(5, 15), due_at: null, time_estimate_ms: null }
    expect(applyChange(start, ev, itemSpan(start)!)).toEqual({
      start_at: at(6, 9),
      due_at: null,
      start_has_time: 1,
    })
  })
  it('resizing a timed marker gives it a length from its own moment', () => {
    const ev = { start: at(5, 12, 30), end: at(5, 13, 15), allDay: false }
    const want = {
      start_at: at(5, 12, 30),
      due_at: at(5, 13, 15),
      start_has_time: 1,
      due_has_time: 1,
    }
    const due = { start_at: null, due_at: at(5, 12, 30), time_estimate_ms: null }
    expect(applyChange(due, ev, itemSpan(due)!)).toEqual(want)
    const start = { start_at: at(5, 12, 30), due_at: null, time_estimate_ms: null }
    expect(applyChange(start, ev, itemSpan(start)!)).toEqual(want)
  })
  it('draws a marker a quarter hour long, never into the next day', () => {
    expect(markerEnd(at(5, 12, 30))).toBe(at(5, 12, 45))
    expect(markerEnd(at(5, 23, 50))).toBe(at(6, 0))
  })
  it('a timed marker dropped on the all day row keeps a single date on that day', () => {
    const due = { start_at: null, due_at: at(5, 15), time_estimate_ms: null }
    const ev = { start: at(7, 0), end: null, allDay: true }
    expect(applyChange(due, ev, itemSpan(due)!)).toEqual({
      start_at: null,
      due_at: at(7, 0),
      due_has_time: 0,
    })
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
    expect(calendarTitle('timeGridWeek', at(14, 0), at(21, 0), at(19, 12))).toBe('14 – 20 December')
    expect(calendarTitle('timeGridDay', at(18, 0), at(19, 0), at(19, 12))).toBe(
      'Friday 18 December',
    )
    expect(calendarTitle('dayGridMonth', at(1, 0), new Date(2027, 0, 1).getTime())).toBe(
      'December 2026',
    )
    expect(
      calendarTitle('timeGridFourDay', at(30, 0), new Date(2027, 0, 3).getTime(), at(19, 12)),
    ).toBe('30 December 2026 – 2 January 2027')
    const jan = (d: number) => new Date(2027, 0, d).getTime()
    expect(calendarTitle('timeGridWeek', jan(11), jan(18), at(19, 12))).toBe('11 – 17 January 2027')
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

describe('calendar zoom', () => {
  const px = (fit: number, day: number) => zoomLevels(fit, day).map((l) => l.px)
  const names = (fit: number, day: number) => zoomLevels(fit, day).map((l) => l.zoom)

  it('offers the whole day, then steps of 10% of Fit up to 300%, always growing', () => {
    // A tall desktop grid, a short one and a phone: 14h window.
    for (const h of [2000, 1150, 600]) {
      const levels = px(h / 14, h / 24)
      expect(levels).toEqual([...levels].sort((a, b) => a - b))
      expect(new Set(levels).size).toBe(levels.length)
    }
    const l = names(100, 50)
    expect(l.slice(0, 9)).toEqual(['day', 60, 70, 80, 90, 'fit', 110, 120, 130])
    expect(l.at(-1)).toBe(300)
    expect(px(64, 32).slice(0, 7)).toEqual([32, 38.375, 44.78125, 51.1875, 57.59375, 64, 70.375])
  })
  it('keeps half hours in whole 1/64px units, the day never over the grid', () => {
    for (const p of px(1150 / 14, 1150 / 24)) expect(Number.isInteger(p * 32)).toBe(true)
    expect(px(1150 / 14, 1150 / 24)[0]! * 24).toBeLessThanOrEqual(1150)
  })
  it('starts above the percentage the whole day shows', () => {
    // 14 of 24 hours: the day is 58% and reads 60%.
    expect(names(100, 58.3).slice(0, 3)).toEqual(['day', 70, 80])
    expect(names(100, 64).slice(0, 2)).toEqual(['day', 70])
    expect(names(100, 97).slice(0, 2)).toEqual(['day', 'fit'])
  })
  it('has nothing below Fit when Fit already covers the whole day', () => {
    expect(names(48, 48).slice(0, 2)).toEqual(['fit', 110])
    expect(stepZoom('fit', -1, zoomLevels(48, 48))).toBe('fit')
  })
  it('steps both ways and stops at the ends', () => {
    const l = zoomLevels(100, 58.3)
    expect(stepZoom('fit', 1, l)).toBe(110)
    expect(stepZoom('fit', -1, l)).toBe(90)
    expect(stepZoom(70, -1, l)).toBe('day')
    expect(stepZoom('day', -1, l)).toBe('day')
    expect(stepZoom(300, 1, l)).toBe(300)
  })
  it('shows a level this screen lacks as the nearest one it has', () => {
    expect(zoomLevel(60, zoomLevels(100, 70)).zoom).toBe('day')
    expect(zoomLevel('day', zoomLevels(48, 48)).zoom).toBe('fit')
    expect(zoomLevel(80, zoomLevels(48, 48)).zoom).toBe('fit')
    expect(stepZoom(60, 1, zoomLevels(100, 70))).toBe(80)
  })
  it('reads the levels stored before the 10% steps, and an unknown one as fit', () => {
    expect([48, 64, 96].map(parseZoom)).toEqual([130, 150, 200])
    expect([0.75, 1.25, 1.5, 2, 3].map(parseZoom)).toEqual([80, 130, 150, 200, 300])
    expect(['day', 70, 'fit', 300].map(parseZoom)).toEqual(['day', 70, 'fit', 300])
    for (const v of [55, 100, 310, 0, -10, null, '80']) expect(parseZoom(v)).toBe('fit')
  })
})

describe('day header colour', () => {
  it('is red for a holiday on any weekday, Saturday included', () => {
    expect(dayKind(5, true)).toBe('holiday')
    expect(dayKind(6, true)).toBe('holiday')
    expect(dayKind(6, false)).toBe('sat')
    expect(dayKind(0, false)).toBe('sun')
    expect(dayKind(3, false)).toBe('')
  })
})

describe('the date a rebuilt calendar opens', () => {
  const yesterday = { date: at(14, 0), here: true, today: at(15, 0) }
  it('is the one it was on, not the start of its period', () => {
    const wednesday = { date: at(16, 11), here: true, today: at(16, 0) }
    expect(reopenDate(wednesday, at(16, 22))).toBe(at(16, 11))
    expect(reopenDate(yesterday, at(15, 22))).toBe(at(14, 0))
    expect(reopenDate({ ...yesterday, here: false }, at(20, 9))).toBe(at(14, 0))
  })
  it('is today again when its period held today and a new day has started', () => {
    expect(reopenDate(yesterday, at(16, 1))).toBeUndefined()
  })
})

describe('a new day under an open calendar', () => {
  const shown = { date: at(14, 0), here: true, today: at(14, 0) }
  it('moves a period that held the old today, and only that', () => {
    expect(dayTurned(shown, at(14, 23))).toBe(false)
    expect(dayTurned(shown, at(15, 0))).toBe(true)
    expect(dayTurned({ ...shown, here: false }, at(15, 0))).toBe(false)
  })
})

describe('a day picked on the Overview', () => {
  const picked = { day: at(16, 0), on: at(14, 0) }
  it('stays while it lies ahead', () => {
    expect(pickedDay(picked, at(14, 0))).toBe(at(16, 0))
    expect(pickedDay(picked, at(15, 0))).toBe(at(16, 0))
  })
  it('counts as today once it is today or gone by', () => {
    expect(pickedDay(picked, at(16, 0))).toBeNull()
    expect(pickedDay(picked, at(17, 0))).toBeNull()
  })
  it('stays when it was already past as it was picked', () => {
    expect(pickedDay({ day: at(12, 0), on: at(14, 0) }, at(17, 0))).toBe(at(12, 0))
    expect(pickedDay(null, at(17, 0))).toBeNull()
  })
})

describe('zoom percentage', () => {
  it('is the hour against the Fit hour, rounded to 10%', () => {
    expect(zoomPercent(90, 60)).toBe(150)
    expect(zoomPercent(35, 60)).toBe(60)
    expect(zoomPercent(60, 60)).toBe(100)
  })
  it('never reads 100% for a whole day just under Fit', () => {
    expect(zoomPercent(58, 60)).toBe(90)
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

describe('fit hour height (B.1)', () => {
  it('fills the scroller exactly, fractional, with a 20px floor', () => {
    expect(fitHourPx(806, 6 * 60, 19 * 60)).toBeCloseTo(62)
    expect(fitHourPx(800, 6 * 60, 19 * 60)).toBeCloseTo(800 / 13)
    expect(fitHourPx(1200, 6 * 60, 19 * 60)).toBeCloseTo(1200 / 13)
    expect(fitHourPx(150, 6 * 60, 19 * 60)).toBe(20)
  })
})

describe('blockLayout', () => {
  it('is one line under 40px and two from 40px', () => {
    expect(blockLayout(21, 60)).toBe('tiny')
    expect(blockLayout(22, 60)).toBe('one')
    expect(blockLayout(39, 60)).toBe('one')
    expect(blockLayout(40, 60)).toBe('two')
  })
  it('keeps a 30-minute block on one line however tall it is drawn', () => {
    expect(blockLayout(96, 30)).toBe('one')
    expect(blockLayout(18, 30)).toBe('tiny')
  })
})

describe('fold', () => {
  const b = (top: number, bottom: number) => ({ top, bottom })
  it('counts blocks with under 12px in view, above and below', () => {
    const blocks = [b(0, 50), b(90, 111), b(100, 200), b(489, 520), b(600, 700)]
    const f = foldOf(blocks, 100, 500)
    expect(f.above).toEqual([b(0, 50), b(90, 111)])
    expect(f.below).toEqual([b(489, 520), b(600, 700)])
  })
  it('never counts a block that spans the whole view', () => {
    expect(foldOf([b(0, 900)], 100, 500)).toEqual({ above: [], below: [] })
  })
  it('scrolls the nearest hidden block 28px inside the edge', () => {
    // view 400px tall; above: the nearest is the lowest one
    expect(foldTarget([b(0, 50), b(40, 90)], 'above', 400)).toBe(12)
    // below: its bottom 28px above the bottom edge, its top never pushed out
    expect(foldTarget([b(600, 630), b(700, 760)], 'below', 400)).toBe(258)
    expect(foldTarget([b(600, 1200)], 'below', 400)).toBe(572)
  })
})

describe('periodLabel', () => {
  const now = at(27, 12)
  const jan = (d: number) => new Date(2027, 0, d).getTime()
  it('names a day the way the TimeNav date button shows it (design-r8 B)', () => {
    expect(periodLabel('timeGridDay', at(27, 0), at(28, 0), now)).toBe('Sunday 27 December')
    expect(periodLabel('timeGridDay', at(27, 0), at(28, 0), now, true)).toBe('Sun 27 Dec')
    expect(periodLabel('timeGridDay', jan(2), jan(3), now)).toBe('Saturday 2 January 2027')
  })

  it('names a week with its year, short without it', () => {
    expect(periodLabel('timeGridWeek', at(21, 0), at(28, 0), now)).toBe('21 – 27 December 2026')
    expect(periodLabel('timeGridWeek', at(21, 0), at(28, 0), now, true)).toBe('21 – 27 Dec')
    const nov30 = new Date(2026, 10, 30).getTime()
    expect(periodLabel('timeGridWeek', nov30, at(7, 0), now)).toBe('30 November – 6 December 2026')
    expect(periodLabel('timeGridWeek', nov30, at(7, 0), now, true)).toBe('30 Nov – 6 Dec')
    expect(periodLabel('timeGridWeek', at(28, 0), jan(4), now)).toBe(
      '28 December 2026 – 3 January 2027',
    )
  })

  it('names a month', () => {
    expect(periodLabel('dayGridMonth', at(1, 0), jan(1), now)).toBe('December 2026')
    expect(periodLabel('dayGridMonth', at(1, 0), jan(1), now, true)).toBe('Dec 2026')
  })
})

describe('slotRange', () => {
  const t = Date.UTC(2026, 11, 27, 14, 0)
  it('is the clicked half hour slot: what the hover highlight shows', () => {
    expect(slotRange(t, false)).toEqual({ start: t, end: t + 1_800_000, allDay: false })
  })
  it('is the whole day for the all day band', () => {
    expect(slotRange(t, true)).toEqual({ start: t, end: t + 86_400_000, allDay: true })
  })
})
