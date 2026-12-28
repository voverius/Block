import { describe, expect, it } from 'vitest'
import {
  cardData,
  cardKind,
  defaultCards,
  exportRows,
  pairsOf,
  sectionsOf,
  parseConfig,
  periodKey,
  periodTitle,
} from './reportCards'
import type { DateSpec } from './reportRange'
import { buildReport } from './report'
import type { Container, Item, TimeEntry } from './types'

const H = 3_600_000
const range = { from: 0, to: 100 * H }
const NOW = 200 * H

const cont = (id: string, parent: string | null, kind: Container['source_kind'], extra = {}) =>
  ({
    id,
    parent_id: parent,
    name: id,
    color: null,
    position: 0,
    archived: 0,
    source_kind: kind,
    created_at: 0,
    updated_at: 0,
    deleted_at: null,
    ...extra,
  }) as Container
const item = (id: string, container: string, extra: Partial<Item> = {}) =>
  ({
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
    position: 0,
    archived: 0,
    closed_at: null,
    done_at: null,
    created_at: 0,
    updated_at: 0,
    deleted_at: null,
    ...extra,
  }) as Item
const entry = (
  id: string,
  it: string | null,
  s: number,
  e: number | null,
  d: string | null = null,
) =>
  ({
    id,
    item_id: it,
    start_at: s,
    end_at: e,
    duration_ms: null,
    description: d,
    billable: 0,
    source: null,
    created_at: 0,
    updated_at: 0,
    deleted_at: null,
  }) as TimeEntry

const containers = [
  cont('Work', null, 'space'),
  cont('Rel', 'Work', 'folder'),
  cont('Hid', 'Work', 'folder', { hidden: 1 }),
  cont('Coding', 'Rel', 'list'),
  cont('Mgmt', 'Hid', 'list'),
  cont('Home', null, 'space'),
  cont('Gym', 'Home', 'list'),
]
const items = [
  item('a', 'Coding', { start_at: 1 * H, due_at: 3 * H }),
  item('sub', 'Coding', { parent_item_id: 'a' }),
  item('b', 'Mgmt'),
  item('g', 'Gym', { start_at: 5 * H, due_at: 6 * H }),
  item('gone', 'Gym', { deleted_at: 1 }),
]
const entries = [
  entry('e1', 'a', 1 * H, 2 * H, 'first'),
  entry('e2', 'sub', 2 * H, 4 * H),
  entry('e3', 'b', 10 * H, 11 * H),
  entry('e4', 'g', 20 * H, 20 * H + 1800_000),
  entry('e5', null, 30 * H, 31 * H),
  entry('e6', 'gone', 40 * H, 41 * H),
  entry('e7', 'a', 99 * H, 120 * H),
]
const data = { containers, items, entries }
const row = <T extends { name: string }>(rows: T[], name: string): T =>
  rows.find((r) => r.name === name)!

describe('card data', () => {
  it('Overall drills space, folder, list, task; totals equal the report tree', () => {
    const out = cardData(data, range, 'overall', NOW)
    expect(out.rows.map((r) => [r.name, r.trackedMs / H])).toEqual([
      ['Work', 5],
      ['No task', 2],
      ['Home', 0.5],
    ])
    const tree = buildReport(data, range, NOW)
    expect(out.trackedMs).toBe(tree.reduce((a, n) => a + n.trackedMs, 0))
    const work = row(out.rows, 'Work')
    expect(work).toMatchObject({ spaceId: 'Work', kind: 'space' })
    // The hidden folder is skipped: its list sits under the space.
    expect(work.children.map((c) => [c.name, c.kind])).toEqual([
      ['Rel', 'folder'],
      ['Mgmt', 'list'],
    ])
    const coding = row(row(work.children, 'Rel').children, 'Coding')
    expect(coding.children.map((c) => [c.name, c.trackedMs / H])).toEqual([
      ['a', 2],
      ['sub', 2],
    ])
    expect(row(coding.children, 'a').children).toEqual([])
    expect(row(out.rows, 'Home').children.map((c) => c.name)).toEqual(['Gym'])
    expect(row(out.rows, 'No task').children).toEqual([])
  })
  it('By Project lists lists with their path and drills to tasks only', () => {
    const out = cardData(data, range, 'project', NOW)
    expect(row(out.rows, 'Coding')).toMatchObject({ path: 'Work / Rel', trackedMs: 4 * H })
    expect(row(out.rows, 'Mgmt')).toMatchObject({ path: 'Work' })
    expect(row(out.rows, 'Gym')).toMatchObject({ path: 'Home', kind: 'list' })
    expect(row(out.rows, 'Coding').children.every((c) => c.children.length === 0)).toBe(true)
    expect(out.trackedMs).toBe(cardData(data, range, 'overall', NOW).trackedMs)
  })
  it('is empty for a range without time and drops deleted entries', () => {
    const empty = cardData(data, { from: 500 * H, to: 600 * H }, 'project', NOW)
    expect(empty).toEqual({ rows: [], trackedMs: 0 })
    const del = [{ ...entries[2]!, deleted_at: 5 }]
    expect(cardData({ ...data, entries: del }, range, 'project', NOW).trackedMs).toBe(0)
  })
  it('exports the visible rows, expanded ones included', () => {
    const out = cardData(data, range, 'project', NOW)
    const lines = exportRows(out.rows, (id) => id === 'g:Coding')
    expect(lines.map((l) => [l[0], l[1]])).toContainEqual([1, 'sub'])
    expect(lines.find((l) => l[1] === 'Coding')).toEqual([0, 'Coding', 'Work / Rel', '4h', 4])
  })
})

