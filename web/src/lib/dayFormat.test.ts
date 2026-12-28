import { describe, expect, it } from 'vitest'
import { calendarTitle, periodLabel, shortDay } from './calendar'
import { dayWords, monthYearWords, partsOfDate, rangeWords } from './dayFormat'
import { formatDayHeader } from './format'
import { DEFAULT_RULE, describeRule, summaryDate } from './recurrence'
import { chipDate, entryWhen } from './trackTime'
import { entryDayLabel } from './timer'
import { dayLabel, formatChip } from './dates'
import { fieldDateText } from '../ui/controls/dateText'
import { normalizeSettings, dateText, DATE_FORMATS } from './settings'

const at = (y: number, m: number, d: number, h = 10) => new Date(y, m, d, h).getTime()
const now = at(2026, 11, 27)
const MONTH = '(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?'
const american = new RegExp(`\\b${MONTH} \\d{1,2}\\b(?!:)`)
const weekdayComma = /\b\w{3,9}, \d{1,2} [A-Z]/

describe('day-first words', () => {
  it('words a day, a month and ranges', () => {
    const w = partsOfDate(new Date(2026, 11, 27))
    expect(dayWords(w, { year: true })).toBe('Sun 27 Dec 2026')
    expect(dayWords(w, { year: 2026 })).toBe('Sun 27 Dec')
    expect(dayWords(w, { year: 2027 })).toBe('Sun 27 Dec 2026')
    expect(dayWords(w, { weekday: false, month: 'long', year: false })).toBe('27 December')
    expect(monthYearWords(2026, 11)).toBe('December 2026')
    const a = partsOfDate(new Date(2026, 11, 21))
    expect(rangeWords(a, partsOfDate(new Date(2026, 11, 27)), { year: true })).toBe(
      '21 – 27 Dec 2026',
    )
    expect(
      rangeWords(partsOfDate(new Date(2026, 11, 28)), partsOfDate(new Date(2027, 0, 3)), {
        year: true,
      }),
    ).toBe('28 Dec 2026 – 3 Jan 2027')
  })

  it('no helper writes the month before its day or a comma after the weekday', () => {
    const jan = at(2027, 0, 4)
    const texts = [
      shortDay(now),
      formatDayHeader(now),
      chipDate(at(2026, 11, 2), now),
      chipDate(at(2025, 0, 2), now),
      entryDayLabel(at(2025, 11, 15), now),
      entryWhen(at(2026, 11, 15), at(2026, 11, 16), now, '24h'),
      summaryDate(now),
      describeRule({ ...DEFAULT_RULE, unit: 'year' }, { anchorAt: now, next: now }),
      dayLabel(at(2026, 11, 3), now),
      formatChip(at(2026, 11, 25), now),
      fieldDateText('2026-12-27'),
      dateText(now, 'dmy'),
      ...['timeGridDay', 'timeGridWeek', 'dayGridMonth', 'timeGridFourDay'].flatMap((v) => [
        calendarTitle(v, at(2026, 11, 21), at(2026, 11, 28), now),
        calendarTitle(v, at(2026, 11, 28), jan, now),
        periodLabel(v, at(2026, 11, 21), at(2026, 11, 28), now),
        periodLabel(v, at(2026, 11, 28), jan, now, true),
      ]),
    ]
    for (const t of texts) {
      expect(t, t).not.toMatch(american)
      expect(t, t).not.toMatch(weekdayComma)
    }
  })

  it('offers no mm/dd/yyyy and reads a stored one as day first', () => {
    expect(DATE_FORMATS.map((f) => f.value)).not.toContain('mdy')
    expect(normalizeSettings({ dateFormat: 'mdy' }).dateFormat).toBe('dmy')
  })
})
