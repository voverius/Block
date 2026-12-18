import { parseDuration } from './duration'

const H = 3_600_000
const DAY = 8 * H

/** "1d 4h" (a day is 8 hours) to ms; null for empty text (clears), undefined when invalid. */
export function parseEstimate(text: string): number | null | undefined {
  if (!text.trim()) return null
  return parseDuration(text, DAY) ?? undefined
}

export function formatEstimate(ms: number | null): string {
  if (ms === null || ms <= 0) return ''
  const mins = Math.round(ms / 60_000)
  const d = Math.floor(mins / 480)
  const h = Math.floor((mins % 480) / 60)
  const m = mins % 60
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ')
}