const preset = (p: string) => ({ kind: 'preset', preset: p }) as DateSpec
const year = (y: number): DateSpec => ({ kind: 'range', from: `${y}-01-01`, to: `${y}-12-31` })

describe('periods', () => {
  it('names a period by what it covers', () => {
    expect(periodTitle(preset('month'), 'iso')).toBe('This Month')
    expect(periodTitle(preset('lastWeek'), 'iso')).toBe('Last Week')
    expect(periodTitle(year(2026), 'iso')).toBe('2026')
    const custom: DateSpec = { kind: 'range', from: '2026-03-05', to: '2026-04-01' }
    expect(periodTitle(custom, 'dmy')).toBe('05/03/2026 – 01/04/2026')
  })
  it('tells Overall from By Project by the stored grouping', () => {
    expect(cardKind(parseConfig({ levels: ['space', 'task'] }))).toBe('overall')
    expect(cardKind(parseConfig({ levels: ['list', 'task'] }))).toBe('project')
    expect(cardKind(parseConfig(null))).toBe('project')
  })
  it('pairs cards by period in the fixed order, Overall first', () => {
    const card = (id: string, date: DateSpec, l1: string, position = 0) => ({
      id,
      title: id,
      position,
      config: { levels: [l1, 'task'], date },
      created_at: 0,
      updated_at: 0,
      deleted_at: null,
    })
    const custom: DateSpec = { kind: 'range', from: '2026-03-05', to: '2026-04-01' }
    const older: DateSpec = { kind: 'range', from: '2025-03-05', to: '2025-04-01' }
    const cards = [
      card('y24p', year(2024), 'list'),
      card('wo', preset('week'), 'space'),
      card('wp', preset('week'), 'list'),
      card('y26o', year(2026), 'space'),
      card('mo', preset('month'), 'space', 9),
      card('mp', preset('month'), 'list', 1),
      card('lmo', preset('lastMonth'), 'space'),
      card('old', older, 'space'),
      card('new', custom, 'list'),
      card('lwo', preset('lastWeek'), 'space'),
      card('gone', preset('lastYear'), 'space'),
    ]
    cards[10]!.deleted_at = 1 as never
    const pairs = pairsOf(cards)
    expect(pairs.map((p) => p.title)).toEqual([
      'This Month',
      'This Week',
      'Last Month',
      'Last Week',
      '2026',
      '2024',
      '2026-03-05 – 2026-04-01',
      '2025-03-05 – 2025-04-01',
    ])
    expect(pairs[0]!.cards.map((c) => c.id)).toEqual(['mo', 'mp'])
    expect(pairs[2]!.cards.map((c) => c.id)).toEqual(['lmo'])
    expect(periodKey(preset('month'))).toBe(pairs[0]!.key)
  })
})

