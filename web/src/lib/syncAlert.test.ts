import { describe, expect, it } from 'vitest'
import { syncAlert } from './syncAlert'

describe('syncAlert', () => {
  it('shows nothing while everything is in order', () => {
    expect(syncAlert({ state: 'synced', pending: 0 })).toBeNull()
    expect(syncAlert({ state: 'syncing', pending: 0 })).toBeNull()
    expect(syncAlert({ state: 'idle', pending: 0 })).toBeNull()
  })
  it('labels what needs attention', () => {
    expect(syncAlert({ state: 'offline', pending: 3 })).toEqual({ text: 'Offline', kind: 'bad' })
    expect(syncAlert({ state: 'gated', pending: 3 })).toEqual({ text: 'Sign in', kind: 'bad' })
    expect(syncAlert({ state: 'error', pending: 0 })).toEqual({ text: 'Sync failed', kind: 'bad' })
    expect(syncAlert({ state: 'synced', pending: 3 })).toEqual({ text: '3 pending', kind: 'wait' })
  })
  it('keeps queued changes quiet for the first ten seconds', () => {
    expect(syncAlert({ state: 'idle', pending: 3, pendingFor: 2_000 })).toBeNull()
    expect(syncAlert({ state: 'idle', pending: 3, pendingFor: 10_000 })?.text).toBe('3 pending')
    expect(syncAlert({ state: 'offline', pending: 3, pendingFor: 0 })?.text).toBe('Offline')
  })
})

import { shownState } from './syncAlert'

describe('shownState', () => {
  it('never reads up to date while changes are queued', () => {
    expect(shownState('synced', 1)).toBe('idle')
    expect(shownState('synced', 0)).toBe('synced')
    expect(shownState('error', 3)).toBe('error')
  })
})
