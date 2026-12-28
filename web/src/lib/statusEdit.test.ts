import { describe, expect, it } from 'vitest'
import {
  behaviourOf,
  itemsInSet,
  occupancy,
  planItems,
  typeOf,
  validateStatuses,
  type Draft,
} from './statusEdit'

const d = (name: string, type: string, color = '#6E6E6E'): Draft => ({
  id: name,
  name,
  color,
  type,
})
const set = [
  d('to do', 'open'),
  d('in progress', 'custom'),
  d('cancelled', 'done'),
  d('complete', 'closed'),
]

describe('status behaviours', () => {
  it('reads the four behaviours from the stored type and name', () => {
    expect(set.map(behaviourOf)).toEqual(['open', 'active', 'closed', 'complete'])
    expect(behaviourOf(d('migrated', 'done'))).toBe('closed')
    expect(behaviourOf(d('released', 'closed'))).toBe('complete')
  })
  it('stores a behaviour as a type', () => {
    expect(typeOf('open')).toBe('open')
    expect(typeOf('active')).toBe('custom')
    expect(typeOf('complete')).toBe('closed')
    expect(typeOf('closed')).toBe('done')
  })
})

describe('validating a status set', () => {
  it('accepts exactly one open and one complete status', () => {
    expect(validateStatuses(set)).toEqual([])
  })
  it('rejects no open, two open, no complete and empty or repeated names', () => {
    expect(validateStatuses(set.filter((r) => r.name !== 'to do'))).toContain(
      'Keep one status that new tasks start in',
    )
    expect(validateStatuses([...set, d('later', 'open')])).toContain(
      'Only one status can be the starting one',
    )
    expect(validateStatuses(set.filter((r) => r.name !== 'complete'))).toContain(
      'Keep one status that means completed',
    )
    expect(validateStatuses([...set, d('Complete ', 'closed')])).toContain(
      'Only one status can mean completed',
    )
    expect(validateStatuses([...set, d(' ', 'custom')])).toContain('Give every status a name')
    expect(validateStatuses([...set, d('IN progress', 'custom')])).toContain(
      'Status names must be different',
    )
  })
})

describe('tasks sitting in a status', () => {
  it('counts live tasks by their source status, case-insensitively', () => {
    const items = [
      { source_status: 'In Progress', status: 'in_progress' },
      { source_status: 'in progress', status: 'in_progress' },
      { source_status: null, status: 'todo' },
      { source_status: 'gone', status: 'complete' },
    ] as never[]
    const occ = occupancy(set, items)
    expect(occ.get('in progress')).toBe(2)
    expect(occ.get('to do')).toBe(1)
    expect(occ.get('complete')).toBe(1)
  })
})

describe('moving tasks along with a saved status set', () => {
  const old = set.map((r, position) => ({ ...r, container_id: 'l', position, deleted_at: null }))
  const item = (id: string, status: string, source_status: string | null) =>
    ({ id, status, source_status }) as never
  it('renames the source status of tasks in a renamed status', () => {
    const drafts = set.map((r) => (r.id === 'in progress' ? { ...r, name: 'doing' } : r))
    const plan = planItems(old, drafts, {}, [item('a', 'in_progress', 'in progress')])
    expect(plan).toEqual([{ id: 'a', status: 'in_progress', source_status: 'doing' }])
  })
  it('re-maps a task whose status changes behaviour', () => {
    const drafts = set.map((r) => (r.id === 'in progress' ? { ...r, type: 'closed' } : r))
    const plan = planItems(old, drafts, {}, [item('a', 'in_progress', 'in progress')])
    expect(plan).toEqual([{ id: 'a', status: 'complete', source_status: 'in progress' }])
  })
  it('moves tasks of a removed status to its replacement', () => {
    const drafts = set.filter((r) => r.id !== 'in progress')
    const plan = planItems(old, drafts, { 'in progress': 'to do' }, [
      item('a', 'in_progress', 'in progress'),
      item('b', 'todo', 'to do'),
    ])
    expect(plan).toEqual([{ id: 'a', status: 'todo', source_status: 'to do' }])
  })
  it('does not rewrite tasks when only a colour changed', () => {
    const drafts = set.map((r) => (r.id === 'in progress' ? { ...r, color: '#123456' } : r))
    expect(planItems(old, drafts, {}, [item('a', 'in_progress', null)])).toEqual([])
  })
  it('leaves untouched statuses alone', () => {
    expect(planItems(old, set, {}, [item('a', 'complete', 'complete')])).toEqual([])
  })
})

describe('which tasks belong to a status set', () => {
  const c = (id: string, parent_id: string | null) => ({ id, parent_id }) as never
  const containers = [c('space', null), c('a', 'space'), c('b', 'space'), c('sub', 'a')]
  const row = (container_id: string) =>
    ({ container_id, name: 'x', color: null, type: 'open', position: 0, deleted_at: null }) as never
  const t = (id: string, container_id: string) => ({ id, container_id, deleted_at: null })
  const items = [t('1', 'a'), t('2', 'b'), t('3', 'sub'), t('4', 'space')]
  it('takes the list and the lists inheriting from it, not siblings', () => {
    const ids = (rows: never[], at: string) =>
      itemsInSet(containers, rows, at, items).map((i) => i.id)
    expect(ids([row('space')], 'a')).toEqual(['1', '3'])
    expect(ids([row('space'), row('sub')], 'a')).toEqual(['1'])
    expect(ids([row('space')], 'space')).toEqual(['1', '2', '3', '4'])
  })
})
