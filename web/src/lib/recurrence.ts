import { uuidv5 } from './uuid5'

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

export function occurrenceKey(ms: number): string {
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Same series and local day give the same id on every device, so offline devices never fork. */
export function occurrenceId(seriesId: string, ms: number): string {
  return uuidv5(`${seriesId}|${occurrenceKey(ms)}`, SERIES_NAMESPACE)
}

const MONTHS_PER: Record<RecurUnit, number> = { day: 0, week: 0, month: 1, quarter: 3, year: 12 }

const isWeekend = (y: number, m: number, d: number) => {
  const w = new Date(y, m, d).getDay()
  return w === 0 || w === 6
}

/** Day of month `m` that a monthly rule anchored at `a` lands on. */
function monthDayOf(kind: MonthDay, y: number, m: number, a: Date): number {
  const last = new Date(y, m + 1, 0).getDate()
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
      const firstOf = 1 + ((a.getDay() - new Date(y, m, 1).getDay() + 7) % 7)
      const nth = Math.ceil(a.getDate() / 7)
      day = firstOf + (nth - 1) * 7
      return nth >= 5 || day > last ? firstOf + Math.floor((last - firstOf) / 7) * 7 : day
    }
    default:
      return Math.min(a.getDate(), last)
  }
}

/** Every occurrence in order, the anchor day included. Infinite: callers bound the walk. */
function* occurrences(rule: RecurrenceRule, anchor: number): Generator<number> {
  const a = new Date(anchor)
  const tod = rule.timeMin ?? a.getHours() * 60 + a.getMinutes()
  const [y, m, d] = [a.getFullYear(), a.getMonth(), a.getDate()]
  const every = Math.max(1, Math.floor(rule.every))
  const weekend = (t: Date) => t.getDay() === 0 || t.getDay() === 6
  const ok = (t: Date) => !(rule.skipWeekends && weekend(t))
  if (rule.unit === 'week' && rule.weekdays.length > 0) {
    const days = [...new Set(rule.weekdays)].sort((p, q) => ((p + 6) % 7) - ((q + 6) % 7))
    const monday = d - ((a.getDay() + 6) % 7)
    const anchorDay = new Date(y, m, d).getTime()
    for (let w = 0; ; w++) {
      for (const wd of days) {
        const t = new Date(y, m, monday + w * 7 * every + ((wd + 6) % 7), 0, tod)
        if (new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() < anchorDay) continue
        if (ok(t)) yield t.getTime()
      }
    }
  }
  for (let k = 0; ; k++) {
    let t: Date
    if (rule.unit === 'day' || rule.unit === 'week') {
      t = new Date(y, m, d + k * every * (rule.unit === 'week' ? 7 : 1), 0, tod)
    } else {
      const first = new Date(y, m + k * every * MONTHS_PER[rule.unit], 1)
      const [fy, fm] = [first.getFullYear(), first.getMonth()]
      t = new Date(fy, fm, monthDayOf(rule.monthDay ?? 'date', fy, fm, a), 0, tod)
      if (weekend(t) && rule.weekend === 'friday')
        t.setDate(t.getDate() - (t.getDay() === 6 ? 1 : 2))
      if (weekend(t) && rule.weekend === 'monday')
        t.setDate(t.getDate() + (t.getDay() === 6 ? 2 : 1))
    }
    if (ok(t)) yield t.getTime()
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
  for (const t of occurrences(rule, anchor)) {
    if (++steps > MAX_STEPS) return null
    if (t <= after) continue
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
    const d = new Date(a.completedAt)
    after = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1
  } else {
    anchor = a.anchorAt
    after = item.start_at ?? item.due_at ?? a.completedAt
  }
  // Counting from completion keeps the task's own time of day unless the rule fixes one.
  const own = item.start_at ?? item.due_at
  const fixed =
    rule.trigger === 'complete' && rule.timeMin === null && own !== null
      ? { ...rule, timeMin: new Date(own).getHours() * 60 + new Date(own).getMinutes() }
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

/** Key of "this task name at this time in this list"; the name ignores case and spacing. */
export const slotKey = (containerId: string, name: string, startAt: number | null) =>
  `${containerId}|${name.trim().toLowerCase()}|${startAt}`

/**
 * Slots real tasks already fill. Deleted and archived tasks never count, and a task of another
 * list never hides a ghost (a Gym task in list B does not suppress list A's Gym).
 */
export function occupiedSlots(
  items: readonly {
    container_id: string
    name: string
    start_at: number | null
    deleted_at: number | null
    archived: number | boolean
  }[],
): Set<string> {
  const out = new Set<string>()
  for (const i of items) {
    if (i.deleted_at !== null || i.archived || i.start_at === null) continue
    out.add(slotKey(i.container_id, i.name, i.start_at))
  }
  return out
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
      const a = new Date(anchorAt)
      return ` on the ${ORDINALS[Math.min(4, Math.ceil(a.getDate() / 7) - 1)]} ${WEEKDAYS[a.getDay()]}`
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
      : ` at ${String(Math.floor(r.timeMin / 60)).padStart(2, '0')}:` +
        String(r.timeMin % 60).padStart(2, '0')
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
