import { dayWords, SHORT_MONTHS } from './dayFormat'
import { uuidv5 } from './uuid5'
import { clockLabel, type TimeFormat } from './settings'
import { getZone, wall, wallToMs, zoneDayKey } from './zone'

/**
 * ClickUp's recurrence (clickup-behaviour rules 1-11): a recurring task is ONE task. When it is
 * finished (per the "When" trigger) it either reopens with its dates moved to the next
 * occurrence, or stays finished and a new task carries the rule on. Nothing is made ahead of
 * time or per missed day; future occurrences are only previews.
 */

/** `days_after` counts from the day the task is finished (ClickUp "Days after"). */
export type RecurUnit = 'day' | 'week' | 'month' | 'quarter' | 'year' | 'days_after'
/** ClickUp "When": Task is complete (Closed status), Task is done (Done or Closed), On a schedule. */
export type RecurTrigger = 'complete' | 'done' | 'schedule'
/** `count`: this many more occurrences from when the end was set ("After 1 more time"). */
export type RecurEnd =
  { kind: 'never' } | { kind: 'date'; at: number } | { kind: 'count'; n: number }

export interface RecurrenceRule {
  /** 2 for rules written by this engine; older rules are read through `normalizeRule`. */
  v?: 2
  every: number
  unit: RecurUnit
  /** 0 = Sunday ... 6 = Saturday; only used when the unit is a week. */
  weekdays: number[]
  /**
   * ClickUp's "at": minutes after midnight of the due date (of the start date for a task with a
   * start only). Null keeps the task's own time, so editing the task's time moves the repeats.
   */
  timeMin: number | null
  trigger: RecurTrigger
  /** `reopen` reuses the task; `create` leaves it finished and makes a new one. */
  action: 'create' | 'reopen'
  reopenStatus: 'todo' | 'in_progress'
  end: RecurEnd
  /** ClickUp "Skip weekends", for the day unit. */
  skipWeekends: boolean
  /** Which day of the month a monthly (quarterly, yearly) rule lands on; `date` by default. */
  monthDay?: MonthDay
  /** A monthly date on a weekend stays, or moves to the Friday before or the Monday after. */
  weekend?: 'keep' | 'friday' | 'monday'
  /** What a created task carries over (ClickUp "Include in new task"); defaults when absent. */
  copy?: CopyOptions
  /** `listId|name` of a detected pattern, so a stopped series is never suggested again. */
  key?: string
  /** Stopped: never suggested again. */
  dismissed?: boolean
  /** The Settings time zone when the series was made: its wall clock stays there. */
  zone?: string
  /** Tasks of an older Block series (before ONE-task recurrence), kept to recognise them. */
  members?: string[]
  /** What the one-time repair of Block's duplicated occurrences did, to undo it. */
  repair?: RepairLog
  /** The owner undid that repair: it never runs again for this series. */
  repairUndone?: number
}

/** Provenance of `repairSeries`: tasks it removed and what it moved onto the kept task. */
export interface RepairLog {
  at: number
  keptId: string
  previousHeadId: string
  removed: string[]
  /** Time entries moved from a removed task to the kept one. */
  movedEntries: { id: string; from: string }[]
  /** The kept task's description before a removed task's description was merged into it. */
  description: {
    from: string
    before: string | null
    beforeMd: string | null
    /** The task that got it, when a later run kept another one than `keptId`. */
    onId?: string
  } | null
  /** The owner has been told (toast with Undo); later runs clean up quietly into this log. */
  notified?: boolean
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
  tags: boolean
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
  tags: true,
}

/** A new rule: every day, when the task is complete, reopening as to do (ClickUp's default). */
export const DEFAULT_RULE: RecurrenceRule = {
  v: 2,
  every: 1,
  unit: 'day',
  weekdays: [],
  timeMin: null,
  trigger: 'complete',
  action: 'reopen',
  reopenStatus: 'todo',
  end: { kind: 'never' },
  skipWeekends: false,
}

/**
 * A stored rule as this engine reads it. Rules from before version 2 kept the start time in
 * `timeMin` and meant "days after" by `trigger: 'complete'` on days; the task's own time and
 * the `days_after` unit say the same now. Reading never writes the rule back.
 */
