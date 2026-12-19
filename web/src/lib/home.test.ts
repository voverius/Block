import { describe, expect, it } from 'vitest'
import {
  blocksOn,
  dateToToday,
  daySummary,
  dueDay,
  makeScope,
  nextBlock,
  nextDays,
  overdueAndToday,
  routines,
  weekBySpace,
  type GhostLike,
} from './home'
import { occurrenceId } from './recurrence'
import type { Container, Item, Recurrence, TimeEntry } from './types'

const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime() // Dec 2026
const H = 3_600_000
// Sat Dec 19 2026 10:00; the week runs Mon Dec 14 to Sun Dec 20.
const NOW = at(19, 10)

const stamp = { created_at: 1, updated_at: 1, deleted_at: null }
const space = (id: string, name: string, color: string, position: number): Container => ({
  ...stamp,
  id,
  parent_id: null,
  name,
  color,
  position,
  archived: 0,
  source_kind: 'space',
})
const list = (id: string, parent: string, name: string): Container => ({
  ...stamp,
  id,
  parent_id: parent,
  name,
  color: null,
  position: 1,
  archived: 0,
  source_kind: 'list',
})
const item = (id: string, container: string, p: Partial<Item> = {}): Item => ({
  ...stamp,
  id,
  container_id: container,
  parent_item_id: null,
  name: id,
  description: null,
  description_md: null,
  status: 'todo',
  source_status: null,
  start_at: null,
  due_at: null,
  time_estimate_ms: null,
  position: 1,
  archived: 0,
  closed_at: null,
  done_at: null,
  ...p,
})
const entry = (
  id: string,
  itemId: string | null,
  start: number,
  end: number | null,
): TimeEntry => ({
  ...stamp,
  id,
  item_id: itemId,
  start_at: start,
  end_at: end,
  duration_ms: end === null ? null : end - start,
  description: null,
  billable: 0,
  source: null,
})

const containers = [
  space('w', 'Work', '#12a594', 1),
  space('s', 'Sabbath', '#7b68ee', 2),
  space('p', 'Personal', '#FCB410', 3),
  list('wl', 'w', 'Coding'),
  list('sl', 's', 'Study'),
]
const scopeAll = makeScope(containers, 'all')

describe('scope', () => {
  it('lists spaces in order and resolves colour and path', () => {
    expect(scopeAll.spaces.map((s) => s.name)).toEqual(['Work', 'Sabbath', 'Personal'])
    expect(scopeAll.color('wl')).toBe('#12a594')
    expect(scopeAll.where('wl')).toBe('Coding')
    expect(scopeAll.where('w')).toBe('Work')
  })
  it('filters by space and ignores an unknown or deleted space', () => {
    const work = makeScope(containers, 'w')
    expect(work.keeps('wl')).toBe(true)
    expect(work.keeps('sl')).toBe(false)
    expect(makeScope(containers, 'gone').keeps('sl')).toBe(true)
    const dead = containers.map((c) => (c.id === 's' ? { ...c, deleted_at: 5 } : c))
    expect(makeScope(dead, 'all').keeps('sl')).toBe(false)
  })
})

describe('overdue and due today', () => {
  const items = [
    item('old', 'wl', { due_at: at(15) }),
    item('older', 'sl', { due_at: at(10, 9) }),
    item('todayDate', 'wl', { due_at: at(19) }),
    item('todayBlock', 'wl', { start_at: at(19, 14), due_at: at(19, 15) }),
    item('tomorrow', 'wl', { due_at: at(20) }),
    item('done', 'wl', { due_at: at(15), status: 'complete' }),
    item('cancelled', 'wl', { due_at: at(15), status: 'cancelled' }),
    item('deleted', 'wl', { due_at: at(15), deleted_at: 9 }),
    item('nodate', 'wl'),
    item('allday', 'wl', { start_at: at(18), due_at: at(19) }),
  ]
  it('splits open tasks by due day, oldest first', () => {
    const r = overdueAndToday(items, scopeAll, NOW)
    expect(r.overdue.map((i) => i.id)).toEqual(['older', 'old', 'allday'])
    expect(r.today.map((i) => i.id)).toEqual(['todayDate', 'todayBlock'])
  })
  it('keeps only the picked space', () => {
    const r = overdueAndToday(items, makeScope(containers, 's'), NOW)
    expect(r.overdue.map((i) => i.id)).toEqual(['older'])
    expect(r.today).toEqual([])
  })
  it('treats the last day of an all day span as its due day', () => {
    expect(dueDay({ start_at: at(18), due_at: at(19) })).toBe(at(18))
    expect(dueDay({ start_at: null, due_at: at(19, 17) })).toBe(at(19))
    expect(dueDay({ start_at: null, due_at: null })).toBeNull()
  })
  it('shifts overdue dates to today keeping length and time of day', () => {
    expect(dateToToday({ start_at: null, due_at: at(15) }, NOW)).toEqual({
      start_at: null,
      due_at: at(19),
    })
    expect(dateToToday({ start_at: at(17, 9), due_at: at(17, 10, 30) }, NOW)).toEqual({
      start_at: at(19, 9),
      due_at: at(19, 10, 30),
    })
    expect(dateToToday({ start_at: at(18), due_at: at(19) }, NOW)).toEqual({
      start_at: at(19),
      due_at: at(20),
    })
    expect(dateToToday({ start_at: null, due_at: at(19) }, NOW)).toBeNull()
    expect(dateToToday({ start_at: null, due_at: null }, NOW)).toBeNull()
  })
})

