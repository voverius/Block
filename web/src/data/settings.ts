import { sharedLive, useShared } from '../lib/sharedLive'
import { store as defaultStore, type Store } from './store'
import { readStored, writeStored } from '../lib/persist'
import { SETTINGS_KEY, normalizeSettings, type Settings } from '../lib/settings'
import { applyAccent } from '../lib/accent'
import { setZone } from '../lib/zone'

const CACHE = 'block.settings'

/**
 * Resolves once this device has finished a first sync (or after `waitMs`, for a device that is
 * offline from the start), so a new device never writes its defaults over the server's values.
 */
export async function firstSync(db: Store['db'], waitMs = 15_000, stepMs = 200): Promise<void> {
  for (let waited = 0; waited < waitMs; waited += stepMs) {
    if ((await db.getMeta<number>('lastSync')) != null) return
    await new Promise((r) => setTimeout(r, stepMs))
  }
}

/**
 * Writes (a patch of) the synced settings; the row is `budget_settings` key `app`. A save waits
 * for `ready` (the first sync) and writes nothing when the patch changes nothing.
 */
export function makeSettings(
  store: Store = defaultStore,
  now: () => number = Date.now,
  ready: () => Promise<void> = () => Promise.resolve(),
) {
  async function load(): Promise<Settings> {
    return normalizeSettings((await store.db.budget_settings.get(SETTINGS_KEY))?.value)
  }
  // Saves run one after the other, so each read-merge-write sees the previous write.
  let queue: Promise<unknown> = Promise.resolve()
  function save(patch: Partial<Settings>): Promise<Settings> {
    const run = queue.then(() => write(patch))
    queue = run.catch(() => undefined)
    return run
  }
  async function write(patch: Partial<Settings>): Promise<Settings> {
    await ready()
    const cur = await store.db.budget_settings.get(SETTINGS_KEY)
    const was = normalizeSettings(cur?.value)
    const next = normalizeSettings({ ...was, ...patch })
    if (cur && JSON.stringify(next) === JSON.stringify(was)) return was
    const t = now()
    await store.put('budget_settings', [
      {
        id: SETTINGS_KEY,
        value: next,
        created_at: cur?.created_at ?? t,
        updated_at: t,
        deleted_at: null,
      },
    ])
    return next
  }
  return { load, save }
}

export const settingsStore = makeSettings(defaultStore, Date.now, () => firstSync(defaultStore.db))

/** Updates the synced settings, e.g. `saveSettings({ weekStart: 0 })`. */
export const saveSettings = (patch: Partial<Settings>) => settingsStore.save(patch)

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
