import { describe, expect, it, vi } from 'vitest'
import { createUndo } from './undo'

describe('undo stack', () => {
  it('undoes the latest action first and reports its label', async () => {
    const u = createUndo()
    const a = vi.fn(async () => {})
    const b = vi.fn(async () => {})
    u.push('Moved A', a)
    u.push('Deleted B', b)
    expect(await u.undo()).toBe('Deleted B')
    expect(b).toHaveBeenCalledOnce()
    expect(a).not.toHaveBeenCalled()
    expect(await u.undo()).toBe('Moved A')
    expect(await u.undo()).toBeNull()
  })
  it('keeps only the newest entries', async () => {
    const u = createUndo(2)
    for (const n of ['1', '2', '3']) u.push(n, async () => {})
    expect(u.size()).toBe(2)
    expect(await u.undo()).toBe('3')
    expect(await u.undo()).toBe('2')
    expect(await u.undo()).toBeNull()
  })
  it('notifies listeners with the newest entry', () => {
    const u = createUndo()
    const seen: (string | null)[] = []
    u.subscribe((e) => seen.push(e?.label ?? null))
    u.push('x', async () => {})
    expect(seen).toEqual(['x'])
  })
  it('drops an entry that fails to undo', async () => {
    const u = createUndo()
    u.push('bad', async () => {
      throw new Error('boom')
    })
    await expect(u.undo()).rejects.toThrow('boom')
    expect(u.size()).toBe(0)
  })
})
