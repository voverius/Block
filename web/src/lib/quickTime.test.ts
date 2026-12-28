import { beforeAll, describe, expect, it } from 'vitest'
import { setZone, wallToMs } from './zone'
import {
  describeDuration,
  editText,
  parseEditDuration,
  parseQuick,
  quickRange,
  recentTasks,
  rangeText,
} from './quickTime'
import type { Container, Item, TimeEntry } from './types'

beforeAll(() => setZone('Europe/Madrid'))

const M = 60_000
const at = (d: number, h: number, m = 0) => wallToMs(2026, 11, d, h, m)

describe('describeDuration', () => {
  it.each([
    [90 * M, '1 hour 30 minutes'],
    [45 * M, '45 minutes'],
    [60 * M, '1 hour'],
    [2 * 60 * M, '2 hours'],
    [1 * M, '1 minute'],
    [30_000, '30 seconds'],
    [61_000, '1 minute 1 second'],
  ])('%d ms reads %s', (ms, text) => expect(describeDuration(ms)).toBe(text))
})

describe('parseQuick', () => {
  it.each(['1h30', '90m', '1.5h', '1,5h', '1:30'])('%s is 1 hour 30 minutes', (t) =>
    expect(parseQuick(t)).toEqual({ ok: true, ms: 90 * M, echo: '1 hour 30 minutes' }),
  )
  it('reads a bare number as minutes and s as seconds', () => {
    expect(parseQuick('45')).toMatchObject({ ok: true, ms: 45 * M, echo: '45 minutes' })
    expect(parseQuick('30s')).toMatchObject({ ok: true, ms: 30_000, echo: '30 seconds' })
  })
  it.each(['0', '0m', '-5', 'abc', '1h30x', '24h 1m', '25h', '1:75'])('rejects %s', (t) =>
    expect(parseQuick(t)).toEqual({
      ok: false,
      error: 'Enter a duration, such as 45m or 1h 30m',
    }),
  )
  it('accepts exactly 24 hours', () => {
    expect(parseQuick('24h')).toMatchObject({ ok: true, ms: 24 * 60 * M })
  })
  it('says nothing yet for an empty field', () => {
    expect(parseQuick('  ')).toEqual({ ok: false, error: null })
  })
})

describe('quickRange: the date is the end date', () => {
  const now = at(27, 14, 20)
  it('today ends now', () => {
    expect(quickRange(90 * M, '2026-12-27', now)).toEqual({
      ok: true,
      start: now - 90 * M,
      end: now,
    })
  })
  it('a past day ends at the same clock time on that day', () => {
    expect(quickRange(90 * M, '2026-12-20', now)).toEqual({
      ok: true,
      start: at(20, 12, 50),
      end: at(20, 14, 20),
    })
  })
  it('a range across midnight keeps both days', () => {
    const r = quickRange(3 * 60 * M, '2026-12-20', at(27, 1, 0))
    expect(r).toEqual({ ok: true, start: at(19, 22, 0), end: at(20, 1, 0) })
  })
  it('a future day is unavailable', () => {
    expect(quickRange(M, '2026-12-28', now)).toEqual({ ok: false, reason: 'future' })
  })
  it('refuses a clock time that daylight saving skipped that day', () => {
    const now2 = wallToMs(2027, 2, 31, 2, 30)
    expect(quickRange(M, '2027-03-28', now2)).toEqual({ ok: false, reason: 'gap' })
  })
  it('keeps the wall clock time over a daylight-saving change', () => {
    const now2 = wallToMs(2027, 2, 31, 10, 0)
    expect(quickRange(60 * M, '2027-03-27', now2)).toEqual({
      ok: true,
      start: wallToMs(2027, 2, 27, 9, 0),
      end: wallToMs(2027, 2, 27, 10, 0),
    })
  })
})

describe('rangeText', () => {
  const now = at(27, 14, 20)
  it('shows one date for a range inside a day', () => {
    expect(rangeText({ start: at(20, 12, 50), end: at(20, 14, 20) }, now, '24h')).toBe(
      'Sun 20 Dec, 12:50 – 14:20',
    )
  })
  it('shows both dates across midnight', () => {
    expect(rangeText({ start: at(19, 22, 0), end: at(20, 1, 0) }, now, '24h')).toBe(
      'Sat 19 Dec, 22:00 – Sun 20 Dec, 1:00',
    )
  })
  it('says Today for today', () => {
    expect(rangeText({ start: now - 90 * M, end: now }, now, '24h')).toBe('Today, 12:50 – 14:20')
  })
})

