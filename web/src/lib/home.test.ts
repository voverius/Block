import { describe, expect, it } from 'vitest'

// Node re-reads TZ when it is assigned, so the tests run in Madrid wherever they start.
;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'
import {
  blocksOn,
  dateToToday,
  isPastDue,
  dueDay,
  makeScope,
  nextBlock,
  nowState,
  daysOverdue,
  overdueAndToday,
  recurringIds,
  lateText,
  routines,
  weekBySpace,
  type GhostLike,
  activeSpaces,
  pastFamily,
  untilText,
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
    // Most recently missed first; today's timed tasks before its date-only ones.
    expect(r.overdue.map((i) => i.id)).toEqual(['allday', 'old', 'older'])
    expect(r.today.map((i) => i.id)).toEqual(['todayBlock', 'todayDate'])
  })
  it('turns a date-only task late at the next midnight and a timed one after its time', () => {
    const d = [item('date', 'wl', { due_at: at(19) }), item('timed', 'wl', { due_at: at(19, 11) })]
    const ids = (r: { overdue: Item[]; today: Item[] }) => [
      r.overdue.map((i) => i.id),
      r.today.map((i) => i.id),
    ]
    expect(ids(overdueAndToday(d, scopeAll, at(19, 10, 59)))).toEqual([[], ['timed', 'date']])
    expect(ids(overdueAndToday(d, scopeAll, at(19, 11)))).toEqual([['timed'], ['date']])
    expect(ids(overdueAndToday(d, scopeAll, at(19, 23, 59)))).toEqual([['timed'], ['date']])
    expect(ids(overdueAndToday(d, scopeAll, at(20)))).toEqual([['date', 'timed'], []])
  })
  describe('a single date at 0:00 that has a time (a marker)', () => {
    const midnight = (id: string, d: number) => item(id, 'wl', { due_at: at(d), due_has_time: 1 })
    it('belongs to its own day, not the day before', () => {
      expect(dueDay(midnight('m', 19))).toBe(at(19))
      expect(dueDay(midnight('m', 20))).toBe(at(20))
      expect(daysOverdue(midnight('m', 19), NOW)).toBe(0)
    })
    it('a recurring one due today 0:00 is late today, not a past occurrence', () => {
      const r = overdueAndToday([midnight('gym', 19)], scopeAll, NOW, new Set(['gym']))
      expect(r.overdue.map((i) => i.id)).toEqual(['gym'])
      expect(lateText(midnight('gym', 19), NOW, '24h')).toBe('Overdue · 0:00')
    })
    it('one due tomorrow 0:00 is neither late nor due today', () => {
      const r = overdueAndToday([midnight('t', 20)], scopeAll, NOW)
      expect([...r.overdue, ...r.today]).toEqual([])
      expect(dateToToday(midnight('t', 20), NOW)).toBeNull()
    })
    it('an imported date without a time (ClickUp keeps it at 4:00) is late after its day', () => {
      const i = item('cu', 'wl', { due_at: at(19, 4), due_has_time: 0, clickup_id: 'x' })
      expect(overdueAndToday([i], scopeAll, NOW).today.map((x) => x.id)).toEqual(['cu'])
      expect(lateText(i, at(20, 1), '24h')).toBe('1 day overdue')
    })
  })
  it('never lists a task for a start date alone', () => {
    const r = overdueAndToday([item('s', 'wl', { start_at: at(10, 9) })], scopeAll, NOW)
    expect([...r.overdue, ...r.today]).toEqual([])
  })
  it('drops recurring tasks due before today, but keeps today as it passes', () => {
    const gym = (id: string, day: number) =>
      item(id, 'wl', { start_at: at(day, 7), due_at: at(day, 7, 15) })
    const items = [gym('g18', 18), gym('g19', 19), item('plain', 'wl', { due_at: at(18) })]
    const rec = (itemId: string) => ({
      ...stamp,
      id: `s-${itemId}`,
      item_id: itemId,
      rule: {},
      anchor_at: at(1),
      generated: 0,
    })
    const series = [{ ...rec('g19'), rule: { members: ['g18'] } }]
    const recurring = recurringIds(items, series)
    expect([...recurring].sort()).toEqual(['g18', 'g19'])
    const r = overdueAndToday(items, scopeAll, NOW, recurring)
    expect(r.overdue.map((i) => i.id)).toEqual(['g19', 'plain'])
    const next = overdueAndToday(items, scopeAll, at(20, 1), recurring)
    expect(next.overdue.map((i) => i.id)).toEqual(['plain'])
  })
  it('does not treat a stopped series as recurring', () => {
    const items = [item('g', 'wl', { due_at: at(18) })]
    const row = { ...stamp, id: 's', item_id: 'g', rule: {}, anchor_at: at(1), generated: 0 }
    expect(recurringIds(items, [row]).size).toBe(1)
    expect(recurringIds(items, [{ ...row, rule: { dismissed: true } }]).size).toBe(0)
    expect(recurringIds(items, [{ ...row, deleted_at: 5 }]).size).toBe(0)
  })
  it('words lateness as a time today and whole days before', () => {
    const t = item('t', 'wl', { due_at: at(19, 7, 15) })
    expect(lateText(t, NOW, '24h')).toBe('Overdue · 7:15')
    expect(lateText(item('d', 'wl', { due_at: at(18) }), NOW, '24h')).toBe('1 day overdue')
    expect(lateText(item('e', 'wl', { due_at: at(15) }), NOW, '24h')).toBe('4 days overdue')
    expect(lateText(item('f', 'wl', { due_at: at(19, 15) }), NOW, '24h')).toBeNull()
  })
  it('leaves the word out in a list already headed Overdue', () => {
    expect(lateText(item('t', 'wl', { due_at: at(19, 7, 15) }), NOW, '24h', true)).toBe('7:15')
    expect(lateText(item('d', 'wl', { due_at: at(18) }), NOW, '24h', true)).toBe('1 day')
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
  it('carries the source status so the stripe colour follows the real status', () => {
    const b = blocksOn(
      {
        items: [item('c', 'wl', { start_at: at(19, 9), due_at: at(19, 10), source_status: 'x' })],
        entries: [],
      },
      [],
      scopeAll,
      at(19),
      NOW,
    )
    expect(b[0]?.sourceStatus).toBe('x')
  })
  it('lists timed blocks in time order with the time tracked on the task that day', () => {
    const b = blocksOn(data, [], scopeAll, at(19), NOW)
    expect(b.map((x) => x.key)).toEqual(['done', 'b1', 'cancelled', 'b2'])
    expect(b.find((x) => x.key === 'b1')?.trackedMs).toBe(45 * 60_000 + 10 * 60_000)
    expect(b.find((x) => x.key === 'b2')?.trackedMs).toBe(30 * 60_000)
    expect(b.find((x) => x.key === 'done')?.closed).toBe(true)
  })
  it('keeps a cancelled block on the timeline, out of Now and Next', () => {
    const only = [
      item('x', 'wl', { start_at: at(19, 12), due_at: at(19, 13), status: 'cancelled' }),
    ]
    const d = { items: only, entries: [entry('t', 'x', at(19, 12), at(19, 12, 20))] }
    const b = blocksOn(d, [], scopeAll, at(19), NOW)
    expect(b.map((x) => [x.key, x.status, x.closed])).toEqual([['x', 'cancelled', true]])
    expect(nowState(b, at(19, 12, 30))).toEqual({ kind: 'none', block: null })
    expect(nowState(b, NOW)).toEqual({ kind: 'none', block: null })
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
      'cancelled',
      'g',
    ])
  })
  it('shows a single timed date as a marker at its time (as the Calendar)', () => {
    const one = [
      item('due', 'wl', { start_at: null, due_at: at(19, 16) }),
      item('start', 'wl', { start_at: at(19, 17, 30), due_at: null }),
      item('dateOnly', 'wl', { start_at: null, due_at: at(19) }),
      item('late', 'wl', { start_at: null, due_at: at(20, 9) }),
    ]
    const b = blocksOn({ items: one, entries: [] }, [], scopeAll, at(19), NOW)
    expect(b.map((x) => [x.key, x.start, x.end, x.point])).toEqual([
      ['due', at(19, 16), at(19, 16), 'due'],
      ['start', at(19, 17, 30), at(19, 17, 30), 'start'],
    ])
    // Never "now", but it can be up next.
    expect(nowState(b, at(19, 16))).toMatchObject({ kind: 'next', block: { key: 'start' } })
  })
  it('picks the next open block after now', () => {
    const b = blocksOn(data, [], scopeAll, at(19), NOW)
    expect(nextBlock(b, NOW)?.key).toBe('b2')
    expect(nextBlock(b, at(19, 16))).toBeUndefined()
  })
  it('says what the Now card shows: the running block, the next one, or nothing', () => {
    const b = blocksOn(data, [], scopeAll, at(19), NOW)
    expect(nowState(b, NOW)).toMatchObject({ kind: 'now', block: { key: 'b1' } })
    expect(nowState(b, at(19, 12))).toMatchObject({ kind: 'next', block: { key: 'b2' } })
    expect(nowState(b, at(19, 16))).toEqual({ kind: 'none', block: null })
    // A finished task is not "now" even inside its slot.
    expect(nowState(b, at(19, 7, 30)).block?.key).toBe('b1')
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

describe('week total', () => {
  it('equals the sum of the minute rows shown', () => {
    const items = [item('a', 'wl'), item('b', 'sl')]
    const entries = [
      entry('1', 'a', at(15, 9), at(15, 9, 1) + 40_000),
      entry('2', 'b', at(15, 10), at(15, 10, 1) + 40_000),
      entry('3', null, at(16, 10), at(16, 10, 1) + 40_000),
    ]
    const w = weekBySpace({ items, entries }, scopeAll, NOW)
    expect(w.totalMs).toBe(w.rows.reduce((a, r) => a + r.ms, 0))
    expect(w.totalMs).toBe(3 * 60_000)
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
      item('mon', 'wl', { status: 'complete', start_at: at(14, 18), done_at: at(14, 19) }),
      item('wed', 'wl', { status: 'complete', start_at: at(16, 18), done_at: at(16, 19) }),
    ]
    items[1] = { ...items[1]!, id: occurrenceId('series', at(14, 18)) }
    items[2] = { ...items[2]!, id: occurrenceId('series', at(16, 18)) }
    const r = routines({ containers, items, entries: [], recurrences: [rec('gym')] }, scopeAll, NOW)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ name: 'Gym', itemId: 'gym', done: 2, total: 3 })
  })
  it('counts only real completions and filters by space', () => {
    const items = [item('gym', 'wl', { name: 'Gym', start_at: at(18, 18), due_at: at(18, 19) })]
    const data = { containers, items, entries: [], recurrences: [rec('gym')] }
    // Mon and Wed were passed over, not finished: nothing is done.
    expect(routines(data, scopeAll, NOW)[0]).toMatchObject({ done: 0, total: 3 })
    expect(routines(data, makeScope(containers, 's'), NOW)).toEqual([])
    const done = {
      ...data,
      items: [{ ...items[0]!, status: 'complete' as const, done_at: at(19, 9) }],
    }
    expect(routines(done, scopeAll, NOW)[0]).toMatchObject({ done: 1, total: 3 })
  })
  it('counts a task finished days late once', () => {
    // Daily Gym since Mon 14; the Monday task was finished on Sat 19 and nothing else was.
    const daily = { ...rule, unit: 'day', weekdays: [], timeMin: 7 * 60 }
    const r = { ...rec('gym'), rule: daily, anchor_at: at(14, 7) }
    const items = [
      item('gym', 'wl', {
        name: 'Gym',
        status: 'complete',
        start_at: at(14, 7),
        due_at: at(14, 8),
        done_at: at(19, 10),
      }),
    ]
    const out = routines({ containers, items, entries: [], recurrences: [r] }, scopeAll, NOW)
    expect(out[0]).toMatchObject({ done: 1, total: 7 })
  })
  it('counts a completed occurrence that is not at the rule time', () => {
    // Today is Sat Dec 19; a copy of today's Gym was completed at another time than the rule's.
    // The completed copy is linked to the series (a same-named task alone would not count).
    const daily = { ...rule, unit: 'day', weekdays: [], timeMin: 7 * 60, members: ['old'] }
    const r = { ...rec('gym'), rule: daily, anchor_at: at(14, 7) }
    const items = [
      item('gym', 'wl', { name: 'Gym', start_at: at(14, 7), due_at: at(14, 8) }),
      item('old', 'wl', { name: 'gym', status: 'complete', start_at: at(19, 7, 5) }),
    ]
    const out = routines({ containers, items, entries: [], recurrences: [r] }, scopeAll, NOW)
    expect(out[0]).toMatchObject({ done: 1, total: 7 })
  })
  it('counts completions of an after-completion series this week', () => {
    const r = {
      ...rec('gym'),
      rule: {
        ...rule,
        v: 2,
        unit: 'days_after',
        weekdays: [],
        trigger: 'complete',
        members: ['prev'],
      },
    }
    const items = [
      item('gym', 'wl', { name: 'Gym', start_at: at(20, 18), due_at: at(20, 19) }),
      item('prev', 'wl', {
        name: 'Gym',
        status: 'complete',
        start_at: at(19, 18),
        done_at: at(19, 19),
      }),
    ]
    const out = routines({ containers, items, entries: [], recurrences: [r] }, scopeAll, NOW)
    expect(out[0]).toMatchObject({ done: 1, total: 2 })
  })
  it('skips deleted series', () => {
    const items = [item('gym', 'wl', { start_at: at(18, 18), due_at: at(18, 19) })]
    const dead = { ...rec('gym'), deleted_at: 3 }
    expect(
      routines({ containers, items, entries: [], recurrences: [dead] }, scopeAll, NOW),
    ).toEqual([])
  })
})

