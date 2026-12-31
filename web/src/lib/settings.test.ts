import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SETTINGS,
  businessHours,
  clockText,
  clockToMinutes,
  dateText,
  dateTimeText,
  dayText,
  focusSection,
  homeOn,
  navOn,
  normalizeSettings,
  weekOrder,
} from './settings'

describe('settings defaults', () => {
  it('uses Monday, 24h, ISO dates and 07:00-18:00 on weekdays', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toMatchObject({
      weekStart: 1,
      timeFormat: '24h',
      dateFormat: 'iso',
      workDays: [1, 2, 3, 4, 5],
      workStart: 420,
      workEnd: 1080,
    })
  })

  it('keeps valid stored values and repairs the rest', () => {
    const s = normalizeSettings({
      weekStart: 0,
      timeFormat: '12h',
      dateFormat: 'dmy',
      workDays: [3, 1, 1, 9, 'x'],
      workStart: 480,
      workEnd: 1020,
      fadePast: false,
    })
    expect(s).toMatchObject({ weekStart: 0, timeFormat: '12h', dateFormat: 'dmy', fadePast: false })
    expect(s.workDays).toEqual([1, 3])
    expect([s.workStart, s.workEnd]).toEqual([480, 1020])
    const bad = normalizeSettings({ weekStart: 7, timeFormat: 'x', workStart: 900, workEnd: 600 })
    expect(bad).toMatchObject({ weekStart: 1, timeFormat: '24h', workStart: 420, workEnd: 1080 })
  })
})

describe('the phone', () => {
  const layout = (id: string) => ({
    groups: [{ id, name: id, icon: '', items: ['today'] }],
    hidden: [],
  })
  it('follows the desktop until it has its own home and arrangement', () => {
    const s = normalizeSettings({ home: 'calendar', nav: layout('a') })
    expect([homeOn(s, false), homeOn(s, true)]).toEqual(['calendar', 'calendar'])
    expect(navOn(s, true)).toEqual(navOn(s, false))
    const own = normalizeSettings({
      home: 'calendar',
      homePhone: 'budget',
      nav: layout('a'),
      navPhone: layout('b'),
    })
    expect([homeOn(own, false), homeOn(own, true)]).toEqual(['calendar', 'budget'])
    expect([navOn(own, false), navOn(own, true)].map((n) => n.groups[0]!.id)).toEqual(['a', 'b'])
  })
  it('ignores a stored home that is none', () => {
    expect(normalizeSettings({ homePhone: 'nowhere' }).homePhone).toBe('')
  })
})

describe('working hours', () => {
  it('feeds FullCalendar businessHours', () => {
    expect(businessHours(DEFAULT_SETTINGS)).toEqual({
      daysOfWeek: [1, 2, 3, 4, 5],
      startTime: '07:00',
      endTime: '18:00',
    })
  })
  it('parses clock strings', () => {
    expect(clockToMinutes('07:30')).toBe(450)
    expect(clockToMinutes('24:00')).toBe(1440)
    expect(clockToMinutes('7:61')).toBeNull()
    expect(clockToMinutes('nope')).toBeNull()
  })
})

describe('formatting', () => {
  const t = new Date(2026, 11, 9, 15, 5).getTime()
  it('formats times', () => {
    expect(clockText(t, '24h')).toBe('15:05')
    expect(clockText(t, '12h')).toBe('3:05 pm')
    expect(clockText(new Date(2026, 0, 1, 0, 0).getTime(), '12h')).toBe('12:00 am')
  })
  it('formats dates', () => {
    expect(dateText(t, 'iso')).toBe('2026-12-09')
    expect(dateText(t, 'dmy')).toBe('09/12/2026')
  })
  it('formats date and time together', () => {
    expect(dateTimeText(t, { dateFormat: 'iso', timeFormat: '24h' })).toBe('2026-12-09 15:05')
    expect(dateTimeText(t, { dateFormat: 'dmy', timeFormat: '12h' })).toBe('09/12/2026 3:05 pm')
  })
  it('orders the week', () => {
    expect(weekOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(weekOrder(0)[0]).toBe(0)
  })
})

describe('dayText', () => {
  it('formats stored days by the date setting and keeps ISO as is', () => {
    expect(dayText('2026-12-19', 'iso')).toBe('2026-12-19')
    expect(dayText('2026-12-19', 'dmy')).toBe('19/12/2026')
    expect(dayText('soon', 'dmy')).toBe('soon')
  })
})

describe('focusSection', () => {
  it('scrolls to the requested section, labour included', () => {
    const seen: string[] = []
    const doc = {
      getElementById: (id: string) => ({ scrollIntoView: () => void seen.push(id) }),
    }
    expect(focusSection(doc, 'labour')).toBe(true)
    expect(focusSection(doc, 'sync')).toBe(true)
    expect(seen).toEqual(['settings-labour', 'settings-sync'])
    expect(focusSection(doc, undefined)).toBe(false)
    expect(focusSection({ getElementById: () => null }, 'labour')).toBe(false)
  })
})

import { clockLabel, parseClockText, parseDayText } from './settings'

describe('typed settings values', () => {
  it('renders and parses working hours in the chosen clock', () => {
    expect(clockLabel(7 * 60, '24h')).toBe('07:00')
    expect(clockLabel(19 * 60 + 30, '12h')).toBe('7:30 pm')
    expect(clockLabel(1440, '12h')).toBe('12:00 am')
    expect(parseClockText('7:30 pm')).toBe(19 * 60 + 30)
    expect(parseClockText('19:30')).toBe(19 * 60 + 30)
    expect(parseClockText('12am')).toBe(0)
    expect(parseClockText('24:00')).toBe(1440)
    expect(parseClockText('25:00')).toBeNull()
    expect(parseClockText('soon')).toBeNull()
  })
  it('parses a day typed in the Date format setting', () => {
    expect(parseDayText('19/12/2026')).toBe('2026-12-19')
    expect(parseDayText('19/12/2026')).toBe('2026-12-19')
    expect(parseDayText('2026-12-19')).toBe('2026-12-19')
    expect(parseDayText('31/02/2026')).toBeNull()
    expect(parseDayText('tomorrow')).toBeNull()
  })
})

describe('accent', () => {
  it('defaults to blue, keeps a known accent and repairs an unknown one', () => {
    expect(DEFAULT_SETTINGS.accent).toBe('blue')
    expect(normalizeSettings({ accent: 'violet' }).accent).toBe('violet')
    expect(normalizeSettings({ accent: 'graphite' }).accent).toBe('graphite')
    expect(normalizeSettings({ accent: 'green' }).accent).toBe('blue')
    expect(normalizeSettings({ accent: 3 }).accent).toBe('blue')
  })
})

describe('home', () => {
  it('is Overview unless a page or a location is chosen', () => {
    expect(normalizeSettings(undefined).home).toBe('overview')
    for (const home of ['overview', 'calendar', 'budget', 'reports', 'loc:abc']) {
      expect(normalizeSettings({ home }).home).toBe(home)
    }
    for (const home of ['settings', 'loc:', 7, null]) {
      expect(normalizeSettings({ home }).home).toBe('overview')
    }
  })
})
