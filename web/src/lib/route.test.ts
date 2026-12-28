import { describe, expect, it } from 'vitest'
import { formatRoute, makeRouter, parseRoute, type Env } from './route'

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
