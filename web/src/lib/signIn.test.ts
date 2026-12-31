import { expect, it } from 'vitest'
import { signInUrl } from './signIn'

it('goes past the stored app and names the page to come back to', () => {
  expect(signInUrl('#/library/tv')).toBe('/api/open?at=%23%2Flibrary%2Ftv')
  expect(signInUrl('')).toBe('/api/open?at=')
})