const item = (id: string, name: string, over: Partial<Item> = {}): Item =>
  ({
    id,
    name,
    container_id: 'c1',
    deleted_at: null,
    archived: 0,
    ...over,
  }) as Item
const entry = (id: string, item_id: string | null, start: number, over = {}): TimeEntry =>
  ({
    id,
    item_id,
    start_at: start,
    end_at: start + M,
    deleted_at: null,
    ...over,
  }) as TimeEntry
const containers = [{ id: 'c1', name: 'Gym', parent_id: null }] as Container[]

describe('recentTasks', () => {
  const items = [item('a', 'Alpha'), item('b', 'Beta'), item('d', 'Gone', { deleted_at: 1 })]
  it('lists distinct tasks by latest entry, newest first', () => {
    const es = [entry('1', 'a', 100), entry('2', 'b', 300), entry('3', 'a', 500)]
    expect(recentTasks(es, items, containers).map((r) => r.item.id)).toEqual(['a', 'b'])
  })
  it('lists the copies of a recurring task once, the newest', () => {
    const twin = [item('x', 'Same'), item('y', 'Same')]
    const es = [entry('1', 'x', 1), entry('2', 'y', 2)]
    expect(recentTasks(es, twin, containers).map((r) => r.item.id)).toEqual(['y'])
  })
  it('keeps same-named tasks of different lists apart', () => {
    const twin = [item('x', 'Same'), item('y', 'Same', { container_id: 'c2' })]
    const es = [entry('1', 'x', 1), entry('2', 'y', 2)]
    expect(recentTasks(es, twin, containers).map((r) => r.item.id)).toEqual(['y', 'x'])
  })
  it('skips deleted entries and tasks, archived tasks and taskless entries', () => {
    const es = [
      entry('1', 'a', 100, { deleted_at: 5 }),
      entry('2', 'd', 200),
      entry('3', null, 300),
      entry('4', 'b', 50),
      entry('5', 'z', 400),
    ]
    const list = [...items, item('arch', 'Arch', { archived: 1 })]
    es.push(entry('6', 'arch', 600))
    expect(recentTasks(es, list, containers).map((r) => r.item.id)).toEqual(['b'])
  })
  it('stops at five and shows the list path', () => {
    const many = ['a', 'b', 'c', 'd2', 'e', 'f', 'g'].map((id) => item(id, id.toUpperCase()))
    const es = many.map((i, n) => entry(`e${n}`, i.id, n))
    const r = recentTasks(es, many, containers)
    expect(r).toHaveLength(5)
    expect(r[0]).toMatchObject({ item: { id: 'g' }, path: 'Gym' })
  })
  it('counts a running entry as the latest', () => {
    const es = [entry('1', 'a', 100), entry('2', 'b', 50, { end_at: null })]
    expect(recentTasks(es, items, containers, 5, 'a').map((r) => r.item.id)).toEqual(['b'])
  })
})

describe('editing an entry keeps its exact duration', () => {
  const fmt = (ms: number) => `${Math.floor(ms / M)}m`
  it('keeps seconds while the text is unchanged', () => {
    const ms = 45 * M + 20_000
    expect(parseEditDuration('45m', { text: '45m', ms })).toMatchObject({ ok: true, ms })
  })
  it('accepts an entry under a minute as it was recorded', () => {
    const text = editText(20_000, fmt)
    expect(text).toBe('20s')
    expect(parseEditDuration(text, { text, ms: 20_000 })).toMatchObject({ ok: true, ms: 20_000 })
  })
  it('reads changed text as a new duration', () => {
    expect(parseEditDuration('30m', { text: '45m', ms: 45 * M + 20_000 })).toMatchObject({
      ok: true,
      ms: 30 * M,
    })
    expect(parseEditDuration('0m', { text: '45m', ms: 45 * M }).ok).toBe(false)
  })
  it('is plain parsing without an entry', () => {
    expect(parseEditDuration('1h', null)).toMatchObject({ ok: true, ms: 60 * M })
  })
})
