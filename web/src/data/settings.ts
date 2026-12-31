import { sharedLive, useShared } from '../lib/sharedLive'
import { store as defaultStore, type Store } from './store'
import { needPulled, NotReady, pulledRev } from './pulled'
import { listsPeople } from './session'
import { readStored, removeStored, writeStored } from '../lib/persist'
import { normalizeSettings, settingValues, settingsOf, type Settings } from '../lib/settings'
import { applyAccent } from '../lib/accent'
import { browserZone, setZone } from '../lib/zone'

const CACHE = 'block.settings'

type Change = Partial<Settings> | ((now: Settings) => Partial<Settings>)

/** Reads and writes the synced settings: a save writes the rows whose value it changes. */
export function makeSettings(store: Store = defaultStore, now: () => number = Date.now) {
  async function load(): Promise<Settings> {
    return settingsOf(await store.db.settings.toArray())
  }
  function save(change: Change): Promise<Settings> {
    return store.batch(async () => {
      await needPulled(store.db)
      const rows = await store.db.settings.toArray()
      const was = settingsOf(rows)
      const patch = typeof change === 'function' ? change(was) : change
      const next = normalizeSettings({ ...was, ...patch })
      const before = settingValues(was)
      const t = now()
      const changed = Object.entries(settingValues(next))
        .filter(([id, value]) => JSON.stringify(value) !== JSON.stringify(before[id]))
        .map(([id, value]) => {
          const row = rows.find((r) => r.id === id)
          return {
            id,
            // A cleared setting is a deleted row: the server takes no null value.
            value: value ?? row?.value,
            created_at: row?.created_at ?? t,
            updated_at: t,
            deleted_at: value === null ? t : null,
          }
        })
      await store.put('settings', changed)
      return next
    })
  }
  return { load, save }
}

export const settingsStore = makeSettings()

/**
 * Updates the synced settings, e.g. `saveSettings({ weekStart: 0 })`; null, and it is said on
 * screen, while the ones the server holds are not here yet.
 */
export async function saveSettings(change: Change): Promise<Settings | null> {
  try {
    return await settingsStore.save(change)
  } catch (e) {
    if (e instanceof NotReady) return null
    throw e
  }
}

const DISMISSED = 'block.series.dismissed'

/**
 * What a device adds to the settings by itself: the zone of this browser when the person has none,
 * and the suggestions that were turned down here before those synced. Only once the server's rows
 * are all here, or it would overwrite them, and only for a server that takes them, which `knows`
 * asks at that moment: a page can outlive a return to an older one. False until then.
 */
export async function afterFirstSync(
  store: Store = defaultStore,
  settings = settingsStore,
  zone = browserZone(),
  knows: () => Promise<boolean> = listsPeople,
): Promise<boolean> {
  const { db } = store
  if ((await pulledRev(db)) === undefined) return false
  const dismissed = readStored<string[]>(DISMISSED, [])
  const zoned = !!(await db.settings.get('timeZone'))
  if (zoned && !dismissed.length) return true
  if (!(await knows())) return false
  if (!zoned) {
    await store.batch(async () => {
      if (await db.settings.get('timeZone')) return
      const t = Date.now()
      const row = { id: 'timeZone', value: zone, created_at: t, updated_at: t, deleted_at: null }
      await store.put('settings', [row])
    })
  }
  if (dismissed.length) {
    await settings.save((s) => ({ dismissedSeries: [...s.dismissedSeries, ...dismissed] }))
    removeStored(DISMISSED)
  }
  return true
}

// The latest loaded settings, so a view mounted later does not flash the values from page load.
let first: Settings | undefined
const initial = () => {
  first ??= normalizeSettings(readStored<unknown>(CACHE, undefined))
  setZone(first.timeZone)
  applyAccent(first.accent)
  return first
}
/** The settings known on this device before anything is loaded. */
export const cachedSettings = initial
// The cached zone and accent apply before the first render, so nothing paints in the browser's
// zone or the default accent.
if (typeof localStorage !== 'undefined') initial()

async function loadSettings(): Promise<Settings> {
  const s = await settingsStore.load()
  first = s
  setZone(s.timeZone)
  applyAccent(s.accent)
  writeStored(CACHE, s)
  return s
}

/**
 * The app settings (week start, time and date format, working days and hours, calendar
 * options). They sync between devices; the last value is cached locally so the first paint
 * after a reload already uses it.
 */
export function useSettings(): Settings {
  return useShared('settings', loadSettings, initial())
}

/** Starts the settings subscription at app boot. */
export const warmSettings = () => sharedLive('settings', loadSettings, initial())
