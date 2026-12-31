import { describe, expect, it } from 'vitest'
import { formatRoute, homePlaces, homeTarget, makeRouter, parseRoute, type Env } from './route'
import type { Container } from './types'

/** A tiny history: entries with state, a cursor, and Back that moves it. */
function fakeEnv(start = '') {
  const entries: { hash: string; state: unknown }[] = [{ hash: start, state: null }]
  let at = 0
  const env: Env = {
    location: {
      get hash() {
        return entries[at]!.hash
      },
      pathname: '/',
      search: '',
    } as Env['location'],
    history: {
      get state() {
        return entries[at]!.state
      },
      pushState: (state, _t, url) => {
        entries.splice(at + 1)
        entries.push({ hash: url.slice(url.indexOf('#')), state })
        at++
      },
      replaceState: (state, _t, url) => {
        entries[at] = { hash: url.slice(url.indexOf('#')), state }
      },
      back: () => {
        at = Math.max(0, at - 1)
      },
      go: (delta: number) => {
        at = Math.min(entries.length - 1, Math.max(0, at + delta))
      },
    },
    dispatchEvent: () => true,
  }
  return { env, depth: () => at }
}

describe('routes', () => {
  it('parses every destination and defaults to Home', () => {
    expect(parseRoute('').dest).toBe('today')
    expect(parseRoute('#/nonsense').dest).toBe('today')
    expect(parseRoute('#/today').dest).toBe('today')
    expect(parseRoute('#/timer/task/T1')).toMatchObject({ dest: 'timer', taskId: 'T1' })
    expect(parseRoute('#/library/read')).toMatchObject({ libraryAt: 'read' })
    expect(parseRoute('#/library/tv-new')).toMatchObject({ libraryAt: 'tv-new' })
    expect(formatRoute({ dest: 'library', libraryAt: 'home' })).toBe('#/library')
    expect(parseRoute('#/settings/sync')).toMatchObject({ dest: 'settings', settingsAt: 'sync' })
    expect(parseRoute('#/folders/list/L1/view/V2')).toMatchObject({
      dest: 'folders',
      kind: 'list',
      locationId: 'L1',
      viewId: 'V2',
    })
    expect(parseRoute('#/folders')).toMatchObject({ dest: 'folders', locationId: null })
    expect(parseRoute('#/budget/task/T9')).toMatchObject({ dest: 'budget', taskId: 'T9' })
  })

  it('round-trips', () => {
    for (const h of [
      '#/calendar',
      '#/reports',
      '#/settings/labour',
      '#/folders/space/S',
      '#/folders/folder/F/view/V/task/T',
      '#/today/task/T',
    ]) {
      expect(formatRoute(parseRoute(h))).toBe(h)
    }
  })
})

