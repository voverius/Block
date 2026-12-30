import { describe, expect, it } from 'vitest'
import {
  placeAtPoint,
  placeBeside,
  placePopover,
  sheetSide,
  placeSubmenu,
  placeUnder,
  pointRect,
  type Rect,
} from './placement'

const rect = (left: number, top: number, width: number, height: number): Rect => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
})
const vp = { width: 1440, height: 900 }

describe('placePopover', () => {
  it('opens below the trigger, start-aligned, 4px apart', () => {
    const p = placePopover(rect(100, 100, 80, 28), { width: 200, height: 300 }, vp)
    expect(p).toMatchObject({ left: 100, top: 132, side: 'below' })
  })

  it('flips above when less than 240px is left below', () => {
    const p = placePopover(rect(100, 700, 80, 28), { width: 200, height: 150 }, vp)
    expect(p.side).toBe('above')
    expect(p.top).toBe(700 - 4 - 150)
  })

  it('never covers the trigger: a tall box is capped to the space on its side', () => {
    const a = rect(100, 400, 80, 28)
    const p = placePopover(a, { width: 200, height: 2000 }, vp)
    expect(p.side).toBe('below')
    expect(p.top).toBe(432)
    expect(p.top + p.maxHeight).toBeLessThanOrEqual(vp.height - 8)
    const up = placePopover(rect(100, 800, 80, 28), { width: 200, height: 2000 }, vp)
    expect(up.side).toBe('above')
    expect(up.top + up.maxHeight).toBeLessThanOrEqual(800 - 4)
    expect(up.top).toBeGreaterThanOrEqual(8)
  })

  it('shifts sideways to stay 8px inside the viewport', () => {
    expect(placePopover(rect(1400, 100, 30, 28), { width: 200, height: 100 }, vp).left).toBe(1232)
    expect(placePopover(rect(-20, 100, 30, 28), { width: 200, height: 100 }, vp).left).toBe(8)
  })

  it('places a context menu at a point', () => {
    const p = placePopover(pointRect(300, 200), { width: 200, height: 100 }, vp, 0)
    expect(p).toMatchObject({ left: 300, top: 200 })
  })
})

describe('placeSubmenu', () => {
  const parent = rect(100, 100, 200, 300)
  const item = rect(104, 140, 192, 32)

  it('opens beside the parent, 4px off its right edge, aligned with the item', () => {
    const p = placeSubmenu(parent, item, { width: 180, height: 120 }, vp)
    expect(p.left).toBe(304)
    expect(p.top).toBe(135)
  })

  it('flips to the left side when there is no room on the right', () => {
    const right = rect(1200, 100, 200, 300)
    const p = placeSubmenu(right, rect(1204, 140, 192, 32), { width: 180, height: 120 }, vp)
    expect(p.left).toBe(1200 - 4 - 180)
    expect(p.left + 180).toBeLessThanOrEqual(1200)
  })

  it('never overlaps the parent horizontally when either side fits', () => {
    for (const x of [8, 300, 700, 1000, 1230]) {
      const par = rect(x, 100, 200, 300)
      const p = placeSubmenu(par, rect(x + 4, 140, 192, 32), { width: 180, height: 120 }, vp)
      const overlaps = p.left < par.right && p.left + 180 > par.left
      expect(overlaps).toBe(false)
    }
  })

  it('moves up to stay inside the viewport', () => {
    const p = placeSubmenu(parent, rect(104, 860, 192, 32), { width: 180, height: 200 }, vp)
    expect(p.top).toBe(900 - 8 - 200)
  })
})

describe('placeBeside', () => {
  it('opens right of the trigger, centred on it, so the rows below stay visible', () => {
    const p = placeBeside(rect(477, 256, 127, 28), { width: 495, height: 42 }, vp)
    expect(p).toMatchObject({ left: 612, top: 249, side: 'right' })
  })

  it('keeps a tall box inside the viewport', () => {
    const p = placeBeside(rect(477, 800, 127, 28), { width: 250, height: 278 }, vp)
    expect(p.top).toBe(900 - 8 - 278)
  })

  it('falls back to below when the right has no room', () => {
    const p = placeBeside(rect(1200, 256, 127, 28), { width: 495, height: 42 }, vp)
    expect(p).toMatchObject({ top: 288, side: 'below' })
  })
})

describe('placeAtPoint', () => {
  const box = { width: 200, height: 300 }
  it('puts the top-left corner at the pointer, with no gap', () => {
    expect(placeAtPoint(500, 200, box, vp)).toMatchObject({ left: 500, top: 200 })
  })

  it('opens left of the pointer when the right side has no room, 8px inside', () => {
    expect(placeAtPoint(1300, 200, box, vp).left).toBe(1100)
  })

  it('opens above the pointer when the bottom has no room', () => {
    const p = placeAtPoint(500, 800, box, vp)
    expect(p.top).toBe(500)
    expect(p.top + Math.min(box.height, p.maxHeight)).toBeLessThanOrEqual(800)
  })

  it('does not flip a menu that fits below, however close to the 240px line', () => {
    expect(placeAtPoint(500, 560, box, vp).top).toBe(560)
  })

  it('shifts just enough to keep 8px when neither side fits', () => {
    const tall = { width: 200, height: 880 }
    const p = placeAtPoint(500, 450, tall, vp)
    expect(p.top).toBe(12)
    expect(p.top + p.maxHeight).toBe(892)
    const taller = placeAtPoint(500, 450, { width: 200, height: 2000 }, vp)
    expect([taller.top, taller.maxHeight]).toEqual([8, 884])
  })
})

describe('placeUnder', () => {
  it('opens 4px under the control with its left edge', () => {
    const p = placeUnder(rect(300, 500, 336, 36), { width: 320, height: 280 }, vp)
    expect(p).toMatchObject({ left: 300, top: 540, side: 'below' })
  })

  it('moves up only as far as needed and still touches the control', () => {
    const c = rect(300, 800, 336, 36)
    const p = placeUnder(c, { width: 320, height: 400 }, vp)
    expect(p.top).toBe(900 - 8 - 400)
    expect(p.top).toBeLessThanOrEqual(c.bottom)
  })

  it('caps a box taller than the window', () => {
    const p = placeUnder(rect(300, 800, 336, 36), { width: 320, height: 2000 }, vp)
    expect([p.top, p.maxHeight]).toEqual([8, 884])
  })
})

describe('sheetSide', () => {
  const at = (top: number) => ({ left: 0, right: 40, width: 40, top, bottom: top + 40, height: 40 })
  it('opens from the edge nearest the trigger, and from the bottom without one', () => {
    expect(sheetSide(at(100), 844)).toBe('top')
    expect(sheetSide(at(700), 844)).toBe('bottom')
    expect(sheetSide(null, 844)).toBe('bottom')
  })
})
