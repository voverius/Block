import { dayWords } from './dayFormat'
import { formatDuration } from './format'
import { clockText, type Settings } from './settings'
import { applyEntryText, type EntryTimes } from './timer'
import { getZone, wall, wallToMs, zoneAddDays, zoneDayKey, zoneDayStart } from './zone'

/** Like formatDuration, but 0 < d < 1m reads "<1m" and nothing at all reads "0h" (ClickUp). */
export function shortDuration(ms: number): string {
  if (ms <= 0) return '0h'
  return ms < 60_000 ? '<1m' : formatDuration(ms)
}

/** The date chip's text: "Today", "Yesterday", else "Wed 23 Dec" (the year when not this one). */
export function chipDate(dayMs: number, now: number): string {
  const today = zoneDayStart(now)
  const day = zoneDayStart(dayMs)
  if (day === today) return 'Today'
  if (day === zoneAddDays(today, -1)) return 'Yesterday'
  return dayWords(wall(day), { year: wall(now).y })
}

/** The zone's short name at a moment ("CET", "CEST"); "GMT+1" style where none exists. */
export function zoneAbbr(ms: number, tz: string = getZone()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, timeZoneName: 'short' })
  return parts.formatToParts(new Date(ms)).find((p) => p.type === 'timeZoneName')?.value ?? tz
}

/** "Tue 2 Jan, 10:20 – 11:21 CET": a time entry row's text; a running entry ends "now". */
export function entryWhen(
  start: number,
  end: number | null,
  now: number,
  format: Settings['timeFormat'],
): string {
  const day = dayWords(wall(start), { year: wall(now).y })
  const other = end !== null && zoneDayKey(end) !== zoneDayKey(start)
  const to =
    end === null
      ? 'now'
      : other
        ? `${dayWords(wall(end), { year: false })}, ${clockText(end, format)}`
        : clockText(end, format)
  return `${day}, ${clockText(start, format)} – ${to} ${zoneAbbr(start)}`
}

/** True when the entry ends on a later day than it starts (shown as "Next day"). */
export function crossesMidnight({ start, end }: EntryTimes): boolean {
  return zoneDayKey(end) !== zoneDayKey(start)
}

const DAY_MS = 86_400_000
const HOUR_DAY = 24 * 60

/** `min` minutes into the day of `ms` (Settings zone). */
const onDayOf = (ms: number, min: number) => {
  const w = wall(ms)
  return wallToMs(w.y, w.m, w.d, 0, min)
}
const minuteOf = (ms: number) => wall(ms).h * 60 + wall(ms).min
/** A chip edit works in whole minutes, as the chips show them (a timer's seconds go). */
const toMinute = (ms: number) => Math.floor(ms / 60_000) * 60_000

/** The entry form after its date chip picks a day: the same start time there, same duration. */
export function rangeOnDay(t: EntryTimes, dayStartMs: number): EntryTimes {
  const start = onDayOf(dayStartMs, minuteOf(t.start))
  return { start, end: start + toMinute(t.end) - toMinute(t.start) }
}

/** After the start chip: the start at `min` on its day, and the end pulled along (ClickUp). */
export function rangeWithStart(t: EntryTimes, min: number): EntryTimes {
  const start = onDayOf(t.start, min)
  return { start, end: start + toMinute(t.end) - toMinute(t.start) }
}

/**
 * After the end chip: an entry under a day ends within a day after its start (an end before
 * the start is the next day); a longer one keeps the end's day while that stays after the start.
 */
export function rangeWithEnd(t: EntryTimes, min: number): EntryTimes {
  const start = toMinute(t.start)
  if (t.end - t.start >= DAY_MS) {
    const end = onDayOf(t.end, min)
    if (end > start) return { start, end }
  }
  const end = onDayOf(start, min)
  return { start, end: end > start ? end : onDayOf(start, min + HOUR_DAY) }
}

/** Under the range: nothing on the same day, "Next day", or the end's date further on. */
export function endDayLabel(t: EntryTimes, now: number): string | null {
  if (!crossesMidnight(t)) return null
  if (zoneDayKey(t.end) === zoneDayKey(zoneAddDays(zoneDayStart(t.start), 1))) return 'Next day'
  return `Ends ${chipDate(t.end, now)}`
}

/**
 * An entry form's times, and whether a typed duration still ends now: true for a new entry
 * until its date or a time chip is edited (ClickUp: "1h 30m" ends now).
 */
export interface EntryDraft {
  times: EntryTimes
  endsNow: boolean
}

/**
 * Typed text into the form: a duration ends now while `endsNow`, else keeps the start; a range
 * lands on today while `endsNow`, else on the form's date. Null when the text is neither.
 */
export function typeDraft(d: EntryDraft, text: string, now: number): EntryDraft | null {
  const day = zoneDayStart(d.endsNow ? now : d.times.start)
  const times = applyEntryText(text, d.times, day, undefined, d.endsNow ? now : undefined)
  return times && { ...d, times }
}

/** A Timer panel row's time: "9:00–10:30" on one day; both dates when it crosses midnight. */
export function entryClock(
  start: number,
  end: number | null,
  now: number,
  format: Settings['timeFormat'],
): string {
  if (end !== null && crossesMidnight({ start, end })) return entryWhen(start, end, now, format)
  return `${clockText(start, format)}–${end === null ? 'now' : clockText(end, format)}`
}
