import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setZone } from './zone'
import {
  bestTarget,
  listMatches,
  wrapIndex,
  recentLists,
  locationRows,
  openFor,
  parseClock,
  parentRows,
  pickableContainers,
  pushRecent,
  quickHint,
  taskHint,
} from './picker'
import { quickPicks } from './dates'
import type { Container } from './types'

const ct = (
  id: string,
  name: string,
  parent: string | null,
  kind: Container['source_kind'],
  extra: Partial<Container> = {},
): Container => ({
  id,
  name,
  parent_id: parent,
  color: null,
  position: 0,
  archived: 0,
  source_kind: kind,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...extra,
})

const tree = [
  ct('w', 'Work', null, 'space', { color: '#111' }),
  ct('w-tb', 'Time Blocking', 'w', 'list', { position: 1 }),
  ct('w-rec', 'Recurring', 'w', 'list', { position: 2 }),
  ct('s', 'Sabbath', null, 'space', { position: 1 }),
  ct('s-next', 'Next', 's', 'folder'),
  ct('s-fn', 'Functions', 's-next', 'list'),
  ct('s-ft', 'Features', 's-next', 'list', { position: 1 }),
  ct('s-hid', 'hidden', 's', 'folder', { hidden: 1, position: 3 }),
  ct('s-hid-tb', 'Time Blocking', 's-hid', 'list'),
  ct('cy', 'Work - CyCy', null, 'space', { archived: 1, position: 2 }),
  ct('cy-f', 'Work', 'cy', 'folder'),
  ct('cy-tb', 'Time Blocking', 'cy-f', 'list'),
  ct('old', 'Timeline', 'w', 'list', { deleted_at: 9, position: 3 }),
]
const names = (q: string, open: string[] = []) =>
  locationRows(tree, q, new Set(open)).map((r) => `${'  '.repeat(r.depth)}${r.container.name}`)

describe('pickableContainers', () => {
  it('leaves out archived, hidden and deleted containers and everything below them', () => {
    expect(pickableContainers(tree).map((c) => c.id)).toEqual([
      'w',
      'w-tb',
      'w-rec',
      's',
      's-next',
      's-fn',
      's-ft',
    ])
  })
})

describe('locationRows', () => {
  it('shows spaces closed, and opens the ones asked for', () => {
    expect(names('')).toEqual(['Work', 'Sabbath'])
    expect(names('', openFor(tree, 's-fn'))).toEqual([
      'Work',
      'Sabbath',
      '  Next',
      '    Functions',
      '    Features',
    ])
  })
  it('keeps the ancestors of a match, never archived or hidden ones', () => {
    expect(names('ti')).toEqual(['Work', '  Time Blocking'])
    expect(names('bl')).toEqual(['Work', '  Time Blocking'])
    expect(names('func')).toEqual(['Sabbath', '  Next', '    Functions'])
    expect(names('unc')).toEqual([])
  })
  it('shows the whole branch of a matching space or folder', () => {
    expect(names('next')).toEqual(['Sabbath', '  Next', '    Functions', '    Features'])
  })
  it('marks lists as targets and Enter picks the best-scoring one', () => {
    const rows = locationRows(tree, 'f', new Set())
    expect(rows.filter((r) => r.target).map((r) => r.container.id)).toEqual(['s-fn', 's-ft'])
    expect(bestTarget(locationRows(tree, 'ti', new Set()))?.container.id).toBe('w-tb')
    expect(bestTarget(locationRows(tree, 'work', new Set()))?.container.id).toBe('w-rec')
  })
  it('colours list icons with their space colour', () => {
    const rows = locationRows(tree, 'ti', new Set())
    expect(rows[1]?.color).toBe('#111')
  })
})

