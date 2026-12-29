import { describe, expect, it } from 'vitest'
import {
  defaultPrefs,
  metricSums,
  normalizePrefs,
  rangeOf,
  sessionDate,
  sessionsIn,
  totalsOf,
  yearsIn,
} from './year'
import type { FieldDef, Item, TimeEntry } from './types'

const MAD = 'Europe/Madrid'
const at = (iso: string) => Date.parse(iso)
let n = 0
const item = (p: Partial<Item> = {}): Item => ({
  id: `i${++n}`,
  container_id: 'L',
  parent_item_id: null,
  name: 'Gym',
  description: null,
  description_md: null,
  status: 'complete',
  source_status: null,
  start_at: null,
  due_at: null,
  time_estimate_ms: null,
  position: 0,
  archived: 0,
  closed_at: null,
  done_at: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...p,
})
const entry = (itemId: string, start: string, end: string): TimeEntry => ({
  id: `e${++n}`,
  item_id: itemId,
  start_at: at(start),
  end_at: at(end),
  duration_ms: at(end) - at(start),
  description: null,
  billable: 0,
  source: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
})

describe('session date and year', () => {
  it('uses the due date, then the start date, in the Madrid zone', () => {
    const a = item({ due_at: at('2025-12-31T23:30:00Z'), start_at: at('2025-06-01T10:00:00Z') })
    expect(sessionDate(a)).toBe(a.due_at)
    expect(sessionDate(item({ start_at: 5 }))).toBe(5)
    expect(sessionDate(item())).toBeNull()
    // 23:30 UTC on 31 Dec is 00:30 on 1 Jan in Madrid: a 2026 session.
    const r = rangeOf(
      { ...defaultPrefs(), mode: 'year', year: 2026 },
      at('2026-12-27T10:00:00Z'),
      MAD,
    )
    expect(sessionsIn([a], r)).toEqual([a])
    const r25 = rangeOf(
      { ...defaultPrefs(), mode: 'year', year: 2025 },
      at('2026-12-27T10:00:00Z'),
      MAD,
    )
    expect(sessionsIn([a], r25)).toEqual([])
  })

  it('lists the years that hold sessions plus the current one, newest first', () => {
    const rows = [
      item({ due_at: at('2023-05-01T10:00:00Z') }),
      item({ due_at: at('2022-09-02T10:00:00Z') }),
      item({ due_at: at('2023-06-01T10:00:00Z') }),
    ]
    expect(yearsIn(rows, at('2026-12-27T10:00:00Z'), MAD)).toEqual([2026, 2023, 2022])
    expect(yearsIn([], at('2026-12-27T10:00:00Z'), MAD)).toEqual([2026])
  })

  it('all time keeps undated sessions, year and month views drop them', () => {
    const undated = item()
    const now = at('2026-12-27T10:00:00Z')
    const all = rangeOf({ ...defaultPrefs(), mode: 'all' }, now, MAD)
    expect(sessionsIn([undated], all)).toEqual([undated])
    const yr = rangeOf({ ...defaultPrefs(), mode: 'year', year: 2026 }, now, MAD)
    expect(sessionsIn([undated], yr)).toEqual([])
    const mo = rangeOf({ ...defaultPrefs(), mode: 'month' }, now, MAD)
    expect(sessionsIn([undated], mo)).toEqual([])
  })

  it('this month is the Madrid calendar month of now', () => {
    const now = at('2026-12-27T10:00:00Z')
    const mo = rangeOf({ ...defaultPrefs(), mode: 'month' }, now, MAD)
    const dec = item({ due_at: at('2026-12-01T00:30:00+01:00') })
    const nov = item({ due_at: at('2026-11-30T23:30:00+01:00') })
    expect(sessionsIn([dec, nov], mo)).toEqual([dec])
  })
})

describe('prefs', () => {
  it('repairs unusable stored values', () => {
    expect(normalizePrefs(null)).toEqual(defaultPrefs())
    expect(normalizePrefs({ mode: 'x', year: 'a', status: 3 })).toEqual(defaultPrefs())
    expect(normalizePrefs({ mode: 'all', year: 2024, status: 'cancelled' })).toEqual({
      mode: 'all',
      year: 2024,
      status: 'cancelled',
    })
  })
})

