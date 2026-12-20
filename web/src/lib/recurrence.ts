import { uuidv5 } from './uuid5'
import { getZone, wall, wallToMs, zoneDayKey } from './zone'

export type RecurUnit = 'day' | 'week' | 'month' | 'quarter' | 'year'
export type RecurEnd =
  { kind: 'never' } | { kind: 'date'; at: number } | { kind: 'count'; n: number }

export interface RecurrenceRule {
  every: number
  unit: RecurUnit
  /** 0 = Sunday ... 6 = Saturday; only used when the unit is a week. */
  weekdays: number[]
  /** Minutes after local midnight; null keeps the time of the first occurrence. */
  timeMin: number | null
  /** `complete` counts from the moment the task is completed ("days after"). */
  trigger: 'schedule' | 'complete'
  /** `reopen` reuses the task; `create` leaves it done and makes a new one. */
  action: 'create' | 'reopen'
  reopenStatus: 'todo' | 'in_progress'
  end: RecurEnd
  skipWeekends: boolean
  /** Length of each occurrence in minutes; absent keeps the head task's own length. */
  durationMin?: number | null
  /** Which day of the month a monthly (quarterly, yearly) rule lands on; `date` by default. */
  monthDay?: MonthDay
  /** A monthly date on a weekend stays, or moves to the Friday before or the Monday after. */
  weekend?: 'keep' | 'friday' | 'monday'
  /** What a created task carries over (ClickUp "Include in new task"); defaults when absent. */
  copy?: CopyOptions
  /** Applied by Block from a pattern in the tasks (ClickUp's API hides the real rule). */
  inferred?: boolean
  /** `listId|name` of the pattern, so a stopped series is never inferred again. */
  key?: string
  /** Tasks linked to the series: those that formed the pattern and moved occurrences. */
  members?: string[]
  /** Occurrence days (YYYY-MM-DD, Settings zone) the owner skipped. */
  skips?: string[]
  /** Undone or stopped: no occurrences, never re-inferred. */
  dismissed?: boolean
  /**
   * The Settings time zone when the series was made: its occurrences keep their wall clock
   * there, so changing the zone setting moves them with the tasks they follow.
   */
  zone?: string
}

/**
 * ClickUp's monthly "On" choices: the same date, the same weekday of the month (a fifth one
 * becomes the last), the first or last day, the first or last business day.
 */
export type MonthDay = 'date' | 'weekday' | 'first' | 'last' | 'first_business' | 'last_business'

/** ClickUp's "Include in new task" options that Block has data for. */
export interface CopyOptions {
  description: boolean
  subtasks: boolean
  /** Shift subtask dates by as much as the task's own dates move. */
  remapSubtaskDates: boolean
  checklists: boolean
  /** Keep checklist items ticked; off resets them. */
  keepChecked: boolean
  fields: boolean
  /** Waiting on, blocking and linked tasks. */
  relationships: boolean
  attachments: boolean
}

/** ClickUp's defaults: everything on except checked items and attachments. */
export const DEFAULT_COPY: CopyOptions = {
  description: true,
  subtasks: true,
  remapSubtaskDates: true,
  checklists: true,
  keepChecked: false,
  fields: true,
  relationships: true,
  attachments: false,
}

export const DEFAULT_RULE: RecurrenceRule = {
  every: 1,
  unit: 'day',
  weekdays: [],
  timeMin: null,
  trigger: 'schedule',
  action: 'reopen',
  reopenStatus: 'todo',
  end: { kind: 'never' },
  skipWeekends: false,
}

const SERIES_NAMESPACE = 'b10c4e00-5e71-5000-8000-0000000000b1'
const MAX_STEPS = 5000

/** The occurrence's day (YYYY-MM-DD) in the Settings time zone. */
export const occurrenceKey = (ms: number): string => zoneDayKey(ms)

/** Same series and local day give the same id on every device, so offline devices never fork. */
export function occurrenceId(seriesId: string, ms: number): string {
  return uuidv5(`${seriesId}|${occurrenceKey(ms)}`, SERIES_NAMESPACE)
}

const MONTHS_PER: Record<RecurUnit, number> = { day: 0, week: 0, month: 1, quarter: 3, year: 12 }

/** Weekday (0 = Sunday) of a calendar date; days overflow like `new Date(y, m, d)`. */
const weekday = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).getUTCDay()
const isWeekend = (y: number, m: number, d: number) => {
  const w = weekday(y, m, d)
  return w === 0 || w === 6
}
const monthLength = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate()

/** Day of month `m` that a monthly rule anchored at `a` (Settings zone) lands on. */
function monthDayOf(kind: MonthDay, y: number, m: number, a: { d: number; wd: number }): number {
  const last = monthLength(y, m)
  let day: number
  switch (kind) {
    case 'first':
      return 1
    case 'last':
      return last
    case 'first_business':
      for (day = 1; isWeekend(y, m, day); day++);
      return day
    case 'last_business':
      for (day = last; isWeekend(y, m, day); day--);
      return day
    case 'weekday': {
      const firstOf = 1 + ((a.wd - weekday(y, m, 1) + 7) % 7)
      const nth = Math.ceil(a.d / 7)
      day = firstOf + (nth - 1) * 7
      return nth >= 5 || day > last ? firstOf + Math.floor((last - firstOf) / 7) * 7 : day
    }
    default:
      return Math.min(a.d, last)
  }
}

