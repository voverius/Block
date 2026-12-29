/**
 * Case-insensitive word-prefix matching, as in ClickUp's pickers and search: every word of the
 * query must start a word of the text. "ti" matches "Time Blocking" but not "Functions", and
 * "bl" matches "Time Blocking".
 */

const WORD = /[\p{L}\p{N}]+/gu

/** Lower-cased words of a text; anything but letters and digits separates words. */
export function wordsOf(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? []
}

/**
 * How well `query` matches `text`, lower is better; null when it does not match.
 * 0: the text starts with the whole query (a name prefix). 1: the first query word starts the
 * text's first word. 2: any other word-prefix match. An empty query matches everything with 0.
 */
export function matchScore(query: string, text: string): number | null {
  const q = wordsOf(query)
  if (q.length === 0) return 0
  const t = wordsOf(text)
  if (!q.every((w) => t.some((x) => x.startsWith(w)))) return null
  if (t.join(' ').startsWith(q.join(' '))) return 0
  return t[0]?.startsWith(q[0]!) ? 1 : 2
}

export const matches = (query: string, text: string) => matchScore(query, text) !== null

/** The rows whose text matches, best score first; equal scores keep their given order. */
export function rankMatches<T>(query: string, rows: readonly T[], text: (row: T) => string): T[] {
  return rows
    .map((row, i) => ({ row, i, s: matchScore(query, text(row)) }))
    .filter((r): r is { row: T; i: number; s: number } => r.s !== null)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((r) => r.row)
}

/** [start, end) character ranges of `text` that the query's words match, for highlighting. */
export function matchRanges(query: string, text: string): [number, number][] {
  const q = wordsOf(query)
  if (q.length === 0) return []
  const out: [number, number][] = []
  for (const m of text.matchAll(WORD)) {
    const w = m[0].toLowerCase()
    const len = Math.max(0, ...q.filter((x) => w.startsWith(x)).map((x) => x.length))
    if (len > 0) out.push([m.index, m.index + len])
  }
  return out
}
