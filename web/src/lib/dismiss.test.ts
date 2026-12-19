import { describe, expect, it } from 'vitest'
import { shouldDismissOnScroll, swallowNextClick, wheelOverFixedLayerCloses } from './dismiss'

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

describe('closing press swallows its click', () => {
  const click = () => new Event('click', { cancelable: true })
  const setup = (keep?: (t: unknown) => boolean) => {
    const win = new EventTarget()
    swallowNextClick(win, keep)
    let reached = 0
    win.addEventListener('click', () => reached++)
    return { win, reached: () => reached }
  }
  it('stops the click that follows the closing press, and only that one', () => {
    const { win, reached } = setup()
    const first = click()
    win.dispatchEvent(first)
    expect(first.defaultPrevented).toBe(true)
    expect(reached()).toBe(0)
    win.dispatchEvent(click())
    expect(reached()).toBe(1)
  })
  it('is disarmed by a new press, so a press that never clicked eats nothing later', () => {
    const { win, reached } = setup()
    win.dispatchEvent(new Event('pointerdown'))
    win.dispatchEvent(click())
    expect(reached()).toBe(1)
  })
  it('lets a click inside another floating layer through', () => {
    const { win, reached } = setup(() => true)
    win.dispatchEvent(click())
    expect(reached()).toBe(1)
  })
})
