import { describe, expect, it } from 'vitest'
import { uuidv5 } from './uuid5'

const DNS = '6ba7b810-9dad-11d1-80b4-00c04fd430c8'

describe('uuidv5', () => {
  it('matches the RFC 4122 reference value', () => {
    expect(uuidv5('python.org', DNS)).toBe('886313e1-3b8a-5372-9b90-0c9aee199e5d')
  })
  it('is deterministic and name-sensitive', () => {
    expect(uuidv5('a', DNS)).toBe(uuidv5('a', DNS))
    expect(uuidv5('a', DNS)).not.toBe(uuidv5('b', DNS))
  })
  it('handles non-ascii names', () => {
    expect(uuidv5('Málaga', DNS)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab]/)
  })
})
