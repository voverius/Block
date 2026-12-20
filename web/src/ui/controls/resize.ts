const clamp = (w: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, w)))

/** Column width while dragging: the width at drag start plus the pointer's travel, clamped. */
export const dragWidth = (start: number, fromX: number, x: number, min: number, max: number) =>
  clamp(start + x - fromX, min, max)

/** Column width after an arrow key on the handle: 8px steps, 32px with Shift; else null. */
export function keyWidth(
  width: number,
  key: string,
  shift: boolean,
  min: number,
  max: number,
): number | null {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
  const step = (shift ? 32 : 8) * (key === 'ArrowLeft' ? -1 : 1)
  return clamp(width + step, min, max)
}
