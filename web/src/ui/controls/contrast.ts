import { statusPillColor } from '../../lib/status'
import type { Status } from '../../lib/types'

/** Pill text colours of design-system 4.5: whichever gives the higher contrast. */
export const DARK_TEXT = '#111111'
export const LIGHT_TEXT = '#ffffff'
const MIN_CONTRAST = 4.5
const NEUTRAL = '#87909e'

function rgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const h = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number]
}

const hex = (c: number[]) =>
  '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

/** WCAG relative luminance of a hex colour (0 black .. 1 white). */
export function luminance(color: string): number {
  const c = (rgb(color) ?? [0, 0, 0]).map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!
}

/** WCAG contrast ratio of two hex colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

export interface PillColors {
  fill: string
  text: string
}

/**
 * Fill and text of a pill on `fill` (design-system 4.5): `#111` or `#fff`, whichever contrasts
 * more; when neither reaches 4.5:1 the fill is darkened until white text does.
 */
export function pillColors(fill: string): PillColors {
  const base = rgb(fill) ? fill.toLowerCase() : NEUTRAL
  const dark = contrastRatio(base, DARK_TEXT)
  const light = contrastRatio(base, LIGHT_TEXT)
  if (Math.max(dark, light) >= MIN_CONTRAST)
    return { fill: base, text: dark > light ? DARK_TEXT : LIGHT_TEXT }
  const c = rgb(base)!
  for (let k = 0.98; k > 0; k -= 0.02) {
    const next = hex(c.map((v) => v * k))
    if (contrastRatio(next, LIGHT_TEXT) >= MIN_CONTRAST) return { fill: next, text: LIGHT_TEXT }
  }
  return { fill: DARK_TEXT, text: LIGHT_TEXT }
}

/**
 * The design-system 4.5 table: built-in statuses in their own colours, except that COMPLETE
 * pills use the deeper `#257a51` fill with white text. Other colours follow `pillColors`.
 */
const COMPLETE_PILL = '#257a51'
export function statusPillColors(status: Status, color = statusPillColor(status)): PillColors {
  const own = color.toLowerCase() === statusPillColor(status).toLowerCase()
  if (status === 'complete' && own) return { fill: COMPLETE_PILL, text: LIGHT_TEXT }
  return pillColors(color)
}
