import { describe, expect, it } from 'vitest'
import { headStep, type HeadState } from './headAway'

const run = (tops: number[], max = 2000, from: HeadState = { top: 0, turn: 0, away: false }) =>
  tops.reduce((s, t) => headStep(s, t, max), from)

describe('headStep', () => {
  it('goes away scrolling down and returns scrolling up', () => {
    const down = run([10, 60, 120])
    expect(down.away).toBe(true)
    expect(run([110, 100], 2000, down).away).toBe(false)
  })
  it('ignores small movements either way', () => {
    expect(run([4, 8]).away).toBe(false)
    expect(run([116, 120, 118], 2000, run([60, 120])).away).toBe(true)
  })
  it('is always there at the top', () => {
    expect(run([0], 2000, run([60, 120])).away).toBe(false)
  })
  it('stays on a page that hardly scrolls', () => {
    expect(run([20, 60], 60).away).toBe(false)
  })
  it('does not return when the taller page clamps the scroll at the end', () => {
    const end = run([900, 1000], 1000)
    expect(end.away).toBe(true)
    expect(headStep(end, 952, 952).away).toBe(true)
  })
  it('needs room for the row that leaves with the header', () => {
    const down = (max: number, gives: number) =>
      headStep({ top: 20, turn: 0, away: false }, 60, max, gives).away
    expect(down(111, 52 + 48)).toBe(false)
    expect(down(112, 52 + 48)).toBe(true)
    // A tall row, such as the sessions by period.
    expect(down(163, 52 + 100)).toBe(false)
    expect(down(164, 52 + 100)).toBe(true)
  })
})
