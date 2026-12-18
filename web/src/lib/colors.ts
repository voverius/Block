import { statusPillColor } from './status'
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

/** ClickUp's pastel block fills (the 300 shades) by hue family, light enough for dark text. */
const FILLS: [maxHue: number, fill: string][] = [
  [15, '#ffccd2'],
  [35, '#ffdcbf'],
  [70, '#fdf4b3'],
  [190, '#c0f0d4'],
  [235, '#c7dcff'],
  [300, '#d8caff'],
  [340, '#fbcfe8'],
  [360, '#ffccd2'],
]
const GREY_FILL = '#dcdfe4'

function hueSat([r, g, b]: [number, number, number]): [number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  if (d === 0) return [0, 0]
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [(h * 60 + 360) % 360, d / max]
}

/** Block fill from a space or list colour: the ClickUp pastel of its hue, dark text. */
export function blockColors(spaceColor: string | null): BlockColors {
  const rgb = spaceColor ? parseHex(spaceColor) : null
  const [hue, sat] = rgb ? hueSat(rgb) : [0, 0]
  const fill = sat < 0.25 ? GREY_FILL : FILLS.find(([max]) => hue < max)![1]
  return { fill, hover: mix(fill, '#2b343b', 0.08), text: '#2b343b' }
}

export const statusColor = (status: Status): string => statusPillColor(status)
