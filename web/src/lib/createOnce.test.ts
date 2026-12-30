import { describe, expect, it, vi } from 'vitest'
import { createOnce } from './createOnce'

const setup = () => {
  let made = 0
  const patch = vi.fn<(id: string, settings: unknown) => Promise<void>>(async () => {})
  const create = vi.fn<(settings: unknown) => Promise<string>>(async () => `view-${++made}`)
  return { once: createOnce(patch), patch, create }
}

describe('createOnce', () => {
  it('creates one thing for saves made before it exists, the last settings winning', async () => {
    const { once, patch, create } = setup()
    const ids = await Promise.all([1, 2, 3].map((n) => once.save('a', n, create)))
    expect(ids).toEqual(['view-1', 'view-1', 'view-1'])
    expect(create.mock.calls).toEqual([[1]])
    expect(patch.mock.calls).toEqual([
      ['view-1', 2],
      ['view-1', 3],
    ])
  })

  it('patches the same thing while its creation is not yet on screen', async () => {
    const { once, patch, create } = setup()
    await once.save('a', 1, create)
    await once.save('a', 2, create)
    expect(create).toHaveBeenCalledTimes(1)
    expect(patch).toHaveBeenCalledWith('view-1', 2)
  })

  it('joins without writing when there are no settings to write', async () => {
    const { once, patch, create } = setup()
    void once.save('a', 1, create)
    expect(await once.save('a', undefined, create)).toBe('view-1')
    expect(patch).not.toHaveBeenCalled()
  })

  it('creates again once done, and keeps keys apart', async () => {
    const { once, create } = setup()
    await once.save('a', 1, create)
    expect(once.has('a')).toBe(true)
    expect(await once.save('b', 1, create)).toBe('view-2')
    once.done('a')
    expect(once.has('a')).toBe(false)
    expect(await once.save('a', 1, create)).toBe('view-3')
  })

  it('retries after a failed creation', async () => {
    const { once, create } = setup()
    create.mockRejectedValueOnce(new Error('no'))
    await expect(once.save('a', 1, create)).rejects.toThrow('no')
    expect(await once.save('a', 2, create)).toBe('view-1')
  })

  it('keeps the thing when a later write fails', async () => {
    const { once, patch, create } = setup()
    patch.mockRejectedValueOnce(new Error('no'))
    await once.save('a', 1, create)
    await expect(once.save('a', 2, create)).rejects.toThrow('no')
    await once.save('a', 3, create)
    expect(create).toHaveBeenCalledTimes(1)
  })
})
