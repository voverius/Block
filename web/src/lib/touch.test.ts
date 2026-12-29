import { afterEach, describe, expect, it, vi } from 'vitest'
import { isTouch, isTouchDevice, withKeys } from './touch'

const media = (matches: boolean) =>
  vi.stubGlobal('window', { matchMedia: () => ({ matches }) } as unknown as Window)

afterEach(() => vi.unstubAllGlobals())

describe('touch hints', () => {
  it('keeps keyboard shortcuts on a hover device', () => {
    media(false)
    expect(isTouch()).toBe(false)
    expect(withKeys('Next task', 'Ctrl+Shift+Down')).toBe('Next task (Ctrl+Shift+Down)')
  })
  it('drops them on touch', () => {
    media(true)
    expect(isTouch()).toBe(true)
    expect(withKeys('Next task', 'Ctrl+Shift+Down')).toBe('Next task')
  })
})

describe('isTouchDevice', () => {
  const mq = (on: string[]) => (q: string) => ({ matches: on.includes(q) })
  it('is true for a coarse pointer or no hover, however wide the screen', () => {
    expect(isTouchDevice(mq(['(pointer: coarse)']))).toBe(true)
    expect(isTouchDevice(mq(['(hover: none)', '(min-width: 1200px)']))).toBe(true)
  })
  it('is false for a mouse', () => {
    expect(isTouchDevice(mq(['(hover: hover)', '(pointer: fine)']))).toBe(false)
  })
})
