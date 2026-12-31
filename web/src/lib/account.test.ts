import { describe, expect, it } from 'vitest'
import { ACCENTS } from './accent'
import { accountMenu, colorOf, initialOf } from './account'
import { contrastRatio } from '../ui/controls/contrast'

const alex = { id: 'alex', name: 'Alex', owner: true, color: 'blue' }
const sam = { id: 'sam', name: 'Sam', owner: false, color: 'violet' }

describe('the menu of the account', () => {
  it.each([
    ['one person without a name', { person: null, people: [], email: null }, null, ['profile']],
    ['one person', { person: alex, people: [alex], email: null }, 'Alex', ['profile']],
    [
      'several at home',
      { person: sam, people: [alex, sam], email: null },
      'Sam',
      ['profile', 'switch'],
    ],
    [
      'someone signed in',
      { person: sam, people: [sam], email: 'sam@example.com' },
      'Sam',
      ['profile', 'signout'],
    ],
    // What this device heard before the sign-in was set up.
    [
      'someone signed in where several were',
      { person: sam, people: [alex, sam], email: 'sam@example.com' },
      'Sam',
      ['profile', 'signout'],
    ],
  ])('has what applies to %s', (_, account, name, entries) => {
    expect(accountMenu(account)).toEqual({ name, email: account.email, entries })
  })
})

describe('an avatar', () => {
  it('shows the first letter as a reader sees it, in upper case', () => {
    expect(['alex', ' sam', 'e\u0301va', '李', '👩‍👩‍👧 Lee', ''].map(initialOf)).toEqual([
      'A',
      'S',
      'E\u0301',
      '李',
      '👩‍👩‍👧',
      '',
    ])
  })

  it('has readable text on every colour, and one for a colour it does not know', () => {
    for (const { id, swatch } of ACCENTS) {
      expect(colorOf(id)).toBe(swatch)
      expect(contrastRatio(swatch, '#ffffff')).toBeGreaterThanOrEqual(4.5)
    }
    expect(ACCENTS.map((a) => colorOf(a.id))).toContain(colorOf('gold'))
    expect(ACCENTS.map((a) => colorOf(a.id))).toContain(colorOf(undefined))
  })
})