describe('tabs', () => {
  it('moving in one tab never changes the route of another', () => {
    const a = fakeEnv('#/calendar')
    const b = fakeEnv('#/folders/list/L')
    const ra = makeRouter(a.env)
    makeRouter(b.env)
    ra.go({ dest: 'today' })
    ra.openTask('T')
    ra.patch({ dest: 'folders', locationId: 'X', kind: 'list' })
    expect(b.env.location.hash).toBe('#/folders/list/L')
  })

  it('no code listens to other tabs or pushes a remembered place into the address', () => {
    const files = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>
    expect(Object.keys(files).length).toBeGreaterThan(50)
    for (const [path, src] of Object.entries(files)) {
      // Except for who is using Block: every tab has to reload when that changes.
      if (path !== '../data/session.ts')
        expect(src, path).not.toMatch(/addEventListener\(\s*['"]storage['"]/)
      expect(src, path).not.toMatch(/\bBroadcastChannel\b/)
      expect(src, path).not.toMatch(/\bonstorage\b/)
    }
  })
})

describe('Back button', () => {
  it('closes the task panel first, then goes to the previous place', () => {
    const { env, depth } = fakeEnv('#/calendar')
    const r = makeRouter(env)
    r.go({ dest: 'today' })
    r.openTask('A')
    expect(env.location.hash).toBe('#/today/task/A')
    // Moving to another task replaces the entry, so one Back still closes the panel.
    r.openTask('B')
    expect(depth()).toBe(2)
    r.closeTask()
    expect(env.location.hash).toBe('#/today')
    expect(r.current().taskId).toBeNull()
    env.history.back()
    expect(env.location.hash).toBe('#/calendar')
  })

  it('a task opened by a link closes in place instead of leaving', () => {
    const { env, depth } = fakeEnv('#/budget/task/T')
    const r = makeRouter(env)
    r.openTask('S', true)
    r.openTask('U')
    r.closeTask()
    expect(env.location.hash).toBe('#/budget')
    expect(depth()).toBe(0)
  })

  it('Back from a subtask returns to its parent task, Close leaves both', () => {
    const { env, depth } = fakeEnv('#/calendar')
    const r = makeRouter(env)
    r.openTask('P')
    r.openTask('S', true)
    expect(env.location.hash).toBe('#/calendar/task/S')
    env.history.back()
    expect(env.location.hash).toBe('#/calendar/task/P')
    r.openTask('S', true)
    r.openTask('G', true)
    r.closeTask()
    expect(env.location.hash).toBe('#/calendar')
    expect(depth()).toBe(0)
  })

  it('does not stack an identical entry', () => {
    const { env, depth } = fakeEnv('#/calendar')
    const r = makeRouter(env)
    r.go({ dest: 'calendar' })
    expect(depth()).toBe(0)
    r.patch({ dest: 'folders', locationId: 'X', kind: 'list' })
    expect(env.location.hash).toBe('#/folders/list/X')
    expect(depth()).toBe(0)
  })
})

const box = (id: string, parent_id: string | null, more: Partial<Container> = {}): Container => ({
  id,
  parent_id,
  name: id,
  color: null,
  position: 1,
  archived: 0,
  source_kind: parent_id ? 'list' : 'space',
  created_at: 0,
  updated_at: 0,
  deleted_at: null,
  ...more,
})

describe('home', () => {
  const tree = [
    box('Studio', null),
    box('Drafts', 'Studio', { source_kind: 'folder' }),
    box('Ideas', 'Drafts'),
    box('Old', 'Studio', { archived: 1 }),
    box('Inside', 'Old'),
    box('Gone', 'Studio', { deleted_at: 1 }),
  ]

  it('opens the four pages', () => {
    expect(homeTarget('overview', tree, true)).toEqual({ to: { dest: 'today' }, name: 'Overview' })
    expect(homeTarget('calendar', tree, true)).toEqual({
      to: { dest: 'calendar' },
      name: 'Calendar',
    })
    expect(homeTarget('budget', null, true)).toEqual({ to: { dest: 'budget' }, name: 'Budget' })
    expect(homeTarget('reports', [], true)).toEqual({ to: { dest: 'reports' }, name: 'Reports' })
  })

  it('opens a space, folder or list with its kind', () => {
    expect(homeTarget('loc:Ideas', tree, true)).toEqual({
      to: { dest: 'folders', locationId: 'Ideas', kind: 'list' },
      name: 'Ideas',
    })
    expect(homeTarget('loc:Studio', tree, true).to).toMatchObject({ kind: 'space' })
    expect(homeTarget('loc:Drafts', tree, true).to).toMatchObject({ kind: 'folder' })
  })

  it('is Overview for a location that is gone or archived, also through its parent', () => {
    for (const id of ['nowhere', 'Gone', 'Old', 'Inside']) {
      expect(homeTarget(`loc:${id}`, tree, true).to).toEqual({ dest: 'today' })
    }
  })

  it('keeps the location while the containers are not loaded yet', () => {
    expect(homeTarget('loc:Ideas', null, true).to).toMatchObject({
      dest: 'folders',
      locationId: 'Ideas',
    })
  })

  it('lists the places that can be chosen, named by their path', () => {
    expect(homePlaces(tree).map((p) => [p.id, p.path, p.kind])).toEqual([
      ['Studio', 'Studio', 'space'],
      ['Drafts', 'Studio / Drafts', 'folder'],
      ['Ideas', 'Studio / Drafts / Ideas', 'list'],
    ])
  })
})
