import { describe, expect, it } from 'vitest'
import { createTapGuard } from './tapGuard'

const make = () => {
  let t = 1000
  const guard = createTapGuard(() => t)
  return { guard, wait: (ms: number) => (t += ms) }
}

describe('tap guard', () => {
  it.each([50, 150, 300, 699])('swallows a second tap on the spot %i ms later', (ms) => {
    const { guard, wait } = make()
    expect(guard.tap(100, 700)).toBe(false)
    guard.arm()
    wait(ms)
    expect(guard.tap(120, 690)).toBe(true)
  })

  it('lets a later tap and a tap elsewhere through', () => {
    const { guard, wait } = make()
    guard.tap(100, 700)
    guard.arm()
    wait(100)
    expect(guard.tap(100, 300)).toBe(false)
    wait(700)
    expect(guard.tap(100, 700)).toBe(false)
  })

  it('leaves repeated taps alone until armed', () => {
    const { guard, wait } = make()
    guard.tap(10, 10)
    wait(50)
    expect(guard.tap(10, 10)).toBe(false)
  })

  it('counts from the moment a slow screen appears', () => {
    const { guard, wait } = make()
    guard.tap(100, 700)
    wait(600)
    guard.arm()
    wait(600)
    expect(guard.tap(100, 700)).toBe(true)
  })

  it('ignores a screen change no tap led to', () => {
    const { guard, wait } = make()
    guard.tap(100, 700)
    wait(5000)
    guard.arm()
    expect(guard.tap(100, 700)).toBe(false)
  })
  it('holds nothing over a page change from the tab bar', () => {
    const { guard, wait } = make()
    guard.tap(100, 700)
    guard.arm()
    guard.forget()
    guard.arm()
    wait(100)
    expect(guard.tap(100, 700)).toBe(false)
  })
  const button = { left: 16, top: 764, right: 374, bottom: 828 }

  it('swallows a second tap anywhere on the button that was tapped', () => {
    const { guard, wait } = make()
    guard.tap(80, 796, button)
    guard.arm()
    wait(150)
    expect(guard.tap(310, 800, button)).toBe(true)
    expect(guard.tap(310, 700)).toBe(false)
  })

  it('frees the button once the hold is over', () => {
    const { guard, wait } = make()
    guard.tap(80, 796, button)
    guard.arm()
    wait(700)
    expect(guard.tap(310, 800, button)).toBe(false)
  })
})