describe('today blocks', () => {
  const items = [
    item('b2', 'sl', { start_at: at(19, 14), due_at: at(19, 15, 30) }),
    item('b1', 'wl', { start_at: at(19, 9), due_at: at(19, 11) }),
    item('tomorrow', 'wl', { start_at: at(20, 9), due_at: at(20, 10) }),
    item('allday', 'wl', { start_at: at(19), due_at: at(20) }),
    item('cancelled', 'wl', { start_at: at(19, 12), due_at: at(19, 13), status: 'cancelled' }),
    item('done', 'wl', { start_at: at(19, 7), due_at: at(19, 8), status: 'complete' }),
  ]
  const entries = [
    entry('e1', 'b1', at(19, 9), at(19, 9, 45)),
    entry('e2', 'b1', at(19, 9, 50), null), // running until NOW (10:00)
    entry('e3', 'b1', at(18, 20), at(18, 21)), // another day
    entry('e4', 'b2', at(19, 14), at(19, 14, 30)),
  ]
  const data = { items, entries }
  it('lists timed blocks in time order with the time tracked on the task that day', () => {
    const b = blocksOn(data, [], scopeAll, at(19), NOW)
    expect(b.map((x) => x.key)).toEqual(['done', 'b1', 'b2'])
    expect(b.find((x) => x.key === 'b1')?.trackedMs).toBe(45 * 60_000 + 10 * 60_000)
    expect(b.find((x) => x.key === 'b2')?.trackedMs).toBe(30 * 60_000)
    expect(b.find((x) => x.key === 'done')?.closed).toBe(true)
  })
  it('includes ghost occurrences and honours the space filter', () => {
    const ghost: GhostLike = {
      key: 'g',
      seriesId: 'r',
      headId: 'b1',
      name: 'Gym',
      start_at: at(19, 18),
      due_at: at(19, 19),
    }
    expect(blocksOn(data, [ghost], scopeAll, at(19), NOW).map((x) => x.key)).toContain('g')
    const work = makeScope(containers, 'w')
    expect(blocksOn(data, [ghost], work, at(19), NOW).map((x) => x.key)).toEqual([
      'done',
      'b1',
      'g',
    ])
  })
  it('picks the next open block after now', () => {
    const b = blocksOn(data, [], scopeAll, at(19), NOW)
    expect(nextBlock(b, NOW)?.key).toBe('b2')
    expect(nextBlock(b, at(19, 16))).toBeUndefined()
  })
  it('sums planned and tracked time of the day', () => {
    const b = blocksOn(data, [], scopeAll, at(19), NOW)
    const stray = entry('e5', null, at(19, 8), at(19, 8, 30))
    const s = daySummary({ items, entries: [...entries, stray] }, b, scopeAll, at(19), NOW)
    expect(s.plannedMs).toBe(1 * H + 2 * H + 90 * 60_000)
    expect(s.trackedMs).toBe(55 * 60_000 + 30 * 60_000 + 30 * 60_000)
    const work = makeScope(containers, 'w')
    const sw = daySummary(
      { items, entries: [...entries, stray] },
      b.filter((x) => x.key !== 'b2'),
      work,
      at(19),
      NOW,
    )
    expect(sw.trackedMs).toBe(55 * 60_000)
  })
})

