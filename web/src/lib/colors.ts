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

/** One block state (design-system 4.6): every fill is opaque. */
export interface BlockState {
  fill: string
  hover: string
  text: string
  border: string
}

export interface BlockColors extends BlockState {
  /** Dashed border of a future recurring occurrence (same fill as upcoming). */
  ghostBorder: string
  /** A block whose end is past: a dark tint of the pastel with light text, never opacity. */
  past: BlockState
}

/** Text on past blocks; at least 4.78:1 on every past fill. */
export const BLOCK_PAST_TEXT = '#d5d6d7'
const PAST_BASE = '#161616'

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
  const pastFill = mix(PAST_BASE, fill, 0.38)
  return {
    fill,
    hover: mix(fill, '#000000', 0.08),
    text: BLOCK_TEXT,
    border: mix(fill, '#000000', 0.25),
    ghostBorder: mix(fill, '#000000', 0.45),
    past: {
      fill: pastFill,
      hover: mix(pastFill, '#000000', 0.08),
      text: BLOCK_PAST_TEXT,
      border: mix(PAST_BASE, fill, 0.5),
    },
  }
}

export const statusColor = (status: Status): string => statusPillColor(status)
