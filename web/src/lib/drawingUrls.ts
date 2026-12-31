/**
 * The exercise drawings. `exercises.image` holds the maker's address; the pictures themselves come
 * from Block, which fetches each once and recolours it (src/drawings.rs, reading the same list).
 */
import type { Accent } from './accent'
import FILES from './drawingFiles.json' with { type: 'json' }

const BASE = 'https://cdn.shopify.com/s/files/1/0269/5551/3900/files/'
/** As `MADE` in src/drawings.rs: raised there and here when the recolouring changes. */
const MADE = 1

export const DRAWING_URLS: readonly string[] = FILES.map((file) => BASE + file)

const IDS = new Map(FILES.map((file) => [BASE + file, file.split('.png')[0]!]))

/** The longest side: 240 for lists, 480 for cards, 800 for the exercise page. */
export type DrawingSize = 's' | 'm' | 'l'

/** Where Block serves a drawing, or null for an address that is none of ours. */
export function drawingSrc(url: string, accent: Accent, size: DrawingSize): string | null {
  const id = IDS.get(url)
  return id ? `/api/drawings/${MADE}/${accent}/${size}/${encodeURIComponent(id)}` : null
}

/** What the service worker keeps. */
export const DRAWING_PATTERN = /\/api\/drawings\/\d+\/[a-z]+\/[sml]\//
