/** The owner's settings of the Library: one synced JSON value (library_state, key `settings`). */

export const LIBRARY_DEFAULTS = {
  /** The vote each star of a finished book gives its author and genres. */
  star5: 2,
  star4: 1,
  star3: 0,
  star2: -1,
  star1: -2,
  dnfWeight: -1.5,
  kAuthor: 1,
  kGenre: 2,
  /** Percent of a series' first book's rating that comes from the later books. */
  seriesLater: 50,
  ebookMinGr: 4.0,
  ebookMinTaste: 0.1,
  maxFic: 3,
  maxGenre: 1,
  window: 8,
  seriesBonus: 0.2,
  queueSize: 20,
  homeShown: 5,
  snoozeAfter: 5,
  worthMinStars: 4.1,
  filmWorthMin: 7.5,
  filmNewMin: 7.0,
  /** Thousands of IMDb votes. */
  filmNewVotes: 5,
  // What the agent's search looks for; `src/library/mod.rs` has the same defaults.
  minRating: 4.0,
  minVotes: 1000,
  findCount: 20,
}

export type LibrarySettings = typeof LIBRARY_DEFAULTS & {
  /** When the owner last asked for a search (ms). */
  discoverRequested: number | null
  /** The address of the owner's Jellyseerr without a slash at the end; empty shows no links. */
  jellyseerr: string
}
export type LibraryNumber = keyof typeof LIBRARY_DEFAULTS

export const NUMBERS = Object.keys(LIBRARY_DEFAULTS) as LibraryNumber[]

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** An http(s) address without its last slash, "" for an empty one, or null when it is neither. */
export function webAddress(text: string): string | null {
  const typed = text.trim()
  if (!typed) return ''
  const url = URL.parse(typed.includes('://') ? typed : `http://${typed}`)
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) return null
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

/** Jellyseerr's search for exactly this title: it knows IMDb's ids but not its own page for them. */
export const jellyseerrLink = (base: string, imdbId: string) =>
  `${base}/search?query=${encodeURIComponent(`imdb:${imdbId}`)}`

/** The stored value over the defaults; anything that is not a number falls back. */
export function normalizeLibrary(raw: unknown): LibrarySettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: LibrarySettings = { ...LIBRARY_DEFAULTS, discoverRequested: null, jellyseerr: '' }
  for (const key of NUMBERS) if (isNumber(r[key])) out[key] = r[key]
  if (isNumber(r.discoverRequested)) out.discoverRequested = r.discoverRequested
  if (typeof r.jellyseerr === 'string') out.jellyseerr = webAddress(r.jellyseerr) ?? ''
  return out
}

/** How the agent's last run went (library_state, key `run`). */
export interface Run {
  books_at: number | null
  films_at: number | null
  discovered_at: number | null
  alert: string | null
}

export function normalizeRun(raw: unknown): Run {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const ms = (v: unknown) => (isNumber(v) ? v : null)
  return {
    books_at: ms(r.books_at),
    films_at: ms(r.films_at),
    discovered_at: ms(r.discovered_at),
    alert: typeof r.alert === 'string' && r.alert ? r.alert : null,
  }
}

/** A search was asked for and no run has done it yet. */
export const searchQueued = (s: LibrarySettings, run: Run) =>
  s.discoverRequested !== null && s.discoverRequested > (run.discovered_at ?? 0)