describe('week by space', () => {
  const items = [item('a', 'wl'), item('b', 'sl')]
  const entries = [
    entry('1', 'a', at(14, 9), at(14, 11)), // Monday, Work 2h
    entry('2', 'b', at(18, 9), at(18, 10)), // Sabbath 1h
    entry('3', 'a', at(13, 22), at(13, 23)), // previous Sunday: outside
    entry('4', null, at(19, 8), at(19, 8, 30)), // no task
    entry('5', 'a', at(19, 9, 30), null), // running, 30 min until NOW
  ]
  it('totals the Monday first week per space', () => {
    const w = weekBySpace({ items, entries }, scopeAll, NOW)
    expect(w.rows.map((r) => [r.name, r.ms])).toEqual([
      ['Work', 2 * H + 30 * 60_000],
      ['Sabbath', 1 * H],
      ['Personal', 0],
      ['No task', 30 * 60_000],
    ])
    expect(w.totalMs).toBe(4 * H)
  })
  it('shows only the picked space', () => {
    const w = weekBySpace({ items, entries }, makeScope(containers, 's'), NOW)
    expect(w.rows.map((r) => r.name)).toEqual(['Sabbath'])
    expect(w.totalMs).toBe(1 * H)
  })
})

describe('routines', () => {
  const rule = { every: 1, unit: 'week', weekdays: [1, 3, 5], timeMin: 18 * 60, action: 'create' }
  const rec = (itemId: string): Recurrence => ({
    ...stamp,
    id: 'series',
    item_id: itemId,
    rule,
    anchor_at: at(7, 18), // Monday Dec 7
    generated: 0,
  })
  it('counts this weeks done and scheduled occurrences', () => {
    // Mon 14 and Wed 16 are complete, Fri 18 is the current task, still open.
    const items = [
      item('gym', 'wl', { name: 'Gym', start_at: at(18, 18), due_at: at(18, 19) }),
      item('mon', 'wl', { status: 'complete' }),
      item('wed', 'wl', { status: 'complete' }),
    ]
    items[1] = { ...items[1]!, id: occurrenceId('series', at(14, 18)) }
    items[2] = { ...items[2]!, id: occurrenceId('series', at(16, 18)) }
    const r = routines({ containers, items, entries: [], recurrences: [rec('gym')] }, scopeAll, NOW)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ name: 'Gym', itemId: 'gym', done: 2, total: 3 })
  })
  it('counts occurrences the series moved past as done, and filters by space', () => {
    const items = [item('gym', 'wl', { name: 'Gym', start_at: at(18, 18), due_at: at(18, 19) })]
    const data = { containers, items, entries: [], recurrences: [rec('gym')] }
    expect(routines(data, scopeAll, NOW)[0]).toMatchObject({ done: 2, total: 3 })
    expect(routines(data, makeScope(containers, 's'), NOW)).toEqual([])
    const done = { ...data, items: [{ ...items[0]!, status: 'complete' as const }] }
    expect(routines(done, scopeAll, NOW)[0]).toMatchObject({ done: 3, total: 3 })
  })
  it('skips deleted series', () => {
    const items = [item('gym', 'wl', { start_at: at(18, 18), due_at: at(18, 19) })]
    const dead = { ...rec('gym'), deleted_at: 3 }
    expect(
      routines({ containers, items, entries: [], recurrences: [dead] }, scopeAll, NOW),
    ).toEqual([])
  })
})

describe('next 7 days', () => {
  const items = [
    item('t1', 'wl', { start_at: at(19, 9), due_at: at(19, 10) }),
    item('t2', 'sl', { start_at: at(21, 9), due_at: at(21, 10) }),
    item('t3', 'wl', { start_at: at(21, 12), due_at: at(21, 13) }),
    item('d1', 'wl', { due_at: at(21) }),
    item('d2', 'wl', { due_at: at(25) }),
    item('far', 'wl', { due_at: at(30) }),
    item('closed', 'wl', { due_at: at(21), status: 'complete' }),
  ]
  const ghost: GhostLike = {
    key: 'g',
    seriesId: 'r',
    headId: 't1',
    name: 'Gym',
    start_at: at(22, 18),
    due_at: at(22, 19),
  }
  it('counts blocks and date only due tasks per day', () => {
    const d = nextDays({ items, entries: [] }, [ghost], scopeAll, NOW)
    expect(d).toHaveLength(7)
    expect(d.map((x) => [x.blocks, x.due])).toEqual([
      [1, 0],
      [0, 0],
      [2, 1],
      [1, 0],
      [0, 0],
      [0, 0],
      [0, 1],
    ])
    expect(d[0]!.day).toBe(at(19))
    expect(d[6]!.day).toBe(at(25))
  })
  it('applies the space filter', () => {
    const d = nextDays({ items, entries: [] }, [ghost], makeScope(containers, 's'), NOW)
    expect(d.map((x) => x.blocks)).toEqual([0, 0, 1, 0, 0, 0, 0])
    expect(d.map((x) => x.due).every((n) => n === 0)).toBe(true)
  })
})