export function normalizeRule(raw: unknown): RecurrenceRule {
  const r = (typeof raw === 'string' ? JSON.parse(raw) : (raw ?? {})) as Record<string, unknown>
  const out = { ...DEFAULT_RULE, ...r } as RecurrenceRule & Record<string, unknown>
  if (r.v !== 2) {
    out.timeMin = null
    if (r.trigger === 'complete' && (r.unit ?? 'day') === 'day') out.unit = 'days_after'
    if (r.trigger === undefined) out.trigger = 'schedule'
  }
  delete out.inferred
  delete out.skips
  delete out.durationMin
  out.copy = { ...DEFAULT_COPY, ...((r.copy as object | undefined) ?? {}) }
  return out
}

const SERIES_NAMESPACE = 'b10c4e00-5e71-5000-8000-0000000000b1'
const MAX_STEPS = 20000
const DAY_MS = 86_400_000

/** The occurrence's day (YYYY-MM-DD) in the Settings time zone. */
export const occurrenceKey = (ms: number): string => zoneDayKey(ms)

/** Same series and local day give the same id on every device, so offline devices never fork. */
export function occurrenceId(seriesId: string, ms: number): string {
  return uuidv5(`${seriesId}|${occurrenceKey(ms)}`, SERIES_NAMESPACE)
}

