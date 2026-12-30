import { describe, expect, it } from 'vitest'
import { askNewSpace, takeNewSpace } from './newSpace'

describe('new space request', () => {
  it('is taken once, and only when asked', () => {
    expect(takeNewSpace()).toBe(false)
    askNewSpace()
    expect(takeNewSpace()).toBe(true)
    expect(takeNewSpace()).toBe(false)
  })
})
