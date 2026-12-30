/** Words and numbers of the Library's cards. */
import type { Title } from '../types'

/** The owner's genre shelves; under 200 is non-fiction. */
export const SHELVES: Record<number, string> = {
  101: 'Biography',
  102: 'History',
  103: 'Psychology',
  104: 'Productivity',
  105: 'Science',
  106: 'Project',
  107: 'Health',
  108: 'Crafts',
  109: 'Philosophy',
  110: 'Business',
  201: 'Fantasy',
  202: 'Adventure',
  203: 'Classics',
  204: 'Contemporary',
  205: 'Historical',
  206: 'Mystery',
  207: 'SciFi',
  208: 'Romance',
  209: 'Graphic Novels',
}

/** Film genres from the most telling to the least: the first one a title has names it. */
const FILM_GENRES = [
  'Documentary',
  'Animation',
  'Horror',
  'Sci-Fi',
  'Fantasy',
  'Western',
  'War',
  'Crime',
  'Mystery',
  'Thriller',
  'Film-Noir',
  'Romance',
  'Musical',
  'Music',
  'Comedy',
  'Sport',
  'Action',
  'Adventure',
  'Family',
  'Biography',
  'History',
  'Drama',
]
export const filmGenre = (f: Title) => FILM_GENRES.find((g) => f.genres.includes(g)) ?? null

/** Film genres that share a colour, as on the owner's shelves. */
const FAMILIES: Record<string, string[]> = {
  documentary: ['Documentary', 'Biography', 'History'],
  animation: ['Animation', 'Family'],
  horror: ['Horror'],
  fantasy: ['Sci-Fi', 'Fantasy'],
  action: ['Western', 'War', 'Sport', 'Action', 'Adventure'],
  crime: ['Crime', 'Mystery', 'Thriller', 'Film-Noir'],
  romance: ['Romance', 'Musical', 'Music'],
  comedy: ['Comedy'],
  drama: ['Drama'],
}
/** The colour of a shelf or a film genre on a card's edge and chip. */
export function genreColor(genre: string | number | null): string {
  if (typeof genre === 'number') return `var(--shelf-${genre}, var(--block-grey))`
  const family = Object.keys(FAMILIES).find((f) => genre && FAMILIES[f]!.includes(genre))
  return family ? `var(--film-${family})` : 'var(--block-grey)'
}
export const shelfText = (shelf: number) => `${shelf} ${SHELVES[shelf] ?? ''}`.trim()

const NO_GENRES = new Set(['Fiction', 'Nonfiction', 'Audiobook', 'Adult', 'Novels', 'Book Club'])
/** Goodreads' genres of a book, without the ones that say nothing about its subject. */
export const publicGenres = (b: Title) =>
  b.genres.filter((g) => !NO_GENRES.has(g) && !b.creators.includes(g))

/** Text without accents, case and punctuation, to compare and search names. */
export const norm = (s: string | undefined) =>
  (s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b0+(\d)/g, '$1')
    .trim()

/** Whether every typed word is in the title's name or creators. */
export function matches(t: Title, query: string): boolean {
  const hay = norm(`${t.name} ${t.creators.join(' ')}`)
  return norm(query)
    .split(' ')
    .every((word) => hay.includes(word))
}

/** A book's name without its subtitle; "Volume One" and the like stay, as they tell books apart. */
export const shortName = (name: string) =>
  name.split(/:\s(?!(?:volume|vol\.?|book|part) (?:\d|one|two|three|four|five|six)\b)/i)[0]!

/** Rounded to tenths, as tastes are shown and compared. */
export const tenth = (x: number) => Math.round(x * 10) / 10

/** "+0.3", "−0.2" or "0.0". */
export function tasteText(x: number): string {
  const v = tenth(x)
  if (v === 0) return '0.0'
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`
}

/** 950, 1.2k, 48k, 1.3M. */
export function votesText(n: number): string {
  const short = (x: number) => x.toFixed(1).replace(/\.0$/, '')
  if (n < 1000) return String(n)
  if (n < 9950) return `${short(n / 1000)}k`
  return n < 999_500 ? `${Math.round(n / 1000)}k` : `${short(n / 1e6)}M`
}

/** 4 or 4½. */
export const starsText = (r: number) => (r % 1 ? `${Math.floor(r)}½` : String(r))

/** "2 h 5 m" of a number of minutes. */
export function lengthText(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), Math.round(minutes % 60)]
  return [h ? `${h} h` : '', m ? `${m} m` : ''].filter(Boolean).join(' ')
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** 2015, 2015–2019, or 2015– for a show that still runs. */
export function yearsText(f: Title): string {
  if (!f.year) return ''
  if (f.kind !== 'show') return String(f.year)
  const last = f.facts.last_year
  if (last === f.year) return String(f.year)
  return `${f.year}–${last ?? ''}`
}

/** The seasons on the drive as ranges: "S1–3 S5". */
export function seasonsText(f: Title): string {
  const have = Object.keys(f.facts.seasons_on_drive ?? {})
    .map(Number)
    .filter((n) => n > 0)
    .sort((a, b) => a - b)
  const runs: [number, number][] = []
  for (const n of have) {
    const run = runs.at(-1)
    if (run && n === run[1] + 1) run[1] = n
    else runs.push([n, n])
  }
  return runs.map(([a, b]) => (a === b ? `S${a}` : `S${a}–${b}`)).join(' ')
}

const DAY_MS = 86_400_000
/** Whole days from one YYYY-MM-DD to another. */
export const daysFrom = (day: string, today: string) =>
  Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS)

/** Titles that arrived less than two weeks ago are marked as new. */
export const NEW_DAYS = 14

/**
 * Splits a rounded total into tenths per part (largest remainder), so the parts on a card add up
 * to the total on it.
 */
export function splitTenths<K extends string>(
  parts: Record<K, number>,
  total: number,
): Record<K, number> {
  const rows = (Object.entries(parts) as [K, number][]).map(([k, v]) => {
    const floor = Math.floor(v * 10)
    return { k, floor, rest: v * 10 - floor }
  })
  let left = Math.round(total * 10) - rows.reduce((sum, r) => sum + r.floor, 0)
  for (const row of [...rows].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) break
    row.floor++
    left--
  }
  return Object.fromEntries(rows.map((r) => [r.k, r.floor / 10])) as Record<K, number>
}
