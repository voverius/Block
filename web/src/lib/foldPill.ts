/** What a hidden block tells the fold pill: its colours, its past state and its tooltip line. */
export interface Hidden {
  /** The block's hue `--h` (its space's colour family). */
  hue: string
  /** The block's exact status colour (its 6px stripe). */
  stripe: string
  /** Whether the block ended before now. */
  past: boolean
  tip: string
}

export interface FoldPill {
  text: string
  /** The pill's tint: the nearest hidden block's hue (`--h`), empty when it has none. */
  hue: string
  /** One distinct hue per colour among the hidden blocks (up to 4), only when there are several. */
  dots: string[]
}

/** The widest a pill text may be for a column of this width (px): full, short, then a count. */
const FULL_MIN = 140
const SHORT_MIN = 90

/**
 * The pill of a day column: `↓ 1 task below` or `↑ 3 tasks above`, in the hue of the blocks it
 * hides (the nearest one's when they differ, plus one dot per distinct hue). `hidden` is ordered
 * nearest first. A narrow column gets a shorter text.
 */
export function foldPill(side: 'above' | 'below', hidden: Hidden[], width: number): FoldPill {
  const n = hidden.length
  const arrow = side === 'above' ? '↑' : '↓'
  let text = `${arrow} ${n}`
  if (width >= SHORT_MIN) text += ` ${side}`
  if (width >= FULL_MIN) text = `${arrow} ${n} ${n === 1 ? 'task' : 'tasks'} ${side}`
  const hues = [...new Set(hidden.map((h) => h.hue).filter(Boolean))]
  return {
    text,
    hue: hidden.find((h) => h.hue)?.hue ?? '',
    dots: hues.length > 1 ? hues.slice(0, 4) : [],
  }
}