describe('card config', () => {
  it('repairs broken values', () => {
    expect(parseConfig(null)).toMatchObject({ levels: ['list', 'task'] })
    expect(parseConfig({ levels: ['nope'], date: { kind: 'range', from: 'x', to: 'y' } })).toEqual(
      parseConfig(null),
    )
  })
  it('seeds ClickUp default card set in order with stable ids', () => {
    const cards = defaultCards()
    expect(cards.map((c) => c.title).slice(0, 6)).toEqual([
      'This Month - Overall',
      'This Month - By Project',
      'This Week - Overall',
      'This Week - By Project',
      'Last Month - Overall',
      'Last Month - By Project',
    ])
    expect(cards).toHaveLength(20)
    expect(cards.at(-1)!.title).toBe('2021 - By Project')
    expect(cards[8]!.config.date).toEqual({ kind: 'range', from: '2026-01-01', to: '2026-12-31' })
    expect(new Set(cards.map((c) => c.id)).size).toBe(20)
    expect(defaultCards()[0]!.id).toBe(cards[0]!.id)
  })
})

describe('sections', () => {
  const card = (id: string, date: DateSpec, l1 = 'space', deleted = false) => ({
    id,
    title: id,
    position: 0,
    config: { levels: [l1, 'task'], date },
    created_at: 0,
    updated_at: 0,
    deleted_at: deleted ? 5 : null,
  })
  const at = (iso: string) => Date.parse(iso)
  const titles = (cards: ReturnType<typeof card>[], iso: string) =>
    sectionsOf(cards as never, at(iso), 'Europe/Madrid', 'iso').map((s) => s.title)
  const defaults = [
    card('m', preset('month')),
    card('w', preset('week')),
    card('lm', preset('lastMonth')),
    card('lw', preset('lastWeek')),
    ...[2026, 2025, 2021].map((y) => card(`y${y}`, year(y))),
  ]

  it('orders periods, current year first among the years', () => {
    expect(titles(defaults, '2026-12-22T10:00:00Z')).toEqual([
      'This Month',
      'This Week',
      'Last Month',
      'Last Week',
      '2026',
      '2025',
      '2021',
    ])
  })
  it('rolls over: on 1 January 2027 the top year is 2027 and 2026 has its own section', () => {
    const s = sectionsOf(defaults as never, at('2027-01-01T00:00:00Z'), 'Europe/Madrid', 'iso')
    const years = s.filter((x) => /^\d{4}$/.test(x.title))
    expect(years.map((x) => x.title)).toEqual(['2027', '2026', '2025', '2021'])
    expect(years.map((x) => x.current)).toEqual([true, false, false, false])
    expect(s.map((x) => x.title).indexOf('2027')).toBe(4)
  })
  it('uses the Settings time zone for the year', () => {
    const t = '2026-12-31T23:30:00Z'
    expect(sectionsOf([], at(t), 'Europe/Madrid', 'iso')[0]!.title).toBe('2027')
    expect(sectionsOf([], at(t), 'UTC', 'iso')[0]!.title).toBe('2026')
  })
  it('always has the current year and every year since 2026, even without cards', () => {
    expect(titles([], '2028-06-01T00:00:00Z')).toEqual(['2028', '2027', '2026'])
    expect(titles([], '2026-06-01T00:00:00Z')).toEqual(['2026'])
  })
  it('merges This Year, Last Year and the stored year range, so no year appears twice', () => {
    const cards = [
      card('ty', preset('year')),
      card('tyP', preset('year'), 'list'),
      card('y26', year(2026)),
      card('ly', preset('lastYear')),
      card('y25', year(2025)),
    ]
    const s = sectionsOf(cards as never, at('2026-12-22T00:00:00Z'), 'Europe/Madrid', 'iso')
    expect(s.map((x) => x.title)).toEqual(['2026', '2025'])
    expect(s[0]!.cards.map((c) => c.id)).toEqual(['ty', 'tyP'])
    expect(s[0]!.keys).toHaveLength(2)
  })
  it('hides an auto year the owner removed, but never the current year', () => {
    const removed = [card('a', year(2027), 'space', true), card('b', year(2028), 'space', true)]
    expect(titles(removed, '2028-06-01T00:00:00Z')).toEqual(['2028', '2026'])
  })
  it('ignores stored years in the future and puts custom ranges last', () => {
    const custom: DateSpec = { kind: 'range', from: '2026-03-05', to: '2026-04-01' }
    const cards = [card('f', year(2030)), card('c', custom), card('t', preset('today'))]
    expect(titles(cards, '2026-12-22T00:00:00Z')).toEqual([
      '2026',
      'Today',
      '2026-03-05 – 2026-04-01',
    ])
  })
})
