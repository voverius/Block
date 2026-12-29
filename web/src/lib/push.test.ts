import { describe, expect, it } from 'vitest'
import { urlBase64ToBytes } from './push'

describe('urlBase64ToBytes', () => {
  it('decodes unpadded base64url', () => {
    expect([...urlBase64ToBytes('AQID')]).toEqual([1, 2, 3])
    expect([...urlBase64ToBytes('-_8')]).toEqual([251, 255])
  })
  it('decodes a 65 byte VAPID key', () => {
    const key = 'B' + 'A'.repeat(86)
    expect(urlBase64ToBytes(key).length).toBe(65)
  })
})
