import { addDays, dayStart, itemSpan } from './calendar'
import { DEFAULT_RULE, occurrenceId, type RecurrenceRule } from './recurrence'
import { clockLabel, type TimeFormat } from './settings'
import type { Item, Recurrence } from './types'
import { wall } from './zone'

/**
 * ClickUp's API hides recurrence rules, so a series such as "Gym" arrives as separate tasks.
 * These helpers find them: tasks with the same name in the same list that keep to a regular
 * weekday and time over the last weeks.
 */
export interface SeriesSuggestion {
  /** `listId|name`, the key a dismissed suggestion is remembered by. */
  key: string
  name: string
  containerId: string
  /** The latest occurrence; it becomes the series head. */
  headId: string
  itemIds: string[]
  /** 0 = Sunday ... 6 = Saturday. */
  weekdays: number[]
  /** Start, minutes after midnight. */
  timeMin: number
  durationMin: number
  rule: RecurrenceRule
  occurrences: number
  /**
   * Meets the bar for applying on its own (screens §1, measured on the current habit): ≥6
   * occurrences at the usual start, that start on ≥80% of the task's days in the last four
   * weeks, each weekday of the pattern kept in two of the last three weeks.
   */
  confident: boolean
}

/** A recurrence row as the series helpers read it. */
export type SeriesRow = Pick<Recurrence, 'item_id' | 'deleted_at'> &
  Partial<Pick<Recurrence, 'id' | 'rule'>>

type Probe = Pick<
  Item,
  | 'id'
  | 'container_id'
  | 'name'
  | 'start_at'
  | 'due_at'
  | 'deleted_at'
  | 'archived'
  | 'parent_item_id'
>

export const LOOKBACK_DAYS = 56
const MIN_OCCURRENCES = 3
/** Share of the occurrences that must keep to the usual time, and of weeks a weekday needs. */
const TIME_SHARE = 0.6
const WEEK_SHARE = 0.6
/** A weekday that turns up in most of the latest weeks counts even if it is new (a habit that grew). */
const RECENT_WEEKS = 3
const RECENT_SHARE = 0.6

const CONFIDENT_MIN = 6
const CONFIDENT_SHAPE = 0.8
const CONFIDENT_WEEKS = 0.66

const minuteOf = (ms: number) => {
  const d = wall(ms)
  return d.h * 60 + d.min
}
const weekKey = (ms: number) => dayStart(addDays(ms, -((wall(ms).wd + 6) % 7)))

const ruleOf = (r: SeriesRow): RecurrenceRule =>
  ({
    ...DEFAULT_RULE,
    ...((typeof r.rule === 'string' ? JSON.parse(r.rule) : r.rule) as object),
  }) as RecurrenceRule

/** Live (not stopped) series rows. */
export const liveSeries = <R extends SeriesRow>(rows: readonly R[]): R[] =>
  rows.filter((r) => r.deleted_at === null && !ruleOf(r).dismissed)

/** Keys (`listId|name`) of series the owner undid or stopped: never inferred again. */
export function dismissedKeys(rows: readonly SeriesRow[]): Set<string> {
  const out = new Set<string>()
  for (const r of rows) {
    const rule = ruleOf(r)
    if (rule.dismissed && rule.key) out.add(rule.key)
  }
  return out
}

/**
 * Whether a task belongs to a series: its head, a task linked when the series was inferred or
 * moved on its own, or an occurrence created from the series (its id derives from the series
 * and the day). A task that merely shares the name or the slot never belongs.
 */
export function isSeriesMember(
  r: SeriesRow,
  item: Pick<Item, 'id' | 'start_at' | 'due_at'>,
): boolean {
  if (r.item_id === item.id) return true
  const rule = ruleOf(r)
  if (rule.members?.includes(item.id)) return true
  const at = item.start_at ?? item.due_at
  return !!r.id && at !== null && occurrenceId(r.id, at) === item.id
}

export const seriesKey = (containerId: string, name: string) =>
  `${containerId}|${name.trim().toLowerCase()}`

