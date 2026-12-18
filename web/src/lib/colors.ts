import type { Status } from './types'

const FALLBACK = '#6b7280'

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  let h = m[1]!
  if (h.length === 3) h = [...h].map((c) => c + c).join('')
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}

const toHex = (rgb: number[]) =>
  '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

/** Mix `a` towards `b` by fraction t (0 keeps a, 1 gives b). */
export function mix(a: string, b: string, t: number): string {
  const x = parseHex(a) ?? parseHex(FALLBACK)!
  const y = parseHex(b) ?? parseHex(FALLBACK)!
  return toHex(x.map((v, i) => v + (y[i]! - v) * t))
}

export interface BlockColors {
  fill: string
  hover: string
  text: string
}

/** Pastel block fill derived from a space colour; dark text as in the ClickUp calendar. */
export function blockColors(spaceColor: string | null): BlockColors {
  const base = spaceColor && parseHex(spaceColor) ? spaceColor : FALLBACK
  return { fill: mix(base, '#ffffff', 0.75), hover: mix(base, '#ffffff', 0.6), text: '#2b343b' }
}

export function statusColor(status: Status): string {
  switch (status) {
    case 'in_progress': return '#2c8c5e'
    case 'cancelled': return '#d21e24'
    case 'complete': return '#6bc950'
    default: return '#87909e'
  }
}
