import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  dueReminders,
  parseReminderWhen,
  triggerTime,
  type Reminder,
  type ReminderItem,
} from './reminders'
import { setZone } from './zone'

// Node re-reads TZ when it is assigned, so the tests run in Madrid wherever they start.
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } })
  .process.env
const startTz = env.TZ
env.TZ = 'Europe/Madrid'

const at = (y: number, m: number, d: number, h = 0, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime()
const NOW = at(2026, 12, 18, 14, 30)

const rem = (p: Partial<Reminder>): Reminder => ({
  id: 'r',
  item_id: null,
  title: 'x',
  kind: 'at',
  at_ms: null,
  offset_ms: 0,
  fired_at: null,
  created_at: 0,
  updated_at: 0,
  deleted_at: null,
  ...p,
})
const item = (p: Partial<ReminderItem>): ReminderItem => ({
  id: 'i',
  name: 'Task',
  start_at: null,
  due_at: null,
  status: 'todo',
  deleted_at: null,
  ...p,
})

describe('parseReminderWhen', () => {
  it.each([
    ['in 10m', NOW + 600_000],
    ['in 2 hours 30 minutes', NOW + 9_000_000],
    ['tomorrow 9am', at(2026, 12, 19, 9)],
    ['tomorrow', at(2026, 12, 19, 9)],
    ['today 18:00', at(2026, 12, 18, 18)],
    ['at 16:00', at(2026, 12, 18, 16)],
    ['9am', at(2026, 12, 19, 9)],
    ['2027-01-05 08:15', at(2027, 1, 5, 8, 15)],
  ])('reads %s', (text, ms) => expect(parseReminderWhen(text, NOW)).toBe(ms))

  it.each(['', 'soon', 'in', 'tomorrow 25:00', 'in abc'])('rejects %j', (t) =>
    expect(parseReminderWhen(t, NOW)).toBeNull(),
  )
})

describe('triggerTime', () => {
  it('uses the absolute time or an offset from the task dates', () => {
    expect(triggerTime(rem({ at_ms: 5 }), undefined)).toBe(5)
    const i = item({ start_at: 1000, due_at: 5000 })
    expect(triggerTime(rem({ kind: 'before_start', offset_ms: 200 }), i)).toBe(800)
    expect(triggerTime(rem({ kind: 'before_due', offset_ms: 0 }), i)).toBe(5000)
  })
  it('is null when the task lacks the date or is gone', () => {
    expect(triggerTime(rem({ kind: 'before_start' }), item({}))).toBeNull()
    expect(triggerTime(rem({ kind: 'before_due' }), undefined)).toBeNull()
  })
})

describe('dueReminders', () => {
  it('returns unfired, live reminders whose time has come', () => {
    const items = new Map([['i', item({ start_at: NOW + 60_000 })]])
    const list = [
      rem({ id: 'a', at_ms: NOW - 1 }),
      rem({ id: 'future', at_ms: NOW + 1 }),
      rem({ id: 'fired', at_ms: NOW - 1, fired_at: NOW - 5 }),
      rem({ id: 'gone', at_ms: NOW - 1, deleted_at: 1 }),
      rem({ id: 'rel', item_id: 'i', kind: 'before_start', offset_ms: 120_000 }),
    ]
    expect(dueReminders(list, items, NOW).map((r) => r.id)).toEqual(['a', 'rel'])
  })
  it('skips relative reminders of completed or deleted tasks', () => {
    const items = new Map([
      ['done', item({ id: 'done', start_at: NOW, status: 'complete' })],
      ['del', item({ id: 'del', start_at: NOW, deleted_at: 1 })],
    ])
    const list = [
      rem({ id: 'a', item_id: 'done', kind: 'before_start' }),
      rem({ id: 'b', item_id: 'del', kind: 'before_start' }),
    ]
    expect(dueReminders(list, items, NOW + 1)).toEqual([])
  })
})

describe('reminder times in the Settings time zone', () => {
  // Madrid is already on Tue 29 at LATE (New York is not); at EVENING Kolkata is, not Madrid.
  const LATE = Date.UTC(2026, 11, 28, 23, 30)
  const EVENING = Date.UTC(2026, 11, 28, 20, 0)
  // Back in the zone the run started in, so that the device differs from Settings.
  beforeEach(() => {
    if (startTz === undefined) delete env.TZ
    else env.TZ = startTz
    setZone('Europe/Madrid')
  })
  afterEach(() => {
    env.TZ = 'Europe/Madrid'
    setZone(null)
  })

  it('counts today and the next clock time from the zone day', () => {
    expect(parseReminderWhen('today 18:00', LATE)).toBe(Date.UTC(2026, 11, 29, 17))
    expect(parseReminderWhen('today 18:00', EVENING)).toBe(Date.UTC(2026, 11, 28, 17))
    expect(parseReminderWhen('tomorrow', LATE)).toBe(Date.UTC(2026, 11, 30, 8))
    expect(parseReminderWhen('9am', LATE)).toBe(Date.UTC(2026, 11, 29, 8))
    expect(parseReminderWhen('9am', EVENING)).toBe(Date.UTC(2026, 11, 29, 8))
    expect(parseReminderWhen('2027-01-05 08:15', LATE)).toBe(Date.UTC(2027, 0, 5, 7, 15))
  })
  it('keeps the clock time on the day Madrid springs forward', () => {
    const before = Date.UTC(2027, 2, 27, 12)
    expect(parseReminderWhen('tomorrow 9am', before)).toBe(Date.UTC(2027, 2, 28, 7))
    expect(parseReminderWhen('2027-03-28 09:00', before)).toBe(Date.UTC(2027, 2, 28, 7))
  })
})
