import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'

const owner = { id: 'alex', name: 'Alex', owner: true }
const other = { id: 'sam', name: 'Sam', owner: false }

function memory() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

/** The modules as a page loads them when `stored` is the choice kept on this device. */
async function page(storage: ReturnType<typeof memory>, stored?: unknown) {
  if (stored !== undefined) storage.setItem('block.person', JSON.stringify(stored))
  vi.stubGlobal('localStorage', storage)
  vi.resetModules()
  return {
    person: await import('./person'),
    persist: await import('./persist'),
    db: (await import('../data/db')).db,
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('local data per person', () => {
  it.each([
    ['nothing stored', undefined],
    ['a single-person install', 'single'],
    ['the owner', owner],
  ])('keeps the existing names with %s', async (_, stored) => {
    const storage = memory()
    const p = await page(storage, stored)
    expect(p.db.name).toBe('block')
    p.persist.writeStored('block.selected', 'x')
    expect(storage.map.get('block.selected')).toBe('"x"')
    expect(p.person.isOwner).toBe(true)
  })

  it('gives another person a database and keys of their own', async () => {
    const storage = memory()
    const mine = await page(storage, owner)
    mine.persist.writeStored('block.settings', { weekStart: 1 })
    await mine.db.setMeta('mark', 'alex')

    const theirs = await page(storage, other)
    expect(theirs.db.name).toBe('block-sam')
    expect(await theirs.db.getMeta('mark')).toBeUndefined()
    expect(theirs.persist.readStored('block.settings', null)).toBeNull()
    theirs.persist.writeStored('block.selected', 'theirs')
    expect(storage.map.get('sam:block.selected')).toBe('"theirs"')
    expect(storage.map.has('block.selected')).toBe(false)

    const back = await page(storage, owner)
    expect(await back.db.getMeta('mark')).toBe('alex')
    expect(back.persist.readStored('block.selected', null)).toBeNull()
  })

  it('keeps the person it was loaded with when another tab stores another', async () => {
    const storage = memory()
    const p = await page(storage, other)
    storage.setItem('block.person', JSON.stringify(owner))
    expect(p.person.personHeaders()).toEqual({ 'X-Block-Person': 'sam' })
    p.persist.writeStored('block.selected', 'x')
    expect(storage.map.has('sam:block.selected')).toBe(true)
    expect(p.person.changedElsewhere()).toBe(true)
  })

  it('names nobody on a single-person install', async () => {
    const p = await page(memory(), 'single')
    expect(p.person.personHeaders()).toEqual({})
    expect(p.person.changedElsewhere()).toBe(false)
  })
})
