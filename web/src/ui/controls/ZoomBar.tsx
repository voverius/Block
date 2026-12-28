import { Minus, Plus } from '../icons'

export interface ZoomBarProps {
  /** Fit is on: the middle button reads `Fit` and is tinted. */
  fit: boolean
  /** The level against Fit, shown on the middle button while Fit is off. */
  percent: number
  onZoomOut: () => void
  onZoomIn: () => void
  /** The middle button: back to Fit. */
  onFit: () => void
  /** The ends of the range: their buttons are disabled. */
  canZoomOut?: boolean
  canZoomIn?: boolean
  /** Phone sheets: 44px buttons. */
  large?: boolean
}

/**
 * `− Fit +` (design-r8 B): the zoom of a time grid, at the right of its 36px bottom bar
 * (`PageHeader bottom`) or inside a card. `Fit` is tinted while it is active.
 */
export function ZoomBar({
  fit,
  percent,
  onZoomOut,
  onZoomIn,
  onFit,
  canZoomOut = !fit,
  canZoomIn = true,
  large,
}: ZoomBarProps) {
  return (
    <div className={`zoom-bar${large ? ' large' : ''}`} role="group" aria-label="Zoom">
      <button
        type="button"
        className="zb-btn"
        aria-label="Zoom out"
        title="Zoom out (-)"
        disabled={!canZoomOut}
        onClick={onZoomOut}
      >
        <Minus size={14} aria-hidden />
      </button>
      <button
        type="button"
        className={`zb-btn zb-fit${fit ? ' cur' : ''}`}
        aria-pressed={fit}
        aria-label={fit ? 'Zoom: fit' : `Zoom: ${percent} percent, reset to fit`}
        title="Fit"
        onClick={onFit}
      >
        {fit ? 'Fit' : `${percent}%`}
      </button>
      <button
        type="button"
        className="zb-btn"
        aria-label="Zoom in"
        title="Zoom in (+)"
        disabled={!canZoomIn}
        onClick={onZoomIn}
      >
        <Plus size={14} aria-hidden />
      </button>
    </div>
  )
}
