import { describe, expect, it } from 'vitest'
import { locationKey, readStored, toggleIn, writeStored } from './persist'

const memory = () => {
  const m = new Map<string, string>()
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  }
}

describe('readStored and writeStored', () => {
  it('returns the default until something is written, then the stored value', () => {
    const s = memory()
    expect(readStored('k', ['a'], s)).toEqual(['a'])
    writeStored('k', ['b', 'c'], s)
    expect(readStored('k', ['a'], s)).toEqual(['b', 'c'])
  })
  it('keeps an explicitly stored empty state instead of the default', () => {
    const s = memory()
    writeStored('k', [], s)
    expect(readStored('k', ['cancelled'], s)).toEqual([])
  })
  it('falls back to the default on corrupt JSON or missing storage', () => {
    const s = { getItem: () => '{oops' }
    expect(readStored('k', 7, s)).toBe(7)
    expect(readStored('k', 7, null)).toBe(7)
    expect(() => writeStored('k', 1, null)).not.toThrow()
  })
  it('survives a storage that throws on write', () => {
    const s = {
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(() => writeStored('k', 1, s)).not.toThrow()
  })
})

describe('locationKey', () => {
  it('separates locations and the all tasks view', () => {
    expect(locationKey('block.list.folded', 'abc')).toBe('block.list.folded.abc')
    expect(locationKey('block.list.folded', null)).toBe('block.list.folded.all')
  })
})

describe('toggleIn', () => {
  it('adds a missing id and removes a present one without mutating', () => {
    const a = ['x']
    expect(toggleIn(a, 'y')).toEqual(['x', 'y'])
    expect(toggleIn(['x', 'y'], 'x')).toEqual(['y'])
    expect(a).toEqual(['x'])
  })
})
