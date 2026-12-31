import { describe, expect, it } from 'vitest'
import { dataState } from './dataLoad'

describe('dataState', () => {
  it('is loading until the first sync finished, on any device state', () => {
    expect(dataState(null, 'idle')).toBe('loading')
    expect(dataState(undefined, 'idle')).toBe('loading')
    expect(dataState(null, 'syncing')).toBe('loading')
  })
  it('fails when the first sync cannot reach or satisfy the server', () => {
    expect(dataState(null, 'offline')).toBe('failed')
    expect(dataState(null, 'gated')).toBe('failed')
    expect(dataState(null, 'error')).toBe('failed')
  })
  it('is ready once a sync ever finished, even offline or failing later', () => {
    expect(dataState(1700000000000, 'syncing')).toBe('ready')
    expect(dataState(1700000000000, 'offline')).toBe('ready')
    expect(dataState(1700000000000, 'error')).toBe('ready')
  })
})
