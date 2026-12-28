import { describe, expect, it } from 'vitest'
import {
  STATUSES,
  advance,
  isClosed,
  mapStatus,
  rowsForPath,
  statusColorIn,
  statusLabel,
  statusPalette,
  statusStamps,
  toggleComplete,
  closingStatusName,
  nextStatusName,
  openingStatusName,
  statusGroups,
  calendarStatusChoices,
  currentRowOf,
  type StatusRow,
} from './status'

describe('statuses', () => {
  it('lists the ClickUp order with colours', () => {
    expect(STATUSES.map((s) => [s.key, s.label])).toEqual([
      ['todo', 'TO DO'],
      ['in_progress', 'IN PROGRESS'],
      ['cancelled', 'CANCELLED'],
      ['complete', 'COMPLETE'],
    ])
    expect(STATUSES.find((s) => s.key === 'cancelled')!.color).toBe('#d21e24')
  })
  it('advances to the next status and stops at complete', () => {
    expect(advance('todo')).toBe('in_progress')
    expect(advance('in_progress')).toBe('cancelled')
    expect(advance('cancelled')).toBe('complete')
    expect(advance('complete')).toBeNull()
  })
  it('treats cancelled and complete as closed', () => {
    expect(
      ['todo', 'in_progress', 'cancelled', 'complete'].map((s) => isClosed(s as never)),
    ).toEqual([false, false, true, true])
  })
  it('check button completes, or reopens a complete task as to do', () => {
    expect(toggleComplete('in_progress')).toBe('complete')
    expect(toggleComplete('cancelled')).toBe('complete')
    expect(toggleComplete('complete')).toBe('todo')
  })
  it('stamps closed_at for any closed status and done_at only for complete', () => {
    expect(statusStamps('cancelled', 5)).toEqual({ closed_at: 5, done_at: null })
    expect(statusStamps('complete', 5)).toEqual({ closed_at: 5, done_at: 5 })
    expect(statusStamps('todo', 5)).toEqual({ closed_at: null, done_at: null })
  })
  it('labels', () => {
    expect(statusLabel('in_progress')).toBe('IN PROGRESS')
  })
})

describe('status colours from the statuses table', () => {
  const row = (container_id: string, name: string, color: string, type: string, position = 0) =>
    ({ container_id, name, color, type, position, deleted_at: null }) as StatusRow
  const rows = [
    row('space', 'to do', '#111111', 'open'),
    row('space', 'in progress', '#222222', 'custom', 1),
    row('space', 'complete', '#333333', 'closed', 2),
    row('list', 'to do', '#444444', 'open'),
    row('list', 'someday', '#555555', 'custom', 1),
    row('list', 'released', '#666666', 'closed', 2),
    row('list', 'dropped', '#777777', 'deleted-looks', 3),
  ]

  it('maps ClickUp names and types onto the four statuses like the importer', () => {
    expect(mapStatus('Cancelled', 'done')).toBe('cancelled')
    expect(mapStatus('canceled', 'closed')).toBe('cancelled')
    expect(mapStatus('released', 'closed')).toBe('complete')
    expect(mapStatus('shipped', 'done')).toBe('complete')
    expect(mapStatus('rejected', 'done')).toBe('cancelled')
    expect(mapStatus('someday', 'custom')).toBe('in_progress')
    expect(mapStatus('In Progress', 'open')).toBe('in_progress')
    expect(mapStatus('to be paid', 'open')).toBe('todo')
  })
  it('uses the statuses of the nearest container on the path that has any', () => {
    expect(rowsForPath(rows, ['space', 'folder', 'list']).map((r) => r.color)).toContain('#555555')
    expect(rowsForPath(rows, ['space', 'folder']).map((r) => r.color)).toContain('#222222')
    expect(rowsForPath(rows, ['other'])).toEqual([])
  })
  it('ignores deleted rows', () => {
    const gone = [{ ...row('list', 'x', '#999999', 'open'), deleted_at: 5 }, ...rows]
    expect(rowsForPath(gone, ['list']).some((r) => r.name === 'x')).toBe(false)
  })
  it('colours a task by its own ClickUp status when it still matches the status', () => {
    const list = rowsForPath(rows, ['space', 'list'])
    expect(statusColorIn(list, 'in_progress', 'someday')).toBe('#555555')
    expect(statusColorIn(list, 'complete', 'Released')).toBe('#666666')
  })
  it('ignores a ClickUp status the task has moved away from', () => {
    const list = rowsForPath(rows, ['space', 'list'])
    expect(statusColorIn(list, 'complete', 'someday')).toBe('#666666')
  })
  it('colours a status by the container row that carries its name, else the first match', () => {
    const space = rowsForPath(rows, ['space'])
    expect(statusColorIn(space, 'in_progress', null)).toBe('#222222')
    const list = rowsForPath(rows, ['list'])
    expect(statusColorIn(list, 'in_progress', null)).toBe('#555555')
    expect(statusColorIn(list, 'todo', null)).toBe('#444444')
  })
  it('falls back to the built-in colour', () => {
    expect(statusColorIn([], 'cancelled', null)).toBe('#d21e24')
    expect(statusColorIn(rowsForPath(rows, ['space']), 'cancelled', null)).toBe('#d21e24')
    expect(statusColorIn(rowsForPath(rows, ['space']), 'todo', 'gone')).toBe('#111111')
  })
  it('builds a palette of the four statuses', () => {
    const p = statusPalette(rowsForPath(rows, ['space']))
    expect(p).toEqual({
      todo: '#111111',
      in_progress: '#222222',
      cancelled: '#d21e24',
      complete: '#333333',
    })
  })
})

