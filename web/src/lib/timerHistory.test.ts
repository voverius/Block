import { beforeAll, describe, expect, it } from 'vitest'
import { editRange, historyDays, searchTasks, visibleDays } from './timerHistory'
import { trackedMs } from './timer'
import { entryTrackedMs } from './report'
import { setZone, wallToMs, zoneAddDays, zoneDayStart } from './zone'
import type { Container, Item, TimeEntry } from './types'

beforeAll(() => setZone('Europe/Madrid'))

const M = 60_000
const at = (d: number, h: number, m = 0) => wallToMs(2026, 11, d, h, m)
const NOW = at(27, 16)

const e = (id: string, item: string | null, start: number, end: number | null): TimeEntry => ({
  id,
  item_id: item,
  start_at: start,
  end_at: end,
  duration_ms: end === null ? null : end - start,
  description: null,
  billable: 0,
  source: null,
  created_at: start,
  updated_at: start,
  deleted_at: null,
})
const c = (id: string, name: string, parent: string | null = null): Container =>
  ({ id, name, parent_id: parent, color: null, deleted_at: null }) as unknown as Container
const it_ = (id: string, name: string, container: string, extra: Partial<Item> = {}): Item =>
  ({
    id,
    name,
    container_id: container,
    status: 'todo',
    archived: 0,
    deleted_at: null,
    ...extra,
  }) as unknown as Item

const containers = [c('w', 'Work'), c('l', 'Infra', 'w')]
const items = [
  it_('a', 'Alpha', 'l'),
  it_('b', 'Beta task', 'l'),
  it_('x', 'Old', 'l', { archived: 1 }),
]

describe('historyDays', () => {
  it('groups by day, newest first, with the day total Reports would give', () => {
    const entries = [
      e('1', 'a', at(27, 10), at(27, 11, 30)),
      e('2', 'b', at(27, 12), at(27, 12, 45)),
      e('3', 'a', at(26, 9), at(26, 10)),
    ]
    const days = historyDays(entries, items, containers, NOW)
    expect(days.map((d) => d.key)).toEqual(['2026-12-27', '2026-12-26'])
    expect(days[0]!.totalMs).toBe(135 * M)
    expect(days[0]!.rows.map((r) => r.entry.id)).toEqual(['2', '1'])
    expect(days[0]!.rows[1]).toMatchObject({ name: 'Alpha', path: 'Work / Infra', ms: 90 * M })
  })

  it('splits an entry across midnight like Reports (each day its own part)', () => {
    const entries = [e('1', 'a', at(26, 23), at(27, 1))]
    const days = historyDays(entries, items, containers, NOW)
    expect(days.map((d) => [d.key, d.totalMs])).toEqual([
      ['2026-12-27', 60 * M],
      ['2026-12-26', 60 * M],
    ])
    for (const d of days) {
      const range = { from: d.dayStart, to: zoneAddDays(d.dayStart, 1) }
      expect(d.totalMs).toBe(entryTrackedMs(entries[0]!, range, NOW))
    }
  })

  it('counts a running entry up to now and flags it; skips deleted ones', () => {
    const dead = { ...e('d', 'a', at(27, 8), at(27, 9)), deleted_at: 5 }
    const days = historyDays([e('r', 'a', at(27, 15), null), dead], items, containers, NOW)
    expect(days[0]!.totalMs).toBe(60 * M)
    expect(days[0]!.rows).toHaveLength(1)
    expect(days[0]!.rows[0]).toMatchObject({ running: true, ms: 60 * M })
  })

  it('names an entry without a task', () => {
    const days = historyDays([e('1', null, at(27, 8), at(27, 9))], items, containers, NOW)
    expect(days[0]!.rows[0]).toMatchObject({ name: 'No task', path: '' })
  })

  it('day totals sum the same as trackedMs over a whole-day entry set', () => {
    const entries = [e('1', 'a', at(27, 8), at(27, 9)), e('2', 'b', at(27, 9), at(27, 10))]
    expect(historyDays(entries, items, containers, NOW)[0]!.totalMs).toBe(trackedMs(entries, NOW))
  })
})

describe('visibleDays', () => {
  const day = (n: number) => ({
    key: String(n),
    dayStart: zoneDayStart(at(n, 1)),
    totalMs: 1,
    rows: [],
  })
  const days = Array.from({ length: 10 }, (_, i) => day(27 - i))
  it('shows the last seven days with entries, then older in steps of seven', () => {
    expect(visibleDays(days, 0)).toMatchObject({ shown: days.slice(0, 7), more: true })
    expect(visibleDays(days, 1)).toMatchObject({ shown: days, more: false })
    expect(visibleDays(days.slice(0, 5), 0).more).toBe(false)
  })
})

describe('searchTasks', () => {
  const entries = [e('1', 'b', at(26, 9), at(26, 10)), e('2', 'a', at(25, 9), at(25, 10))]
  it('lists nothing special for empty text: that is Recent, not search', () => {
    expect(searchTasks('  ', items, containers, entries)).toEqual([])
  })
  it('finds by name or path, case-blind, name prefix first, skips archived', () => {
    expect(searchTasks('BET', items, containers, entries).map((r) => r.item.id)).toEqual(['b'])
    expect(searchTasks('infra', items, containers, entries).map((r) => r.item.id)).toEqual([
      'b',
      'a',
    ])
    expect(searchTasks('old', items, containers, entries)).toEqual([])
  })
  it('puts a task tracked more recently first among equals', () => {
    const r = searchTasks('a', items, containers, entries).map((x) => x.item.id)
    expect(r[0]).toBe('a') // name starts with "a"
  })
})

describe('editRange', () => {
  const entry = e('1', 'a', at(26, 9), at(26, 10, 30))
  it('same day: keeps the end, moves the start', () => {
    expect(editRange(entry, 60 * M, '2026-12-26', NOW)).toEqual({
      ok: true,
      start: at(26, 9, 30),
      end: at(26, 10, 30),
    })
  })
  it('another day: the same end time there', () => {
    expect(editRange(entry, 30 * M, '2026-12-24', NOW)).toEqual({
      ok: true,
      start: at(24, 10),
      end: at(24, 10, 30),
    })
  })
  it('a future end is refused', () => {
    expect(editRange(entry, 30 * M, '2026-12-28', NOW)).toEqual({ ok: false, reason: 'future' })
    const late = e('2', 'a', at(27, 14), at(27, 15))
    expect(editRange(late, 30 * M, '2026-12-27', at(27, 14, 30))).toEqual({
      ok: false,
      reason: 'future',
    })
  })
})