/** Series worth suggesting, the most frequent first. Tasks that already repeat are skipped. */
export function suggestSeries(
  items: readonly Probe[],
  recurrences: readonly SeriesRow[],
  now: number,
  /** Containers whose tasks never count: hidden, archived or deleted ones and below. */
  excluded: ReadonlySet<string> = new Set(),
): SeriesSuggestion[] {
  const live = liveSeries(recurrences)
  const repeating = (i: Probe) => live.some((r) => isSeriesMember(r, i))
  const taken = new Set([
    ...dismissedKeys(recurrences),
    ...live.map((r) => ruleOf(r).key).filter((k): k is string => !!k),
  ])
  const from = now - LOOKBACK_DAYS * 86_400_000
  const to = addDays(dayStart(now), 1)
  const groups = new Map<string, { item: Probe; start: number; end: number }[]>()
  for (const i of items) {
    if (i.deleted_at !== null || i.archived || !i.name.trim()) continue
    if (excluded.has(i.container_id)) continue
    const span = itemSpan(i)
    if (!span || span.allDay || span.start < from || span.start >= to) continue
    const k = seriesKey(i.container_id, i.name)
    groups.set(k, [...(groups.get(k) ?? []), { item: i, start: span.start, end: span.end }])
  }
  const out: SeriesSuggestion[] = []
  for (const [key, all] of groups) {
    if (taken.has(key) || all.some((o) => repeating(o.item))) continue
    // One occurrence per day.
    const byDay = new Map<number, (typeof all)[number]>()
    for (const o of all.sort((a, b) => a.start - b.start)) {
      if (!byDay.has(dayStart(o.start))) byDay.set(dayStart(o.start), o)
    }
    const days = [...byDay.values()]
    if (days.length < MIN_OCCURRENCES) continue
    // A series is found by its usual start time; the odd long session on another day does not
    // break it, and the duration is the most common one.
    const shape = (o: { start: number; end: number }) =>
      `${Math.round(minuteOf(o.start) / 15) * 15}`
    const counts = new Map<string, number>()
    for (const o of days) counts.set(shape(o), (counts.get(shape(o)) ?? 0) + 1)
    const [usual, n] = [...counts].sort((a, b) => b[1] - a[1])[0]!
    if (n / days.length < TIME_SHARE) continue
    const fits = days.filter((o) => shape(o) === usual)
    const weeks = fits.map((o) => weekKey(o.start))
    const span = Math.round((Math.max(...weeks) - Math.min(...weeks)) / (7 * 86_400_000)) + 1
    if (span < 2) continue
    const perDay = new Map<number, Set<number>>()
    for (const o of fits) {
      const wd = wall(o.start).wd
      perDay.set(wd, (perDay.get(wd) ?? new Set()).add(weekKey(o.start)))
    }
    const need = Math.max(2, Math.ceil(WEEK_SHARE * span))
    const last = Math.max(...weeks)
    const recentFrom = last - (Math.min(RECENT_WEEKS, span) - 1) * 7 * 86_400_000 - 3_600_000 * 4
    const recentNeed = Math.max(2, Math.ceil(RECENT_SHARE * Math.min(RECENT_WEEKS, span)))
    const weekdays = [...perDay]
      .filter(
        ([, w]) => w.size >= need || [...w].filter((k) => k >= recentFrom).length >= recentNeed,
      )
      .map(([d]) => d)
      .sort((a, b) => a - b)
    const covered = fits.filter((o) => weekdays.includes(wall(o.start).wd))
    if (covered.length < MIN_OCCURRENCES || covered.length / days.length < TIME_SHARE) continue
    const head = covered[covered.length - 1]!
    const lengths = new Map<number, number>()
    for (const o of covered) {
      const m = Math.round((o.end - o.start) / 300_000) * 5
      lengths.set(m, (lengths.get(m) ?? 0) + 1)
    }
    const durationMin = [...lengths].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0]
    const daily = weekdays.length === 7
    // The bar for applying without asking (screens §1), measured on the habit as it is now, so
    // a phase with other sessions or a week off does not hide a settled routine: at least six
    // occurrences at the usual start; over the last four weeks that start on ≥80% of the days
    // the task occurred; each weekday of the pattern kept in most of the last three weeks.
    const lastDay = dayStart(head.start)
    const recentDays = days.filter((o) => o.start >= addDays(lastDay, -27))
    const recentShare =
      recentDays.filter((o) => shape(o) === usual).length / Math.max(1, recentDays.length)
    const headWeek = weekKey(head.start)
    const weekdayKept = (wd: number) => {
      let possible = 0
      let present = 0
      for (let k = 0; k < RECENT_WEEKS; k++) {
        const day = addDays(addDays(headWeek, -7 * k), (wd + 6) % 7)
        if (day > lastDay) continue
        possible++
        if (fits.some((o) => dayStart(o.start) === day)) present++
      }
      return possible > 0 && present / possible >= CONFIDENT_WEEKS
    }
    const confident =
      fits.length >= CONFIDENT_MIN && recentShare >= CONFIDENT_SHAPE && weekdays.every(weekdayKept)
    out.push({
      key,
      name: head.item.name,
      containerId: head.item.container_id,
      headId: head.item.id,
      itemIds: all.map((o) => o.item.id),
      weekdays,
      timeMin: minuteOf(head.start),
      durationMin,
      occurrences: covered.length,
      confident,
      rule: {
        ...DEFAULT_RULE,
        every: 1,
        unit: daily ? 'day' : 'week',
        weekdays: daily ? [] : weekdays,
        timeMin: minuteOf(head.start),
        trigger: 'schedule',
        action: 'create',
        durationMin,
        inferred: true,
        key,
      },
    })
  }
  return out.sort((a, b) => b.occurrences - a.occurrences || a.name.localeCompare(b.name))
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "daily", "Mon–Sat" for a run of days (the week runs Monday first), else "Mon, Wed, Fri". */
export function weekdaysLabel(weekdays: readonly number[]): string {
  const order = [...weekdays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
  if (order.length === 7) return 'daily'
  const idx = order.map((d) => (d + 6) % 7)
  const run = idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1)
  if (order.length >= 3 && run) return `${DAY[order[0]!]}–${DAY[order.at(-1)!]}`
  return order.map((d) => DAY[d]).join(', ')
}

