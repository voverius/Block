/** Asks the calendar to show a day; works before the calendar is mounted. */
let pending: number | null = null

export function requestCalendarDay(ms: number): void {
  pending = ms
  window.dispatchEvent(new Event('block:calendar-day'))
}

export function takeCalendarDay(): number | null {
  const p = pending
  pending = null
  return p
}
