import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setZone } from './zone'
import {
  dateMatches,
  relRange,
  describe as describeFilter,
  filterFields,
  activeCount,
  isComplete,
  matches,
  matchesAll,
  newFilter,
  OPS,
  uiOp,
  withOp,
  type Filter,
} from './listFilter'
import type { StatusRow } from './status'
import type { FieldDef, Item } from './types'
import { withRollups, type Data } from './views'

const item = (id: string, extra: Partial<Item> = {}): Item => ({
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

const statusRows: StatusRow[] = [
  { container_id: 'l', name: 'to do', color: null, type: 'open', position: 0, deleted_at: null },
  { container_id: 'l', name: 'review', color: null, type: 'custom', position: 1, deleted_at: null },
  { container_id: 'l', name: 'done', color: null, type: 'closed', position: 2, deleted_at: null },
]
const def = (id: string, type: string, config: unknown = {}) =>
  ({ id, name: id.toUpperCase(), type, config }) as FieldDef
const defs = [
  def('n', 'number'),
  def('price', 'formula', { formula: 'ROUND(TASK_TIME_TRACKED_HOURS * 50, 0)' }),
  def('t', 'short_text'),
  def('c', 'checkbox'),
  def('dd', 'drop_down', {
    options: [
      { id: 'a', name: 'Alpha', orderindex: 0 },
      { id: 'b', name: 'Beta', orderindex: 1 },
    ],
  }),
  def('lb', 'labels', {
    options: [
      { id: 'x', label: 'X' },
      { id: 'y', label: 'Y' },
    ],
  }),
  def('d', 'date'),
]
const NOW = new Date(2026, 11, 16, 12).getTime() // Wednesday
const day = (d: number) => new Date(2026, 11, d, 9).getTime()

const items = [
  item('a', { start_at: day(16), due_at: day(14), status: 'in_progress', source_status: 'review' }),
  item('b', { start_at: day(21), status: 'complete', source_status: 'done' }),
  item('c', { parent_item_id: 'a' }),
]
const values = new Map<string, unknown>([
  ['a|n', 5],
  ['b|n', 12],
  ['a|t', 'Fix the Backup'],
  ['b|t', 'Docs'],
  ['a|c', true],
  ['a|dd', 1],
  ['b|dd', 0],
  ['a|lb', ['x', 'y']],
  ['b|lb', ['y']],
  ['a|d', day(16)],
])
const tracked = new Map([
  ['a', 3_600_000],
  ['c', 3_600_000],
])
const data: Data = withRollups(
  { values, defs: new Map(defs.map((x) => [x.id, x])), tracked },
  items,
)
const pass = (f: Filter) =>
  items.filter((i) => matches(i, f, data, { now: NOW, statusRows })).map((i) => i.id)

describe('filter operators per field type', () => {
  it('status: is and is not, by name or by closed type', () => {
    expect(pass({ field: 'status', op: 'EQ', values: ['review'] })).toEqual(['a'])
    expect(pass({ field: 'status', op: 'NOT', values: ['review'] })).toEqual(['b', 'c'])
    expect(pass({ field: 'status', op: 'EQ', values: [{ type: 'closed' }] })).toEqual(['b'])
  })

  it('dates: relative ranges, before/after/on and set', () => {
    const on = (op: string, date?: number) =>
      pass({ field: 'startDate', op: 'EQ', values: [{ op, date }] })
    expect(on('today')).toEqual(['a'])
    expect(on('thisweek')).toEqual(['a'])
    expect(on('next7')).toEqual(['a', 'b'])
    expect(on('before', day(17))).toEqual(['a'])
    expect(on('after', day(16))).toEqual(['b'])
    expect(on('on', day(21))).toEqual(['b'])
    expect(pass({ field: 'dueDate', op: 'EQ', values: [{ op: 'overdue' }] })).toEqual(['a'])
    expect(pass({ field: 'dueDate', op: 'IS NOT SET', values: [] })).toEqual(['b', 'c'])
    expect(pass({ field: 'cf:d', op: 'EQ', values: [{ op: 'today' }] })).toEqual(['a'])
  })

  it('durations compare the rolled-up time of a parent', () => {
    expect(pass({ field: 'timeLogged', op: 'GT', values: [3_600_000, '1h'] })).toEqual(['a'])
    expect(pass({ field: 'timeLogged', op: 'IS NOT SET', values: [] })).toEqual(['b'])
  })

  it('numbers and formulas: comparisons and emptiness', () => {
    expect(pass({ field: 'cf:n', op: 'GT', values: [5] })).toEqual(['b'])
    expect(pass({ field: 'cf:n', op: 'LTE', values: [5] })).toEqual(['a'])
    expect(pass({ field: 'cf:n', op: 'NOT', values: [5] })).toEqual(['b', 'c'])
    expect(pass({ field: 'cf:n', op: 'IS NOT SET', values: [] })).toEqual(['c'])
    expect(pass({ field: 'cf:price', op: 'EQ', values: [100] })).toEqual(['a'])
  })

  it('text: contains case-insensitively, does not contain, is', () => {
    expect(pass({ field: 'cf:t', op: 'CONTAINS', values: ['backup'] })).toEqual(['a'])
    expect(pass({ field: 'cf:t', op: 'NOT CONTAINS', values: ['backup'] })).toEqual(['b', 'c'])
    expect(pass({ field: 'cf:t', op: 'EQ', values: ['docs'] })).toEqual(['b'])
  })

  it('drop downs, labels and checkboxes', () => {
    expect(pass({ field: 'cf:dd', op: 'EQ', values: ['b'] })).toEqual(['a'])
    expect(pass({ field: 'cf:dd', op: 'NOT', values: ['b'] })).toEqual(['b', 'c'])
    expect(pass({ field: 'cf:lb', op: 'ALL', values: ['x', 'y'] })).toEqual(['a'])
    expect(pass({ field: 'cf:lb', op: 'ANY', values: ['y'] })).toEqual(['a', 'b'])
    expect(pass({ field: 'cf:lb', op: 'NOT', values: ['x'] })).toEqual(['b', 'c'])
    expect(pass({ field: 'cf:c', op: 'CHECKED', values: [] })).toEqual(['a'])
    expect(pass({ field: 'cf:c', op: 'UNCHECKED', values: [] })).toEqual(['b', 'c'])
  })

  it('lets incomplete rows and unknown fields pass', () => {
    expect(pass({ field: 'cf:n', op: 'GT', values: [] })).toEqual(['a', 'b', 'c'])
    expect(pass({ field: 'location', op: 'EQ', values: [{ id: 'x' }] })).toEqual(['a', 'b', 'c'])
  })
})

describe('operators and values of the filter builder (screens §4)', () => {
  const labels = (k: keyof typeof OPS) => OPS[k].map((o) => o.label)
  it('offers the operators of each type', () => {
    const set = ['is set', 'is not set']
    expect(labels('status')).toEqual(['is any of', 'is none of', ...set])
    expect(labels('drop_down')).toEqual(['is any of', 'is none of', ...set])
    expect(labels('labels')).toEqual(['has any of', 'has all of', 'has none of', ...set])
    expect(labels('number')).toEqual(['=', '≠', '>', '≥', '<', '≤', ...set])
    expect(labels('duration')).toEqual(['=', '≠', '>', '≥', '<', '≤', ...set])
    expect(labels('date')).toEqual(['is', 'before', 'after', 'between', ...set])
    expect(labels('text')).toEqual(['contains', 'does not contain', 'is', ...set])
    expect(labels('checkbox')).toEqual(['is checked', 'is not checked'])
  })
  it('reads imported relative date filters as "is"', () => {
    expect(uiOp({ field: 'dueDate', op: 'EQ', values: [{ op: 'thisweek' }] }, 'date')).toBe('is')
    expect(uiOp({ field: 'dueDate', op: 'EQ', values: [{ op: 'overdue' }] }, 'date')).toBe('before')
  })
  it('matches relative and exact dates with is, before and after', () => {
    const on = (op: string, v: Record<string, unknown>) =>
      pass({ field: 'startDate', op: 'EQ', values: [{ op, ...v }] })
    expect(on('is', { rel: 'today' })).toEqual(['a'])
    expect(on('is', { rel: 'nextweek' })).toEqual(['b'])
    expect(on('is', { rel: 'lastweek' })).toEqual([])
    expect(on('before', { rel: 'tomorrow' })).toEqual(['a'])
    expect(on('after', { rel: 'thisweek' })).toEqual(['b'])
    expect(on('is', { rel: 'lastmonth' })).toEqual([])
    expect(on('is', { date: day(21) })).toEqual(['b'])
    expect(on('before', { date: day(17) })).toEqual(['a'])
  })
  it('compares durations with = and ≤', () => {
    expect(pass({ field: 'timeLogged', op: 'EQ', values: [7_200_000] })).toEqual(['a'])
    expect(pass({ field: 'timeLogged', op: 'LTE', values: [3_600_000] })).toEqual(['b', 'c'])
  })
  it('combines rows with And or Or and one nested group', () => {
    const big: Filter = { field: 'cf:n', op: 'GT', values: [10] }
    const review: Filter = { field: 'status', op: 'EQ', values: ['review'] }
    const text: Filter = { field: 'cf:t', op: 'CONTAINS', values: ['docs'] }
    const all = (fs: Filter[], op: 'AND' | 'OR') =>
      items.filter((i) => matchesAll(i, fs, op, data, { now: NOW, statusRows })).map((i) => i.id)
    expect(all([big, review], 'AND')).toEqual([])
    expect(all([big, review], 'OR')).toEqual(['a', 'b'])
    const group: Filter = { field: '__group', op: 'AND', values: [big, text] }
    expect(all([review, group], 'OR')).toEqual(['a', 'b'])
    expect(all([review, group], 'AND')).toEqual([])
    const empty: Filter = { field: 'status', op: 'EQ', values: [] }
    const half: Filter = { field: '__group', op: 'OR', values: [big, empty] }
    expect(activeCount([review, empty, half], data)).toBe(2)
  })
})

describe('the task name filter', () => {
  it('matches names case-insensitively', () => {
    const f = filterFields([]).find((x) => x.field === 'name')!
    expect(f.kind).toBe('text')
    expect(pass({ field: 'name', op: 'CONTAINS', values: ['B'] })).toEqual(['b'])
    expect(pass({ field: 'name', op: 'NOT CONTAINS', values: ['b'] })).toEqual(['a', 'c'])
  })
})

describe('the filter builder model', () => {
  const fields = filterFields(defs)
  const field = (f: string) => fields.find((x) => x.field === f)!

  it('offers built-in fields first, then supported custom fields by name', () => {
    expect(fields.slice(0, 3).map((f) => f.label)).toEqual(['Status', 'Start date', 'Due date'])
    expect(fields.map((f) => f.field)).toContain('cf:lb')
    expect(field('cf:price').kind).toBe('number')
  })

  it('starts a row with the first operator and switches date operators in ClickUp shape', () => {
    const f = newFilter(field('dueDate'))
    expect(f).toEqual({ field: 'dueDate', op: 'EQ', values: [{ op: 'is', rel: 'today' }] })
    expect(isComplete(f, 'date')).toBe(true)
    const before = withOp(f, 'date', 'before')
    expect(before.values).toEqual([{ op: 'before', rel: 'today' }])
    const between = withOp(f, 'date', 'ra')
    expect(isComplete(between, 'date')).toBe(false)
    expect(withOp(before, 'date', 'IS SET')).toEqual({ field: 'dueDate', op: 'IS SET', values: [] })
  })

  it('keeps values across operators that take the same kind of value', () => {
    const f: Filter = { field: 'cf:dd', op: 'EQ', values: ['a'] }
    expect(withOp(f, 'drop_down', 'NOT').values).toEqual(['a'])
    expect(withOp(f, 'drop_down', 'IS SET').values).toEqual([])
  })

  it('describes filters for chips', () => {
    expect(describeFilter({ field: 'cf:dd', op: 'EQ', values: ['a', 'b'] }, field('cf:dd'))).toBe(
      'DD is any of Alpha, Beta',
    )
    expect(
      describeFilter({ field: 'dueDate', op: 'EQ', values: [{ op: 'today' }] }, field('dueDate')),
    ).toBe('Due date is Today')
    expect(
      describeFilter({ field: 'timeLogged', op: 'GT', values: [5_400_000] }, field('timeLogged')),
    ).toBe('Time tracked > 1h 30m')
  })
})

describe('date filter day boundaries', () => {
  const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } })
    .process.env
  let tz: string | undefined
  beforeAll(() => {
    tz = env.TZ
    env.TZ = 'Europe/Madrid'
  })
  afterAll(() => {
    env.TZ = tz
  })
  const at = (m: number, d: number, h: number, min = 0) => new Date(2026, m, d, h, min).getTime()

  it('uses the next local midnight on daylight saving days', () => {
    const spring = { op: 'on', date: at(2, 29, 12) }
    expect(dateMatches(at(2, 30, 0, 30), spring, at(2, 1, 12))).toBe(false)
    expect(dateMatches(at(2, 29, 23, 30), spring, at(2, 1, 12))).toBe(true)
    const autumn = { op: 'on', date: at(9, 25, 12) }
    expect(dateMatches(at(9, 25, 23, 30), autumn, at(2, 1, 12))).toBe(true)
    expect(dateMatches(at(9, 26, 0, 30), { op: 'after', date: at(9, 25, 12) }, 0)).toBe(true)
    expect(dateMatches(at(9, 25, 23, 30), { op: 'after', date: at(9, 25, 12) }, 0)).toBe(false)
  })

  it('starts "This week" on the chosen week start', () => {
    const wed = at(11, 16, 12)
    const sun = at(11, 13, 9)
    expect(dateMatches(sun, { op: 'thisweek' }, wed)).toBe(false)
    expect(dateMatches(sun, { op: 'thisweek' }, wed, 0)).toBe(true)
    expect(dateMatches(at(11, 20, 9), { op: 'thisweek' }, wed, 0)).toBe(false)
    expect(dateMatches(at(11, 20, 9), { op: 'thisweek' }, wed, 1)).toBe(true)
  })
})

