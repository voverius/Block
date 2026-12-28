/** The accent colour setting (design-r8 A): one choice that sets four CSS tokens. */

export type Accent = 'blue' | 'violet' | 'teal' | 'rose' | 'orange' | 'graphite'

/** The six accents in the order Settings offers them; `swatch` is the accent fill. */
export const ACCENTS: { id: Accent; label: string; swatch: string }[] = [
  { id: 'blue', label: 'Blue', swatch: '#3B6FE0' },
  { id: 'violet', label: 'Violet', swatch: '#7C5CDB' },
  { id: 'teal', label: 'Teal', swatch: '#0F8577' },
  { id: 'rose', label: 'Rose', swatch: '#C9447A' },
  { id: 'orange', label: 'Orange', swatch: '#B85C1E' },
  { id: 'graphite', label: 'Graphite', swatch: '#5F6672' },
]

export const DEFAULT_ACCENT: Accent = 'blue'

export const isAccent = (v: unknown): v is Accent => ACCENTS.some((a) => a.id === v)

/** Puts the accent on `<html data-accent>`; styles.css maps it to the tokens. */
export function applyAccent(
  accent: Accent,
  root: Pick<HTMLElement, 'setAttribute'> | undefined = typeof document === 'undefined'
    ? undefined
    : document.documentElement,
) {
  root?.setAttribute('data-accent', accent)
}
