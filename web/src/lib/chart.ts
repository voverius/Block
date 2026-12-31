/** A few round steps across the values, for a chart's scale. */
export function gridOf(values: number[], steps: number[], most = 3) {
  let low = Math.min(...values)
  let high = Math.max(...values)
  const step = steps.find((s) => (high - low) / s <= most) ?? steps.at(-1)!
  // A flat line sits in the middle, not on the floor.
  if (low === high) {
    low -= step
    high += step
  }
  const bottom = Math.floor(low / step) * step
  const top = Math.max(bottom + step, Math.ceil(high / step) * step)
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => {
    return bottom + i * step
  })
  return { bottom, top, ticks }
}