describe('imported ClickUp date and status filters', () => {
  const fields = filterFields([])
  const field = (f: string) => fields.find((x) => x.field === f)!
  const at = (y: number, m: number, d: number, h = 0) => new Date(y, m, d, h).getTime()
  // Built per test: an earlier block changes the time zone after this one is collected.
  const range2024 = () => ({
    op: 'ra',
    startDate: at(2024, 0, 1),
    dueDate: at(2024, 11, 31),
    startDateTime: false,
    dueDateTime: false,
  })

  it('reads a date range as whole days, the last day included', () => {
    const year2024 = range2024()
    expect(dateMatches(at(2024, 11, 31, 18), year2024, 0)).toBe(true)
    expect(dateMatches(at(2024, 0, 1, 7), year2024, 0)).toBe(true)
    expect(dateMatches(at(2025, 0, 1, 7), year2024, 0)).toBe(false)
  })

  it('describes ranges, "next X years" and status groups in words', () => {
    const due = (v: object) =>
      describeFilter({ field: 'dueDate', op: 'EQ', values: [v] }, field('dueDate'))
    const year2024 = range2024()
    expect(due(year2024)).toBe('Due date between 2024-01-01 and 2024-12-31')
    expect(due({ op: 'nextXYears', x: 1 })).toBe('Due date is in the next 1 year')
    expect(due({ op: 'nextXYears', x: 2 })).toBe('Due date is in the next 2 years')
    expect(due({ op: 'thismonth' })).toBe('Due date is This month')
    const status = (t: string) =>
      describeFilter({ field: 'status', op: 'EQ', values: [{ type: t }] }, field('status'))
    expect(status('closed')).toBe('Status is any of closed')
    expect(status('active')).toBe('Status is any of active')
    expect(isComplete({ field: 'dueDate', op: 'EQ', values: [year2024] }, 'date')).toBe(true)
  })

  it('matches status groups by the ClickUp status type: done is not closed', () => {
    const rows: StatusRow[] = [
      {
        container_id: 'g',
        name: 'to do',
        color: null,
        type: 'open',
        position: 0,
        deleted_at: null,
      },
      {
        container_id: 'g',
        name: 'cancelled',
        color: null,
        type: 'done',
        position: 1,
        deleted_at: null,
      },
      {
        container_id: 'g',
        name: 'complete',
        color: null,
        type: 'closed',
        position: 2,
        deleted_at: null,
      },
    ]
    const gym = [
      item('open', { container_id: 'g', source_status: 'to do' }),
      item('skip', { container_id: 'g', status: 'cancelled', source_status: 'cancelled' }),
      item('done', { container_id: 'g', status: 'complete', source_status: 'complete' }),
    ]
    const hit = (t: string) =>
      gym
        .filter((i) =>
          matches(i, { field: 'status', op: 'EQ', values: [{ type: t }] }, data, {
            now: NOW,
            statusRows: rows,
          }),
        )
        .map((i) => i.id)
    expect(hit('closed')).toEqual(['done'])
    expect(hit('active')).toEqual(['open', 'skip'])
  })
})

