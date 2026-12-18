import { describe, expect, it } from 'vitest'
import { STATUSES, advance, isClosed, statusLabel, statusStamps, toggleComplete } from './status'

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
