/** General app settings: a synced row of the table `settings` for each that was changed. */

import { normalizeBurn, normalizeGoal, type Burn, type Goal } from './goal'
import { dietsFrom, type Diet } from './targets'
import { NO_SPORTS_LAYOUT, normalizeSportsLayout, type SportsLayout } from './sportsLayout'
import { NO_LAYOUT, normalizeLayout, type ReportLayout } from './reportLayout'
import { DEFAULT_ACCENT, isAccent, type Accent } from './accent'
import { PAGES } from './pages'
import { browserZone, isZone, wall } from './zone'
import type { SettingsAt } from './route'
import type { SettingRow } from './types'

export type TimeFormat = '24h' | '12h'
/** iso = 2026-12-19, ymd = 2026/12/19, dmy = 19/12/2026. Never month first. */
export type DateFormat = 'iso' | 'ymd' | 'dmy'
export type ColorBy = 'space' | 'list' | 'status'
/** Whose public holidays the calendar marks (lib/holidays.ts). */
export type Holidays = 'none' | 'malaga'

/** The date formats in the order Settings offers them. */
export const DATE_FORMATS: { value: DateFormat; label: string }[] = [
  { value: 'iso', label: 'yyyy-mm-dd' },
  { value: 'ymd', label: 'yyyy/mm/dd' },
  { value: 'dmy', label: 'dd/mm/yyyy' },
]

export interface Settings {
  /** 1 = Monday, 0 = Sunday. */
  weekStart: 0 | 1
  timeFormat: TimeFormat
  dateFormat: DateFormat
  /** IANA zone every day boundary uses; the browser's until one is stored. */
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
  /** The diets to pick from, the first one the usual. */
  diets: Diet[]
  /** The weight to lose to, hold or build to; null until one is set. */
  goal: Goal | null
  /** Where the figure for what a day burns comes from. */
  burn: Burn
  /** Eating only from `eatFrom` to `eatTo` (minutes after midnight), which may cross midnight. */
  fasting: boolean
  eatFrom: number
  eatTo: number
  /** The owner's arrangement of the Reports dashboard. */
  reportLayout: ReportLayout
  /** Where the logo and the bare address lead: the `home` of a page or `loc:<containerId>`. */
  home: string
  /** The list whose year views are on without being asked for; '' for none. */
  yearList: string
  holidays: Holidays
  /** Keys of the repeating series that were offered and turned down. */
  dismissedSeries: string[]
  sportsLayout: SportsLayout
  /** How many workouts a week the person aims for. */
  workoutsPerWeek: number
}

// Shape only: whether a location still exists, or a page is for this person, is decided where it
// is opened.
const isHome = (v: unknown): v is string =>
  typeof v === 'string' && (PAGES.some((p) => p.home === v) || /^loc:./.test(v))

export const DEFAULT_SETTINGS: Settings = {
  weekStart: 1,
  timeFormat: '24h',
  dateFormat: 'iso',
  timeZone: browserZone(),
  workDays: [1, 2, 3, 4, 5],
  workStart: 7 * 60,
  workEnd: 18 * 60,
  showWeekends: true,
  showWeekNumbers: true,
  fadePast: true,
  showRecurring: true,
  colorBy: 'space',
  accent: DEFAULT_ACCENT,
  diets: dietsFrom(undefined),
  goal: null,
  burn: normalizeBurn(undefined),
  reportLayout: NO_LAYOUT,
  home: 'overview',
  yearList: '',
  holidays: 'none',
  dismissedSeries: [],
  sportsLayout: NO_SPORTS_LAYOUT,
  workoutsPerWeek: 3,
  fasting: false,
  eatFrom: 12 * 60,
  eatTo: 22 * 60,
}

const isMin = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 1440

export const MAX_WEEK_GOAL = 7
const isWeekGoal = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_WEEK_GOAL

/** Stored value merged over the defaults; every field that does not validate falls back. */
export function normalizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  const days = Array.isArray(r.workDays)
    ? [...new Set(r.workDays.filter((x): x is number => Number.isInteger(x) && x >= 0 && x <= 6))]
    : d.workDays
  let start = isMin(r.workStart) ? r.workStart : d.workStart
  let end = isMin(r.workEnd) ? r.workEnd : d.workEnd
  if (end <= start) [start, end] = [d.workStart, d.workEnd]
  return {
    fasting: r.fasting === true,
    eatFrom: isMin(r.eatFrom) && r.eatFrom < 1440 ? r.eatFrom : d.eatFrom,
    eatTo: isMin(r.eatTo) && r.eatTo < 1440 ? r.eatTo : d.eatTo,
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
    diets: dietsFrom(r.diets),
    goal: normalizeGoal(r.goal),
    burn: normalizeBurn(r.burn),
    reportLayout: normalizeLayout(r.reportLayout),
    home: isHome(r.home) ? r.home : d.home,
    yearList: typeof r.yearList === 'string' ? r.yearList : d.yearList,
    holidays: r.holidays === 'malaga' ? r.holidays : d.holidays,
    dismissedSeries: Array.isArray(r.dismissedSeries)
      ? [...new Set(r.dismissedSeries.filter((k) => typeof k === 'string'))]
      : d.dismissedSeries,
    sportsLayout: normalizeSportsLayout(r.sportsLayout),
    workoutsPerWeek: isWeekGoal(r.workoutsPerWeek) ? r.workoutsPerWeek : d.workoutsPerWeek,
  }
}

/** The settings that stored rows give; a row unknown or unreadable here counts as not there. */
export function settingsOf(rows: SettingRow[]): Settings {
  const r = Object.fromEntries(
    rows.filter((x) => x.deleted_at === null).map((x) => [x.id, x.value]),
  )
  const hours = r.workHours as { start?: unknown; end?: unknown } | null | undefined
  return normalizeSettings({ ...r, workStart: hours?.start, workEnd: hours?.end })
}

/** The value of each row by its id. The ends of the working day only make sense together. */
export function settingValues(settings: Settings): Record<string, unknown> {
  const { workStart, workEnd, ...rest } = settings
  return { ...rest, workHours: { start: workStart, end: workEnd } }
}

/** The rows of the one value that held all settings before; migration 0030 does the same. */
export function splitSettings(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') return {}
  const { workStart, workEnd, ...rest } = value as Record<string, unknown>
  if (workStart == null && workEnd == null) return rest
  const { workStart: start, workEnd: end } = DEFAULT_SETTINGS
  return { ...rest, workHours: { start: workStart ?? start, end: workEnd ?? end } }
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

export type SettingsSection = SettingsAt

/** Scrolls the settings section `section` into view; false when there is none to show. */
export function focusSection(
  doc: { getElementById(id: string): { scrollIntoView(o?: { block: 'start' }): void } | null },
  section: SettingsSection | undefined,
): boolean {
  const el = section ? doc.getElementById(`settings-${section}`) : null
  el?.scrollIntoView({ block: 'start' })
  return !!el
}
