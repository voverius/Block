/** The settings patch for a new working-hours start or end; the other end follows on inversion. */
export function hoursPatch(
  cur: { workStart: number; workEnd: number },
  p: { workStart?: number; workEnd?: number },
): { workStart?: number; workEnd?: number } {
  const start = p.workStart ?? cur.workStart
  const end = p.workEnd ?? cur.workEnd
  if (end > start) return p
  if (p.workStart !== undefined) return { workStart: start, workEnd: Math.min(1440, start + 60) }
  return { workEnd: end, workStart: Math.max(0, end - 60) }
}

/** The working days with `day` added or removed. */
export const toggleDay = (days: number[], day: number): number[] =>
  (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]).sort((a, b) => a - b)
