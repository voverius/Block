import { describe, expect, it } from 'vitest'
import { ACCENTS } from './accent'
import type { Account } from './person'
import { SIGNED_OUT } from './person'
import { canLeave, colorOf, initialOf } from './account'
import { contrastRatio } from '../ui/controls/contrast'

const alex = { id: 'alex', name: 'Alex', owner: true, color: 'blue' }
const sam = { id: 'sam', name: 'Sam', owner: false, color: 'violet' }

const home = { login: false, ...SIGNED_OUT }
const signedIn = { ...home, login: true, signedIn: true, password: true }

describe('logging out', () => {
  it.each([
    ['one person', { ...home, person: alex, people: [alex] }, false],
    ['several at home', { ...home, person: sam, people: [alex, sam] }, true],
    ['someone signed in', { ...signedIn, person: sam, people: [sam] }, true],
  ] as [string, Account, boolean][])('is offered as it applies to %s', (_, account, may) => {
    expect(canLeave(account)).toBe(may)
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
