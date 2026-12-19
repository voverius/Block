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

/**
 * Block fills by hue family: ClickUp's pastels, one step deeper so they sit calmly on the dark
 * theme. Every one keeps 4.5:1 or better against BLOCK_TEXT.
 */
const FILLS: [maxHue: number, fill: string][] = [
  [15, '#e8a3ac'],
  [35, '#e6b48a'],
  [70, '#d9c874'],
  [190, '#86c4a2'],
  [235, '#98b6e8'],
  [300, '#b6a6e8'],
  [340, '#e0a6cb'],
  [360, '#e8a3ac'],
]
export const BLOCK_TEXT = '#12171b'
const GREY_FILL = '#b4bac3'

function hueSat([r, g, b]: [number, number, number]): [number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const d = max - min
  if (d === 0) return [0, 0]
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [(h * 60 + 360) % 360, d / max]
}

/** Block fill from a space or list colour: the muted pastel of its hue, dark text. */
export function blockColors(spaceColor: string | null): BlockColors {
  const rgb = spaceColor ? parseHex(spaceColor) : null
  const [hue, sat] = rgb ? hueSat(rgb) : [0, 0]
  const fill = sat < 0.25 ? GREY_FILL : FILLS.find(([max]) => hue < max)![1]
  return { fill, hover: mix(fill, '#000000', 0.1), text: BLOCK_TEXT }
}

export const statusColor = (status: Status): string => statusPillColor(status)
