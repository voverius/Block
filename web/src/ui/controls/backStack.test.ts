import { describe, expect, it, vi } from 'vitest'
import { createBackStack, type BackEnv } from './backStack'

/** A tiny browser history: entries with states, Back fires popstate asynchronously. */
function fakeEnv() {
  const entries: unknown[] = [null]
  let at = 0
  const listeners = new Set<() => void>()
  const pending: (() => void)[] = []
  const env: BackEnv & { flush(): void; entries: unknown[]; at(): number; pressBack(): void } = {
    history: {
      get state() {
        return entries[at]
      },
      pushState(state: unknown) {
        entries.splice(at + 1)
        entries.push(state)
        at++
      },
      back() {
        pending.push(() => {
          at--
          listeners.forEach((l) => l())
        })
      },
    },
    location: { href: 'http://x/#/calendar' },
    addEventListener: (_: 'popstate', fn: () => void) => void listeners.add(fn),
    removeEventListener: (_: 'popstate', fn: () => void) => void listeners.delete(fn),
    flush() {
      while (pending.length) pending.shift()!()
    },
    entries,
    at: () => at,
    pressBack() {
      env.history.back()
      env.flush()
    },
  }
  return env
}

describe('createBackStack', () => {
  it('closes the top layer on Back and leaves the page where it was', () => {
    const env = fakeEnv()
    const stack = createBackStack(env)
    const onBack = vi.fn()
    stack.push(onBack)
    expect(env.at()).toBe(1)
    env.pressBack()
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(env.at()).toBe(0)
  })

  it('closes nested layers one Back at a time, newest first', () => {
    const env = fakeEnv()
    const stack = createBackStack(env)
    const calls: string[] = []
    stack.push(() => void calls.push('sheet'))
    stack.push(() => void calls.push('submenu'))
    env.pressBack()
    expect(calls).toEqual(['submenu'])
    env.pressBack()
    expect(calls).toEqual(['submenu', 'sheet'])
  })

  it('a layer closed in the UI removes its own entry without calling onBack', () => {
    const env = fakeEnv()
    const stack = createBackStack(env)
    const onBack = vi.fn()
    const release = stack.push(onBack)
    release()
    env.flush()
    expect(onBack).not.toHaveBeenCalled()
    expect(env.at()).toBe(0)
  })

  it('stays open and keeps its entry when onBack refuses (unsaved changes)', () => {
    const env = fakeEnv()
    const stack = createBackStack(env)
    const onBack = vi.fn(() => false)
    stack.push(onBack)
    env.pressBack()
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(env.at()).toBe(1)
    env.pressBack()
    expect(onBack).toHaveBeenCalledTimes(2)
  })

  it('counts its entry in the router depth of an open task, so closing the task skips it', () => {
    const env = fakeEnv()
    env.history.pushState({ task: true, depth: 1 }, '', '')
    const stack = createBackStack(env)
    stack.push(() => undefined)
    expect(env.history.state).toMatchObject({ task: true, depth: 2 })
  })

  it('ignores Back from an entry pushed above its own (a route opened from a sheet)', () => {
    const env = fakeEnv()
    const stack = createBackStack(env)
    const onBack = vi.fn()
    stack.push(onBack)
    env.history.pushState({ task: true }, '', '')
    env.pressBack()
    expect(onBack).not.toHaveBeenCalled()
    env.pressBack()
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('still closes after a reload left entries of an earlier page load in history', () => {
    const env = fakeEnv()
    env.history.pushState({ blockLayer: 1 }, '', '')
    env.history.pushState({ blockLayer: 2 }, '', '')
    const stack = createBackStack(env, () => 1_000)
    const onBack = vi.fn()
    stack.push(onBack)
    env.pressBack()
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})