describe('pushRecent', () => {
  it('puts the pick first without duplicates and caps the list', () => {
    expect(pushRecent(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
    expect(pushRecent(['a', 'b'], 'z', 2)).toEqual(['z', 'a'])
  })
})

describe('parentRows', () => {
  const t = (id: string, name: string, status: string, extra = {}) => ({
    id,
    name,
    status,
    parent_item_id: null as string | null,
    start_at: null as number | null,
    due_at: null as number | null,
    position: Number(id.slice(1)),
    ...extra,
  })
  const tasks = [
    t('a1', 'Gym', 'complete'),
    t('a2', 'Gym', 'todo'),
    t('a3', 'Gym session', 'cancelled'),
    t('a4', 'Plan', 'in_progress'),
  ]
  const closed = (s: string) => s === 'complete' || s === 'cancelled'
  const run = (o: Partial<Parameters<typeof parentRows>[1]> = {}) =>
    parentRows(tasks, {
      q: '',
      current: null,
      recents: [],
      showClosed: false,
      isClosed: closed,
      ...o,
    })
  it('hides closed tasks by default and counts them', () => {
    const r = run()
    expect(r.rows.map((x) => x.id)).toEqual(['a2', 'a4'])
    expect(r.hiddenClosed).toBe(2)
  })
  it('shows closed tasks on request, and the current parent always', () => {
    expect(run({ showClosed: true }).rows.map((x) => x.id)).toEqual(['a1', 'a2', 'a3', 'a4'])
    expect(run({ current: 'a1' }).rows.map((x) => x.id)).toEqual(['a1', 'a2', 'a4'])
  })
  it('puts recents first, once, filtered by the query and the closed rule', () => {
    const r = run({ recents: ['a4', 'a1', 'zz', 'a2'] })
    expect(r.recent.map((x) => x.id)).toEqual(['a4', 'a2'])
    expect(r.rows.map((x) => x.id)).toEqual([])
    expect(run({ recents: ['a4', 'a2'], q: 'gy' }).recent.map((x) => x.id)).toEqual(['a2'])
  })
})

describe('taskHint', () => {
  const NOW = new Date(2026, 11, 18, 10, 0).getTime()
  it('tells duplicates apart by date, status and parent', () => {
    const base = { status: 'todo', parent_item_id: null, start_at: null, due_at: null }
    const day = new Date(2026, 11, 21).getTime()
    expect(taskHint({ ...base, due_at: day }, undefined, NOW)).toBe('Mon 21 Dec · TO DO')
    expect(taskHint(base, undefined, NOW)).toBe('No date · TO DO')
    expect(
      taskHint({ ...base, status: 'complete', parent_item_id: 'p', due_at: day }, 'Plan', NOW),
    ).toBe('Subtask of Plan · Mon 21 Dec · COMPLETE')
  })
})

describe('quickHint', () => {
  const NOW = new Date(2026, 11, 18, 16, 56).getTime()
  const hint = (key: string, f: '24h' | '12h' = '24h') =>
    quickHint(
      quickPicks(NOW).find((p) => p.key === key)!,
      f,
    )
  it('names the month of a date', () => {
    expect(hint('2weeks')).toBe('Fri 1 Jan')
    expect(hint('4weeks')).toBe('Fri 15 Jan')
    expect(hint('weekend')).toBe('Sat 19 Dec')
  })
  it('shows the time of Later in the chosen clock', () => {
    expect(hint('later')).toBe('18:55')
    expect(hint('later', '12h')).toBe('6:55 pm')
  })
})

describe('parseClock', () => {
  it('reads 24h and 12h times', () => {
    expect(parseClock('07:00')).toBe(420)
    expect(parseClock('7:15 pm')).toBe(19 * 60 + 15)
    expect(parseClock('11:15 AM')).toBe(11 * 60 + 15)
    expect(parseClock('12:30am')).toBe(30)
    expect(parseClock('12 pm')).toBe(720)
    expect(parseClock('930')).toBe(570)
    expect(parseClock('7')).toBe(420)
  })
  it('rejects other text', () => {
    expect(parseClock('')).toBeNull()
    expect(parseClock('25:00')).toBeNull()
    expect(parseClock('7:61')).toBeNull()
    expect(parseClock('13 pm')).toBeNull()
    expect(parseClock('abc')).toBeNull()
  })
})

describe('listMatches', () => {
  const live = pickableContainers(tree)
  const more = [
    ...live,
    ct('w-tt', 'Time tracking', 'w', 'list', { position: 5 }),
    ct('s-tm', 'Timers', 's', 'list', { position: 5 }),
    ct('w-wk', 'Weekly', 'w', 'list', { position: 6 }),
  ]
  const ids = (q: string, recents: string[] = [], from = more) =>
    listMatches(from, q, recents).map((r) => r.container.id)

  it('is one flat list of matching lists only, never spaces or folders', () => {
    expect(ids('time')).toEqual(['s-tm', 'w-tb', 'w-tt'])
    expect(ids('next')).toEqual(['s-ft', 's-fn'])
    expect(ids('zzz')).toEqual([])
  })
  it('has no duplicates', () => {
    const r = ids('time', ['w-tb', 'w-tb', 's-tm'])
    expect(new Set(r).size).toBe(r.length)
  })
  it('ranks by name match, then recent use, then path', () => {
    expect(ids('time', ['s-tm'])).toEqual(['s-tm', 'w-tb', 'w-tt'])
    expect(ids('t', [])).toEqual(['s-tm', 'w-tb', 'w-tt'])
  })
  it('puts lists matched only by their space or folder name last', () => {
    const r = ids('work')
    expect(r).toEqual(['w-rec', 'w-tb', 'w-tt', 'w-wk'])
    const mixed = [...more, ct('x', 'Work plan', 's', 'list', { position: 9 })]
    expect(ids('work', [], mixed)[0]).toBe('x')
  })
  it('gives each row the path of its space and folder', () => {
    expect(listMatches(more, 'func', []).map((r) => r.path)).toEqual(['Sabbath / Next'])
  })
})

describe('wrapIndex and recentLists', () => {
  it('wraps arrows at both ends', () => {
    expect(wrapIndex(2, 1, 3)).toBe(0)
    expect(wrapIndex(0, -1, 3)).toBe(2)
    expect(wrapIndex(0, 1, 0)).toBe(-1)
  })
  it('offers at most three recent lists that still exist', () => {
    const live = pickableContainers(tree)
    const r = recentLists(live, ['gone', 'w-tb', 's-fn', 'w-rec', 's-ft', 's'], 3)
    expect(r.map((c) => c.id)).toEqual(['w-tb', 's-fn', 'w-rec'])
  })
})

describe('quickHint in the Settings time zone', () => {
  // Madrid is already on Tue 29 at LATE (New York is not); at EVENING Kolkata is, not Madrid.
  const LATE = Date.UTC(2026, 11, 28, 23, 30)
  const EVENING = Date.UTC(2026, 11, 28, 20, 0)
  beforeEach(() => setZone('Europe/Madrid'))
  afterEach(() => setZone(null))

  it('words the day of the pick in the zone', () => {
    const hint = (at: number) => quickHint({ key: 'today', at }, '24h')
    expect(hint(LATE)).toBe('Tue 29 Dec')
    expect(hint(EVENING)).toBe('Mon 28 Dec')
  })
})
