import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createToaster } from './toastStore'

describe('createToaster', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('shows one toast at a time: the newest replaces the old', () => {
    const t = createToaster()
    t.show({ text: 'one' })
    t.show({ text: 'two' })
    expect(t.current()?.text).toBe('two')
  })

  it('leaves after 5 s, or 8 s with an action', () => {
    const t = createToaster()
    t.show({ text: 'plain' })
    vi.advanceTimersByTime(4999)
    expect(t.current()).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(t.current()).toBeNull()
    t.show({ text: 'undoable', action: { label: 'Undo', run: () => undefined } })
    vi.advanceTimersByTime(7999)
    expect(t.current()).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(t.current()).toBeNull()
  })

  it('pauses while hovered and keeps the time that was left', () => {
    const t = createToaster()
    t.show({ text: 'x' })
    vi.advanceTimersByTime(3000)
    t.pause()
    vi.advanceTimersByTime(60_000)
    expect(t.current()).not.toBeNull()
    t.resume()
    vi.advanceTimersByTime(1999)
    expect(t.current()).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(t.current()).toBeNull()
  })

  it('runs the action once and closes the toast', async () => {
    const t = createToaster()
    const run = vi.fn()
    t.show({ text: 'Deleted', action: { label: 'Undo', run } })
    await t.act()
    await t.act()
    expect(run).toHaveBeenCalledTimes(1)
    expect(t.current()).toBeNull()
  })

  it('tells subscribers about every change', () => {
    const t = createToaster()
    const seen: (string | null)[] = []
    const off = t.subscribe((x) => seen.push(x?.text ?? null))
    t.show({ text: 'a' })
    t.dismiss()
    off()
    t.show({ text: 'b' })
    expect(seen).toEqual(['a', null])
  })

  it('dismissing an old id leaves the newer toast alone', () => {
    const t = createToaster()
    const first = t.show({ text: 'a' })
    t.show({ text: 'b' })
    t.dismiss(first)
    expect(t.current()?.text).toBe('b')
  })

  it('runs the secondary action when chosen, once', async () => {
    const t = createToaster()
    const ran: string[] = []
    t.show({
      text: 'Gym now repeats',
      action: { label: 'Undo', run: () => void ran.push('undo') },
      secondary: { label: 'Edit', run: () => void ran.push('edit') },
    })
    await t.act('secondary')
    expect(ran).toEqual(['edit'])
    expect(t.current()).toBeNull()
  })
})
