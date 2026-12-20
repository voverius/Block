import { describe, expect, it } from 'vitest'

// Node re-reads TZ when it is assigned, so the tests run in Madrid wherever they start.
;(globalThis as unknown as { process: { env: Record<string, string> } }).process.env.TZ =
  'Europe/Madrid'
import {
  blocksOn,
  dateToToday,
  daySummary,
  dueDay,
  makeScope,
  nextBlock,
  daysOverdue,
  overdueAndToday,
  routines,
  weekBySpace,
  type GhostLike,
  activeSpaces,
  gutterLabels,
  MIN_BLOCK_PX,
  pastFamily,
  placeBlocks,
  shadedRanges,
  timeTop,
  todayTitle,
  trackedShare,
  trackedSpans,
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
    const ghost: GhostLike = {
      key: 'g',
      seriesId: 'r',
      headId: 'b1',
      name: 'Gym',
      start_at: at(19, 18),
      due_at: at(19, 19),
    }
    const withGhost = blocksOn(data, [ghost], scopeAll, at(19), NOW)
    expect(daySummary(data, withGhost, scopeAll, at(19), NOW).plannedMs).toBe(s.plannedMs)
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
    const r = { ...rec('gym'), rule: { ...rule, trigger: 'complete', members: ['prev'] } }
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

describe('today timeline', () => {
  const day = new Date(2026, 11, 19).getTime()
  const t = (h: number, m = 0) => new Date(2026, 11, 19, h, m).getTime()
  const PX = 48
  const blk = (sh: number, sm: number, eh: number, em: number) => ({
    start: t(sh, sm),
    end: t(eh, em),
  })

  it('positions a block by its start on the whole day and sizes it by its duration', () => {
    const [p] = placeBlocks([blk(7, 0, 7, 30)], day, PX)
    expect(p).toMatchObject({ top: 7 * PX, height: PX / 2, col: 0, cols: 1 })
    const [q] = placeBlocks([blk(9, 30, 11, 0)], day, PX)
    expect(q!.top).toBeCloseTo(9.5 * PX)
    expect(q!.height).toBeCloseTo(1.5 * PX)
  })

  it('never draws a block shorter than 18px', () => {
    expect(MIN_BLOCK_PX).toBe(18)
    expect(placeBlocks([blk(8, 0, 8, 5)], day, PX)[0]!.height).toBe(MIN_BLOCK_PX)
  })

  it('puts overlapping blocks side by side and lets later ones reuse columns', () => {
    const p = placeBlocks([blk(9, 0, 10, 0), blk(9, 30, 10, 30), blk(10, 0, 11, 0)], day, PX)
    expect(p.map((x) => [x.col, x.cols])).toEqual([
      [0, 2],
      [1, 2],
      [0, 2],
    ])
    expect(placeBlocks([blk(12, 0, 13, 0)], day, PX)[0]).toMatchObject({ col: 0, cols: 1 })
  })

  it('splits columns when the 18px minimum height reaches the next block', () => {
    // 5 minutes is 4px at 48px/h, drawn 18px: that reaches 9:22, so 9:15 shares the width.
    const p = placeBlocks([blk(9, 0, 9, 5), blk(9, 15, 10, 0)], day, PX)
    expect(p.map((x) => [x.col, x.cols])).toEqual([
      [0, 2],
      [1, 2],
    ])
    const far = placeBlocks([blk(9, 0, 9, 5), blk(9, 30, 10, 0)], day, PX)
    expect(far.map((x) => x.cols)).toEqual([1, 1])
  })

  it('places the now line on the same scale, and nowhere outside the day', () => {
    expect(timeTop(t(0, 0), day, PX)).toBe(0)
    expect(timeTop(t(12, 30), day, PX)).toBeCloseTo(12.5 * PX)
    expect(timeTop(day - 1, day, PX)).toBeNull()
    expect(timeTop(day + 86_400_000, day, PX)).toBeNull()
  })

  it('shows tracked time as a share of the planned block, at most all of it', () => {
    const b = (trackedMs: number) => ({ ...blk(9, 0, 10, 0), trackedMs })
    expect(trackedShare(b(15 * 60_000))).toBe(0.25)
    expect(trackedShare(b(3 * H))).toBe(1)
    expect(trackedShare(b(0))).toBe(0)
  })
})

describe('timeline helpers', () => {
  const day = new Date(2026, 11, 18).getTime() // a Friday
  const work = { days: [1, 2, 3, 4, 5], start: 420, end: 1080 }
  it('shades what is outside working time', () => {
    expect(shadedRanges(work, day)).toEqual([
      { fromMin: 0, toMin: 420 },
      { fromMin: 1080, toMin: 1440 },
    ])
    const sat = new Date(2026, 11, 19).getTime()
    expect(shadedRanges(work, sat)).toEqual([{ fromMin: 0, toMin: 1440 }])
  })
  it('marks the two working boundaries, and none on a day off', () => {
    expect(gutterLabels(work, day).filter((l) => l.strong)).toEqual([
      { min: 420, strong: true },
      { min: 1080, strong: true },
    ])
    expect(gutterLabels(work, day)).toHaveLength(24)
    const sat = new Date(2026, 11, 19).getTime()
    expect(gutterLabels(work, sat).some((l) => l.strong)).toBe(false)
  })
  it('labels a boundary between hours and drops the hour label it would touch', () => {
    const half = { days: [1, 2, 3, 4, 5], start: 510, end: 1080 }
    const labels = gutterLabels(half, day)
    expect(labels.find((l) => l.min === 510)).toEqual({ min: 510, strong: true })
    expect(labels.some((l) => l.min === 480 || l.min === 540)).toBe(false)
    expect(labels.some((l) => l.min === 420)).toBe(true)
  })
  it('titles the page with the weekday, day and month in the Settings zone', () => {
    expect(todayTitle(new Date(2026, 11, 19, 10).getTime())).toBe('Today · Sat 19 Dec')
    // 23:30 UTC on the 18th is already the 19th in Madrid.
    expect(todayTitle(Date.UTC(2026, 11, 18, 23, 30))).toBe('Today · Sat 19 Dec')
  })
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
    expect(routines(data, scopeAll, NOW, 0)[0]).toMatchObject({ done: 1, total: 1 }) // Sun 13
  })
})

describe('tracked spans on the timeline', () => {
  it('clips entries to the day, runs the timer to now and keeps the filter', () => {
    const day = at(19, 0)
    const e = (id: string, item: string | null, s: number, end: number | null) =>
      ({ id, item_id: item, start_at: s, end_at: end, deleted_at: null }) as TimeEntry
    const items = [
      { id: 'a', container_id: 'wl', name: 'WH' },
      { id: 'b', container_id: 'other', name: 'AI' },
    ]
    const keeps = { keeps: (c: string) => c === 'wl' }
    const out = trackedSpans(
      [
        e('1', 'a', at(18, 23), at(19, 1)),
        e('2', 'b', at(19, 9), at(19, 10)),
        e('3', null, at(19, 11), at(19, 12)),
        e('4', 'a', at(19, 13), null),
      ],
      items,
      keeps,
      day,
      at(19, 14),
    )
    expect(out.map((s) => [s.key, s.start, s.end])).toEqual([
      ['1', day, at(19, 1)],
      ['3', at(19, 11), at(19, 12)],
      ['4', at(19, 13), at(19, 14)],
    ])
  })
})