describe('statusGroups (task view picker, ClickUp groups)', () => {
  const row = (name: string, type: string, position: number): StatusRow => ({
    container_id: 'L',
    name,
    color: null,
    type,
    position,
    deleted_at: null,
  })
  const coding = [
    row('TO DO', 'open', 0),
    row('IN PROGRESS', 'custom', 1),
    row('REVIEW', 'done', 3),
    row('READY', 'custom', 2),
    row('COMPLETE', 'closed', 4),
  ]
  it('groups the list statuses as Active, Done and Closed in sequence', () => {
    expect(statusGroups(coding).map((g) => [g.title, g.rows.map((r) => r.name)])).toEqual([
      ['Active', ['TO DO', 'IN PROGRESS', 'READY']],
      ['Done', ['REVIEW']],
      ['Closed', ['COMPLETE']],
    ])
  })
  it('falls back to the built-in statuses', () => {
    expect(statusGroups([]).flatMap((g) => g.rows.map((r) => r.name))).toEqual([
      'TO DO',
      'IN PROGRESS',
      'CANCELLED',
      'COMPLETE',
    ])
  })
  it('names the next status and the closing one', () => {
    expect(nextStatusName(coding, 'IN PROGRESS')).toBe('READY')
    expect(nextStatusName(coding, 'COMPLETE')).toBeNull()
    expect(closingStatusName(coding)).toBe('COMPLETE')
    expect(openingStatusName(coding)).toBe('TO DO')
    expect(closingStatusName([])).toBe('COMPLETE')
  })
})

describe('calendar status choices (round 7)', () => {
  const row = (name: string, color: string, type: string, position: number) =>
    ({ container_id: 'l', name, color, type, position, deleted_at: null }) as StatusRow
  const gym = [
    row('to do', '#6E6E6E', 'open', 0),
    row('in progress', '#1276E2', 'custom', 1),
    row('cancelled', '#d33d44', 'done', 2),
    row('complete', '#2C8C5E', 'closed', 3),
  ]
  it('hides active statuses unless the task is in one', () => {
    expect(calendarStatusChoices(gym, 'todo', 'to do').map((r) => r.name)).toEqual([
      'to do',
      'cancelled',
      'complete',
    ])
    expect(calendarStatusChoices(gym, 'in_progress', 'in progress').map((r) => r.name)).toEqual([
      'to do',
      'in progress',
      'cancelled',
      'complete',
    ])
  })
  it('falls back to the built-in set without rows, without In progress', () => {
    expect(calendarStatusChoices([], 'todo', null).map((r) => r.name)).toEqual([
      'TO DO',
      'CANCELLED',
      'COMPLETE',
    ])
  })
  it('finds the row a task sits in by source status, else by status', () => {
    expect(currentRowOf(gym, 'complete', 'Complete')?.name).toBe('complete')
    expect(currentRowOf(gym, 'in_progress', null)?.name).toBe('in progress')
    expect(currentRowOf(gym, 'cancelled', 'gone')?.name).toBe('cancelled')
  })
  it('keeps cancelled red whatever is stored, other done rows keep their colour', () => {
    const migrated = [...gym, row('migrated', '#E5A893', 'done', 4)]
    expect(statusColorIn(migrated, 'cancelled', 'cancelled')).toBe('#D21E24')
    expect(statusColorIn(migrated, 'cancelled', 'migrated')).toBe('#E5A893')
  })
  it('maps the editor type for closed without completion to cancelled', () => {
    expect(mapStatus('rejected', 'done')).toBe('cancelled')
  })
})
