import { describe, expect, it } from 'vitest'
import { destOf, mayOpen, PAGES, pagesOf, viewOf } from './pages'
import { closedPage, homeTarget, parseRoute } from './route'
import { normalizeSettings } from './settings'

const OWNERS = ['budget', 'reports', 'library', 'desk'] as const
const EVERYONES = ['today', 'calendar', 'folders', 'timer', 'sports', 'food', 'settings'] as const

describe('pages', () => {
  it('has every page for the owner and the shared ones for anyone else', () => {
    const all = pagesOf(true).map((p) => p.dest)
    expect(all).toEqual([
      ...['today', 'calendar', 'folders', 'timer', 'sports', 'food'],
      ...['budget', 'reports', 'library', 'desk', 'settings'],
    ])
    expect(pagesOf(false).map((p) => p.dest)).toEqual(EVERYONES)
    for (const dest of OWNERS) {
      expect(mayOpen(dest, true)).toBe(true)
      expect(mayOpen(dest, false)).toBe(false)
    }
  })

  it('leads a link to a page of the owner to Overview for anyone else', () => {
    for (const dest of OWNERS) {
      expect(parseRoute(`#/${dest}`, true).dest).toBe(dest)
      expect(parseRoute(`#/${dest}/task/T1`, false)).toMatchObject({ dest: 'today', taskId: 'T1' })
      expect(closedPage(`#/${dest}/x`, false)).toBe(true)
      expect(closedPage(`#/${dest}`, true)).toBe(false)
    }
    expect(parseRoute('#/desk/Q-1', false).deskAt).toBeNull()
    for (const dest of EVERYONES) {
      expect(parseRoute(`#/${dest}`, false).dest).toBe(dest)
      expect(closedPage(`#/${dest}`, false)).toBe(false)
    }
    expect(closedPage('', false)).toBe(false)
  })

  it('keeps Food on the Sports screen, with no entry of its own', () => {
    expect(viewOf('food')).toBe('sports')
    expect(destOf('sports')).toBe('sports')
    expect(PAGES.filter((p) => p.place !== 'none').map((p) => p.dest)).not.toContain('food')
  })

  it('has no page of the Library for anyone else', () => {
    expect(parseRoute('#/library/read', true).libraryAt).toBe('read')
    expect(parseRoute('#/library/read', false)).toMatchObject({ dest: 'today', libraryAt: null })
  })

  it('has no settings of the budget for anyone else', () => {
    expect(parseRoute('#/settings/labour', true).settingsAt).toBe('labour')
    expect(parseRoute('#/settings/labour', false)).toMatchObject({
      dest: 'settings',
      settingsAt: null,
    })
    expect(parseRoute('#/settings/account', false).settingsAt).toBe('account')
  })

  it('opens Overview for a stored home that is not theirs, which stays stored', () => {
    for (const home of ['budget', 'reports', 'library', 'desk']) {
      expect(normalizeSettings({ home }).home).toBe(home)
      expect(homeTarget(home, [], true, true).to).toEqual({ dest: home })
      expect(homeTarget(home, [], true, false)).toEqual({ to: { dest: 'today' }, name: 'Overview' })
    }
    expect(homeTarget('calendar', null, true, false).to).toEqual({ dest: 'calendar' })
  })

  it('opens Overview for a home on the Desk where there is none', () => {
    expect(homeTarget('desk', [], false, true)).toEqual({ to: { dest: 'today' }, name: 'Overview' })
    expect(homeTarget('budget', [], false, true).to).toEqual({ dest: 'budget' })
  })
})
