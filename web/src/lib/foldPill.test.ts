import { describe, expect, it } from 'vitest'
import { foldPill } from './foldPill'

const h = (hue: string, past = false, stripe = '#6E6E6E') => ({ hue, stripe, past, tip: 't' })

describe('fold pill', () => {
  it('names the count and the side in full', () => {
    expect(foldPill('below', [h('#98b6e8')], 220).text).toBe('↓ 1 task below')
    expect(foldPill('above', [h('#1'), h('#2'), h('#1')], 220).text).toBe('↑ 3 tasks above')
  })
  it('takes the hue of the nearest hidden block, with dots when the colours differ', () => {
    expect(foldPill('below', [h('#1')], 220)).toMatchObject({ hue: '#1', dots: [] })
    expect(foldPill('below', [h('#1'), h('#1')], 220)).toMatchObject({ hue: '#1', dots: [] })
    const many = foldPill('above', [h('#2'), h('#1'), h('#2'), h('#3'), h('#4'), h('#5')], 220)
    expect(many.hue).toBe('#2')
    expect(many.dots).toEqual(['#2', '#1', '#3', '#4'])
  })
  it('shortens in a narrow column', () => {
    expect(foldPill('below', [h('#1')], 120).text).toBe('↓ 1 below')
    expect(foldPill('below', [h('#1')], 80).text).toBe('↓ 1')
  })
})
