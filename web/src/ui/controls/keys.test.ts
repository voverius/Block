import { describe, expect, it } from 'vitest'
import { menuIntent, moveIndex } from './keys'

describe('moveIndex', () => {
  const none = () => false
  it('moves down and up, wrapping at the ends', () => {
    expect(moveIndex(0, 'ArrowDown', 3, none)).toBe(1)
    expect(moveIndex(2, 'ArrowDown', 3, none)).toBe(0)
    expect(moveIndex(0, 'ArrowUp', 3, none)).toBe(2)
  })

  it('starts from nothing at the first or last entry', () => {
    expect(moveIndex(-1, 'ArrowDown', 3, none)).toBe(0)
    expect(moveIndex(-1, 'ArrowUp', 3, none)).toBe(2)
  })

  it('skips disabled entries, Home and End included', () => {
    const off = (i: number) => i === 0 || i === 3
    expect(moveIndex(1, 'ArrowUp', 4, off)).toBe(2)
    expect(moveIndex(2, 'ArrowDown', 4, off)).toBe(1)
    expect(moveIndex(2, 'Home', 4, off)).toBe(1)
    expect(moveIndex(1, 'End', 4, off)).toBe(2)
  })

  it('returns null for other keys and empty lists', () => {
    expect(moveIndex(0, 'a', 3, none)).toBeNull()
    expect(moveIndex(-1, 'ArrowDown', 0, none)).toBeNull()
    expect(moveIndex(0, 'ArrowDown', 2, () => true)).toBeNull()
  })
})

describe('menuIntent', () => {
  const ctx = (o: Partial<Parameters<typeof menuIntent>[1]> = {}) => ({
    index: 1,
    count: 3,
    disabled: () => false,
    hasSub: (i: number) => i === 1,
    nested: false,
    ...o,
  })

  it('moves with the arrows', () => {
    expect(menuIntent('ArrowDown', ctx())).toEqual({ type: 'move', index: 2 })
  })

  it('opens a submenu with Enter, Space and the right arrow', () => {
    for (const k of ['Enter', ' ', 'ArrowRight'])
      expect(menuIntent(k, ctx())).toEqual({ type: 'open' })
  })

  it('activates a plain entry with Enter or Space, not with the right arrow', () => {
    expect(menuIntent('Enter', ctx({ index: 0 }))).toEqual({ type: 'activate' })
    expect(menuIntent(' ', ctx({ index: 0 }))).toEqual({ type: 'activate' })
    expect(menuIntent('ArrowRight', ctx({ index: 0 }))).toBeNull()
  })

  it('closes a submenu with the left arrow or Escape, the root menu with Escape or Tab', () => {
    expect(menuIntent('ArrowLeft', ctx({ nested: true }))).toEqual({ type: 'back' })
    expect(menuIntent('Escape', ctx({ nested: true }))).toEqual({ type: 'back' })
    expect(menuIntent('ArrowLeft', ctx())).toBeNull()
    expect(menuIntent('Escape', ctx())).toEqual({ type: 'close' })
    expect(menuIntent('Tab', ctx({ nested: true }))).toEqual({ type: 'close' })
  })

  it('ignores Enter on a disabled entry', () => {
    expect(menuIntent('Enter', ctx({ index: 0, disabled: (i) => i === 0 }))).toBeNull()
  })
})
