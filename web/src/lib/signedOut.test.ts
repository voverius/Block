import { describe, expect, it } from 'vitest'
import { dataState } from './dataLoad'
import { syncAlert } from './syncAlert'

describe('signed out', () => {
  it('asks to sign in where the sync state shows, without sounding like a failure', () => {
    expect(syncAlert({ state: 'signed-out', pending: 0 })).toEqual({
      text: 'Sign in',
      kind: 'wait',
    })
    expect(syncAlert({ state: 'signed-out', pending: 3 })).toEqual({
      text: 'Sign in',
      kind: 'wait',
    })
  })
  it('shows a device without data the way in, not an endless wait', () => {
    expect(dataState(null, 'signed-out')).toBe('failed')
    expect(dataState(1, 'signed-out')).toBe('ready')
  })
})
