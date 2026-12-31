import { describe, expect, it, vi } from 'vitest'
import { createUndo } from './undo'

describe('undo stack', () => {
  it('undoes the latest action first and reports its label', async () => {
    const u = createUndo()
    const a = vi.fn(async () => {})
    const b = vi.fn(async () => {})
    u.push('Moved A', a)
    u.push('Deleted B', b)
    expect((await u.undo())?.label).toBe('Deleted B')
    expect(b).toHaveBeenCalledOnce()
    expect(a).not.toHaveBeenCalled()
    expect((await u.undo())?.label).toBe('Moved A')
    expect(await u.undo()).toBeNull()
  })
  it('forgets an entry and says so', async () => {
    const u = createUndo()
    const gone: number[] = []
    u.onRemove((id) => gone.push(id))
    const id = u.push('x', async () => {})
    u.remove(id)
    u.remove(id)
    expect(gone).toEqual([id])
    expect(await u.undo()).toBeNull()
  })
  it('keeps only the newest entries', async () => {
    const u = createUndo(2)
    for (const n of ['1', '2', '3']) u.push(n, async () => {})
    expect(u.size()).toBe(2)
    expect((await u.undo())?.label).toBe('3')
    expect((await u.undo())?.label).toBe('2')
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

  it('undoes one chosen entry and leaves the others in order', async () => {
    const u = createUndo()
    const ran: string[] = []
    let first = 0
    u.subscribe((e) => {
      if (e && !first) first = e.id
    })
    u.push('a', async () => void ran.push('a'))
    u.push('b', async () => void ran.push('b'))
    expect((await u.undoEntry(first))?.label).toBe('a')
    expect(await u.undoEntry(first)).toBeNull()
    expect((await u.undo())?.label).toBe('b')
    expect(ran).toEqual(['a', 'b'])
  })
})