const MONTHS_PER: Record<RecurUnit, number> = {
  day: 0,
  week: 0,
  days_after: 0,
  month: 1,
  quarter: 3,
  year: 12,
}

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
 * Every occurrence of the rule's calendar in order, the anchor day included. Infinite: callers
 * bound the walk. Wall-clock times in the series' zone, so DST never moves an occurrence.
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
    if (rule.unit === 'day' || rule.unit === 'week' || rule.unit === 'days_after') {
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

/** First calendar occurrence strictly after `after`, or null once the end condition is met. */
export function nextOccurrence(
  rule: RecurrenceRule,
  anchor: number,
  after: number,
  generated = 0,
): number | null {
  let steps = 0
  for (const t of occurrences(rule, anchor)) {
    if (++steps > MAX_STEPS) return null
    if (t <= after) continue
    return ended(rule, t, generated) ? null : t
  }
  return null
}

export interface TaskDates {
  start_at: number | null
  due_at: number | null
}

/** The date a rule moves: the due date, or the start date of a task with a start only. */
export const primaryDate = (i: TaskDates): number | null => i.due_at ?? i.start_at

/** The task's own time of day on the date a rule moves, in the series' zone; null undated. */
export function taskMinute(rule: RecurrenceRule, item: TaskDates): number | null {
  const p = primaryDate(item)
  if (p === null) return null
  const w = wall(p, rule.zone ?? getZone())
  return w.h * 60 + w.min
}

/**
 * The rule's "at" for this task: its explicit time, or the task's own time on its moving date.
 * An ordinary edit of the task's clock time clears the explicit one (see `tracking`).
 */
export function ruleTime(rule: RecurrenceRule, item: TaskDates): number {
  return rule.timeMin ?? taskMinute(rule, item) ?? 0
}

/**
 * The task's dates for an occurrence at `t` (rule 10): with both dates the due date moves and
 * the start keeps its distance; a due date alone or a start date alone moves by itself.
 */
export function datesAt(item: TaskDates, t: number): TaskDates {
  if (item.due_at !== null) {
    return {
      start_at: item.start_at === null ? null : t - (item.due_at - item.start_at),
      due_at: t,
    }
  }
  if (item.start_at !== null) return { start_at: t, due_at: null }
  return { start_at: null, due_at: t }
}

/**
 * The next occurrence once the task is finished at `doneAt` (rules 2-3): the first one after
 * both its current date and that moment. `Days after` counts from the finishing day.
 */
export function nextDue(a: {
  rule: RecurrenceRule
  anchorAt: number
  item: TaskDates
  now: number
  generated?: number
}): number | null {
  const { rule, item, now } = a
  const timed = { ...rule, timeMin: ruleTime(rule, item) }
  const generated = a.generated ?? 0
  if (rule.unit === 'days_after') {
    const tz = rule.zone ?? getZone()
    const c = wall(now, tz)
    let t = wallToMs(
      c.y,
      c.m,
      c.d + Math.max(1, Math.floor(rule.every)),
      0,
      timed.timeMin!,
      0,
      0,
      tz,
    )
    for (let i = 0; rule.skipWeekends && i < 3; i++) {
      const w = wall(t, tz)
      if (w.wd !== 0 && w.wd !== 6) break
      t = wallToMs(w.y, w.m, w.d + 1, w.h, w.min, 0, 0, tz)
    }
    return ended(rule, t, generated) ? null : t
  }
  // The task's own day is the current occurrence: the next is on a later day, and after now.
  const p = primaryDate(item)
  const tz = rule.zone ?? getZone()
  const endOfDay =
    p === null ? now : wallToMs(wall(p, tz).y, wall(p, tz).m, wall(p, tz).d + 1, 0, 0, 0, 0, tz) - 1
  return nextOccurrence(timed, a.anchorAt, Math.max(endOfDay, now), generated)
}

/**
 * The dates the task will take, in order, if it is finished on time from now on: the
 * calendar's ghosts, the picker's hatched days, the overview and the "Skip" date. For
 * `Days after` only the first is known (finishing today). The same calculation as saving.
 */
export function upcoming(a: {
  rule: RecurrenceRule
  anchorAt: number
  item: TaskDates
  now: number
  generated: number
  count?: number
  until?: number
}): number[] {
  const out: number[] = []
  const max = a.count ?? 50
  let t = nextDue({ ...a })
  if (a.rule.unit === 'days_after') return t === null ? [] : [t]
  const timed = { ...a.rule, timeMin: ruleTime(a.rule, a.item) }
  let n = a.generated
  while (t !== null && out.length < max && (a.until === undefined || t <= a.until)) {
    out.push(t)
    n++
    t = nextOccurrence(timed, a.anchorAt, t, n)
  }
  return out
}

/**
 * Calendar dates of a series in a window, after `headAt`: the weekly routine count uses it.
 * For `Days after` there is no calendar.
 */
export function futureOccurrences(a: {
  rule: RecurrenceRule
  anchorAt: number
  headAt: number
  generated: number
  from: number
  to: number
}): number[] {
  if (a.rule.unit === 'days_after') return []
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

export interface CompletionArgs {
  rule: RecurrenceRule
  /** Recurrences applied so far; compared against a repeat count. */
  generated: number
  /** The calendar origin (the due date when the rule was saved or synced). */
  anchorAt: number
  item: TaskDates
  /** When the task was finished (or skipped): "now" for rules 2-3. */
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
      /** The occurrence is the last one: the task (or the new task) keeps no rule. */
      last: boolean
      /** Deterministic id of the new task when the rule creates one. */
      id?: string
    }

/** What finishing a recurring task does: the next dates, reopen or create, and if it ends. */
export function planCompletion(a: CompletionArgs): CompletionPlan {
  const { rule, item } = a
  const t = nextDue({
    rule,
    anchorAt: a.anchorAt,
    item,
    now: a.completedAt,
    generated: a.generated,
  })
  if (t === null) return { kind: 'end' }
  const generated = a.generated + 1
  let last = false
  if (rule.end.kind === 'count') last = generated >= rule.end.n
  else if (rule.end.kind === 'date') {
    const after =
      rule.unit === 'days_after'
        ? t + Math.max(1, rule.every) * DAY_MS
        : nextOccurrence({ ...rule, timeMin: ruleTime(rule, item) }, a.anchorAt, t, generated)
    last = after === null || after > rule.end.at
  }
  const plan: Extract<CompletionPlan, { kind: 'reopen' | 'create' }> = {
    kind: rule.action,
    ...datesAt(item, t),
    generated,
    status: rule.action === 'create' ? 'todo' : rule.reopenStatus,
    last,
  }
  if (rule.action === 'create') plan.id = occurrenceId(a.seriesId ?? '', t)
  return plan
}

/** Which ClickUp status group a finished task is in; null while it is open. */
export type FinishKind = 'closed' | 'done'

/** Whether finishing a task this way fires the rule (Task is complete / done / On a schedule). */
export function fires(rule: RecurrenceRule, kind: FinishKind | null): boolean {
  if (kind === null) return false
  return rule.trigger === 'complete' ? kind === 'closed' : true
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const ORDINALS = ['first', 'second', 'third', 'fourth', 'last']

export const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`

const list = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')

/** "on the 21st", "on the third Saturday", "on the last day" of a monthly rule. */
function monthPart(r: RecurrenceRule, anchorAt?: number): string {
  const a = anchorAt === undefined ? null : wall(anchorAt, r.zone ?? getZone())
  switch (r.monthDay ?? 'date') {
    case 'first':
      return 'on the first day'
    case 'last':
      return 'on the last day'
    case 'first_business':
      return 'on the first business day'
    case 'last_business':
      return 'on the last business day'
    case 'weekday':
      return a
        ? `on the ${ORDINALS[Math.min(4, Math.ceil(a.d / 7) - 1)]} ${WEEKDAYS[a.wd]}`
        : 'on the same weekday'
    default:
      return a ? `on the ${ordinal(a.d)}` : 'on the same date'
  }
}

/** "every Friday", "every 2 days", "on the 1st of every month": the cadence of a rule. */
export function cadenceText(r: RecurrenceRule, anchorAt?: number): string {
  const n = Math.max(1, r.every)
  switch (r.unit) {
    case 'day':
      return n === 1 ? 'every day' : `every ${n} days`
    case 'days_after':
      return `${n} day${n === 1 ? '' : 's'} after`
    case 'week': {
      const names = [...r.weekdays]
        .sort((p, q) => ((p + 6) % 7) - ((q + 6) % 7))
        .map((d) => WEEKDAYS[d]!)
      if (names.length === 7 && n === 1) return 'every day'
      if (!names.length) return n === 1 ? 'every week' : `every ${n} weeks`
      return n === 1 ? `every ${list(names)}` : `every ${n} weeks on ${list(names)}`
    }
    case 'year': {
      if (anchorAt === undefined) return n === 1 ? 'every year' : `every ${n} years`
      const a = wall(anchorAt, r.zone ?? getZone())
      return `every ${n === 1 ? 'year' : `${n} years`} on ${a.d} ${SHORT_MONTHS[a.m]}`
    }
    default: {
      const per = r.unit === 'quarter' ? 'quarter' : 'month'
      const every = n === 1 ? `every ${per}` : `every ${n} ${per}s`
      const weekend =
        r.weekend && r.weekend !== 'keep'
          ? `, or the ${r.weekend === 'friday' ? 'Friday before' : 'Monday after'} if it's a weekend`
          : ''
      return `${monthPart(r, anchorAt)} of ${every}${weekend}`
    }
  }
}

