import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { BlockDB } from './db'
import { createSync } from './sync'
import { setPulled } from './pulled'
import { makeSettings } from './settings'
import { makeStore } from './store'

it.each([13, 17])('upgrading from schema %i makes the next pull start from 0', async (from) => {
  const name = `up${Math.random()}`
  const old = new Dexie(name)
  old.version(from).stores({ meta: 'key' })
  await old.open()
  await old.table('meta').put({ key: 'rev', value: 500 })
  old.close()
  const db = new BlockDB(name)
  await db.open()
  expect(await db.getMeta<number>('pulledRev')).toBeUndefined()
  db.close()
})

describe('the settings that were one row', () => {
  // The same literal as in tests/people_migration.rs: the server splits its copy like this.
  const app = {
    weekStart: 0,
    showWeekends: false,
    timeZone: 'Asia/Tokyo',
    workDays: [1, 2],
    workStart: 480,
    workEnd: 1020,
    reportLayout: { order: ['p:month'], size: {} },
    later: null,
  }
  const split = {
    weekStart: 0,
    showWeekends: false,
    timeZone: 'Asia/Tokyo',
    workDays: [1, 2],
    workHours: { start: 480, end: 1020 },
    reportLayout: { order: ['p:month'], size: {} },
    later: null,
    yearList: 'Swim',
  }
  const row = (id: string, value: unknown, updated_at: number) => ({
    id,
    value,
    created_at: 5,
    updated_at,
    deleted_at: null,
  })
  const entry = (key: string) => ({ k: `budget_settings|${key}`, table: 'budget_settings', key })

  /** A device of an older schema, with these rows waiting to be sent. */
  async function upgraded(queued: string[], from = 17, waiting: object[] = []) {
    const name = `up${Math.random()}`
    const old = new Dexie(name)
    old.version(from).stores({
      ...{ meta: 'key', outbox: 'k', budget_settings: 'id' },
      // What the Library's version had.
      ...(from >= 25 && { titles: 'id, kind', title_marks: 'title_id', library_state: 'id' }),
    })
    await old.open()
    if (from >= 25) {
      await old.table('titles').put({ id: 't', kind: 'book' })
      await old.table('title_marks').put({ title_id: 't', my_rating: 4 })
    }
    await old.table('meta').bulkPut([
      { key: 'rev', value: 500 },
      { key: 'lastSync', value: 9 },
    ])
    const rows = [row('app', app, 7), row('year_list', 'Swim', 8), row('sub:1', {}, 9)]
    await old.table('budget_settings').bulkPut(rows)
    await old.table('outbox').bulkPut([...queued.map(entry), ...waiting])
    old.close()
    const db = new BlockDB(name)
    await db.open()
    return db
  }

  /** A server that keeps what it is sent; gives the settings of the last push. */
  function sink() {
    const sent: { id: string; value: unknown }[][] = []
    const other: string[] = []
    const fetcher = async (_: unknown, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const { changes } = JSON.parse(String(init.body))
        other.push(...Object.keys(changes).filter((t) => t !== 'settings'))
        sent.push(changes.settings ?? [])
      }
      return new Response(JSON.stringify({ rev: 1, db_id: 'a', changes: {} }))
    }
    return { sent, other, fetcher: fetcher as typeof fetch }
  }
  /** What a tab of the version before does on a change: the whole value, over what is there. */
  async function oldTabSaves(db: BlockDB, value: object, at: number) {
    const cur = await db.budget_settings.get('app')
    await db.budget_settings.put({ ...row('app', value, at), created_at: cur?.created_at ?? at })
    await db.outbox.put(entry('app') as never)
  }

  it('takes only the change a tab of the version before still makes', async () => {
    const db = await upgraded([])
    await setPulled(db, 1, 'a')
    const store = makeStore(db, () => 20)
    await makeSettings(store, () => 20).save({ showWeekends: true })
    await db.outbox.clear()
    // It still has the week end as it was, fills in what it knows and changes one thing.
    await oldTabSaves(db, { ...app, accent: 'blue', home: 'overview', timeFormat: '12h' }, 30)
    const s = sink()
    await createSync({ db, fetch: s.fetcher }).sync()
    expect(s.sent[0]!.map((r) => [r.id, r.value])).toEqual([['timeFormat', '12h']])
    expect(s.other).toEqual([])
    expect((await db.settings.get('showWeekends'))?.value).toBe(true)
    expect(await db.outbox.count()).toBe(0)
    // The next change counts from there, and an older one than this version's loses.
    await oldTabSaves(db, { ...app, timeFormat: '12h', weekStart: 1, showWeekends: true }, 10)
    await db.settings.put(row('weekStart', 0, 50))
    await createSync({ db, fetch: s.fetcher }).sync()
    expect((await db.settings.get('weekStart'))?.value).toBe(0)
    expect((await db.settings.get('timeFormat'))?.value).toBe('12h')
    db.close()
  })

  it('takes no defaults from such a tab that had nothing stored', async () => {
    const db = await upgraded([])
    await db.budget_settings.delete('app')
    await db.settings.put(row('home', 'budget', 7))
    const value = { weekStart: 1, home: 'overview', timeZone: 'Europe/Paris', timeFormat: '12h' }
    await oldTabSaves(db, value, 30)
    const s = sink()
    await createSync({ db, fetch: s.fetcher }).sync()
    expect(s.sent[0]!.map((r) => r.id)).toEqual(['timeFormat'])
    db.close()
  })

  it('becomes a row for each, and everything is pulled again', async () => {
    const db = await upgraded([])
    const rows = await db.settings.toArray()
    expect(Object.fromEntries(rows.map((r) => [r.id, r.value]))).toEqual(split)
    expect(rows.find((r) => r.id === 'weekStart')).toEqual(row('weekStart', 0, 7))
    expect(rows.find((r) => r.id === 'yearList')).toEqual(row('yearList', 'Swim', 8))
    // `app` stays for a tab of the version before that is still open.
    expect((await db.budget_settings.toArray()).map((r) => r.id)).toEqual(['app', 'sub:1'])
    expect(await db.outbox.count()).toBe(0)
    expect(await db.getMeta('pulledRev')).toBeUndefined()
    // The app does not go back to its loading page.
    expect(await db.getMeta('lastSync')).toBe(9)
    db.close()
  })

  it('stays queued when it had not been sent, as edits of the time they were made', async () => {
    const db = await upgraded(['app', 'sub:1'])
    const keys = (await db.outbox.toArray()).map((e) => e.k).sort()
    const own = Object.keys(split).filter((id) => id !== 'yearList')
    expect(keys).toEqual(['budget_settings|sub:1', ...own.map((id) => `settings|${id}`)].sort())

    const sent: Record<string, { id: string; updated_at: number }[]>[] = []
    const fetcher = async (_: unknown, init?: RequestInit) => {
      if (init?.method === 'POST') sent.push(JSON.parse(String(init.body)).changes)
      return new Response(JSON.stringify({ rev: 1, db_id: 'a', changes: {} }))
    }
    const sync = createSync({ db, fetch: fetcher as typeof fetch })
    expect(await sync.sync()).toMatchObject({ state: 'synced', pending: 0 })
    expect(sent[0]!.settings!.map((r) => r.id).sort()).toEqual(own.sort())
    expect(new Set(sent[0]!.settings!.map((r) => r.updated_at))).toEqual(new Set([7]))
    db.close()
  })

  // 25 is the Library's schema, which came before the settings were split.
  it('from schema 24 keeps a waiting edit and gets the Library', async () => {
    const db = await upgraded(['app'], 24)
    expect((await db.outbox.toArray()).map((e) => e.k)).toContain('settings|weekStart')
    await db.titles.put({ id: 't', kind: 'book' } as never)
    await db.title_marks.put({ title_id: 't' } as never)
    await db.library_state.put({ id: 'run' } as never)
    expect(db.verno).toBe(27)
    db.close()
  })

  it('from schema 25 keeps the Library and what was waiting to be sent', async () => {
    const mark = { k: 'title_marks|t', table: 'title_marks', id: 't', updatedAt: 7 }
    const db = await upgraded(['app'], 25, [mark])
    const keys = (await db.outbox.toArray()).map((e) => e.k)
    expect(keys).toEqual(expect.arrayContaining(['settings|weekStart', 'title_marks|t']))
    expect(keys).not.toContain('budget_settings|app')
    expect((await db.settings.get('timeZone'))?.value).toBe('Asia/Tokyo')
    expect(await db.titles.get('t')).toMatchObject({ kind: 'book' })
    expect(await db.title_marks.get('t')).toMatchObject({ my_rating: 4 })
    expect(await db.getMeta('pulledRev')).toBeUndefined()
    db.close()
  })

  it('keeps a year list that was waiting alone', async () => {
    const db = await upgraded(['year_list'])
    expect((await db.outbox.toArray()).map((e) => e.k)).toEqual(['settings|yearList'])
    db.close()
  })
})

