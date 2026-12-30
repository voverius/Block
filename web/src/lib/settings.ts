/** General app settings: one synced JSON value (budget_settings, key `app`). */

import { NO_LAYOUT, normalizeLayout, type ReportLayout } from './reportLayout'
import { DEFAULT_ACCENT, isAccent, type Accent } from './accent'
import { DEFAULT_ZONE, isZone, wall } from './zone'

export type TimeFormat = '24h' | '12h'
/** iso = 2026-12-19, ymd = 2026/12/19, dmy = 19/12/2026. Never month first. */
export type DateFormat = 'iso' | 'ymd' | 'dmy'
export type ColorBy = 'space' | 'list' | 'status'

/** The date formats in the order Settings offers them. */
export const DATE_FORMATS: { value: DateFormat; label: string }[] = [
  { value: 'iso', label: 'yyyy-mm-dd' },
  { value: 'ymd', label: 'yyyy/mm/dd' },
  { value: 'dmy', label: 'dd/mm/yyyy' },
]

export interface Settings {
  /** The shape of the stored value; one without it dates from the 07:00 to 18:00 default. */
  v: 2
  /** 1 = Monday, 0 = Sunday. */
  weekStart: 0 | 1
  timeFormat: TimeFormat
  dateFormat: DateFormat
  /** IANA zone every day boundary uses (default Europe/Madrid, the ClickUp workspace zone). */
  timeZone: string
  /** 0 = Sunday ... 6 = Saturday. */
  workDays: number[]
  /** Minutes after midnight. */
  workStart: number
  workEnd: number
  showWeekends: boolean
  showWeekNumbers: boolean
  fadePast: boolean
  /** Calendar Customize: ghost blocks of future recurring occurrences. */
  showRecurring: boolean
  /** Calendar Customize: what a block's colour follows. */
  colorBy: ColorBy
  /** Settings › Appearance: the accent of current and selected things (design-r8 A). */
  accent: Accent
  /** The owner's arrangement of the Reports dashboard. */
  reportLayout: ReportLayout
  /** Where the logo and the bare address lead: a page of `HOME_PAGES` or `loc:<containerId>`. */
  home: string
}

/** The pages that can be home, in the order Settings offers them. */
export const HOME_PAGES = [
  { value: 'overview', label: 'Overview' },
  { value: 'calendar', label: 'Calendar' },
  { value: 'budget', label: 'Budget' },
  { value: 'reports', label: 'Reports' },
  { value: 'library', label: 'Library' },
] as const

// Shape only: whether a location still exists is decided where the containers are loaded.
const isHome = (v: unknown): v is string =>
  typeof v === 'string' && (HOME_PAGES.some((p) => p.value === v) || /^loc:./.test(v))

export const SETTINGS_KEY = 'app'

export const DEFAULT_SETTINGS: Settings = {
  v: 2,
  weekStart: 1,
  timeFormat: '24h',
  dateFormat: 'iso',
  timeZone: DEFAULT_ZONE,
  workDays: [1, 2, 3, 4, 5],
  workStart: 6 * 60,
  workEnd: 20 * 60,
  showWeekends: true,
  showWeekNumbers: true,
  fadePast: true,
  showRecurring: true,
  colorBy: 'space',
  accent: DEFAULT_ACCENT,
  reportLayout: NO_LAYOUT,
  home: 'overview',
}

const isMin = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1440

/** Stored value merged over the defaults; every field that does not validate falls back. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  const days = Array.isArray(r.workDays)
    ? [...new Set(r.workDays.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6))]
    : d.workDays
  let start = isMin(r.workStart) ? r.workStart : d.workStart
  let end = isMin(r.workEnd) ? r.workEnd : d.workEnd
  // Every save stores all fields, so the first default hours are in the value unasked.
  const unasked = r.v !== 2 && start === 7 * 60 && end === 18 * 60
  if (end <= start || unasked) [start, end] = [d.workStart, d.workEnd]
  return {
    v: 2,
    weekStart: r.weekStart === 0 ? 0 : 1,
    timeFormat: r.timeFormat === '12h' ? '12h' : '24h',
    // A stored mm/dd/yyyy (the removed American option) reads as day first.
    dateFormat:
      (r.dateFormat as string) === 'mdy'
        ? 'dmy'
        : DATE_FORMATS.some((f) => f.value === r.dateFormat)
          ? (r.dateFormat as DateFormat)
          : 'iso',
    timeZone: isZone(r.timeZone) ? r.timeZone : d.timeZone,
    workDays: days.sort((a, b) => a - b),
    workStart: start,
    workEnd: end,
    showWeekends: typeof r.showWeekends === 'boolean' ? r.showWeekends : d.showWeekends,
    showWeekNumbers: typeof r.showWeekNumbers === 'boolean' ? r.showWeekNumbers : d.showWeekNumbers,
    fadePast: typeof r.fadePast === 'boolean' ? r.fadePast : d.fadePast,
    showRecurring: typeof r.showRecurring === 'boolean' ? r.showRecurring : d.showRecurring,
    colorBy: r.colorBy === 'list' || r.colorBy === 'status' ? r.colorBy : d.colorBy,
    accent: isAccent(r.accent) ? r.accent : d.accent,
    reportLayout: normalizeLayout(r.reportLayout),
    home: isHome(r.home) ? r.home : d.home,
  }
}

const p2 = (n: number) => String(n).padStart(2, '0')

/** "07:00" for a minute of the day (the value of a time input, FullCalendar's businessHours). */
export const minutesToClock = (min: number) => `${p2(Math.floor(min / 60))}:${p2(min % 60)}`