/** "Fri 1 Jan 2027": the date of a recurrence summary. */
export function summaryDate(ms: number, tz: string = getZone()): string {
  const w = wall(ms, tz)
  return dayWords(w, { year: true })
}

/** "7:00" or "7:00 am": a minute of the day as the app writes it. */
export const timeOfDay = (min: number, format: TimeFormat = '24h'): string =>
  format === '12h'
    ? clockLabel(min % 1440, format)
    : `${Math.floor(min / 60) % 24}:${String(min % 60).padStart(2, '0')}`

const WHEN: Record<RecurTrigger, string> = {
  complete: 'after this task is completed',
  done: 'after this task is done',
  schedule: 'on schedule',
}

/**
 * ClickUp's summary sentence: "Repeats every Friday at 6:00 after this task is completed,
 * reopening as "to do" due Fri, Jan 1, 2027." `timeMin` is the resolved "at" (the task's own
 * time when the rule has none); `next` the next due date.
 */
export function describeRule(
  r: RecurrenceRule,
  opts: {
    anchorAt?: number
    timeMin?: number | null
    next?: number | null
    format?: TimeFormat
  } = {},
): string {
  const tod = opts.timeMin ?? r.timeMin ?? null
  const time = tod === null ? '' : ` at ${timeOfDay(tod, opts.format)}`
  const when = r.unit === 'days_after' ? WHEN[r.trigger].replace(/^after /, '') : WHEN[r.trigger]
  const lead =
    r.unit === 'days_after'
      ? `Repeats ${cadenceText(r)} ${when}${time}`
      : `Repeats ${cadenceText(r, opts.anchorAt)}${time} ${when}`
  const then =
    r.action === 'create'
      ? 'creating a new task'
      : `reopening as "${r.reopenStatus === 'todo' ? 'to do' : 'in progress'}"`
  const due = opts.next ? ` due ${summaryDate(opts.next, r.zone ?? getZone())}` : ''
  const skip = r.skipWeekends && r.unit !== 'week' ? ', skipping weekends' : ''
  const end =
    r.end.kind === 'count'
      ? `, ${r.end.n} more time${r.end.n === 1 ? '' : 's'}`
      : r.end.kind === 'date'
        ? `, until ${summaryDate(r.end.at, r.zone ?? getZone())}`
        : ''
  return `${lead}, ${then}${due}${skip}${end}.`
}
