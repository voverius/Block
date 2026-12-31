import { describe, expect, it } from 'vitest'
import {
  activeItem,
  addGroup,
  barGroups,
  defaultNav,
  editGroup,
  fullNav,
  hideItem,
  homeOfItem,
  itemOfHome,
  mayShow,
  NO_NAV,
  normalizeNav,
  phoneOnly,
  placeGroup,
  placeItem,
  removeGroup,
  showItem,
  shownGroups,
  stepItem,
  type NavLayout,
} from './nav'

const group = (id: string, ...items: string[]) => ({ id, name: id, icon: '', items })
const nav = (...groups: NavLayout['groups']): NavLayout => ({ groups, hidden: [] })
const shape = (n: NavLayout) => n.groups.map((g) => `${g.id}: ${g.items.join(' ')}`)
const all = () => true

describe('a stored arrangement', () => {
  it('is the default until something was arranged', () => {
    for (const raw of [undefined, null, 'x', {}, { groups: 1 }, { groups: [null, {}] }]) {
      expect(normalizeNav(raw)).toEqual(NO_NAV)
    }
    expect(fullNav(NO_NAV, true)).toEqual(defaultNav(true))
    expect(fullNav(NO_NAV, false)).toEqual(defaultNav(false))
  })

  it('keeps each item once and drops what it cannot read', () => {
    const raw = {
      groups: [
        { id: 'a', name: 'A', icon: 'star', items: ['today', 'nope', 'today', 3, 'loc:x', 'loc:'] },
        { id: 'a', items: ['calendar'] },
        { id: 'b', items: ['today', 'library/tv', 'settings'] },
      ],
      hidden: ['loc:x', 'budget'],
    }
    expect(normalizeNav(raw)).toEqual({
      groups: [
        { id: 'a', name: 'A', icon: 'star', items: ['today', 'loc:x'] },
        { id: 'b', name: '', icon: '', items: ['library/tv'] },
      ],
      hidden: ['budget'],
    })
  })

  it('shows a page it does not know at the end, never one that was hidden', () => {
    const stored = { groups: [group('a', 'today', 'calendar')], hidden: ['folders', 'timer'] }
    expect(shape(fullNav(stored, false))).toEqual(['a: today calendar', 'routines: routines'])
    expect(shape(fullNav(stored, true))).toContain('library: library')
  })

  it('does not bring the Library back beside its parts', () => {
    const stored = nav(group('a', 'library/tv'))
    expect(fullNav(stored, true).groups.some((g) => g.items.includes('library'))).toBe(false)
  })
})

describe('what shows', () => {
  const has = { desk: false, location: (id: string) => id === 'here' }

  it('leaves out the pages and locations a person does not have', () => {
    expect(mayShow('budget', { ...has, owner: true })).toBe(true)
    expect(mayShow('budget', { ...has, owner: false })).toBe(false)
    expect(mayShow('library/tv', { ...has, owner: false })).toBe(false)
    expect(mayShow('desk', { ...has, owner: true })).toBe(false)
    expect(mayShow('loc:here', has)).toBe(true)
    expect(mayShow('loc:gone', has)).toBe(false)
  })

  it('has no empty groups, and no phone pages on the desktop', () => {
    const shown = shownGroups(defaultNav(true), (i) => !phoneOnly(i) && i !== 'desk')
    expect(shown.map((g) => g.id)).toEqual(['plan', 'money', 'library'])
  })

  it('gives the phone the first four groups, without the page of the logo', () => {
    const ids = (owner: boolean, home: string | null) =>
      barGroups(shownGroups(defaultNav(owner), all), home).map((g) => g.id)
    expect(ids(true, 'today')).toEqual(['plan', 'timer', 'money', 'library'])
    expect(ids(false, 'today')).toEqual(['calendar', 'folders', 'timer', 'routines'])
    expect(ids(false, 'calendar')).toEqual(['today', 'folders', 'timer', 'routines'])
  })

  it('matches items to the home setting', () => {
    expect(itemOfHome('overview')).toBe('today')
    expect(homeOfItem('today')).toBe('overview')
    expect(itemOfHome('loc:x')).toBe('loc:x')
    expect(homeOfItem('loc:x')).toBe('loc:x')
    expect(homeOfItem('folders')).toBeNull()
    expect(homeOfItem('routines')).toBeNull()
  })
})