/** Minute of the day of "07:00", or null when it is not a time. */
export function clockToMinutes(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim())
  if (!m) return null
  const min = Number(m[1]) * 60 + Number(m[2])
  return Number(m[2]) < 60 && min <= 1440 ? min : null
}

/** FullCalendar `businessHours`: working days and hours shade everything else. */
export function businessHours(s: Settings) {
  return {
    daysOfWeek: s.workDays,
    startTime: minutesToClock(s.workStart),
    endTime: minutesToClock(s.workEnd),
  }
}

/** A time of day (Settings zone) in the chosen format: "7:00" or "7:00 am" (design-system 5). */
export function clockText(ms: number, format: TimeFormat): string {
  const d = wall(ms)
  if (format === '24h') return `${d.h}:${p2(d.min)}`
  return `${d.h % 12 || 12}:${p2(d.min)} ${d.h < 12 ? 'am' : 'pm'}`
}

/** A minute of the day (0..1440) in the chosen format: "07:00" or "7:00 am". */
export function clockLabel(min: number, format: TimeFormat): string {
  if (format === '24h') return minutesToClock(min)
  const h = Math.floor(min / 60) % 24
  return `${h % 12 || 12}:${p2(min % 60)} ${h < 12 ? 'am' : 'pm'}`
}

/** Minute of the day typed as "7:30 pm", "19:30", "7pm" or "24:00"; null when not a time. */
export function parseClockText(text: string): number | null {
  const t = text.trim().toLowerCase()
  if (/^24:?(00)?$/.test(t)) return 1440
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a|p)?$/.exec(t)
  if (!m) return null
  let h = Number(m[1])
  const min = Number(m[2] ?? 0)
  if (min > 59) return null
  if (m[3]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (m[3].startsWith('p') ? 12 : 0)
  } else if (h > 23) return null
  return h * 60 + min
}

/** The stored YYYY-MM-DD of a day typed in the chosen format (ISO is always accepted); else null. */
export function parseDayText(text: string): string | null {
  const m = /^(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})$/.exec(text.trim())
  if (!m) return null
  let [y, mo, d] = [m[1]!, m[2]!, m[3]!]
  if (y.length !== 4) {
    if (d.length !== 4) return null
    // dd/mm/yyyy
    ;[y, mo, d] = [d, m[2]!, m[1]!]
  }
  const [yy, mm, dd] = [Number(y), Number(mo), Number(d)]
  const t = new Date(Date.UTC(yy, mm - 1, dd))
  if (t.getUTCFullYear() !== yy || t.getUTCMonth() !== mm - 1 || t.getUTCDate() !== dd) return null
  return `${y}-${p2(mm)}-${p2(dd)}`
}

/** The calendar day of a moment (Settings zone) in the chosen format. */
export function dateText(ms: number, format: DateFormat): string {
  const d = wall(ms)
  return dayText(`${d.y}-${p2(d.m + 1)}-${p2(d.d)}`, format)
}

/** A moment as date and time in the chosen formats: "2026-12-09 07:05" or "09/12/2026 7:05 am". */
export function dateTimeText(ms: number, s: Pick<Settings, 'dateFormat' | 'timeFormat'>): string {
  return `${dateText(ms, s.dateFormat)} ${clockText(ms, s.timeFormat)}`
}

/** A stored YYYY-MM-DD day in the chosen format; anything else is returned unchanged. */
export function dayText(day: string, format: DateFormat): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m || format === 'iso') return day
  if (format === 'ymd') return `${m[1]}/${m[2]}/${m[3]}`
  return `${m[3]}/${m[2]}/${m[1]}`
}

/** Day numbers of the week in display order: [1..6, 0] for Monday first. */
export const weekOrder = (weekStart: 0 | 1): number[] =>
  weekStart === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6]

export type SettingsSection = 'calendar' | 'labour' | 'sync'

/** Scrolls the settings section `section` into view; false when there is none to show. */
export function focusSection(
  doc: { getElementById(id: string): { scrollIntoView(o?: { block: 'start' }): void } | null },
  section: SettingsSection | undefined,
): boolean {
  const el = section ? doc.getElementById(`settings-${section}`) : null
  el?.scrollIntoView({ block: 'start' })
  return !!el
}
