import { describe, expect, it } from 'vitest'
import { pictureUrl, squareOf } from './picture'

describe('the picture of a person', () => {
  it('is the square in the middle', () => {
    expect(squareOf(400, 300)).toEqual({ x: 50, y: 0, side: 300 })
    expect(squareOf(300, 401)).toEqual({ x: 0, y: 50.5, side: 300 })
    expect(squareOf(64, 64)).toEqual({ x: 0, y: 0, side: 64 })
  })

  it('has an address for each version, and none without one', () => {
    const sam = { id: 'sam', name: 'Sam', owner: false }
    expect(pictureUrl({ ...sam, picture: 'a_b-1' })).toBe('/api/people/sam/picture?v=a_b-1')
    expect(pictureUrl({ ...sam, picture: null })).toBeNull()
    // What an older server said, or a device kept from one.
    expect(pictureUrl(sam)).toBeNull()
    expect(pictureUrl(null)).toBeNull()
  })
})