/**
 * Every occurrence in order, the anchor day included. Infinite: callers bound the walk. Days and
 * times are wall-clock times in the Settings time zone, so DST never moves an occurrence.
 */
function* occurrences(rule: RecurrenceRule, anchor: number): Generator<number> {
  const tz = rule.zone ?? getZone()
  const at = (yy: number, mm: number, dd: number, min: number) =>
    wallToMs(yy, mm, dd, 0, min, 0, 0, tz)
  const a = wall(anchor, tz)
  const tod = rule.timeMin ?? a.h * 60 + a.min
  const [y, m, d] = [a.y, a.m, a.d]
  const every = Math.max(1, Math.floor(rule.every))
  const ok = (yy: number, mm: number, dd: number) => !(rule.skipWeekends && isWeekend(yy, mm, dd))
  if (rule.unit === 'week' && rule.weekdays.length > 0) {
    const days = [...new Set(rule.weekdays)].sort((p, q) => ((p + 6) % 7) - ((q + 6) % 7))
    const monday = d - ((a.wd + 6) % 7)
    for (let w = 0; ; w++) {
      for (const wd of days) {
        const dd = monday + w * 7 * every + ((wd + 6) % 7)
        if (dd < d) continue
        if (ok(y, m, dd)) yield at(y, m, dd, tod)
      }
    }
  }
  for (let k = 0; ; k++) {
    let [ty, tm] = [y, m]
    let td: number
    if (rule.unit === 'day' || rule.unit === 'week') {
      td = d + k * every * (rule.unit === 'week' ? 7 : 1)
    } else {
      const first = new Date(Date.UTC(y, m + k * every * MONTHS_PER[rule.unit], 1))
      ;[ty, tm] = [first.getUTCFullYear(), first.getUTCMonth()]
      td = monthDayOf(rule.monthDay ?? 'date', ty, tm, a)
      const w = weekday(ty, tm, td)
      if (isWeekend(ty, tm, td) && rule.weekend === 'friday') td -= w === 6 ? 1 : 2
      if (isWeekend(ty, tm, td) && rule.weekend === 'monday') td += w === 6 ? 2 : 1
    }
    if (ok(ty, tm, td)) yield at(ty, tm, td, tod)
  }
}

function ended(rule: RecurrenceRule, ms: number, generated: number): boolean {
  if (rule.end.kind === 'count') return generated >= rule.end.n
  if (rule.end.kind === 'date') return ms > rule.end.at
  return false
}

/** First occurrence strictly after `after`, or null once the end condition is met. */
export function nextOccurrence(
  rule: RecurrenceRule,
  anchor: number,
  after: number,
  generated = 0,
): number | null {
  let steps = 0
  const skips = rule.skips?.length ? new Set(rule.skips) : null
  for (const t of occurrences(rule, anchor)) {
    if (++steps > MAX_STEPS) return null
    if (t <= after) continue
    // A skipped day is passed over (screens §1: `Skip this occurrence`).
    if (skips?.has(occurrenceKey(t))) continue
    return ended(rule, t, generated) ? null : t
  }
  return null
}

export interface CompletionArgs {
  rule: RecurrenceRule
  /** Recurrences applied so far; compared against a repeat count. */
  generated: number
  /** Date the series started from; keeps month-end clamping from drifting. */
  anchorAt: number
  item: { start_at: number | null; due_at: number | null }
  completedAt: number
  seriesId?: string
}

export type CompletionPlan =
  | { kind: 'end' }
  | {
      kind: 'reopen' | 'create'
      start_at: number | null
      due_at: number | null
      generated: number
      status: 'todo' | 'in_progress'
      /** Deterministic id of the new task when the rule creates one. */
      id?: string
    }

/** What completing a recurring task does: the next dates and whether to reopen or create. */
export function planCompletion(a: CompletionArgs): CompletionPlan {
  const { rule, item } = a
  let anchor: number
  let after: number
  if (rule.trigger === 'complete') {
    anchor = a.completedAt
    const d = wall(a.completedAt)
    after = wallToMs(d.y, d.m, d.d + 1) - 1
  } else {
    anchor = a.anchorAt
    after = item.start_at ?? item.due_at ?? a.completedAt
  }
  // Counting from completion keeps the task's own time of day unless the rule fixes one.
  const own = item.start_at ?? item.due_at
  const fixed =
    rule.trigger === 'complete' && rule.timeMin === null && own !== null
      ? { ...rule, timeMin: wall(own).h * 60 + wall(own).min }
      : rule
  const t = nextOccurrence(fixed, anchor, after, a.generated)
  if (t === null) return { kind: 'end' }
  // One source of truth with the ghosts: the rule's duration, else the task's own length.
  const fixedLength = rule.durationMin && rule.durationMin > 0 ? rule.durationMin * 60_000 : 0
  const length =
    fixedLength ||
    (item.start_at !== null && item.due_at !== null ? item.due_at - item.start_at : 0)
  const hasStart = item.start_at !== null
  const hasDue = item.due_at !== null || (hasStart && fixedLength > 0)
  const plan: Extract<CompletionPlan, { kind: 'reopen' | 'create' }> = {
    kind: rule.action,
    start_at: hasStart ? t : null,
    due_at: hasStart && hasDue ? t + length : hasStart ? null : t,
    generated: a.generated + 1,
    status: rule.reopenStatus,
  }
  if (rule.action === 'create') {
    plan.status = 'todo'
    plan.id = occurrenceId(a.seriesId ?? '', t)
  }
  return plan
}

