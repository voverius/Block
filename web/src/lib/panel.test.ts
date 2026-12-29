import { describe, expect, it } from 'vitest'
import { recentHits, searchAll } from './panel'
import type { Container, Item } from './types'

const it_ = (id: string, extra: Partial<Item> = {}): Item => ({
  id,
  container_id: 'l',
  parent_item_id: null,
  name: id,
  description: null,
  description_md: null,
  status: 'todo',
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
  ...extra,
})
const ct = (id: string, name: string, parent: string | null = null, extra = {}): Container => ({
  id,
  name,
  parent_id: parent,
  color: null,
  position: 0,
  archived: 0,
  source_kind: null,
  created_at: 1,
  updated_at: 1,
  deleted_at: null,
  ...extra,
})

describe('searchAll', () => {
  const containers = [
    ct('w', 'Work'),
    ct('l', 'Time Blocking', 'w'),
    ct('gone', 'Work old', null, { deleted_at: 1 }),
  ]
  const items = [
    it_('1', { name: 'Gym 2024' }),
    it_('2', { name: 'Write report' }),
    it_('3', { name: 'work plan', deleted_at: 5 }),
    it_('4', { name: 'Workout' }),
  ]
  it('finds tasks and containers, ignoring deleted ones, case-insensitively', () => {
    const r = searchAll('wor', items, containers)
    expect(r.map((x) => `${x.kind}:${x.id}`)).toEqual(['container:w', 'item:4'])
  })
  it('ranks prefix matches before substring matches and matches every word', () => {
    const r = searchAll('report write', items, containers)
    expect(r.map((x) => x.id)).toEqual(['2'])
    expect(searchAll('gym', items, containers)[0]?.label).toBe('Gym 2024')
  })
  it('matches word prefixes only and leaves out archived and hidden locations', () => {
    const cs = [
      ct('s', 'Sabbath'),
      ct('fn', 'Functions', 's'),
      ct('tb', 'Time Blocking', 's'),
      ct('cy', 'CyCy', null, { archived: 1 }),
      ct('cy-tb', 'Time Blocking', 'cy'),
      ct('h', 'hidden', 's', { hidden: 1 }),
      ct('h-l', 'Timeline', 'h'),
    ]
    const tasks = [it_('t1', { name: 'Tidy up', container_id: 'cy-tb' })]
    expect(searchAll('ti', tasks, cs).map((x) => x.id)).toEqual(['tb'])
    expect(searchAll('bl', tasks, cs).map((x) => x.id)).toEqual(['tb'])
    expect(searchAll('unc', tasks, cs)).toEqual([])
  })
  it('returns nothing for an empty query and caps the result', () => {
    expect(searchAll('  ', items, containers)).toEqual([])
    const many = Array.from({ length: 50 }, (_, i) => it_(`m${i}`, { name: `task ${i}` }))
    expect(searchAll('task', many, [ct('l', 'L')], 10)).toHaveLength(10)
  })
  it('groups results by type and labels containers by location', () => {
    const r = searchAll('time', items, containers)
    expect(r[0]).toMatchObject({ group: 'Lists', hint: 'Work' })
    expect(searchAll('wor', items, containers)[0]).toMatchObject({ group: 'Spaces', hint: '' })
    expect(searchAll('write', items, containers)[0]?.group).toBe('Tasks')
  })
  it('folds a series into one result opening its next occurrence', () => {
    const day = 86_400_000
    const now = 100 * day
    const gym = [-2, -1, 1, 2].map((d) =>
      it_(`g${d}`, { name: 'Gym', start_at: now + d * day, due_at: now + d * day + 900_000 }),
    )
    const r = searchAll('gym', gym, containers, 30, now)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ id: 'g1', count: 4, detail: 'Next Tomorrow' })
  })
})

describe('the palette without a query', () => {
  const cs = [ct('w', 'Work'), ct('l', 'Time Blocking', 'w'), ct('a', 'Old', 'w', { archived: 1 })]
  it('lists recent tasks and locations that still exist, newest first, archived left out', () => {
    const items = [
      it_('t', { name: 'Gym' }),
      it_('x', { name: 'Gone', deleted_at: 3 }),
      it_('y', { name: 'Shelved', archived: 1 }),
    ]
    const recent = [
      { kind: 'item' as const, id: 't' },
      { kind: 'container' as const, id: 'a' },
      { kind: 'item' as const, id: 'x' },
      { kind: 'item' as const, id: 'y' },
      { kind: 'container' as const, id: 'l' },
    ]
    expect(recentHits(recent, items, cs).map((h) => `${h.group}:${h.label}`)).toEqual([
      'Tasks:Gym',
      'Lists:Time Blocking',
    ])
  })
  it('lists a series (same name in one list) and a repeated ref once', () => {
    const items = [it_('a', { name: 'Gym' }), it_('b', { name: 'gym ' }), it_('c', { name: 'Run' })]
    const recent = ['a', 'b', 'a', 'c'].map((id) => ({ kind: 'item' as const, id }))
    expect(recentHits(recent, items, cs).map((h) => h.label)).toEqual(['Gym', 'Run'])
  })
  it('leaves archived tasks out of search results', () => {
    const items = [it_('t', { name: 'Tidy', archived: 1 }), it_('u', { name: 'Tidy desk' })]
    const tasks = searchAll('ti', items, cs).filter((h) => h.kind === 'item')
    expect(tasks.map((h) => h.id)).toEqual(['u'])
  })
})