describe('the current item', () => {
  const at = (dest: 'folders' | 'library' | 'budget', libraryAt: 'tv-get' | 'read' | null = null) =>
    ({ dest, libraryAt }) as const

  it('is the closest pinned location, else Folders', () => {
    const shown = ['folders', 'loc:space', 'loc:list']
    expect(activeItem(shown, at('folders'), ['space', 'list'])).toBe('loc:list')
    expect(activeItem(shown, at('folders'), ['space', 'other'])).toBe('loc:space')
    expect(activeItem(shown, at('folders'), ['else'])).toBe('folders')
    expect(activeItem(['today'], at('folders'), [])).toBeNull()
  })

  it('is the part of the Library where it is shown', () => {
    expect(activeItem(['library', 'library/tv'], at('library', 'tv-get'), [])).toBe('library/tv')
    expect(activeItem(['library', 'library/tv'], at('library', 'read'), [])).toBe('library')
    expect(activeItem(['library/books'], at('library'), [])).toBe('library/books')
    expect(activeItem(['library'], at('budget'), [])).toBeNull()
  })
})

describe('arranging', () => {
  const start = nav(group('a', 'today', 'calendar'), group('b', 'folders'))

  it('moves an item within and between groups', () => {
    expect(shape(placeItem(start, 'calendar', 'a', 'today'))).toEqual([
      'a: calendar today',
      'b: folders',
    ])
    expect(shape(placeItem(start, 'today', 'b'))).toEqual(['a: calendar', 'b: folders today'])
    expect(placeItem(start, 'today', 'a', 'today')).toBe(start)
  })

  it('remembers a hidden page, but not an unpinned location', () => {
    expect(hideItem(start, 'folders').hidden).toEqual(['folders'])
    const pinned = showItem(start, 'loc:x', 'n')
    expect(shape(pinned)).toEqual(['a: today calendar', 'b: folders', 'n: loc:x'])
    expect(hideItem(pinned, 'loc:x').hidden).toEqual([])
    expect(showItem(hideItem(start, 'folders'), 'folders', 'n').hidden).toEqual([])
  })

  it('shows a hidden page again where it usually is', () => {
    const hidden = hideItem(defaultNav(true), 'library')
    expect(showItem(hidden, 'library', 'n').groups.map((g) => g.id)).toEqual([
      'plan',
      'timer',
      'money',
      'n',
      'desk',
      'routines',
    ])
  })

  it('moves, edits, adds and deletes groups', () => {
    expect(shape(placeGroup(start, 'b', 'a'))).toEqual(['b: folders', 'a: today calendar'])
    expect(shape(placeGroup(start, 'a', null))).toEqual(['b: folders', 'a: today calendar'])
    expect(editGroup(start, 'b', { name: 'Lists' }).groups[1]!.name).toBe('Lists')
    expect(shape(addGroup(start, 'c', 'New'))).toHaveLength(3)
    expect(removeGroup(start, 'a')).toEqual({
      groups: [group('b', 'folders')],
      hidden: ['today', 'calendar'],
    })
  })

  it('drops a group without a name once its last item leaves', () => {
    const lone = nav(group('a', 'today'), { id: 'x', name: '', icon: '', items: ['library'] })
    expect(shape(placeItem(lone, 'library', 'a'))).toEqual(['a: today library'])
    expect(shape(hideItem(lone, 'library'))).toEqual(['a: today'])
    expect(shape(placeItem(lone, 'library', 'x'))).toEqual(shape(lone))
    expect(shape(hideItem(start, 'folders'))).toContain('b: ')
  })

  it('steps with the keys, over the edge into the next group', () => {
    expect(shape(stepItem(start, 'today', 1, all))[0]).toBe('a: calendar today')
    expect(shape(stepItem(start, 'calendar', 1, all))).toEqual(['a: today', 'b: calendar folders'])
    expect(shape(stepItem(start, 'folders', -1, all))).toEqual(['a: today calendar folders', 'b: '])
    expect(stepItem(start, 'today', -1, all)).toBe(start)
    // Past a page that is not there for this person.
    const desk = nav(group('a', 'today', 'desk', 'calendar'))
    const seen = (i: string) => i !== 'desk'
    expect(shape(stepItem(desk, 'calendar', -1, seen))).toEqual(['a: calendar today desk'])
  })
})