it('from schema 26 gets the sports tables, keeps what it had and pulls everything again', async () => {
  const name = `up${Math.random()}`
  const old = new Dexie(name)
  old.version(26).stores({ meta: 'key', outbox: 'k', settings: 'id' })
  await old.open()
  await old.table('meta').bulkPut([
    { key: 'rev', value: 500 },
    { key: 'pulledRev', value: 500 },
    { key: 'pulledDb', value: 'a' },
    { key: 'lastSync', value: 9 },
  ])
  await old.table('settings').put({ id: 'weekStart', value: 0 })
  await old.table('outbox').put({ k: 'settings|weekStart', table: 'settings', key: 'weekStart' })
  old.close()
  const db = new BlockDB(name)
  await db.open()
  expect(db.verno).toBe(27)
  // Unknown again until the server has sent the new tables, so nothing plans on empty ones.
  expect(await db.getMeta('pulledRev')).toBeUndefined()
  expect(await db.getMeta('rev')).toBe(0)
  expect(await db.getMeta('pulledDb')).toBe('a')
  expect(await db.getMeta('lastSync')).toBe(9)
  expect(await db.settings.count()).toBe(1)
  expect(await db.outbox.count()).toBe(1)
  for (const t of [
    db.exercises,
    db.workout_plans,
    db.workout_templates,
    db.template_exercises,
    db.workouts,
    db.workout_sets,
    db.foods,
    db.recipes,
    db.recipe_ingredients,
    db.food_phases,
    db.food_entries,
    db.food_days,
    db.garmin_days,
    db.garmin_activities,
    db.weigh_ins,
  ])
    expect(await t.count()).toBe(0)
  db.close()
})
