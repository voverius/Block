import { describe, expect, it } from 'vitest'
import catalogue from '../../../src/catalogue.sql?raw'
import { DRAWING_PATTERN, DRAWING_URLS, drawingSrc } from './drawingUrls'

/** The seeds with its `'…' || '…'` pieces joined. */
const seeded = catalogue.replace(/'\s*\|\|\s*'/g, '').match(/https:\/\/cdn\.shopify\.com[^']+/g)

describe('drawing addresses', () => {
  it('are the ones the catalogue seeds', () => {
    expect([...DRAWING_URLS].sort()).toEqual([...new Set(seeded ?? [])].sort())
  })

  it('are served by Block under an id, with nothing of the maker left in the address', () => {
    for (const url of DRAWING_URLS) {
      const src = drawingSrc(url, 'violet', 'm')!
      expect(src).toMatch(/^\/api\/drawings\/1\/violet\/m\/[\w().%-]+$/)
      expect(DRAWING_PATTERN.test(`http://block.test${src}`)).toBe(true)
    }
    expect(drawingSrc(`${DRAWING_URLS[0]}&x=1`, 'violet', 'm')).toBeNull()
    expect(DRAWING_PATTERN.test('http://block.test/api/sync')).toBe(false)
  })
})
