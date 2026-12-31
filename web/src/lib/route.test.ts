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

describe('a page’s back arrow', () => {
  const exercise = { dest: 'sports', sportsPage: 'exercise', exerciseId: 'E' } as const
  const history = { dest: 'sports', sportsPage: 'history' } as const
  const setup = (start: string) => {
    const { env } = fakeEnv(start)
    const r = makeRouter(env)
    let fell = 0
    return { env, r, back: () => r.back(() => fell++), fell: () => fell }
  }

  it('returns to where the page was opened from, also after it replaced itself', () => {
    const { env, r, back, fell } = setup('#/sports')
    r.go(history)
    r.go(exercise)
    r.go({ ...exercise, exerciseId: 'F' }, true)
    r.openTask('T')
    r.closeTask()
    r.patch({ exerciseId: 'G' })
    back()
    expect([env.location.hash, fell()]).toEqual(['#/sports/history', 0])
  })

  it('takes the fallback for a page opened by its address', () => {
    const { back, fell } = setup('#/sports/history')
    back()
    expect(fell()).toBe(1)
  })

  it('takes the fallback when what lies behind is the same place', () => {
    const { r, back, fell } = setup('#/food')
    r.go({ dest: 'food', foodPage: 'plan' })
    r.go({ dest: 'food' }, true)
    back()
    expect(fell()).toBe(1)
  })

  it('finishes back onto the page behind, or in place when another one lies there', () => {
    const view = { dest: 'sports', sportsPage: 'view', templateId: 'A' } as const
    const change = { dest: 'sports', sportsPage: 'edit', templateId: 'A' } as const
    const { env, r } = setup('#/sports')
    r.go(view)
    r.go(change)
    r.backTo(view)
    expect(env.location.hash).toBe('#/sports/workouts/A')
    r.go({ ...change, templateId: 'B' })
    r.backTo({ ...view, templateId: 'B' })
    expect(env.location.hash).toBe('#/sports/workouts/B')
    env.history.back()
    expect(env.location.hash).toBe('#/sports/workouts/A')
  })

  it('leaves a pop-up without its history entry staying behind', () => {
    const { env, r, back } = setup('#/sports')
    r.go(history)
    // What the back stack pushes for an open pop-up: the same address and state, marked.
    env.history.pushState({ from: '#/sports', blockLayer: 1 }, '', '#/sports/history')
    r.goFromPopup(exercise)
    back()
    expect(env.location.hash).toBe('#/sports/history')
    back()
    expect(env.location.hash).toBe('#/sports')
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

describe('sports routes', () => {
  it('keeps the page and workout in the address', () => {
    for (const hash of [
      '#/sports',
      '#/sports/workouts',
      '#/sports/workouts/new',
      '#/sports/workouts/T1',
      '#/sports/workouts/T1/edit',
      '#/sports/history',
      '#/sports/exercises',
      '#/sports/exercises/E1',
      '#/sports/log/W1',
      '#/sports/done/W1',
    ])
      expect(formatRoute(parseRoute(hash))).toBe(hash)
    expect(parseRoute('#/sports/log/W1')).toMatchObject({ sportsPage: 'log', workoutId: 'W1' })
    expect(parseRoute('#/sports/log')).toMatchObject({ dest: 'sports', sportsPage: null })
  })

  it('tells the workout pages apart, and the old chooser lands on Workouts', () => {
    const at = (hash: string) => [parseRoute(hash).sportsPage, parseRoute(hash).templateId]
    expect(at('#/sports/choose')).toEqual(['workouts', null])
    expect(at('#/sports/workouts')).toEqual(['workouts', null])
    expect(at('#/sports/workouts/new')).toEqual(['new', null])
    expect(at('#/sports/workouts/T1')).toEqual(['view', 'T1'])
    expect(at('#/sports/workouts/T1/edit')).toEqual(['edit', 'T1'])
  })
})

describe('food routes', () => {
  it('round-trips the food screen and its pages', () => {
    for (const hash of [
      '#/food',
      '#/food/day/2026-03-09',
      '#/food/recipes',
      '#/food/new',
      '#/food/new/2026-03-09',
      '#/food/recipe/r1',
      '#/food/edit/r1',
      '#/food/entry/e1',
      '#/food/plan',
      '#/food/library',
      '#/food/dishes',
      '#/food/cook/r1',
      '#/food/yolo/2026-03-09',
    ])
      expect(formatRoute(parseRoute(hash))).toBe(hash)
    expect(parseRoute('#/food/dishes')).toMatchObject({ dest: 'food', foodPage: 'dishes' })
    expect(formatRoute({ ...parseRoute('#/food'), foodPage: 'dishes' })).toBe('#/food/dishes')
    expect(parseRoute('#/food/recipe/r1')).toMatchObject({ foodPage: 'recipe', foodId: 'r1' })
    expect(parseRoute('#/food/recipe')).toMatchObject({ dest: 'food', foodPage: null })
  })
})

it('lands the old address of the Shopping page on Food today', () => {
  expect(parseRoute('#/food/shop')).toMatchObject({ dest: 'food', foodPage: null })
})