/** Dates of not yet created occurrences to ghost on the calendar; none for after-completion. */
export function futureOccurrences(a: {
  rule: RecurrenceRule
  anchorAt: number
  headAt: number
  generated: number
  from: number
  to: number
}): number[] {
  if (a.rule.trigger === 'complete') return []
  const out: number[] = []
  let count = a.generated
  let cursor = a.headAt
  for (let i = 0; i < MAX_STEPS; i++) {
    const t = nextOccurrence(a.rule, a.anchorAt, cursor, count)
    if (t === null || t > a.to) break
    cursor = t
    count++
    if (t >= a.from) out.push(t)
  }
  return out
}

/**
 * Ghosts with the length the rule fixes (an accepted suggestion's usual duration) instead of
 * the length of the latest, possibly unusual, head task. `rules` is by series id.
 */
export function applyGhostDurations<
  G extends { seriesId: string; start_at: number | null; due_at: number | null },
>(ghosts: G[], rules: ReadonlyMap<string, RecurrenceRule>): G[] {
  return ghosts.map((g) => {
    const min = rules.get(g.seriesId)?.durationMin
    if (!min || min <= 0 || g.start_at === null) return g
    return { ...g, due_at: g.start_at + min * 60_000 }
  })
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const ORDINALS = ['first', 'second', 'third', 'fourth', 'last']

/** " on the third Saturday", " on the last day"...; empty for the plain date. */
function monthPart(r: RecurrenceRule, anchorAt?: number): string {
  if (r.unit === 'day' || r.unit === 'week') return ''
  switch (r.monthDay ?? 'date') {
    case 'first':
      return ' on the first day'
    case 'last':
      return ' on the last day'
    case 'first_business':
      return ' on the first business day'
    case 'last_business':
      return ' on the last business day'
    case 'weekday': {
      if (anchorAt === undefined) return ' on the same weekday'
      const a = wall(anchorAt)
      return ` on the ${ORDINALS[Math.min(4, Math.ceil(a.d / 7) - 1)]} ${WEEKDAYS[a.wd]}`
    }
    default:
      return ''
  }
}

/** "Repeats every week after completion": the short summary of an after-completion rule. */
export function afterCompletionText(r: RecurrenceRule): string {
  const unit = r.unit === 'day' && r.every === 1 ? 'day' : r.unit
  const every = r.every === 1 ? unit : `${r.every} ${unit}s`
  return `Repeats every ${every} after completion`
}

export function describeRule(r: RecurrenceRule, anchorAt?: number): string {
  const unit = r.unit
  const plural = r.every === 1 ? unit : `${unit}s`
  let every = r.every === 1 ? (unit === 'day' ? 'day' : unit) : `${r.every} ${plural}`
  if (unit === 'week' && r.weekdays.length > 0) {
    const names = [...r.weekdays]
      .sort((p, q) => ((p + 6) % 7) - ((q + 6) % 7))
      .map((d) => WEEKDAYS[d]!)
    const list =
      names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!
    every = r.every === 1 ? list : `${r.every} weeks on ${list}`
  }
  const time =
    r.timeMin === null
      ? ''
      : ` at ${Math.floor(r.timeMin / 60)}:${String(r.timeMin % 60).padStart(2, '0')}`
  const when = r.trigger === 'complete' ? 'after this task is completed' : 'on schedule'
  const then =
    r.action === 'create'
      ? 'creating a new task'
      : `reopening as "${r.reopenStatus === 'todo' ? 'to do' : 'in progress'}"`
  const end =
    r.end.kind === 'count'
      ? `, ${r.end.n} times`
      : r.end.kind === 'date'
        ? `, until ${occurrenceKey(r.end.at)}`
        : ''
  const skip = r.skipWeekends ? ', skipping weekends' : ''
  const moved =
    r.unit !== 'day' && r.unit !== 'week' && r.weekend && r.weekend !== 'keep'
      ? `, or the ${r.weekend === 'friday' ? 'Friday before' : 'Monday after'} if it's a weekend`
      : ''
  return `Repeats every ${every}${monthPart(r, anchorAt)}${moved}${time} ${when}, ${then}${skip}${end}.`
}