describe('date filters in the Settings time zone', () => {
  // Madrid is already on Tue 29 at LATE (New York is not); at EVENING Kolkata is, not Madrid.
  const LATE = Date.UTC(2026, 11, 28, 23, 30)
  const EVENING = Date.UTC(2026, 11, 28, 20, 0)
  beforeEach(() => setZone('Europe/Madrid'))
  afterEach(() => setZone(null))

  it('takes relative ranges from the zone day', () => {
    const dec29 = [Date.UTC(2026, 11, 28, 23), Date.UTC(2026, 11, 29, 23)]
    const dec28 = [Date.UTC(2026, 11, 27, 23), Date.UTC(2026, 11, 28, 23)]
    expect(relRange('today', LATE)).toEqual(dec29)
    expect(relRange('today', EVENING)).toEqual(dec28)
    // Sun 3 Jan in New York is already Monday in Madrid; Mon 4 in Kolkata is still Sunday.
    expect(relRange('thisweek', Date.UTC(2027, 0, 3, 23, 30))).toEqual([
      Date.UTC(2027, 0, 3, 23),
      Date.UTC(2027, 0, 10, 23),
    ])
    expect(relRange('thisweek', Date.UTC(2027, 0, 3, 20))).toEqual([
      Date.UTC(2026, 11, 27, 23),
      Date.UTC(2027, 0, 3, 23),
    ])
    expect(relRange('thismonth', Date.UTC(2026, 11, 31, 23, 30))).toEqual([
      Date.UTC(2026, 11, 31, 23),
      Date.UTC(2027, 0, 31, 23),
    ])
  })
  it('ends months, weeks and years on zone midnights', () => {
    const mid = Date.UTC(2026, 11, 15, 12)
    const month = { op: 'thismonth' }
    expect(dateMatches(Date.UTC(2026, 10, 30, 23, 30), month, mid)).toBe(true)
    expect(dateMatches(Date.UTC(2026, 10, 30, 20), month, mid)).toBe(false)
    const week = { op: 'thisweek' }
    expect(dateMatches(Date.UTC(2027, 0, 3, 23, 30), week, Date.UTC(2027, 0, 5, 12))).toBe(true)
    expect(dateMatches(Date.UTC(2027, 0, 3, 20), week, Date.UTC(2027, 0, 5, 12))).toBe(false)
    const years = { op: 'nextXYears', x: 1 }
    expect(dateMatches(Date.UTC(2027, 11, 28, 22), years, LATE)).toBe(true)
    expect(dateMatches(Date.UTC(2027, 11, 28, 23), years, LATE)).toBe(false)
    expect(dateMatches(Date.UTC(2027, 11, 27, 23), years, EVENING)).toBe(false)
  })
  it('matches a picked day from its zone midnight to the next', () => {
    const on = { op: 'on', date: LATE }
    expect(dateMatches(Date.UTC(2026, 11, 28, 23), on, 0)).toBe(true)
    expect(dateMatches(Date.UTC(2026, 11, 28, 22, 59), on, 0)).toBe(false)
    expect(dateMatches(Date.UTC(2026, 11, 29, 23), on, 0)).toBe(false)
  })
})

describe('dateMatches with years past the calendar', () => {
  it('matches nothing', () => {
    const now = Date.UTC(2026, 11, 28)
    for (const x of [1e6, -1e6])
      expect(dateMatches(Date.UTC(2027, 0, 1), { op: 'nextXYears', x }, now)).toBe(false)
  })
})