describe('days overdue', () => {
  it('counts whole days past the due day and never goes negative', () => {
    expect(daysOverdue({ start_at: null, due_at: at(16) }, NOW)).toBe(3)
    expect(daysOverdue({ start_at: null, due_at: at(18, 23) }, NOW)).toBe(1)
    expect(daysOverdue({ start_at: null, due_at: at(19, 8) }, NOW)).toBe(0)
    expect(daysOverdue({ start_at: null, due_at: at(21) }, NOW)).toBe(0)
    expect(daysOverdue({ start_at: null, due_at: null }, NOW)).toBe(0)
  })
})

describe('timeline helpers', () => {
  it('says when the next block starts', () => {
    expect(untilText(40 * 60_000)).toBe('in 40 min')
    expect(untilText(90 * 60_000)).toBe('in 1h 30m')
    expect(untilText(20_000)).toBe('in 1 min')
  })
  it('lists the spaces that have something today', () => {
    const items = [
      item('a', 'wl', { start_at: at(19, 9), due_at: at(19, 10) }),
      item('late', 'sl', { start_at: at(17), due_at: at(18) }),
    ]
    const one = [items[0]!]
    expect(activeSpaces({ items, entries: [] }, [], scopeAll, at(19), NOW)).toEqual(['w', 's'])
    expect(activeSpaces({ items: one, entries: [] }, [], scopeAll, at(19), NOW)).toEqual(['w'])
  })
  it('maps a block fill to its past colour family', () => {
    expect(pastFamily('#86c4a2')).toBe('green')
    expect(pastFamily('#b4bac3')).toBe('grey')
    expect(pastFamily('#123456')).toBe('grey')
  })
})