/** A minute of the day as design-system 5 writes it: `7:00`, `14:30` or `7:00 am`. */
export const minuteText = (min: number, format: TimeFormat = '24h'): string =>
  format === '12h'
    ? clockLabel(min % 1440, format)
    : `${Math.floor(min / 60) % 24}:${String(min % 60).padStart(2, '0')}`

/** "Mon–Sat 7:00–7:15" (or "daily 7:00"): the days and times of a pattern. */
export function patternText(
  weekdays: readonly number[],
  timeMin: number | null,
  durationMin: number | null,
  format: TimeFormat = '24h',
): string {
  const days = weekdaysLabel(weekdays)
  if (timeMin === null) return days
  const end = durationMin ? `–${minuteText(timeMin + durationMin, format)}` : ''
  return `${days} ${minuteText(timeMin, format)}${end}`
}

/** "Gym repeats Mon–Sat 7:00–7:15". */
export function suggestionText(s: SeriesSuggestion, format: TimeFormat = '24h'): string {
  return `${s.name} repeats ${patternText(s.weekdays, s.timeMin, s.durationMin, format)}`
}

/** The suggestion an item belongs to, if any. */
export const suggestionFor = (list: readonly SeriesSuggestion[], itemId: string) =>
  list.find((s) => s.itemIds.includes(itemId))

/** The rule with the days, start time and length the owner picked; seven days make it daily. */
export function editedRule(
  base: RecurrenceRule,
  weekdays: readonly number[] | null,
  timeMin: number,
  durationMin: number,
  trigger: RecurrenceRule['trigger'] = base.trigger,
): RecurrenceRule {
  // A monthly, quarterly or yearly series has no days to pick: its unit stays.
  if (weekdays === null) return { ...base, timeMin, durationMin, trigger }
  const days = [...new Set(weekdays)].sort((a, b) => a - b)
  const daily = days.length === 7
  return {
    ...base,
    every: 1,
    unit: daily ? 'day' : 'week',
    weekdays: daily ? [] : days,
    timeMin,
    durationMin,
    trigger,
  }
}

/**
 * The live series an item belongs to (see `isSeriesMember`) as `{ seriesId, headId, rule }`, or
 * null. Sharing a name with a series task is not enough.
 */
export function existingSeries(
  items: readonly Pick<Item, 'id' | 'start_at' | 'due_at'>[],
  recurrences: readonly SeriesRow[],
  itemId: string,
): { seriesId: string; headId: string; rule: RecurrenceRule } | null {
  const me = items.find((i) => i.id === itemId)
  if (!me) return null
  const live = liveSeries(recurrences)
  const hit = live.find((r) => r.item_id === itemId) ?? live.find((r) => isSeriesMember(r, me))
  if (!hit) return null
  return { seriesId: hit.id ?? '', headId: hit.item_id, rule: ruleOf(hit) }
}
