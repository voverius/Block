import { useLiveQuery } from 'dexie-react-hooks'
import { store as defaultStore, type Store } from './store'
import { readStored, writeStored } from '../lib/persist'
import { SETTINGS_KEY, normalizeSettings, type Settings } from '../lib/settings'

const CACHE = 'block.settings'

/** Writes (a patch of) the synced settings; the row is `budget_settings` key `app`. */
export function makeSettings(store: Store = defaultStore, now: () => number = Date.now) {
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
    const cur = await store.db.budget_settings.get(SETTINGS_KEY)
    const next = normalizeSettings({ ...normalizeSettings(cur?.value), ...patch })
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

export const settingsStore = makeSettings()

/** Updates the synced settings, e.g. `saveSettings({ weekStart: 0 })`. */
export const saveSettings = (patch: Partial<Settings>) => settingsStore.save(patch)

// The latest loaded settings, so a view mounted later does not flash the values from page load.
let first: Settings | undefined
const initial = () => (first ??= normalizeSettings(readStored<unknown>(CACHE, undefined)))

/**
 * The app settings (week start, time and date format, working days and hours, calendar
 * options). They sync between devices; the last value is cached locally so the first paint
 * after a reload already uses it.
 */
export function useSettings(): Settings {
  return useLiveQuery(
    async () => {
      const s = await settingsStore.load()
      first = s
      writeStored(CACHE, s)
      return s
    },
    [],
    initial(),
  )
}
