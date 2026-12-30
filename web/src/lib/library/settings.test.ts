import { expect, it } from 'vitest'
import { jellyseerrLink, normalizeLibrary, webAddress } from './settings'

it('takes only web addresses for Jellyseerr', () => {
  expect(webAddress(' https://seerr.example.org/ ')).toBe('https://seerr.example.org')
  expect(webAddress('192.0.2.1:5055')).toBe('http://192.0.2.1:5055')
  expect(webAddress('')).toBe('')
  expect(webAddress('javascript://alert(1)')).toBeNull()
  expect(normalizeLibrary({ jellyseerr: 'ftp://a' }).jellyseerr).toBe('')
})

it('opens the exact title in Jellyseerr', () => {
  expect(jellyseerrLink('http://a:5055', 'tt1')).toBe('http://a:5055/search?query=imdb%3Att1')
})
