import { describe, expect, it } from 'vitest'
import { isRead, NONE } from './sharedLive'

describe('isRead', () => {
  it('tells a table not read yet from an empty one', () => {
    expect(isRead(NONE)).toBe(false)
    expect(isRead([])).toBe(true)
  })
})
