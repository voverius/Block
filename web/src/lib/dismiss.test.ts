import { describe, expect, it } from 'vitest'
import {
  inLayer,
  shouldDismissOnScroll,
  swallowNextClick,
  wheelOverFixedLayerCloses,
} from './dismiss'

describe('dismiss on scroll', () => {
  const inside = {}
  const layer = { contains: (n: unknown) => n === inside }
  it('closes when the page behind scrolls', () => {
    expect(shouldDismissOnScroll(layer, {})).toBe(true)
  })
  it('stays open when the layer itself scrolls', () => {
    expect(shouldDismissOnScroll(layer, inside)).toBe(false)
  })
  it('stays open when another floating layer scrolls (a list opened from inside it)', () => {
    const other = { closest: (sel: string) => (sel === '[data-layer]' ? {} : null) }
    expect(shouldDismissOnScroll(layer, other)).toBe(false)
  })
  it('stays open when a scroller that does not hold its trigger moves (the page behind)', () => {
    const trigger = {}
    const elsewhere = { contains: (n: unknown) => n !== trigger }
    expect(shouldDismissOnScroll(layer, elsewhere, trigger)).toBe(false)
    const holder = { contains: (n: unknown) => n === trigger }
    expect(shouldDismissOnScroll(layer, holder, trigger)).toBe(true)
  })
  it('ignores events when no layer is mounted', () => {
    expect(shouldDismissOnScroll(null, {})).toBe(false)
  })
  it('lets a wheel over a short fixed layer close it', () => {
    const box = (scrollHeight: number, clientHeight: number, parentElement: Box | null = null) => ({
      scrollHeight,
      clientHeight,
      parentElement,
    })
    type Box = { scrollHeight: number; clientHeight: number; parentElement: Box | null }
    const short = box(100, 100)
    const long = box(300, 200)
    expect(wheelOverFixedLayerCloses(short, short, () => true)).toBe(true)
    expect(wheelOverFixedLayerCloses(long, long, () => true)).toBe(false)
    // The timer: its panel scrolls inside a layer that does not.
    const row = box(20, 20, box(900, 100, short))
    expect(wheelOverFixedLayerCloses(short, row, () => true)).toBe(false)
    expect(wheelOverFixedLayerCloses(short, row, () => false)).toBe(true)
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

describe('inLayer', () => {
  const el = (match: string | null) => ({
    closest: (sel: string) => (match && sel.split(', ').includes(match) ? {} : null),
  })
  it('keeps clicks inside legacy and shared-control layers', () => {
    expect(inLayer(el('.pop'))).toBe(true)
    expect(inLayer(el('.cm'))).toBe(true)
    expect(inLayer(el('[data-layer]'))).toBe(true)
    expect(inLayer(el(null))).toBe(false)
    expect(inLayer(null)).toBe(false)
  })
})
