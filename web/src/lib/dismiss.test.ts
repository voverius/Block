import { describe, expect, it } from 'vitest'
import { shouldDismissOnScroll, wheelOverFixedLayerCloses } from './dismiss'

describe('dismiss on scroll', () => {
  const inside = {}
  const layer = { contains: (n: unknown) => n === inside }
  it('closes when the page behind scrolls', () => {
    expect(shouldDismissOnScroll(layer, {})).toBe(true)
  })
  it('stays open when the layer itself scrolls', () => {
    expect(shouldDismissOnScroll(layer, inside)).toBe(false)
  })
  it('ignores events when no layer is mounted', () => {
    expect(shouldDismissOnScroll(null, {})).toBe(false)
  })
  it('lets a wheel over a short fixed layer close it', () => {
    expect(wheelOverFixedLayerCloses(100, 100)).toBe(true)
    expect(wheelOverFixedLayerCloses(300, 200)).toBe(false)
  })
})