describe('totals', () => {
  const now = at('2026-12-27T10:00:00Z')
  const defs = new Map<string, FieldDef>([
    [
      'cal',
      { id: 'cal', container_id: null, name: 'Calories', type: 'number', config: {} } as FieldDef,
    ],
    [
      'rec',
      {
        id: 'rec',
        container_id: null,
        name: 'New Record',
        type: 'checkbox',
        config: {},
      } as FieldDef,
    ],
  ])

  it('counts completed and cancelled sessions, ignores other statuses', () => {
    const rows = [
      item({ status: 'complete', due_at: at('2024-03-01T10:00:00Z') }),
      item({ status: 'complete', due_at: at('2024-03-02T10:00:00Z') }),
      item({ status: 'cancelled', due_at: at('2024-03-03T10:00:00Z') }),
      item({ status: 'todo', due_at: at('2024-03-04T10:00:00Z') }),
    ]
    const r = rangeOf({ ...defaultPrefs(), mode: 'year', year: 2024 }, now, MAD)
    const t = totalsOf(rows, [], r, new Map(), new Map(), now)
    expect([t.completed, t.cancelled]).toEqual([2, 1])
  })

  it('sums workout metrics over completed sessions only', () => {
    const a = item({ status: 'complete', due_at: at('2024-03-01T10:00:00Z') })
    const b = item({ status: 'cancelled', due_at: at('2024-03-02T10:00:00Z') })
    const c = item({ status: 'complete', due_at: at('2024-03-03T10:00:00Z') })
    const values = new Map<string, unknown>([
      [`${a.id}|cal`, 500],
      [`${b.id}|cal`, 9999],
      [`${c.id}|cal`, '250'],
      [`${a.id}|rec`, true],
      [`${b.id}|rec`, true],
    ])
    const m = metricSums([a, b, c], defs, values)
    expect(m).toEqual([
      { id: 'cal', name: 'Calories', kind: 'sum', total: 750 },
      { id: 'rec', name: 'New Record', kind: 'count', total: 1 },
    ])
  })

  it('splits an entry that crosses New Year between the two years', () => {
    const s = item({ due_at: at('2025-12-31T22:00:00Z') })
    const e = entry(s.id, '2025-12-31T22:00:00+01:00', '2026-01-01T01:30:00+01:00')
    const y25 = rangeOf({ ...defaultPrefs(), mode: 'year', year: 2025 }, now, MAD)
    const y26 = rangeOf({ ...defaultPrefs(), mode: 'year', year: 2026 }, now, MAD)
    const t25 = totalsOf([s], [e], y25, new Map(), new Map(), now)
    const t26 = totalsOf([s], [e], y26, new Map(), new Map(), now)
    expect(t25.trackedMs).toBe(2 * 3_600_000)
    expect(t26.trackedMs).toBe(1.5 * 3_600_000)
    expect(t25.trackedMs + t26.trackedMs).toBe(e.duration_ms)
  })

  it('tracked time follows entry dates, not the session due date', () => {
    const s = item({ due_at: at('2024-12-31T10:00:00Z') })
    const e = entry(s.id, '2025-01-02T10:00:00Z', '2025-01-02T11:00:00Z')
    const y24 = rangeOf({ ...defaultPrefs(), mode: 'year', year: 2024 }, now, MAD)
    const y25 = rangeOf({ ...defaultPrefs(), mode: 'year', year: 2025 }, now, MAD)
    expect(totalsOf([s], [e], y24, new Map(), new Map(), now).trackedMs).toBe(0)
    expect(totalsOf([s], [e], y25, new Map(), new Map(), now).trackedMs).toBe(3_600_000)
  })

  it('ignores deleted entries and entries of other lists, counts a running one to now', () => {
    const s = item({ due_at: at('2026-12-27T05:00:00Z') })
    const gone = { ...entry(s.id, '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z'), deleted_at: 5 }
    const other = entry('elsewhere', '2026-12-02T10:00:00Z', '2026-12-02T11:00:00Z')
    const run = {
      ...entry(s.id, '2026-12-27T09:00:00Z', '2026-12-27T09:00:00Z'),
      end_at: null,
      duration_ms: null,
    }
    const y = rangeOf({ ...defaultPrefs(), mode: 'year', year: 2026 }, now, MAD)
    const t = totalsOf([s], [gone, other, run], y, new Map(), new Map(), now)
    expect(t.trackedMs).toBe(3_600_000)
  })
})
