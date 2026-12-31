import { expect, it } from 'vitest'
import { gateUrl } from './gate'

it('goes past the stored app and names the page to come back to', () => {
  expect(gateUrl('#/library/tv')).toBe('/api/open?at=%23%2Flibrary%2Ftv')
  expect(gateUrl('')).toBe('/api/open?at=')
})
