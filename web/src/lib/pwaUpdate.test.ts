import { describe, expect, it, vi } from 'vitest'
import { LOOP_GUARD_MS, isBusy, makeUpdater, planReload, type FieldLike } from './pwaUpdate'

const input = (value: string, type = 'text'): FieldLike => ({ tagName: 'INPUT', type, value })

describe('planReload', () => {
  it('reloads when idle, defers when busy', () => {
    expect(planReload({ busy: false, lastReloadAt: null, now: 1000 })).toBe('reload')
    expect(planReload({ busy: true, lastReloadAt: null, now: 1000 })).toBe('defer')
  })
  it('does not reload again right after a reload (loop guard)', () => {
    const at = 1000
    expect(planReload({ busy: false, lastReloadAt: at, now: at + LOOP_GUARD_MS - 1 })).toBe('skip')
    expect(planReload({ busy: false, lastReloadAt: at, now: at + LOOP_GUARD_MS })).toBe('reload')
  })
})

describe('isBusy', () => {
  const doc = (active: FieldLike | null, dialog: FieldLike[] = []) => ({
    activeElement: active,
    dialogFields: () => dialog,
  })
  it('is busy with text in the focused field or in an open dialog', () => {
    expect(isBusy(doc(input('hello')))).toBe(true)
    expect(isBusy(doc(null, [input(''), { tagName: 'TEXTAREA', value: 'note' }]))).toBe(true)
    expect(isBusy(doc({ tagName: 'DIV', isContentEditable: true, textContent: 'x' }))).toBe(true)
  })
  it('is calm with empty or non-text fields', () => {
    expect(isBusy(doc(input('  ')))).toBe(false)
    expect(isBusy(doc(input('on', 'checkbox')))).toBe(false)
    expect(isBusy(doc({ tagName: 'BUTTON' }, [input('')]))).toBe(false)
  })
})

describe('updater', () => {
  const setup = (busy: boolean, last: number | null = null) => {
    const s = { busy, now: 100_000, last }
    const env = {
      now: () => s.now,
      busy: () => s.busy,
      reload: vi.fn(),
      offer: vi.fn(),
      lastReloadAt: () => s.last,
      markReloaded: vi.fn((at: number) => (s.last = at)),
      hardReload: vi.fn(),
      stuck: vi.fn(),
    }
    return { s, env, up: makeUpdater(env) }
  }
  it('reloads once when idle', () => {
    const { env, up } = setup(false)
    expect(up.newBuild()).toBe('reload')
    expect(env.reload).toHaveBeenCalledTimes(1)
    expect(env.markReloaded).toHaveBeenCalledWith(100_000)
    expect(up.retry()).toBeNull()
  })
  it('offers the reload once while busy and reloads at the next calm retry', () => {
    const { s, env, up } = setup(true)
    expect(up.newBuild()).toBe('defer')
    expect(up.newBuild()).toBe('defer')
    expect(env.offer).toHaveBeenCalledTimes(1)
    expect(up.retry()).toBe('defer')
    expect(env.reload).not.toHaveBeenCalled()
    s.busy = false
    expect(up.retry()).toBe('reload')
    expect(env.reload).toHaveBeenCalledTimes(1)
  })
  it('never loops: a build change right after a reload is ignored', () => {
    const { env, up } = setup(false, 99_000)
    expect(up.newBuild()).toBe('skip')
    expect(env.reload).not.toHaveBeenCalled()
  })
  it('the offered action reloads', () => {
    const { env, up } = setup(true)
    up.newBuild()
    env.offer.mock.calls[0]![0]()
    expect(env.reload).toHaveBeenCalledTimes(1)
  })
})

describe('updater when the server refuses this build (426)', () => {
  const setup = (busy: boolean, last: number | null = null) => {
    const s = { busy, now: 100_000, last }
    const env = {
      now: () => s.now,
      busy: () => s.busy,
      reload: vi.fn(),
      offer: vi.fn(),
      lastReloadAt: () => s.last,
      markReloaded: vi.fn((at: number) => (s.last = at)),
      hardReload: vi.fn(),
      stuck: vi.fn(),
    }
    return { s, env, up: makeUpdater(env) }
  }
  it('fetches the new build fresh (not from the old cache) when idle, once', () => {
    const { env, up } = setup(false)
    expect(up.stale()).toBe('reload')
    expect(env.hardReload).toHaveBeenCalledTimes(1)
    expect(env.markReloaded).toHaveBeenCalledWith(100_000)
    expect(env.reload).not.toHaveBeenCalled()
  })
  it('waits for typed text, offering the reload once; the offer does the same fresh reload', () => {
    const { s, env, up } = setup(true)
    expect(up.stale()).toBe('defer')
    expect(up.stale()).toBe('defer')
    expect(env.offer).toHaveBeenCalledTimes(1)
    expect(env.hardReload).not.toHaveBeenCalled()
    env.offer.mock.calls[0]![0]()
    expect(env.hardReload).toHaveBeenCalledTimes(1)
    s.busy = false
  })
  it('a refusal right after a reload is not retried: it says so once instead of looping', () => {
    const { env, up } = setup(false, 99_000)
    expect(up.stale()).toBe('skip')
    expect(up.stale()).toBe('skip')
    expect(env.hardReload).not.toHaveBeenCalled()
    expect(env.stuck).toHaveBeenCalledTimes(1)
  })
  it('a deferred refusal reloads at the next calm retry', () => {
    const { s, env, up } = setup(true)
    up.stale()
    s.busy = false
    expect(up.retry()).toBe('reload')
    expect(env.hardReload).toHaveBeenCalledTimes(1)
  })
})