describe('week start setting', () => {
  const items = [item('a', 'wl')]
  const entries = [
    entry('1', 'a', at(13, 22), at(13, 23)), // Sunday Dec 13
    entry('2', 'a', at(14, 9), at(14, 10)), // Monday Dec 14
  ]
  it('counts a Sunday first week from Sunday', () => {
    const mon = weekBySpace({ items, entries }, scopeAll, NOW)
    expect(mon.totalMs).toBe(1 * H)
    const sun = weekBySpace({ items, entries }, scopeAll, NOW, 0)
    expect(sun.totalMs).toBe(2 * H)
  })
  it('counts routine occurrences of a Sunday first week', () => {
    const rule = { every: 1, unit: 'week', weekdays: [0], timeMin: 18 * 60, action: 'create' }
    const rec = { ...stamp, id: 'series', item_id: 'g', rule, anchor_at: at(13, 18), generated: 0 }
    const head = item('g', 'wl', { name: 'Gym', start_at: at(18, 18), due_at: at(18, 19) })
    const data = { containers, items: [head], entries: [], recurrences: [rec as Recurrence] }
    expect(routines(data, scopeAll, NOW)[0]).toMatchObject({ done: 0, total: 1 }) // Sun 20
    expect(routines(data, scopeAll, NOW, 0)[0]).toMatchObject({ done: 0, total: 1 }) // Sun 13
  })
})

describe('isPastDue', () => {
  const at = new Date(2026, 11, 22, 9, 0).getTime()
  const now = new Date(2026, 11, 22, 17, 0).getTime()
  it('is true once the due time has passed on an open task', () => {
    expect(isPastDue({ due_at: at, status: 'todo' }, now)).toBe(true)
    expect(isPastDue({ due_at: now + 1, status: 'todo' }, now)).toBe(false)
  })
  it('ignores closed tasks and tasks without a due date', () => {
    expect(isPastDue({ due_at: at, status: 'complete' }, now)).toBe(false)
    expect(isPastDue({ due_at: null, status: 'todo' }, now)).toBe(false)
  })
})
