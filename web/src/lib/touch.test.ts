import { afterEach, describe, expect, it, vi } from 'vitest'
import { isTouch, withKeys } from './touch'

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
